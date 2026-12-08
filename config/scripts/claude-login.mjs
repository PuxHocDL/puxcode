#!/usr/bin/env node
// The Claude "Add account" button: signs in to Claude in the browser, with no command to type.
//
// The app runs this as a provider "command" method: stderr is shown while it waits and stdout is the credential with
// its label. The credential is `claude-config:<dir>`, which Claude Agent turns into that account's CLAUDE_CONFIG_DIR
// (an empty dir is Claude Code's own login), so switching accounts in Settings switches which Claude runs.
//   1. Still logged out of Claude Code: signs in to its own login.
//   2. Otherwise: signs in a new account in ~/.claude-accounts/<name>, named after the account's email.
//      An account already in Settings is refused; Claude Code's own login or an earlier folder is used again.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const say = (message) => process.stderr.write(`${message}\n`);
const ACCOUNTS = path.join(os.homedir(), '.claude-accounts');

function findClaude() {
  if (process.env.OPENCODE_CLAUDE_PATH) return process.env.OPENCODE_CLAUDE_PATH;
  const where = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8', windowsHide: true });
  const found = (where.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  // npm installs a claude.cmd shim on Windows; the package's own claude.exe is what runs without a shell.
  for (const file of found) {
    if (!/\.cmd$/i.test(file)) continue;
    const exe = path.join(path.dirname(file), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return found.find((file) => process.platform !== 'win32' || /\.exe$/i.test(file));
}

function status(claude, dir) {
  const result = spawnSync(claude, ['auth', 'status', '--json'], {
    encoding: 'utf8', windowsHide: true, timeout: 20_000, env: { ...process.env, ...(dir ? { CLAUDE_CONFIG_DIR: dir } : {}) },
  });
  try { return result.status === 0 ? JSON.parse(result.stdout) : undefined; }
  catch { return undefined; }
}

function login(claude, dir) {
  return new Promise((resolve) => {
    const child = spawn(claude, ['auth', 'login', '--claudeai'], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...(dir ? { CLAUDE_CONFIG_DIR: dir } : {}) },
    });
    // Claude prints the sign-in page's address in case the browser did not open; the dialog shows it.
    child.stdout.on('data', (chunk) => process.stderr.write(chunk.toString().replace(/Paste code here if prompted >\s*/g, '')));
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.once('error', () => resolve(1));
    child.once('exit', (code) => resolve(code ?? 1));
  });
}

// The account's folder is named after its email, as the usage bar and model picker show it.
function accountName(email) {
  const base = (email?.split('@')[0] ?? 'claude').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'claude';
  let name = base;
  for (let n = 2; fs.existsSync(path.join(ACCOUNTS, name)); n++) name = `${base}-${n}`;
  return name;
}

// The folders under ~/.claude-accounts still signed in, with their emails, whether Settings lists them or not.
function signedInFolders(claude) {
  if (!fs.existsSync(ACCOUNTS)) return [];
  return fs.readdirSync(ACCOUNTS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => ({ dir: path.join(ACCOUNTS, entry.name), email: status(claude, path.join(ACCOUNTS, entry.name))?.email }))
    .filter((folder) => folder.email);
}

// The Claude credentials in Settings › Providers, read through the desktop app's own service; null when it cannot be
// asked. Each is `claude-config:<dir>` (an empty dir is Claude Code's own login) or the own login connected at setup.
async function settingsCredentials() {
  const root = '__PUXCODE_ROOT__';
  const service = path.join(root, '.deps', 'opencode', 'dist', 'desktop', 'app', 'resources', process.platform === 'win32' ? 'opencode-cli.exe' : 'opencode-cli');
  if (root.startsWith('__') || !fs.existsSync(service)) return null;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = (...args) => spawnSync(service, args, { encoding: 'utf8', env, timeout: 20_000, windowsHide: true });
  const url = run('service', 'status').stdout?.match(/https?:\/\/\S+/)?.[0];
  const password = url && run('service', 'get', 'password').stdout?.trim();
  if (!url || !password) return null;
  const response = await fetch(`${url.replace(/\/+$/, '')}/api/credential`, {
    headers: { Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  return ((await response.json()).data ?? []).filter((c) => c.integrationID === 'claude-agent');
}

// The folder a credential signs in with: '' for Claude Code's own login, undefined when it names none.
export function credentialDir(credential) {
  if (credential.value?.type === 'external' && credential.value.methodID === 'claude-login') return '';
  return credential.value?.type === 'key' ? credential.value.key.match(/^claude-config:(.*)$/s)?.[1] : undefined;
}

/**
 * Where a new sign-in to `email` goes, so one Claude account is in Settings once. Taken when Settings already has it
 * (`added`: the emails there, null when Settings cannot be asked). Claude Code's own login, or a folder signed in
 * earlier but no longer in Settings, is used again rather than signed in twice. Otherwise the new sign-in is kept.
 */
export function placeAccount(email, { mainEmail, added, folders }) {
  if (!email) return { dir: undefined };
  if (added?.includes(email)) return { taken: true };
  if (email === mainEmail) return { dir: '' };
  return { dir: folders.find((folder) => folder.email === email)?.dir };
}

async function main() {
  const claude = findClaude();
  if (!claude) {
    say('Claude Code is not installed. Install it from https://code.claude.com/docs/en/setup, then try again.');
    return 1;
  }

  // A sign-in the dialog cancelled was killed before it could tidy up its folder.
  if (fs.existsSync(ACCOUNTS)) {
    for (const entry of fs.readdirSync(ACCOUNTS)) {
      if (entry.startsWith('.signing-in-')) fs.rmSync(path.join(ACCOUNTS, entry), { recursive: true, force: true });
    }
  }

  const mainStatus = status(claude);
  const main = mainStatus?.loggedIn === true;
  const pending = main ? path.join(ACCOUNTS, `.signing-in-${process.pid}`) : undefined;
  if (pending) fs.mkdirSync(pending, { recursive: true });
  say(main ? 'Sign in to another Claude account in the browser window that opened.' : 'Sign in to Claude in the browser window that opened.');

  const code = await login(claude, pending);
  const account = code === 0 ? status(claude, pending) : undefined;
  if (account?.loggedIn !== true) {
    if (pending) fs.rmSync(pending, { recursive: true, force: true });
    say('The Claude sign-in did not finish. Press the button to try again.');
    return 1;
  }

  // The same Claude account twice would show twice in the usage bar and the model picker.
  let dir = '';
  if (pending) {
    const folders = signedInFolders(claude);
    const credentials = await settingsCredentials().catch(() => null);
    const emailOf = (home) => (home === '' ? mainStatus?.email : folders.find((folder) => folder.dir === home)?.email ?? status(claude, home)?.email);
    const added = credentials && credentials.map(credentialDir).filter((home) => home !== undefined).map(emailOf).filter(Boolean);
    const place = placeAccount(account.email, { mainEmail: mainStatus?.email, added, folders });
    if (place.taken) {
      fs.rmSync(pending, { recursive: true, force: true });
      say(`${account.email} is already in Settings. Sign in to a different Claude account to add it.`);
      return 1;
    }
    if (place.dir === undefined) {
      dir = path.join(ACCOUNTS, accountName(account.email));
      fs.renameSync(pending, dir);
    } else {
      fs.rmSync(pending, { recursive: true, force: true });
      dir = place.dir;
    }
  }
  // The label names whose Claude plan this is in Settings › Providers.
  process.stdout.write(JSON.stringify({ key: `claude-config:${dir}`, label: `Claude · ${account.email ?? 'account'}` }));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
