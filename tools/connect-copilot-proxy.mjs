#!/usr/bin/env node
// Connects Jer-y/copilot-proxy (http://127.0.0.1:4399) to OpenCode (PuxCode).
//
//   node tools/connect-copilot-proxy.mjs [--copilot-proxy <dir>] [--port 4399] [--optional] [--auth] [--set-default [model]]
//
// 1. Checks if copilot-proxy has an authenticated GitHub token in %LOCALAPPDATA%\copilot-proxy.
//    - With --auth: runs `bun run ./src/main.ts auth` so the user can sign in with GitHub Device Flow.
//    - With --optional: if not authenticated and server is not running, prints a note and exits 0.
// 2. Queries http://127.0.0.1:4399/diagnostics (or /v1/models) for the live Copilot model catalog.
// 3. Registers the "copilot-proxy" provider and all live models (with native route packages for
//    Chat Completions, Responses API, and Anthropic Messages) in ~/.config/opencode/opencode.json.
// 4. Writes the local placeholder credential into ~/.local/share/opencode/auth.json so OpenCode 2
//    activates the provider automatically without prompting for an API key.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const arg = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COPILOT_DIR = path.resolve(arg('--copilot-proxy') ?? path.join(ROOT, '.deps', 'copilot-proxy'));
const PORT = Number(arg('--port') ?? 4399);
const BASE_ORIGIN = `http://127.0.0.1:${PORT}`;
const BASE_V1 = `${BASE_ORIGIN}/v1`;
const OPTIONAL = has('--optional');
const DO_AUTH = has('--auth');
const SET_DEFAULT = has('--set-default');
const DEFAULT_PREF = arg('--set-default');
const LOCAL_KEY = 'copilot-proxy-local';

const home = os.homedir();
const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(home, '.config');
const dataHome = process.env.XDG_DATA_HOME?.trim() || path.join(home, '.local', 'share');
const CONFIG_PATH = path.join(configHome, 'opencode', 'opencode.json');
const AUTH_PATH = path.join(dataHome, 'opencode', 'auth.json');

const log = (msg) => console.log(`    ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function getCopilotDataDir() {
  if (process.env.COPILOT_PROXY_DATA_DIR?.trim()) {
    return path.resolve(process.env.COPILOT_PROXY_DATA_DIR.trim());
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return path.join(localAppData, 'copilot-proxy');
  }
  const xdgData = process.env.XDG_DATA_HOME?.trim();
  const base = xdgData && path.isAbsolute(xdgData) ? xdgData : path.join(home, '.local', 'share');
  return path.join(base, 'copilot-proxy');
}

export function hasSavedCopilotAuth() {
  const dir = getCopilotDataDir();
  const tokenFile = path.join(dir, 'github_token');
  try {
    if (fs.existsSync(tokenFile) && fs.readFileSync(tokenFile, 'utf8').trim().length > 0) {
      return true;
    }
  } catch {}
  const accountsFile = path.join(dir, 'accounts.json');
  const tokensDir = path.join(dir, 'tokens');
  try {
    if (fs.existsSync(accountsFile) && fs.existsSync(tokensDir)) {
      const files = fs.readdirSync(tokensDir);
      return files.some((f) => {
        try {
          return fs.readFileSync(path.join(tokensDir, f), 'utf8').trim().length > 0;
        } catch {
          return false;
        }
      });
    }
  } catch {}
  return false;
}

function fmtCtx(n) {
  if (!n || !Number.isFinite(n)) return '128K';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M`;
  return `${Math.round(n / 1000)}K`;
}

// Choose the best native OpenCode provider package for each Copilot model based on advertised routes.
function selectOpenCodePackage(model) {
  const routes = model.routes ?? {};
  const id = String(model.id || '').toLowerCase();
  const chatOk = routes.chatCompletions?.mode === 'direct';
  const responsesOk = routes.responsesHttp?.mode === 'direct';
  const messagesOk = routes.anthropicMessages?.mode === 'direct';

  // If the model only supports /v1/responses (e.g., gpt-5-codex, gpt-5.1-codex, etc.)
  if (!chatOk && responsesOk) {
    return '@opencode/ai/providers/openai-compatible-responses';
  }
  // If the model only supports /v1/messages
  if (!chatOk && !responsesOk && messagesOk) {
    return '@opencode/ai/providers/anthropic';
  }
  // GPT-5+ (except gpt-5-mini) and codex models work best on /v1/responses when supported
  if (responsesOk && (id.includes('codex') || (/^gpt-[5-9]/.test(id) && !id.startsWith('gpt-5-mini')))) {
    return '@opencode/ai/providers/openai-compatible-responses';
  }
  return '@opencode/ai/providers/openai-compatible';
}

