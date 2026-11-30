import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function readClaudeQuota(directory, executable, query) {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), 12_000);
  const stop = Promise.withResolvers();
  async function* noPrompt() { await stop.promise; }
  let session;
  let signedIn = null;
  try {
    session = query({ prompt: noPrompt(), options: {
      pathToClaudeCodeExecutable: executable, abortController, persistSession: false,
      settingSources: [], settings: { disableAllHooks: true }, strictMcpConfig: true, tools: [],
      env: { ...process.env, CLAUDE_CONFIG_DIR: directory, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_SIMPLE: undefined },
    } });
    const { account } = await session.initializationResult();
    if (account.subscriptionType || account.email || account.apiKeySource || (account.tokenSource && account.tokenSource !== 'none')) signedIn = true;
    else if (account.tokenSource === 'none') return { signedIn: false };
    // The installed SDK exposes the data behind /usage, but the method is experimental.
    const usage = await session.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true });
    if (!usage) return { signedIn };
    return {
      signedIn: usage.subscription_type || usage.rate_limits_available ? true : signedIn,
      plan: usage.subscription_type ?? account.subscriptionType,
      limits: usage.rate_limits ?? undefined,
    };
  } catch {
    return { signedIn };
  } finally {
    clearTimeout(timer);
    stop.resolve();
    session?.close();
  }
}

// Claude Code installed only as a VS Code-family extension (VS Code, Cursor, Antigravity, ...)
// ships its own binary and never puts it on PATH.
export function findExtensionClaude(home, windows) {
  const binary = windows ? 'claude.exe' : 'claude';
  const found = [];
  const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
  for (const ide of list(home).filter((name) => name.startsWith('.'))) {
    const extensions = path.join(home, ide, 'extensions');
    for (const ext of list(extensions).filter((name) => name.startsWith('anthropic.claude-code-'))) {
      const candidate = path.join(extensions, ext, 'resources', 'native-binary', binary);
      if (fs.existsSync(candidate)) found.push({ candidate, mtime: fs.statSync(candidate).mtimeMs });
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime)[0]?.candidate;
}

async function main(directory) {
  const windows = process.platform === 'win32';
  const lookup = spawnSync(windows ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8', windowsHide: true });
  const onPath = (lookup.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).find((line) => line && (!windows || /\.exe$/i.test(line)));
  const local = path.join(os.homedir(), '.local', 'bin', windows ? 'claude.exe' : 'claude');
  const executable = onPath ?? (fs.existsSync(local) ? local : findExtensionClaude(os.homedir(), windows) ?? local);
  if (!directory || !fs.existsSync(executable)) return { signedIn: null };
  const installedRoot = '__PUXCODE_ROOT__';
  const root = path.isAbsolute(installedRoot) ? installedRoot : fileURLToPath(new URL('../../', import.meta.url));
  const sdk = path.join(root, '.deps/opencode/packages/core/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs');
  const { query } = await import(pathToFileURL(sdk).href);
  return readClaudeQuota(directory, executable, query);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await main(process.argv[2]).catch(() => ({ signedIn: null }))));
}
