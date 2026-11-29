#!/usr/bin/env node
// Downloads the sprites assets/sprite-manifest.json lists (Gen 9, Hisui, Mega, Gigantamax and regional forms) into a
// local cache, then copies them and the manifest into the pokemon plugin before it is built.
//
//   node tools/fetch-sprites.mjs --cache <dir> --out <plugin sprites dir>
//
// Only missing files are downloaded, so later runs are instant. A failed download (offline, a moved file) is reported
// and skipped: the app still builds, with the sprites it has.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'assets', 'sprite-manifest.json');
const CACHE = path.resolve(arg('--cache') ?? path.join(ROOT, '.deps', 'sprites'));
const OUT = arg('--out') && path.resolve(arg('--out'));
const PARALLEL = 8;

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
fs.mkdirSync(CACHE, { recursive: true });

const missing = manifest.sprites.filter((s) => !fs.existsSync(path.join(CACHE, `${s.name}.png`)));
const failed = [];

async function download(sprite) {
  try {
    const res = await fetch(sprite.url, { headers: { 'user-agent': 'Mozilla/5.0 (puxcode sprite fetch)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    // A PNG starts with \x89PNG; anything else (an HTML error page) is not a sprite.
    if (bytes.subarray(1, 4).toString('latin1') !== 'PNG') throw new Error('not a PNG');
    const file = path.join(CACHE, `${sprite.name}.png`);
    fs.writeFileSync(`${file}.tmp`, bytes);
    fs.renameSync(`${file}.tmp`, file);
  } catch (error) {
    failed.push(`${sprite.name} (${error.message})`);
  }
}

const queue = [...missing];
await Promise.all(Array.from({ length: PARALLEL }, async () => {
  while (queue.length) await download(queue.shift());
}));

const have = manifest.sprites.filter((s) => fs.existsSync(path.join(CACHE, `${s.name}.png`)));
console.log(`    sprites: ${have.length}/${manifest.sprites.length} extra (${missing.length - failed.length} downloaded now)`);
if (failed.length) console.log(`    could not download ${failed.length}: ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? ', …' : ''}`);

if (OUT) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const s of have) fs.copyFileSync(path.join(CACHE, `${s.name}.png`), path.join(OUT, `${s.name}.png`));
  // The plugin reads National Dex numbers from here to sort and filter (the Gen 9 filter, forms after their species).
  fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify({ species: manifest.species }) + '\n');
}
