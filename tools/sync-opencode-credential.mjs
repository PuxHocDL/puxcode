#!/usr/bin/env node
// Keeps OpenCode 2's stored FreeLLMAPI key equal to the FreeLLMAPI that runs now.
//
// OpenCode 2 imports ~/.local/share/opencode/auth.json into its database only once. After that,
// a new FreeLLMAPI key (a reinstall, or a different FreeLLMAPI copy) never reaches it, and every
// request fails with "Invalid API key". This waits for OpenCode's server, and when its active
// "freellmapi" credential differs from auth.json, adds the right key, activates it and removes
// the stale ones. Keys are never printed.
//
//   node sync-opencode-credential.mjs --password-file <file> [--url http://127.0.0.1:4096]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const BASE = (arg('--url') ?? 'http://127.0.0.1:4096').replace(/\/+$/, '');
const password = fs.readFileSync(path.resolve(arg('--password-file')), 'utf8').trim();
const dataHome = process.env.XDG_DATA_HOME?.trim() || path.join(os.homedir(), '.local', 'share');
const AUTH = { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` };

async function api(method, route, body) {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: { ...AUTH, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${route} → HTTP ${response.status}`);
  return text ? JSON.parse(text) : undefined;
}

async function main() {
  const key = JSON.parse(fs.readFileSync(path.join(dataHome, 'opencode', 'auth.json'), 'utf8')).freellmapi?.key;
  if (!key) {
    console.error('    ✗ auth.json has no FreeLLMAPI key; run puxcode to connect OpenCode first.');
    return 1;
  }

  const deadline = Date.now() + 300_000;
  let list;
  while (!list) {
    list = await api('GET', '/api/credential').catch(() => undefined);
    if (list) break;
    if (Date.now() > deadline) {
      console.error('    ✗ OpenCode web did not answer within 5 minutes.');
      return 1;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  const credentials = (list.data ?? list).filter((c) => c.integrationID === 'freellmapi');
  const active = credentials.find((c) => c.active);
  if (active?.value?.key === key) {
    console.log('    OpenCode already uses the current FreeLLMAPI key');
    return 0;
  }

  await api('POST', '/api/credential', { integrationID: 'freellmapi', label: 'FreeLLMAPI (puxcode)', value: { type: 'key', key }, activate: true });
  for (const stale of credentials) await api('DELETE', `/api/credential/${encodeURIComponent(stale.id)}`);
  console.log(`    OpenCode now uses the current FreeLLMAPI key${credentials.length ? ` (replaced ${credentials.length} old)` : ''}`);
  return 0;
}

process.exitCode = await main().catch((error) => {
  console.error(`    ✗ ${error.message}`);
  return 1;
});
