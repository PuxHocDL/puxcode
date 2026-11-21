#!/usr/bin/env node
// Reports how far the user got with FreeLLMAPI's first-time setup, as one JSON line:
//   {"account": true|false, "keys": <number of provider keys the user added>, "platforms": [...]}
//
//   node setup-status.mjs --freellmapi <freellmapi dir>
//
// Reads FreeLLMAPI's database read-only. No-key providers FreeLLMAPI enables on its own are
// stored with an encrypted "no-key" sentinel (12 hex characters); a real key is always longer.

import path from 'node:path';
import { createRequire } from 'node:module';

const i = process.argv.indexOf('--freellmapi');
const HOME = path.resolve(process.argv[i + 1]);
const Database = createRequire(path.join(HOME, 'server', 'package.json'))('better-sqlite3');
const db = new Database(path.join(HOME, 'server', 'data', 'freeapi.db'), { readonly: true, fileMustExist: true });

const account = db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0;
const rows = db
  .prepare('SELECT DISTINCT platform FROM api_keys WHERE enabled = 1 AND length(encrypted_key) > 12 ORDER BY platform')
  .all();
const keys = db.prepare('SELECT COUNT(*) AS n FROM api_keys WHERE enabled = 1 AND length(encrypted_key) > 12').get().n;
db.close();

console.log(JSON.stringify({ account, keys, platforms: rows.map((row) => row.platform) }));