async function fetchCopilotCatalog(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const diagRes = await fetch(`${BASE_ORIGIN}/diagnostics`, {
        signal: AbortSignal.timeout(4000),
      });
      if (diagRes.ok) {
        const diag = await diagRes.json();
        if (Array.isArray(diag.models) && diag.models.length > 0) {
          return {
            source: 'diagnostics',
            models: diag.models,
            usage: diag.usage?.data,
            readiness: diag.readiness,
          };
        }
      }
    } catch {}

    try {
      const modRes = await fetch(`${BASE_V1}/models`, {
        signal: AbortSignal.timeout(4000),
      });
      if (modRes.ok) {
        const body = await modRes.json();
        if (Array.isArray(body.data) && body.data.length > 0) {
          return {
            source: 'v1/models',
            models: body.data.map((m) => ({
              id: m.id,
              displayName: m.display_name || m.id,
              vendor: m.owned_by || 'GitHub Copilot',
              contextWindow: 128000,
              maxOutputTokens: 16384,
              routes: {},
            })),
          };
        }
      }
    } catch {}

    await sleep(1000);
  }
  return null;
}

// accounts.json exists once `accounts add` has run; without it the proxy serves one legacy account.
function readAccounts() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(getCopilotDataDir(), 'accounts.json'), 'utf8'));
    return Array.isArray(cfg.accounts) && cfg.accounts.length ? cfg : null;
  } catch {
    return null;
  }
}

// With COPILOT_PROXY_EXPOSE_ACCOUNT_MODELS=1 the proxy lists every account's models as `<account>/<model>`.
async function fetchAccountModelIds() {
  const byAccount = {};
  try {
    const res = await fetch(`${BASE_V1}/models`, { signal: AbortSignal.timeout(4000) });
    for (const m of (await res.json()).data ?? []) {
      const i = String(m.id).indexOf('/');
      if (i > 0) (byAccount[m.id.slice(0, i)] ??= new Set()).add(m.id.slice(i + 1));
    }
  } catch {}
  return byAccount;
}

