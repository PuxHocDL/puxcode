#!/usr/bin/env node
// Codex (ChatGPT plan) usage for PuxCode's usage bar, read from Codex's own app-server, the protocol the Codex app
// uses: `account/read` (who is signed in, which plan) and `account/rateLimits/read` (the 5-hour and weekly windows).
// Nothing here touches Codex's tokens. Every account is read: the main one (~/.codex) and each extra account puxcode
// signed in under ~/.codex-accounts/<name> (its CODEX_HOME), and each ChatGPT sign-in made in PuxCode's Settings, read
// from ChatGPT's usage endpoint with that sign-in's access token. Prints JSON. Each account's answer is cached for
// 3 minutes in codex-quota-cache.json and dropped when it signs in again, so the usage bar's 30 s poll does not
// start Codex every time.
//
// Output: { installed, pending (PuxCode's service did not answer yet), accounts: [{ account: null | name, signedIn, email?, plan?,
//           windows: [{ label, usedPercent, resetsAt }], resetCredits, error? }] }

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const TTL_MS = 3 * 60_000;
const TIMEOUT_MS = 25_000;
const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const mainHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
const accountsRoot = path.join(os.homedir(), '.codex-accounts');
const cacheFile = path.join(configHome, 'opencode', 'codex-quota-cache.json');

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return undefined; } };
const print = (data) => { console.log(JSON.stringify(data)); process.exit(0); };

const exe = findCodex();
const homes = !exe ? [] : [
  { account: null, home: mainHome },
  ...(fs.existsSync(accountsRoot)
    ? fs.readdirSync(accountsRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => ({ account: e.name, home: path.join(accountsRoot, e.name) }))
    : []),
];
const cache = readJson(cacheFile)?.homes ?? {};

const cli = await Promise.all(
  homes.map(async ({ account, home }) => {
    // A new sign-in rewrites auth.json, so its modification time keys the cache.
    const auth = path.join(home, 'auth.json');
    const identity = fs.existsSync(auth) ? String(fs.statSync(auth).mtimeMs) : 'none';
    const cached = cache[home];
    if (cached?.identity === identity && Date.now() - cached.fetchedAt < TTL_MS) return { account, ...cached.data };
    // An extra account that never signed in has nothing to read yet.
    if (account && identity === 'none') return { account, signedIn: false, windows: [], resetCredits: 0 };
    const data = await readUsage(exe, home).catch((error) => ({ signedIn: false, windows: [], resetCredits: 0, error: String(error?.message ?? error) }));
    if (!data.error) cache[home] = { identity, fetchedAt: Date.now(), data };
    return { account, ...data };
  }),
);
// ChatGPT sign-ins made in PuxCode's Settings (Codex models through OpenAI) count as Codex accounts too.
// Null while PuxCode's service cannot be asked (it starts after the app's first collection): then nobody knows yet
// whether Codex is signed in through PuxCode, so the CLI's "not signed in" is not reported either.
const signedIn = await puxcodeAccounts().catch(() => null);
const emails = new Set(cli.filter((a) => a.signedIn && a.email).map((a) => a.email));
const extra = (signedIn ?? []).filter((a) => !a.email || !emails.has(a.email));
// The main bar is the CLI's own sign-in; while it has none, PuxCode's first account takes its place.
const mainFree = !cli.some((a) => a.account === null && a.signedIn);
const accounts = [
  ...cli.filter((a) => !(a.account === null && !a.signedIn && (extra.length || signedIn === null))),
  ...extra.map((a, index) => ({ ...a, account: mainFree && index === 0 ? null : accountName(a.email, index) })),
];
fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
fs.writeFileSync(cacheFile, JSON.stringify({ homes: cache }));
print({ installed: Boolean(exe) || accounts.length > 0, pending: signedIn === null, accounts });

// PuxCode's ChatGPT sign-ins, read through the desktop app's own service, each with its usage from ChatGPT.
async function puxcodeAccounts() {
  const root = '__PUXCODE_ROOT__';
  const service = path.join(root, '.deps', 'opencode', 'dist', 'desktop', 'app', 'resources', process.platform === 'win32' ? 'opencode-cli.exe' : 'opencode-cli');
  if (root.startsWith('__') || !fs.existsSync(service)) return [];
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
  const credentials = ((await response.json()).data ?? [])
    .filter((c) => c.integrationID === 'openai' && c.value?.type === 'oauth' && c.value.access && c.value.metadata?.accountID);
  return Promise.all(credentials.map(async (credential) => {
    // A refreshed token is a new sign-in to read; otherwise the last answer serves for TTL_MS.
    const key = `puxcode:${credential.id}`;
    const identity = String(credential.value.expires);
    const cached = cache[key];
    if (cached?.identity === identity && Date.now() - cached.fetchedAt < TTL_MS) return cached.data;
    const data = await chatgptUsage(credential.value).catch((error) => ({ signedIn: false, windows: [], resetCredits: 0, error: String(error?.message ?? error) }));
    if (!data.error) cache[key] = { identity, fetchedAt: Date.now(), data };
    return data;
  }));
}

