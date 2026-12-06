#!/usr/bin/env node
// The Claude "Add account" button: signs in to Claude in the browser, with no command to type.
//
// The app runs this as a provider "command" method: stderr is shown while it waits and stdout is the credential with
// its label. The credential is `claude-config:<dir>`, which Claude Agent turns into that account's CLAUDE_CONFIG_DIR
// (an empty dir is Claude Code's own login), so switching accounts in Settings switches which Claude runs.
//   1. Still logged out of Claude Code: signs in to its own login.
//   2. Otherwise: signs in a new account in ~/.claude-accounts/<name>, named after the account's email.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

// Emails of the accounts already added under ~/.claude-accounts.
function knownEmails(claude) {
  if (!fs.existsSync(ACCOUNTS)) return [];
  return fs.readdirSync(ACCOUNTS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => status(claude, path.join(ACCOUNTS, entry.name))?.email);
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
  const existing = [mainStatus?.email, ...knownEmails(claude)].filter(Boolean);
  if (pending && account.email && existing.includes(account.email)) {
    fs.rmSync(pending, { recursive: true, force: true });
    say(`${account.email} is already signed in. Sign in to a different Claude account to add it.`);
    return 1;
  }

  const dir = pending ? path.join(ACCOUNTS, accountName(account.email)) : '';
  if (pending) fs.renameSync(pending, dir);
  // The label names whose Claude plan this is in Settings › Providers.
  process.stdout.write(JSON.stringify({ key: `claude-config:${dir}`, label: `Claude · ${account.email ?? 'account'}` }));
  return 0;
}

process.exitCode = await main();