function ensureAuthJson(providerIds) {
  fs.mkdirSync(path.dirname(AUTH_PATH), { recursive: true });
  let auth = {};
  if (fs.existsSync(AUTH_PATH)) {
    try {
      auth = JSON.parse(fs.readFileSync(AUTH_PATH, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      auth = {};
    }
  }
  const missing = providerIds.filter((id) => auth[id]?.key !== LOCAL_KEY);
  if (missing.length) {
    for (const id of missing) auth[id] = { type: 'api', key: LOCAL_KEY };
    fs.writeFileSync(AUTH_PATH, JSON.stringify(auth, null, 2) + '\n');
  }
}

async function main() {
  if (DO_AUTH) {
    log('Running GitHub Copilot authentication (Jer-y/copilot-proxy)...');
    const res = spawnSync('bun', ['run', './src/main.ts', 'auth'], {
      cwd: COPILOT_DIR,
      stdio: 'inherit',
    });
    if (res.status !== 0) {
      console.error(`    ✗ Copilot authentication exited with code ${res.status ?? 1}.`);
      return res.status ?? 1;
    }
  }

  if (!hasSavedCopilotAuth()) {
    // Check if the server is already running anyway
    const running = await fetchCopilotCatalog(1500);
    if (!running) {
      if (OPTIONAL) {
        log('Copilot Proxy: not signed in yet (run `node tools/connect-copilot-proxy.mjs --auth` or `/copilot-models` after signing in).');
        return 0;
      }
      console.error('    ✗ No GitHub Copilot token found. Run with --auth to sign in via GitHub Device Flow.');
      return 1;
    }
  }

  const catalog = await fetchCopilotCatalog(25_000);
  if (!catalog || !catalog.models.length) {
    if (OPTIONAL) {
      log(`Copilot Proxy at ${BASE_ORIGIN} did not return models yet; skipping model sync.`);
      return 0;
    }
    console.error(`    ✗ Could not reach Copilot Proxy at ${BASE_ORIGIN}. Is it running on port ${PORT}?`);
    return 1;
  }

  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  let config = { $schema: 'https://opencode.ai/config.json' };
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, ''));
    } catch (err) {
      console.error(`    ✗ Cannot parse ${CONFIG_PATH}: ${err.message}`);
      return 1;
    }
  }

  // Sort models: preferred coding models first, then by context window
  const PRIORITY = [
    'claude-sonnet-5.5',
    'claude-opus-5.5',
    'claude-fable-5.2',
    'claude-fable-5.1',
    'claude-sonnet-5',
    'claude-opus-4.8-fast',
    'claude-haiku-5.5',
    'gpt-6.2-sol',
    'gpt-6.2-astra',
    'gpt-6.1-sol',
    'gpt-6.1-terra',
    'gpt-6-sol',
    'gpt-5.3-codex',
    'gpt-5.2',
    'gemini-4-hydrogen',
    'gemini-4-argon',
    'kimi-k3',
    'mai-code-2',
    'grok-4.7',
    'claude-sonnet-4.5',
    'claude-opus-4.6',
    'gpt-5',
    'gpt-4.1',
  ];
  const rank = (id) => {
    const idx = PRIORITY.indexOf(id);
    return idx === -1 ? PRIORITY.length : idx;
  };
  const sortedModels = [...catalog.models].sort(
    (a, b) => rank(a.id) - rank(b.id) || (b.contextWindow ?? 0) - (a.contextWindow ?? 0) || a.id.localeCompare(b.id)
  );

  const modelsMap = {};
  for (const m of sortedModels) {
    const context = m.contextWindow && Number.isFinite(m.contextWindow) ? m.contextWindow : 128000;
    const output = m.maxOutputTokens && Number.isFinite(m.maxOutputTokens) ? m.maxOutputTokens : 16384;
    const pkg = selectOpenCodePackage(m);
    modelsMap[m.id] = {
      name: `${m.displayName || m.id} (Copilot) · ${fmtCtx(context)}`,
      ...(pkg !== '@opencode/ai/providers/openai-compatible' ? { package: pkg } : {}),
      limit: {
        context,
        output,
      },
    };
  }

  config.provider ??= {};
  const providerIds = [];

  // One provider pair per Copilot account: chat models, plus Claude models over the native Anthropic Messages
  // route (/v1/messages): real tool use, thinking and prompt caching, which cuts token cost on long sessions.
  // `headers` pins the account; the default account needs none.
  const setProviders = ({ chatId, claudeId, label, tag, models, headers }) => {
    const options = { baseURL: BASE_V1, apiKey: LOCAL_KEY, ...(headers ? { headers } : {}) };
    const named = tag ? Object.fromEntries(Object.entries(models).map(([id, m]) => [id, { ...m, name: m.name.replace('(Copilot)', `(Copilot ${tag})`) }])) : models;
    config.provider[chatId] = { npm: '@ai-sdk/openai-compatible', name: label, options, models: named };
    providerIds.push(chatId);
    const claude = Object.fromEntries(Object.entries(named).filter(([id]) => id.startsWith('claude-')).map(([id, m]) => {
      const { package: _pkg, ...rest } = m;
      return [id, { ...rest, name: rest.name.replace(/\(Copilot[^)]*\)/, tag ? `(Claude ${tag})` : '(Claude)') }];
    }));
    if (Object.keys(claude).length) {
      config.provider[claudeId] = { npm: '@ai-sdk/anthropic', name: label.replace('GitHub Copilot', 'Claude'), options, models: claude };
      providerIds.push(claudeId);
    } else {
      delete config.provider[claudeId];
    }
  };

  const accounts = readAccounts();
  const multi = accounts && accounts.accounts.length > 1;
  setProviders({
    chatId: 'copilot-proxy',
    claudeId: 'copilot-claude',
    label: multi ? `GitHub Copilot · ${accounts.defaultAccount}` : 'GitHub Copilot (copilot-proxy)',
    models: modelsMap,
  });

  // Other accounts get their own `copilot-acct-<id>` providers; ones removed from accounts.json are dropped.
  const extra = multi ? accounts.accounts.filter((a) => a.id !== accounts.defaultAccount) : [];
  const keep = new Set(extra.flatMap((a) => [`copilot-acct-${a.id}`, `copilot-acct-${a.id}-claude`]));
  for (const id of Object.keys(config.provider)) {
    if (id.startsWith('copilot-acct-') && !keep.has(id)) delete config.provider[id];
  }
  if (extra.length) {
    const ids = await fetchAccountModelIds();
    for (const a of extra) {
      const only = ids[a.id];
      if (!only) log(`Account ${a.id}: no per-account model list (start the proxy with COPILOT_PROXY_EXPOSE_ACCOUNT_MODELS=1); using the default account's models.`);
      setProviders({
        chatId: `copilot-acct-${a.id}`,
        claudeId: `copilot-acct-${a.id}-claude`,
        label: `GitHub Copilot · ${a.id}`,
        tag: a.id,
        models: only ? Object.fromEntries(Object.entries(modelsMap).filter(([id]) => only.has(id))) : modelsMap,
        headers: { 'x-copilot-account': a.id },
      });
    }
  }

  let pickedDefault = null;
  if (SET_DEFAULT || !config.model || config.model === 'freellmapi/auto') {
    if (DEFAULT_PREF && !DEFAULT_PREF.startsWith('--') && modelsMap[DEFAULT_PREF]) {
      pickedDefault = `copilot-proxy/${DEFAULT_PREF}`;
    } else {
      const best = PRIORITY.find((id) => modelsMap[id]) ?? sortedModels[0]?.id;
      if (best) pickedDefault = `copilot-proxy/${best}`;
    }
    if (pickedDefault) {
      config.model = pickedDefault;
    }
  }

  if (fs.existsSync(CONFIG_PATH)) {
    fs.copyFileSync(CONFIG_PATH, `${CONFIG_PATH}.bak`);
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');
  ensureAuthJson(providerIds);

  const plan = catalog.usage?.copilot_plan ? ` (plan: ${catalog.usage.copilot_plan})` : '';
  const acct = multi ? ` · ${accounts.accounts.length} accounts (${accounts.accounts.map((a) => a.id).join(', ')})` : '';
  log(`Copilot Proxy connected @ ${BASE_V1}${plan}${acct} · ${sortedModels.length} models synced into opencode.json`);
  if (pickedDefault) {
    log(`Default model set to ${pickedDefault}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main().catch((err) => {
    console.error(`    ✗ ${err.message}`);
    return 1;
  });
}
