#!/usr/bin/env node
// Nối OpenCode với FreeLLMAPI đang chạy ở máy này:
//   1. đợi FreeLLMAPI lên (http://localhost:3001)
//   2. đọc unified key từ DB local của FreeLLMAPI (key không bao giờ được in ra)
//   3. chạy `freellmapi setup-opencode` để ghi provider + key cho OpenCode
//   4. lọc danh sách model của OpenCode chỉ còn model đang dùng được
//
//   node connect-freellmapi.mjs --freellmapi <thư mục freellmapi> --scripts <thư mục scripts>
//
// Kết thúc bằng process.exitCode, không gọi process.exit(): trên Windows, exit trong lúc socket
// của fetch còn mở làm Node crash (libuv "UV_HANDLE_CLOSING") và che mất thông báo lỗi.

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

// Gọi API rồi đọc hết body, để không còn socket nào treo khi script kết thúc.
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
  console.error(`  ✗ Cổng 3001 đang chạy một FreeLLMAPI khác (${reason}).`);
  console.error('    Tắt FreeLLMAPI đó (đóng cửa sổ của nó) rồi chạy lại puxcode.');
  return 1;
}

async function main() {
  process.stdout.write('  đợi FreeLLMAPI');
  const deadline = Date.now() + 180_000;
  while ((await status()) === 0) {
    if (Date.now() > deadline) {
      console.error('\n  ✗ FreeLLMAPI chưa lên sau 3 phút. Xem cửa sổ "FreeLLMAPI" để biết lỗi.');
      return 1;
    }
    process.stdout.write('.');
    await new Promise((r) => setTimeout(r, 2000));
  }
  console.log(' ok');

  const DB_PATH = path.join(HOME, 'server', 'data', 'freeapi.db');
  if (!fs.existsSync(DB_PATH)) return otherServer(`${HOME} chưa từng chạy`);

  const Database = createRequire(path.join(HOME, 'server', 'package.json'))('better-sqlite3');
  const db = new Database(DB_PATH, { readonly: true, fileMustExist: true });
  const key = db.prepare("SELECT value FROM settings WHERE key = 'unified_api_key'").get()?.value;
  db.close();
  if (!key) {
    console.error('  ✗ Chưa có unified key trong DB của FreeLLMAPI.');
    return 1;
  }

  // The DB this script read must belong to the server on port 3001; another FreeLLMAPI there rejects the key.
  if ((await status({ headers: { Authorization: `Bearer ${key}` } })) === 401) return otherServer(`không phải ${HOME}`);

  const run = (file, extra, env = {}) =>
    spawnSync(process.execPath, [file, ...extra], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env }, encoding: 'utf8' });

  const setup = run(path.join(HOME, 'cli', 'dist', 'index.js'), ['setup-opencode', '--url', URL_], { FREELLMAPI_API_KEY: key });
  if (setup.status !== 0) {
    console.error(`  ✗ setup-opencode lỗi:\n${(setup.stderr || setup.stdout).replaceAll(key, '***')}`);
    return 1;
  }
  console.log('  OpenCode đã nối với FreeLLMAPI (key lưu trong auth.json của OpenCode)');

  const sync = run(path.join(SCRIPTS, 'freellmapi-models.mjs'), ['--sync']);
  const line = (sync.stdout || '').split('\n').find((l) => l.includes('model đang dùng được'));
  console.log(`  ${line?.trim() ?? 'đã lọc danh sách model'}`);
  return 0;
}

process.exitCode = await main();
