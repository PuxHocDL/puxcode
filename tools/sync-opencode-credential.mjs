#!/usr/bin/env node
// Keeps OpenCode 2's stored FreeLLMAPI key equal to the FreeLLMAPI that runs now.
//
// OpenCode 2 imports ~/.local/share/opencode/auth.json into its database only once. After that,
// a new FreeLLMAPI key (a reinstall, or a different FreeLLMAPI copy) never reaches it, and every
// request fails with "Invalid API key". This waits for OpenCode's server, and when its active
// "freellmapi" credential differs from auth.json, adds the right key, activates it and removes
// the stale ones. Keys and passwords are never printed.
//
//   node sync-opencode-credential.mjs --cli <opencode-cli.exe>          the PuxCode desktop app's service
//   node sync-opencode-credential.mjs --password-file <file> [--url u] [--reload]  OpenCode web (puxcode -Web)

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCodexAccounts, syncCodexCredentials } from './connect-codex.mjs';
import { claudeLoggedIn, syncClaudeHarness } from './connect-chat-harnesses.mjs';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const CLI = arg('--cli') && path.resolve(arg('--cli'));
const dataHome = process.env.XDG_DATA_HOME?.trim() || path.join(os.homedir(), '.local', 'share');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The desktop app's background service: its URL and password come from the bundled CLI, once it runs.
function serviceFromCli() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = (...command) => spawnSync(CLI, command, { encoding: 'utf8', env, timeout: 30_000, windowsHide: true });
  const status = run('service', 'status');
  const url = status.status === 0 && status.stdout.trim().match(/https?:\/\/\S+/)?.[0];
  if (!url) return undefined;
  const password = run('service', 'get', 'password');
  return password.status === 0 && password.stdout.trim() ? { url, password: password.stdout.trim() } : undefined;
}

function serviceFromFile() {
  return {
    url: arg('--url') ?? 'http://127.0.0.1:4096',
    password: fs.readFileSync(path.resolve(arg('--password-file')), 'utf8').trim(),
  };
}

async function syncProviderKey(service, list, integrationID, label, key) {
  if (!key) return;
  const credentials = (list.data ?? list).filter((c) => c.integrationID === integrationID);
  const active = credentials.find((c) => c.active);
  if (active?.value?.key === key) {
    console.log(`    OpenCode already uses the current ${label} key`);
    return;
  }

  await service.api('POST', '/api/credential', {
    integrationID,
    label: `${label} (puxcode)`,
    value: { type: 'key', key },
    activate: true,
  });
  for (const stale of credentials) {
    await service.api('DELETE', `/api/credential/${encodeURIComponent(stale.id)}`);
  }
  console.log(`    OpenCode now uses the current ${label} key${credentials.length ? ` (replaced ${credentials.length} old)` : ''}`);
}

async function main() {
  const authFile = path.join(dataHome, 'opencode', 'auth.json');
  const authJson = fs.existsSync(authFile) ? JSON.parse(fs.readFileSync(authFile, 'utf8')) : {};
  const key = authJson.freellmapi?.key;
  const copilotKey = authJson['copilot-proxy']?.key;
  const codexAccounts = readCodexAccounts();
  const claudeReady = claudeLoggedIn();
  if (!key && !copilotKey && !codexAccounts.length && !claudeReady) {
    console.error('    ✗ auth.json has no FreeLLMAPI or Copilot Proxy key; run puxcode to connect OpenCode first.');
    return 1;
  }

  const deadline = Date.now() + 300_000;
  let service;
  let list;
  while (!list) {
    service = CLI ? serviceFromCli() : serviceFromFile();
    if (service) {
      const auth = `Basic ${Buffer.from(`opencode:${service.password}`).toString('base64')}`;
      service.api = async (method, route, body, timeout = 10_000) => {
        const response = await fetch(`${service.url.replace(/\/+$/, '')}${route}`, {
          method,
          headers: { Authorization: auth, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(timeout),
        });
        const text = await response.text();
        if (!response.ok) throw new Error(`${method} ${route} → HTTP ${response.status}`);
        return text ? JSON.parse(text) : undefined;
      };
      list = await service.api('GET', '/api/credential').catch(() => undefined);
    }
    if (list) break;
    if (Date.now() > deadline) {
      console.error('    ✗ OpenCode did not answer within 5 minutes.');
      return 1;
    }
    await sleep(2000);
  }

  await syncProviderKey(service, list, 'freellmapi', 'FreeLLMAPI', key);
  await syncProviderKey(service, list, 'copilot-proxy', 'GitHub Copilot Proxy', copilotKey);
  await syncCodexCredentials(service, list, codexAccounts);
  await syncClaudeHarness(service, list, claudeReady);
  if (args.includes('--reload')) {
    await service.api('POST', '/api/location/reload', undefined, 60_000);
    console.log('    OpenCode configuration reloaded');
  }
  return 0;
}

process.exitCode = await main().catch((error) => {
  console.error(`    ✗ ${error.message}`);
  return 1;
});
