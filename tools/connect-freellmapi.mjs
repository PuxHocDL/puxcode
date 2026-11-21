#!/usr/bin/env node
// Connects OpenCode to the FreeLLMAPI running on this machine:
//   1. waits for FreeLLMAPI (http://localhost:3001)
//   2. reads the unified key from FreeLLMAPI's local database (the key is never printed)
//   3. runs `freellmapi setup-opencode` to write the provider and key for OpenCode
//   4. trims OpenCode's model list to the models that work right now
//
//   node connect-freellmapi.mjs --freellmapi <freellmapi dir> --scripts <scripts dir>
//
// Ends through process.exitCode, never process.exit(): on Windows, exiting while a fetch
// socket is still open crashes Node (libuv "UV_HANDLE_CLOSING") and hides the real error.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const HOME = path.resolve(arg('--freellmapi'));
const SCRIPTS = path.resolve(arg('--scripts') ?? path.join(os.homedir(), '.config', 'opencode', 'scripts'));
const URL_ = 'http://localhost:3001';

// Calls the API and reads the whole body, so no socket is left open when the script ends.
async function status(init = {}) {
  try {
    const response = await fetch(`${URL_}/v1/models`, { signal: AbortSignal.timeout(5000), ...init });
    await response.arrayBuffer();
    return response.status;
  } catch {
    return 0;
  }
}

function otherServer(reason) {
  console.error(`    ✗ Port 3001 is taken by another FreeLLMAPI (${reason}).`);
  console.error('      Stop that one (close its window) and run puxcode again.');
  return 1;
}

async function main() {
  process.stdout.write('    waiting for FreeLLMAPI');
  const deadline = Date.now() + 180_000;
  while ((await status()) === 0) {
    if (Date.now() > deadline) {
      console.error('\n    ✗ FreeLLMAPI did not start within 3 minutes. Check the "FreeLLMAPI" window for the error.');
      return 1;
    }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(' ok');

  const DB_PATH = path.join(HOME, 'server', 'data', 'freeapi.db');
  if (!fs.existsSync(DB_PATH)) return otherServer(`${HOME} has never run`);

  const Database = createRequire(path.join(HOME, 'server', 'package.json'))('better-sqlite3');
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  const key = db.prepare("SELECT value FROM settings WHERE key = 'unified_api_key'").get()?.value;
  db.close();
  if (!key) {
    console.error("    ✗ FreeLLMAPI's database has no unified key yet.");
    return 1;
  }

  // The DB this script read must belong to the server on port 3001; another FreeLLMAPI there rejects the key.
  if ((await status({ headers: { Authorization: `Bearer ${key}` } })) === 401) return otherServer(`not ${HOME}`);

  const run = (file, extra, env = {}) =>
    spawnSync(process.execPath, [file, ...extra], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env }, encoding: 'utf8' });

  const setup = run(path.join(HOME, 'cli', 'dist', 'index.js'), ['setup-opencode', '--url', URL_], { FREELLMAPI_API_KEY: key });
  if (setup.status !== 0) {
    console.error(`    ✗ setup-opencode failed:\n${(setup.stderr || setup.stdout).replaceAll(key, '***')}`);
    return 1;
  }
  console.log("    OpenCode is connected to FreeLLMAPI (key stored in OpenCode's auth.json)");

  const sync = run(path.join(SCRIPTS, 'freellmapi-models.mjs'), ['--sync']);
  const line = (sync.stdout || '').split('\n').find((l) => l.includes('models usable'));
  console.log(`    ${line?.trim() ?? 'model list trimmed'}`);
  return 0;
}

process.exitCode = await main();
