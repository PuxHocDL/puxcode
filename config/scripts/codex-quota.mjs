#!/usr/bin/env node
// Codex (ChatGPT plan) usage for PuxCode's usage bar, read from Codex's own app-server, the protocol the Codex app
// uses: `account/read` (who is signed in, which plan) and `account/rateLimits/read` (the 5-hour and weekly windows).
// Nothing here touches Codex's tokens. Prints JSON. Answers are cached for 3 minutes in codex-quota-cache.json and
// dropped when Codex signs in to another account, so the usage bar's 30 s poll does not start Codex every time.
//
// Output: { installed, signedIn, email?, plan?, windows: [{ label, usedPercent, resetsAt }], resetCredits, error? }

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const TTL_MS = 3 * 60_000;
const TIMEOUT_MS = 25_000;
const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
const cacheFile = path.join(configHome, 'opencode', 'codex-quota-cache.json');
const authFile = path.join(codexHome, 'auth.json');

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return undefined; } };
const print = (data) => { console.log(JSON.stringify(data)); process.exit(0); };

const exe = findCodex();
if (!exe) print({ installed: false, signedIn: false, windows: [], resetCredits: 0 });

// A new sign-in rewrites auth.json, so its modification time keys the cache.
const identity = fs.existsSync(authFile) ? String(fs.statSync(authFile).mtimeMs) : 'none';
const cached = readJson(cacheFile);
if (cached?.identity === identity && Date.now() - cached.fetchedAt < TTL_MS) print(cached.data);

let data;
try {
  data = await readUsage(exe);
} catch (error) {
  print({ installed: true, signedIn: false, windows: [], resetCredits: 0, error: String(error?.message ?? error) });
}
fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
fs.writeFileSync(cacheFile, JSON.stringify({ identity, fetchedAt: Date.now(), data }));
print(data);

async function readUsage(exe) {
  const server = startAppServer(exe);
  try {
    await server.call('initialize', { clientInfo: { name: 'puxcode', title: 'PuxCode', version: '1.0.0' } });
    server.notify('initialized');
    const account = (await server.call('account/read', { refreshToken: false })).account;
    if (!account) return { installed: true, signedIn: false, windows: [], resetCredits: 0 };
    const limits = account.type === 'chatgpt' ? await server.call('account/rateLimits/read') : undefined;
    const rate = limits?.rateLimits;
    const windows = [rate?.primary, rate?.secondary]
      .filter((w) => w && typeof w.usedPercent === 'number')
      .map((w) => ({ label: windowLabel(w.windowDurationMins), usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null }));
    return {
      installed: true,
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
function startAppServer(exe) {
  const child = spawn(`"${exe}" app-server`, { shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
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
