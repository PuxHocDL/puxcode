#!/usr/bin/env node
// Lists the FreeLLMAPI models that work right now and, with --sync, rewrites the
// "freellmapi" provider's model list in opencode.json so the OpenCode /models
// picker only offers live models.
//
//   node freellmapi-models.mjs          # table of usable models
//   node freellmapi-models.mjs --all    # also unusable models, with the reason
//   node freellmapi-models.mjs --sync   # table + update opencode.json
//
// The key comes from OpenCode's auth.json (written by `freellmapi setup-opencode`),
// or from the FREELLMAPI_API_KEY environment variable when set.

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
try { config = readJson(CONFIG_PATH); } catch { fail(`Cannot read ${CONFIG_PATH}`); }
const provider = config.provider?.freellmapi;
if (!provider) fail('opencode.json has no "freellmapi" provider. Run setup-opencode first.');
const baseURL = (process.env.FREELLMAPI_URL ? `${process.env.FREELLMAPI_URL.replace(/\/+$/, '')}/v1` : null)
  || provider.options?.baseURL || 'http://localhost:3001/v1';

let apiKey = process.env.FREELLMAPI_API_KEY?.trim();
if (!apiKey) {
  try { apiKey = readJson(AUTH_PATH).freellmapi?.key; } catch { /* handled below */ }
}
if (!apiKey) fail(`No unified key in ${AUTH_PATH} or FREELLMAPI_API_KEY.`);

// --- fetch ----------------------------------------------------------------
let models;
try {
  const res = await fetch(`${baseURL.replace(/\/+$/, '')}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 401) fail('The server rejected the key (401). It may have changed: run setup-opencode again.');
  if (!res.ok) fail(`The server returned HTTP ${res.status}.`);
  models = (await res.json()).data ?? [];
} catch (err) {
  if (err?.name === 'TimeoutError' || err?.cause?.code === 'ECONNREFUSED' || err instanceof TypeError) {
    fail(`Cannot reach ${baseURL}. Is FreeLLMAPI running? (run puxcode)`);
  }
  throw err;
}

// The router's virtual models come first, the rest by context window, largest first.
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
  'Model (as in /models)': `freellmapi/${m.id}`,
  'Context': fmtCtx(m.context_window),
  ...(SHOW_ALL ? { 'Status': m.available ? 'OK' : (m.unavailable_reason ?? 'unavailable') } : {}),
}));

const cols = rows.length ? Object.keys(rows[0]) : [];
const width = c => Math.max(c.length, ...rows.map(r => r[c].length));
const widths = Object.fromEntries(cols.map(c => [c, width(c)]));
const line = (l, m, r) => l + cols.map(c => '─'.repeat(widths[c] + 2)).join(m) + r;
const fmtRow = r => '│' + cols.map(c => ` ${r[c].padEnd(widths[c])} `).join('│') + '│';

console.log(`FreeLLMAPI @ ${baseURL}  ·  ${available.length}/${models.length} models usable`);
if (rows.length) {
  console.log(line('┌', '┬', '┐'));
  console.log(fmtRow(Object.fromEntries(cols.map(c => [c, c]))));
  console.log(line('├', '┼', '┤'));
  rows.forEach(r => console.log(fmtRow(r)));
  console.log(line('└', '┴', '┘'));
}
if (current) console.log(`★ = current default model (freellmapi/${current})`);

if (!SHOW_ALL) {
  const reasons = {};
  for (const m of models.filter(x => !x.available)) {
    const k = m.unavailable_reason ?? 'unavailable';
    reasons[k] = (reasons[k] ?? 0) + 1;
  }
  const summary = Object.entries(reasons).map(([k, n]) => `${n} ${k}`).join(', ');
  if (summary) console.log(`Unusable: ${summary}  (details: --all; no_key = needs a provider key)`);
}

// --- sync opencode.json ---------------------------------------------------
if (SYNC) {
  const outputLimit = 8192;
  provider.models = Object.fromEntries(available.map(m => [m.id, {
    name: `${m.name ?? m.id} · ${fmtCtx(m.context_window)}`,
    limit: { context: m.context_window ?? 32768, output: outputLimit },
  }]));
  if (current && !provider.models[current]) {
    console.log(`! Default model freellmapi/${current} is no longer usable → switched to freellmapi/auto`);
    config.model = 'freellmapi/auto';
  }
  const backup = `${CONFIG_PATH}.bak`;
  fs.copyFileSync(CONFIG_PATH, backup);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');
  console.log(`✓ Wrote ${available.length} models to ${CONFIG_PATH} (backup: ${backup})`);
  console.log('  Restart OpenCode so /models picks up the new list.');
}
