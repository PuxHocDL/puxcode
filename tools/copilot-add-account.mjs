#!/usr/bin/env node
// The "Add GitHub Copilot account" button: signs in one more GitHub Copilot account, with no commands to type.
//
//   node copilot-add-account.mjs [--name <account id>] [--type individual|business|enterprise]
//
// The app runs this as a provider "command" method: what goes to stderr is shown while it waits (the GitHub
// code), and what goes to stdout is stored as the credential, so stdout carries only the local key.
//   1. GitHub device flow: opens github.com/login/device and shows the code.
//   2. Names the account after the GitHub login and reads its plan (individual / business / enterprise).
//   3. Stops Copilot Proxy (it cannot change accounts while it runs), adds the account, starts it again.
//   4. Refreshes opencode.json so every account is a provider in the model picker.
// The first account added keeps the existing login as account "main", or the proxy would forget it.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COPILOT_DIR = path.join(ROOT, '.deps', 'copilot-proxy');
const PORT = 4399;
const LOCAL_KEY = 'copilot-proxy-local';
const TYPES = ['individual', 'business', 'enterprise'];

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const say = (msg) => process.stderr.write(`${msg}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dataDir = process.env.COPILOT_PROXY_DATA_DIR?.trim()
  || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'copilot-proxy');
const accountsFile = path.join(dataDir, 'accounts.json');
const legacyTokenFile = path.join(dataDir, 'github_token');

const clientId = (() => {
  try {
    return fs.readFileSync(path.join(COPILOT_DIR, 'src', 'lib', 'api-config.ts'), 'utf8').match(/GITHUB_CLIENT_ID = '([^']+)'/)?.[1];
  } catch {}
})() ?? 'Iv1.b507a08c87ecfe98';

async function github(url, { body, token, copilot } = {}) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      accept: 'application/json',
      'user-agent': 'puxcode',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `token ${token}` } : {}),
      // The Copilot endpoints only answer clients that look like the editor plugin.
      ...(copilot ? { 'editor-version': 'vscode/1.99.0', 'editor-plugin-version': 'copilot-chat/0.26.7', 'user-agent': 'GitHubCopilotChat/0.26.7', 'x-github-api-version': '2025-04-01' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status} for ${new URL(url).pathname}`);
  return response.json();
}

async function deviceFlow() {
  const device = await github('https://github.com/login/device/code', { body: { client_id: clientId, scope: 'read:user' } });
  say(`Open ${device.verification_uri} and enter the code ${device.user_code}`);
  say('(the page opens in your browser; this window waits until you approve)');
  spawn('cmd', ['/c', 'start', '', device.verification_uri], { stdio: 'ignore', windowsHide: true }).unref();

  let wait = ((device.interval ?? 5) + 1) * 1000;
  const deadline = Date.now() + device.expires_in * 1000;
  while (Date.now() < deadline) {
    await sleep(wait);
    const reply = await github('https://github.com/login/oauth/access_token', {
      body: { client_id: clientId, device_code: device.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' },
    });
    if (reply.access_token) return reply.access_token;
    if (reply.error === 'slow_down') wait += 5000;
    else if (reply.error !== 'authorization_pending') throw new Error(`GitHub sign-in failed: ${reply.error_description ?? reply.error}`);
  }
  throw new Error('The GitHub code expired before it was approved. Press the button again.');
}

async function describe(token) {
  const login = (await github('https://api.github.com/user', { token })).login;
  const plan = await github('https://api.github.com/copilot_internal/user', { token, copilot: true }).then((u) => u.copilot_plan, () => undefined);
  return { login, plan: TYPES.includes(plan) ? plan : undefined };
}

const accountId = (text) => text.toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32);

const proxy = (cliArgs, input) => {
  const run = spawnSync('bun', ['run', './src/main.ts', ...cliArgs], { cwd: COPILOT_DIR, input, encoding: 'utf8', shell: true });
  if (run.status !== 0) throw new Error(`copilot-proxy ${cliArgs.slice(0, 2).join(' ')} failed: ${(run.stderr || run.stdout || 'no output').trim().split('\n').slice(-4).join(' | ')}`);
};

function stopProxy() {
  spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }`]);
}

async function startProxy() {
  const log = fs.openSync(path.join(ROOT, '.deps', 'copilot-proxy.log'), 'a');
  spawn('bun', ['run', './src/main.ts', 'start', '--preset', 'personal'], {
    cwd: COPILOT_DIR, detached: true, shell: true, windowsHide: true, stdio: ['ignore', log, log],
    // Lists each account's models as <account>/<model>, so every account gets its own provider.
    env: { ...process.env, COPILOT_PROXY_EXPOSE_ACCOUNT_MODELS: '1' },
  }).unref();
  for (let i = 0; i < 45; i++) {
    if (await fetch(`http://127.0.0.1:${PORT}/v1/models`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)) return;
    await sleep(1000);
  }
  throw new Error('Copilot Proxy did not come back within 45 seconds. Run .\\puxcode to start it.');
}

async function main() {
  say('Signing in to GitHub...');
  const token = await deviceFlow();
  const { login, plan } = await describe(token);
  const id = accountId(arg('--name') ?? login);
  const type = arg('--type') ?? plan ?? 'individual';
  if (!TYPES.includes(type)) throw new Error(`--type must be one of ${TYPES.join(', ')}`);
  say(`Signed in as ${login} (${plan ?? 'plan unknown, assuming individual'}). Adding Copilot account "${id}"...`);

  const known = fs.existsSync(accountsFile) && JSON.parse(fs.readFileSync(accountsFile, 'utf8')).accounts?.some((a) => a.id === id);
  const legacy = !fs.existsSync(accountsFile) && fs.existsSync(legacyTokenFile) ? fs.readFileSync(legacyTokenFile, 'utf8') : undefined;
  const legacyPlan = legacy && legacy.trim() !== token ? await describe(legacy.trim()).then((d) => d.plan, () => undefined) : undefined;

  stopProxy();
  try {
    if (legacy && legacy.trim() !== token) {
      say('Keeping your current Copilot login as account "main".');
      proxy(['accounts', 'add', 'main', '--account-type', legacyPlan ?? 'individual', '--token-stdin', '--yes'], legacy);
    }
    proxy(known ? ['accounts', 'auth', id, '--token-stdin', '--yes'] : ['accounts', 'add', id, '--account-type', type, '--token-stdin', '--yes'], token);
  } finally {
    await startProxy();
  }

  const sync = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'connect-copilot-proxy.mjs'), '--optional'], { encoding: 'utf8' });
  if (sync.status !== 0) throw new Error(`Account added, but the model list could not refresh: ${(sync.stderr || sync.stdout).trim()}`);
  say(`Done. Account "${id}" now has its own provider in the model picker (restart PuxCode if it is not listed yet).`);
  process.stdout.write(`${LOCAL_KEY}\n`);
}

await main().catch((err) => {
  say(err.message);
  process.exitCode = 1;
});
