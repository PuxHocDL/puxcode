#!/usr/bin/env node
// Lists live GitHub Copilot models served by Jer-y/copilot-proxy (http://127.0.0.1:4399)
// and, with --sync, updates the "copilot-proxy" provider in ~/.config/opencode/opencode.json.
//
//   node copilot-models.mjs          # table of live Copilot models + quota summary
//   node copilot-models.mjs --sync   # table + sync models into opencode.json
//   node copilot-models.mjs --quota  # show detailed Copilot plan & quota snapshots

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = new Set(process.argv.slice(2));
const SYNC = args.has('--sync');
const QUOTA_ONLY = args.has('--quota');

const home = os.homedir();
const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(home, '.config');
const CONFIG_PATH = path.join(configHome, 'opencode', 'opencode.json');

const BASE_ORIGIN = (process.env.COPILOT_PROXY_URL || 'http://127.0.0.1:4399').replace(/\/+$/, '');
const BASE_V1 = `${BASE_ORIGIN}/v1`;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

const fmtCtx = (n) =>
  !n || !Number.isFinite(n)
    ? '-'
    : n >= 1_000_000
      ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M`
      : `${Math.round(n / 1000)}K`;

let diag;
try {
  const res = await fetch(`${BASE_ORIGIN}/diagnostics`, {
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) fail(`Copilot Proxy returned HTTP ${res.status} from ${BASE_ORIGIN}/diagnostics`);
  diag = await res.json();
} catch (err) {
  if (err?.name === 'TimeoutError' || err?.cause?.code === 'ECONNREFUSED' || err instanceof TypeError) {
    fail(`Cannot reach Copilot Proxy at ${BASE_ORIGIN}. Run .\\puxcode (or sign in with: node tools/connect-copilot-proxy.mjs --auth).`);
  }
  throw err;
}

const usage = diag.usage?.data;
if (QUOTA_ONLY) {
  console.log(`GitHub Copilot Proxy @ ${BASE_ORIGIN}  ·  status: ${diag.status}`);
  if (usage) {
    console.log(`Plan: ${usage.copilot_plan ?? 'unknown'}  ·  Quota Reset: ${usage.quota_reset_date ?? 'N/A'}`);
    const snaps = usage.quota_snapshots ?? {};
    for (const [key, snap] of Object.entries(snaps)) {
      if (!snap || typeof snap !== 'object') continue;
      const unlim = snap.unlimited ? 'unlimited' : `${snap.remaining ?? '?'} / ${snap.entitlement ?? '?'} remaining (${snap.percent_remaining?.toFixed?.(1) ?? '?'}%)`;
      console.log(`  - ${key.padEnd(22)}: ${unlim}`);
    }
  } else {
    console.log('Usage details unavailable from /diagnostics.');
  }
  process.exit(0);
}

const models = Array.isArray(diag.models) ? diag.models : [];
let config = {};
try {
  config = readJson(CONFIG_PATH);
} catch {}

const current =
  typeof config.model === 'string' && config.model.startsWith('copilot-proxy/')
    ? config.model.slice('copilot-proxy/'.length)
    : null;

const routeBadge = (routes) => {
  if (!routes) return 'chat';
  const parts = [];
  if (routes.chatCompletions?.mode === 'direct') parts.push('chat');
  if (routes.responsesHttp?.mode === 'direct') parts.push('responses');
  if (routes.anthropicMessages?.mode === 'direct') parts.push('messages');
  return parts.join(', ') || 'chat';
};

const rows = models.map((m, i) => ({
  '#': String(i + 1),
  ' ': m.id === current ? '★' : '',
  'Model (as in /models)': `copilot-proxy/${m.id}`,
  'Vendor': m.vendor || '-',
  'Context': fmtCtx(m.contextWindow),
  'Output': fmtCtx(m.maxOutputTokens),
  'APIs': routeBadge(m.routes),
}));

const cols = rows.length ? Object.keys(rows[0]) : [];
const width = (c) => Math.max(c.length, ...rows.map((r) => r[c].length));
const widths = Object.fromEntries(cols.map((c) => [c, width(c)]));
const line = (l, m, r) => l + cols.map((c) => '─'.repeat(widths[c] + 2)).join(m) + r;
const fmtRow = (r) => '│' + cols.map((c) => ` ${r[c].padEnd(widths[c])} `).join('│') + '│';

const planStr = usage?.copilot_plan ? `  ·  plan: ${usage.copilot_plan}` : '';
console.log(`GitHub Copilot Proxy @ ${BASE_V1}  ·  ${models.length} models ready${planStr}`);
if (rows.length) {
  console.log(line('┌', '┬', '┐'));
  console.log(fmtRow(Object.fromEntries(cols.map((c) => [c, c]))));
  console.log(line('├', '┼', '┤'));
  rows.forEach((r) => console.log(fmtRow(r)));
  console.log(line('└', '┴', '┘'));
}
if (current) console.log(`★ = current default model (copilot-proxy/${current})`);

if (SYNC && models.length) {
  config.provider ??= {};
  const modelsMap = {};
  for (const m of models) {
    const context = m.contextWindow && Number.isFinite(m.contextWindow) ? m.contextWindow : 128000;
    const output = m.maxOutputTokens && Number.isFinite(m.maxOutputTokens) ? m.maxOutputTokens : 16384;
    const chatOk = m.routes?.chatCompletions?.mode === 'direct';
    const responsesOk = m.routes?.responsesHttp?.mode === 'direct';
    const messagesOk = m.routes?.anthropicMessages?.mode === 'direct';
    const id = String(m.id || '').toLowerCase();
    let pkg = '@opencode/ai/providers/openai-compatible';
    if (!chatOk && responsesOk) pkg = '@opencode/ai/providers/openai-compatible-responses';
    else if (!chatOk && !responsesOk && messagesOk) pkg = '@opencode/ai/providers/anthropic';
    else if (responsesOk && (id.includes('codex') || (/^gpt-[5-9]/.test(id) && !id.startsWith('gpt-5-mini')))) {
      pkg = '@opencode/ai/providers/openai-compatible-responses';
    }
    modelsMap[m.id] = {
      name: `${m.displayName || m.id} (Copilot) · ${fmtCtx(context)}`,
      ...(pkg !== '@opencode/ai/providers/openai-compatible' ? { package: pkg } : {}),
      limit: { context, output },
    };
  }
  config.provider['copilot-proxy'] = {
    npm: '@ai-sdk/openai-compatible',
    name: 'GitHub Copilot (copilot-proxy)',
    options: {
      baseURL: BASE_V1,
      apiKey: 'copilot-proxy-local',
    },
    models: modelsMap,
  };
  if (fs.existsSync(CONFIG_PATH)) fs.copyFileSync(CONFIG_PATH, `${CONFIG_PATH}.bak`);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');
  console.log(`✓ Synced ${models.length} Copilot models to ${CONFIG_PATH}`);
}
