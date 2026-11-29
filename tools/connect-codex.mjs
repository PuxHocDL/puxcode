#!/usr/bin/env node
// Reuses local Codex ChatGPT logins and its model cache in OpenCode's native OpenAI provider.
// Credentials go only to OpenCode's local credential API, never into opencode.json or logs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const mainHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
const extrasRoot = path.join(os.homedir(), '.codex-accounts');
const clientID = 'app_EMoamEEZ73f0CkXaXp7hrann';

export function readCodexAccounts(home = mainHome, extras = extrasRoot) {
  const homes = [{ name: 'main', home }, ...(fs.existsSync(extras)
    ? fs.readdirSync(extras, { withFileTypes: true }).filter((e) => e.isDirectory())
      .map((e) => ({ name: e.name, home: path.join(extras, e.name) })) : [])];
  return homes.flatMap(({ name, home }) => {
    const authFile = path.join(home, 'auth.json');
    if (!fs.existsSync(authFile)) return [];
    try {
      const auth = JSON.parse(fs.readFileSync(authFile, 'utf8').replace(/^\uFEFF/, ''));
      const tokens = auth.tokens;
      if (!tokens?.access_token || !tokens.refresh_token || !tokens.account_id) return [];
      const provenance = tokens.oauth_provenance;
      if (provenance && (provenance.client_id !== clientID || provenance.issuer !== 'https://auth.openai.com')) {
        console.warn(`    Codex ${name}: this login uses another OAuth client; connect ChatGPT in PuxCode instead.`);
        return [];
      }
      const claims = JSON.parse(Buffer.from(tokens.access_token.split('.')[1], 'base64url').toString());
      if (!Number.isFinite(claims.exp) || claims.exp <= 0) return [];
      let models = [];
      const cache = path.join(home, 'models_cache.json');
      if (fs.existsSync(cache)) {
        try { models = JSON.parse(fs.readFileSync(cache, 'utf8')).models ?? []; }
        catch { console.warn(`    Codex ${name}: could not read the model cache; keeping OpenCode's catalog.`); }
      }
      return [{
        id: `cred_puxcode_codex_${createHash('sha256').update(`${path.resolve(home)}\0${tokens.account_id}`).digest('hex').slice(0, 24)}`,
        label: `Codex · ${name} (puxcode)`,
        value: { type: 'oauth', methodID: 'chatgpt-browser', access: tokens.access_token,
          refresh: tokens.refresh_token, expires: claims.exp * 1000, metadata: { accountID: tokens.account_id } },
        models: Array.isArray(models) ? models : [],
      }];
    } catch {
      console.warn(`    Codex ${name}: could not read the ChatGPT login; sign in with Codex again.`);
      return [];
    }
  });
}

export function mergeCodexModels(config, accounts) {
  const models = accounts.flatMap((a) => a.models).filter((m) =>
    m.visibility === 'list' && m.supported_in_api === true && typeof m.slug === 'string' &&
    Number.isInteger(m.context_window) && m.context_window > 0);
  if (!models.length) return 0;
  config.providers ??= {};
  config.providers.openai ??= {};
  config.providers.openai.models ??= {};
  for (const m of models) {
    // Existing model overrides belong to the user. New Codex releases are added on the next launch.
    const model = config.providers.openai.models[m.slug] ??= {
      name: m.display_name || m.slug,
      package: '@opencode/ai/providers/openai',
      limit: { context: m.context_window },
      capabilities: { tools: true, input: (m.input_modalities ?? ['text']).filter((v) => ['text', 'image'].includes(v)),
        output: ['text'], reasoning: { supported: true } },
      variants: (m.supported_reasoning_levels ?? []).map(({ effort }) => ({ id: effort, settings: { reasoningEffort: effort } })),
    };
    // The picker otherwise collapses these into the newest release of a shared GPT family.
    model.family ??= m.slug;
  }
  return new Set(models.map((m) => m.slug)).size;
}

export async function syncCodexCredentials(service, list, accounts = readCodexAccounts()) {
  const credentials = (list.data ?? list).filter((c) => c.integrationID === 'openai');
  let active = credentials.some((c) => c.active);
  for (const account of accounts) {
    // Import once: OpenCode may already have rotated this refresh token. Never replace it with the CLI's copy.
    if (credentials.some((c) => c.id === account.id)) continue;
    await service.api('POST', '/api/credential', {
      id: account.id, integrationID: 'openai', label: account.label, value: account.value, activate: !active,
    });
    active = true;
    console.log(`    OpenCode connected ${account.label}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
    const file = path.join(configHome, 'opencode', 'opencode.json');
    const accounts = readCodexAccounts();
    if (accounts.length) {
      const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : {};
      const before = JSON.stringify(config);
      const count = mergeCodexModels(config, accounts);
      if (JSON.stringify(config) !== before) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
        fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
      }
      console.log(`    Codex: ${accounts.length} ChatGPT account(s), ${count} models available for the picker`);
    } else console.log('    Codex: no local ChatGPT login; use the Harness pill to sign in.');
  } catch {
    console.error('    Codex model sync failed; check opencode.json and the local Codex login.');
    process.exitCode = 1;
  }
}
