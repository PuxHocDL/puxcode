#!/usr/bin/env node
// Extra accounts for any API-key provider, one picker entry each.
//
//   node connect-accounts.mjs [--optional]
//
// Reads ~/.config/opencode/puxcode-accounts.json (it holds API keys, so it lives outside the repo):
//   { "accounts": [
//       { "provider": "openai", "name": "work", "apiKey": "sk-..." },
//       { "provider": "openrouter", "name": "alt", "apiKey": "sk-or-...", "models": ["openai/gpt-4o-mini"] }
//   ] }
// `provider` is a models.dev provider id. Each account becomes the provider `<provider>-<name>` in opencode.json
// with that provider's models and its own key. `models` limits the list, `baseURL` overrides the endpoint.
// Providers it created and that are no longer listed are removed again.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OPTIONAL = process.argv.includes('--optional');
const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const DIR = path.join(configHome, 'opencode');
const ACCOUNTS = path.join(DIR, 'puxcode-accounts.json');
const STATE = path.join(DIR, 'puxcode-accounts.state.json');
const CONFIG = path.join(DIR, 'opencode.json');

const log = (msg) => console.log(`    ${msg}`);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

function validate(accounts) {
  const seen = new Set();
  return accounts.flatMap((a, i) => {
    const where = `account #${i + 1}`;
    if (typeof a?.provider !== 'string' || !a.provider) return [`${where}: "provider" is required`];
    if (!/^[a-z0-9_-]{1,32}$/.test(a.name ?? '')) return [`${where}: "name" must be 1-32 chars of a-z, 0-9, _ or -`];
    if (typeof a.apiKey !== 'string' || !a.apiKey.trim()) return [`${where} (${a.provider}-${a.name}): "apiKey" is required`];
    if (a.models !== undefined && !Array.isArray(a.models)) return [`${where} (${a.provider}-${a.name}): "models" must be a list`];
    const id = `${a.provider}-${a.name}`;
    if (seen.has(id)) return [`${where}: duplicate account ${id}`];
    seen.add(id);
    return [];
  });
}

function buildProvider(account, base) {
  const wanted = account.models ? new Set(account.models) : undefined;
  const models = Object.fromEntries(
    Object.values(base.models)
      .filter((m) => !wanted || wanted.has(m.id))
      .map((m) => [m.id, { name: m.name, limit: { context: m.limit?.context ?? 128000, output: m.limit?.output ?? 16384 } }]),
  );
  const baseURL = account.baseURL ?? base.api;
  return {
    npm: base.npm,
    name: `${base.name} · ${account.name}`,
    options: { apiKey: account.apiKey, ...(baseURL ? { baseURL } : {}) },
    models,
  };
}

async function main() {
  const accounts = fs.existsSync(ACCOUNTS) ? readJson(ACCOUNTS).accounts ?? [] : [];
  const previous = fs.existsSync(STATE) ? readJson(STATE).providers ?? [] : [];
  if (!accounts.length && !previous.length) {
    log('Extra accounts: none (add some to ~/.config/opencode/puxcode-accounts.json).');
    return 0;
  }

  const problems = validate(accounts);
  if (problems.length) {
    problems.forEach((p) => console.error(`    ✗ ${p}`));
    return 1;
  }

  let catalog;
  if (accounts.length) {
    try {
      const res = await fetch('https://models.dev/api.json', { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      catalog = await res.json();
    } catch (err) {
      console.error(`    ${OPTIONAL ? '!' : '✗'} Could not load the model catalog (models.dev): ${err.message}`);
      return OPTIONAL ? 0 : 1;
    }
    const unknown = accounts.filter((a) => !catalog[a.provider]);
    if (unknown.length) {
      unknown.forEach((a) => console.error(`    ✗ ${a.provider}-${a.name}: "${a.provider}" is not a models.dev provider id`));
      return 1;
    }
  }

  let config = { $schema: 'https://opencode.ai/config.json' };
  if (fs.existsSync(CONFIG)) {
    try {
      config = readJson(CONFIG);
    } catch (err) {
      console.error(`    ✗ Cannot parse ${CONFIG}: ${err.message}`);
      return 1;
    }
  }
  config.provider ??= {};

  const ids = accounts.map((a) => `${a.provider}-${a.name}`);
  previous.filter((id) => !ids.includes(id)).forEach((id) => delete config.provider[id]);
  accounts.forEach((a, i) => (config.provider[ids[i]] = buildProvider(a, catalog[a.provider])));

  if (fs.existsSync(CONFIG)) fs.copyFileSync(CONFIG, `${CONFIG}.bak`);
  fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2) + '\n');
  fs.writeFileSync(STATE, JSON.stringify({ providers: ids }, null, 2) + '\n');
  log(`Extra accounts: ${ids.length ? ids.join(', ') : 'none left'}${previous.length ? ` (removed ${previous.filter((id) => !ids.includes(id)).length})` : ''}`);
  return 0;
}

process.exitCode = await main().catch((err) => {
  console.error(`    ✗ ${err.message}`);
  return 1;
});
