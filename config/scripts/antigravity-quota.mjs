#!/usr/bin/env node
// Per-account Antigravity quota for the usage bar, read through the installed opencode-antigravity-auth plugin
// (its own refresh + quota code), so nothing here knows Google's endpoints. Prints JSON; no tokens in the output.
// Answers are cached for 5 minutes in antigravity-quota-cache.json, so the usage bar's 30 s poll stays cheap.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TTL_MS = 5 * 60_000;
const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const cacheHome = process.env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), '.cache');
const accountsFile = path.join(configHome, 'opencode', 'antigravity-accounts.json');
const cacheFile = path.join(configHome, 'opencode', 'antigravity-quota-cache.json');

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return undefined; } };
const fail = (message) => { console.log(JSON.stringify({ error: message, accounts: [] })); process.exit(0); };

const pool = readJson(accountsFile);
if (!pool?.accounts?.length) fail('No Antigravity accounts signed in');
const identity = pool.accounts.map((a) => `${a.email}:${a.enabled !== false}`).join('|');

const cached = readJson(cacheFile);
if (cached && cached.identity === identity && cached.activeIndex === (pool.activeIndex ?? 0) && Date.now() - cached.fetchedAt < TTL_MS) {
  console.log(JSON.stringify(cached.data));
  process.exit(0);
}

const npmDir = path.join(cacheHome, 'opencode', 'npm');
const found = fs.existsSync(npmDir)
  ? fs.readdirSync(npmDir).filter((d) => d.startsWith('opencode-antigravity-auth@')).flatMap((d) =>
      fs.readdirSync(path.join(npmDir, d)).map((v) => path.join(npmDir, d, v, 'node_modules', 'opencode-antigravity-auth', 'dist', 'src', 'plugin', 'quota.js')))
      .filter((f) => fs.existsSync(f))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
  : undefined;
if (!found) fail('The Antigravity plugin is not installed yet (start PuxCode once)');

let results;
try {
  const { checkAccountsQuota } = await import(pathToFileURL(found).href);
  // The client only keys the plugin's token-refresh bookkeeping.
  results = await checkAccountsQuota(pool.accounts, {}, 'google', { includeDisabled: true });
} catch (err) {
  fail(`Quota check failed: ${err.message}`);
}

const data = {
  accounts: results.map((r) => ({
    index: r.index,
    email: r.email,
    active: r.index === (pool.activeIndex ?? 0),
    status: r.status,
    error: r.error,
    groups: Object.fromEntries(Object.entries(r.quota?.groups ?? {}).map(([name, g]) => [name, { remaining: g.remainingFraction, resetTime: g.resetTime }])),
  })),
};
fs.writeFileSync(cacheFile, JSON.stringify({ identity, activeIndex: pool.activeIndex ?? 0, fetchedAt: Date.now(), data }));
console.log(JSON.stringify(data));
