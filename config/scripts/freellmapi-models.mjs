#!/usr/bin/env node
// Liệt kê các model FreeLLMAPI đang dùng được, và (với --sync) ghi lại
// danh sách model của provider "freellmapi" trong opencode.json để
// picker /models của OpenCode chỉ hiện những model đang sống.
//
//   node freellmapi-models.mjs          # in bảng model đang dùng được
//   node freellmapi-models.mjs --all    # in cả model chưa dùng được + lý do
//   node freellmapi-models.mjs --sync   # in bảng + cập nhật opencode.json
//
// Key được đọc từ auth.json của OpenCode (do `freellmapi setup-opencode` ghi),
// hoặc từ biến môi trường FREELLMAPI_API_KEY nếu có.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = new Set(process.argv.slice(2));
const SHOW_ALL = args.has('--all');
const SYNC = args.has('--sync');

const home = os.homedir();
const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(home, '.config');
const dataHome = process.env.XDG_DATA_HOME?.trim() || path.join(home, '.local', 'share');
const CONFIG_PATH = path.join(configHome, 'opencode', 'opencode.json');
const AUTH_PATH = path.join(dataHome, 'opencode', 'auth.json');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

// --- base URL + key -------------------------------------------------------
let config;
try { config = readJson(CONFIG_PATH); } catch { fail(`Không đọc được ${CONFIG_PATH}`); }
const provider = config.provider?.freellmapi;
if (!provider) fail('opencode.json chưa có provider "freellmapi". Chạy setup-opencode trước.');
const baseURL = (process.env.FREELLMAPI_URL ? `${process.env.FREELLMAPI_URL.replace(/\/+$/, '')}/v1` : null)
  || provider.options?.baseURL || 'http://localhost:3001/v1';

let apiKey = process.env.FREELLMAPI_API_KEY?.trim();
if (!apiKey) {
  try { apiKey = readJson(AUTH_PATH).freellmapi?.key; } catch { /* handled below */ }
}
if (!apiKey) fail(`Không tìm thấy unified key trong ${AUTH_PATH} hoặc FREELLMAPI_API_KEY.`);

// --- fetch ----------------------------------------------------------------
let models;
try {
  const res = await fetch(`${baseURL.replace(/\/+$/, '')}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 401) fail('Server từ chối key (401). Key có thể đã bị đổi: chạy lại setup-opencode.');
  if (!res.ok) fail(`Server trả về HTTP ${res.status}.`);
  models = (await res.json()).data ?? [];
} catch (err) {
  if (err?.name === 'TimeoutError' || err?.cause?.code === 'ECONNREFUSED' || err instanceof TypeError) {
    fail(`Không kết nối được ${baseURL}. Server FreeLLMAPI đã chạy chưa? (cd freellmapi; npm run dev)`);
  }
  throw err;
}

// Model ảo của router luôn đứng đầu, phần còn lại xếp theo context giảm dần.
const VIRTUAL = ['auto', 'fusion', 'claude-opus-4-5', 'claude-sonnet-4-5', 'claude-haiku-4-5'];
const rank = m => {
  const v = VIRTUAL.indexOf(m.id);
  return v === -1 ? VIRTUAL.length : v;
};
models.sort((a, b) => rank(a) - rank(b) || (b.context_window ?? 0) - (a.context_window ?? 0) || a.id.localeCompare(b.id));

const available = models.filter(m => m.available);
const shown = SHOW_ALL ? models : available;

// --- table ----------------------------------------------------------------
const fmtCtx = n => (!n ? '-' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : `${Math.round(n / 1000)}K`);
const current = typeof config.model === 'string' && config.model.startsWith('freellmapi/') ? config.model.slice(11) : null;

const rows = shown.map((m, i) => ({
  '#': String(i + 1),
  ' ': m.id === current ? '★' : '',
  'Model (dùng trong /models)': `freellmapi/${m.id}`,
  'Context': fmtCtx(m.context_window),
  ...(SHOW_ALL ? { 'Trạng thái': m.available ? 'OK' : (m.unavailable_reason ?? 'unavailable') } : {}),
}));

const cols = rows.length ? Object.keys(rows[0]) : [];
const width = c => Math.max(c.length, ...rows.map(r => r[c].length));
const widths = Object.fromEntries(cols.map(c => [c, width(c)]));
const line = (l, m, r) => l + cols.map(c => '─'.repeat(widths[c] + 2)).join(m) + r;
const fmtRow = r => '│' + cols.map(c => ` ${r[c].padEnd(widths[c])} `).join('│') + '│';

console.log(`FreeLLMAPI @ ${baseURL}  ·  ${available.length}/${models.length} model đang dùng được`);
if (rows.length) {
  console.log(line('┌', '┬', '┐'));
  console.log(fmtRow(Object.fromEntries(cols.map(c => [c, c]))));
  console.log(line('├', '┼', '┤'));
  rows.forEach(r => console.log(fmtRow(r)));
  console.log(line('└', '┴', '┘'));
}
if (current) console.log(`★ = model mặc định hiện tại (freellmapi/${current})`);

if (!SHOW_ALL) {
  const reasons = {};
  for (const m of models.filter(x => !x.available)) {
    const k = m.unavailable_reason ?? 'unavailable';
    reasons[k] = (reasons[k] ?? 0) + 1;
  }
  const summary = Object.entries(reasons).map(([k, n]) => `${n} ${k}`).join(', ');
  if (summary) console.log(`Chưa dùng được: ${summary}  (xem chi tiết: --all; no_key = cần thêm provider key)`);
}

// --- sync opencode.json ---------------------------------------------------
if (SYNC) {
  const outputLimit = 8192;
  provider.models = Object.fromEntries(available.map(m => [m.id, {
    name: `${m.name ?? m.id} · ${fmtCtx(m.context_window)}`,
    limit: { context: m.context_window ?? 32768, output: outputLimit },
  }]));
  if (current && !provider.models[current]) {
    console.log(`! Model mặc định freellmapi/${current} không còn khả dụng → chuyển về freellmapi/auto`);
    config.model = 'freellmapi/auto';
  }
  const backup = `${CONFIG_PATH}.bak`;
  fs.copyFileSync(CONFIG_PATH, backup);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');
  console.log(`✓ Đã cập nhật ${available.length} model vào ${CONFIG_PATH} (backup: ${backup})`);
  console.log('  Khởi động lại OpenCode để /models nhận danh sách mới.');
}