// The usage endpoint Codex reads its own limits from, with the sign-in's access token; nothing here refreshes it.
async function chatgptUsage(credential) {
  const response = await fetch('https://chatgpt.com/backend-api/wham/usage', {
    headers: { Authorization: `Bearer ${credential.access}`, 'chatgpt-account-id': credential.metadata.accountID, 'User-Agent': 'puxcode' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`ChatGPT answered HTTP ${response.status}`);
  const usage = await response.json();
  const windows = [usage.rate_limit?.primary_window, usage.rate_limit?.secondary_window]
    .filter((w) => w && typeof w.used_percent === 'number')
    .map((w) => ({ label: windowLabel(Math.round(w.limit_window_seconds / 60)), usedPercent: w.used_percent, resetsAt: w.reset_at ?? null }));
  return {
    signedIn: true,
    email: usage.email,
    plan: usage.plan_type,
    windows,
    resetCredits: usage.rate_limit_reset_credits?.available_count ?? 0,
  };
}

// A bar's account name, from its email, as the Codex CLI's extra accounts are named after their folders.
function accountName(email, index) {
  return email?.split('@')[0]?.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || `chatgpt-${index + 1}`;
}

async function readUsage(exe, home) {
  const server = startAppServer(exe, home);
  try {
    await server.call('initialize', { clientInfo: { name: 'puxcode', title: 'PuxCode', version: '1.0.0' } });
    server.notify('initialized');
    const account = (await server.call('account/read', { refreshToken: false })).account;
    if (!account) return { signedIn: false, windows: [], resetCredits: 0 };
    const limits = account.type === 'chatgpt' ? await server.call('account/rateLimits/read') : undefined;
    const rate = limits?.rateLimits;
    const windows = [rate?.primary, rate?.secondary]
      .filter((w) => w && typeof w.usedPercent === 'number')
      .map((w) => ({ label: windowLabel(w.windowDurationMins), usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null }));
    return {
      signedIn: true,
      email: account.email,
      plan: account.planType ?? (account.type === 'apiKey' ? 'API key' : account.type),
      windows,
      resetCredits: limits?.rateLimitResetCredits?.availableCount ?? 0,
    };
  } finally {
    server.close();
  }
}

function windowLabel(minutes) {
  if (minutes === 10080) return 'Weekly';
  if (minutes >= 1440) return `${Math.round(minutes / 1440)} days`;
  if (minutes >= 60) return `${Math.round(minutes / 60)} hours`;
  return `${minutes} min`;
}

// JSON-RPC over the app-server's stdio, one message per line.
function startAppServer(exe, home) {
  const child = spawn(`"${exe}" app-server`, { shell: true, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, CODEX_HOME: home } });
  const pending = new Map();
  let buffer = '';
  let next = 1;
  const fail = (error) => { pending.forEach(({ reject }) => reject(error)); pending.clear(); };
  child.on('error', fail);
  child.on('exit', () => fail(new Error('Codex app-server stopped')));
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const waiter = message.id != null ? pending.get(message.id) : undefined;
      if (!waiter) continue;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message ?? 'Codex error'));
      else waiter.resolve(message.result);
    }
  });
  const timer = setTimeout(() => fail(new Error('Codex did not answer in time')), TIMEOUT_MS);
  return {
    call: (method, params) => new Promise((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify(params === undefined ? { id, method } : { id, method, params }) + '\n');
    }),
    notify: (method) => child.stdin.write(JSON.stringify({ method }) + '\n'),
    close: () => {
      clearTimeout(timer);
      child.stdin.end();
      // On Windows the shell wrapper outlives a plain kill, so end the whole tree.
      if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else child.kill();
    },
  };
}

function findCodex() {
  const where = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['codex'], { encoding: 'utf8', windowsHide: true });
  const onPath = (where.stdout ?? '').split(/\r?\n/).map((l) => l.trim()).find((l) => (process.platform === 'win32' ? /\.(exe|cmd)$/i.test(l) : l));
  if (onPath) return onPath;
  const npm = path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'npm', 'codex.cmd');
  return fs.existsSync(npm) ? npm : undefined;
}
