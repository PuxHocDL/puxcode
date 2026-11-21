#!/usr/bin/env node
// Quota FreeLLMAPI dạng chữ, cho terminal. Bản web: freellmapi-quota-web.mjs
//
//   node freellmapi-quota.mjs          # model đã dùng + gộp model chưa dùng
//   node freellmapi-quota.mjs all      # liệt kê đủ mọi model
//   node freellmapi-quota.mjs qwen     # lọc theo tên model / provider
//   node freellmapi-quota.mjs --color  # bật màu ANSI (tự bật khi chạy trong terminal)

import { collectQuota } from './freellmapi-quota-data.mjs';

const argv = process.argv.slice(2);
const has = (...names) => names.some(n => argv.includes(n));
const SHOW_ALL = has('all', '--all');
const COLOR = has('--color') || (process.stdout.isTTY && !has('--no-color') && !process.env.NO_COLOR);
const filter = argv.filter(a => !a.startsWith('--') && a !== 'all').join(' ').trim().toLowerCase();

const paint = code => s => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const c = { dim: paint('2'), bold: paint('1'), green: paint('32'), yellow: paint('33'), red: paint('31'), cyan: paint('36') };

let data;
try { data = collectQuota(); } catch (err) { console.error(`✗ ${err.message}`); process.exit(1); }

const n = v => (v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M`
  : v >= 1e4 ? `${Math.round(v / 1e3)}K` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : String(v));
const dur = ms => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m}p`;
};
const LABEL = { 'tokens/day': 'token/ngày', 'tokens/minute': 'token/phút', 'requests/day': 'req/ngày', 'requests/minute': 'req/phút' };
const BAR = 12;
const bar = f => {
  const full = Math.round(Math.min(1, Math.max(0, f)) * BAR);
  const s = '█'.repeat(full) + c.dim('░'.repeat(BAR - full));
  return f <= 0.1 ? c.red(s) : f <= 0.3 ? c.yellow(s) : c.green(s);
};
const quotaLine = q => {
  const label = (LABEL[`${q.metric}/${q.window}`] ?? q.metric).padEnd(11);
  if (!q.limit) return `${label} ${q.remaining === 0 ? c.red('hết') : `${n(q.remaining)} còn`}`;
  return `${label} ${bar(q.remaining / q.limit)}  ${n(q.remaining)} / ${n(q.limit)} còn`;
};

const providers = data.providers
  .map(p => ({ ...p, models: p.models.filter(m => !filter || `${m.name} ${p.platform}`.toLowerCase().includes(filter)) }))
  .filter(p => p.models.length);
const all = providers.flatMap(p => p.models);
const ready = all.filter(m => m.state === 'ok').length;

console.log();
console.log(`  ${c.bold('FreeLLMAPI')}  ${c.dim('·')}  24h: ${c.cyan(`↑ ${n(data.totals.tokensIn)}`)} in  ${c.cyan(`↓ ${n(data.totals.tokensOut)}`)} out  ${c.dim('·')}  ${ready}/${all.length} sẵn sàng`);
if (!all.length) { console.log(c.dim('\n  (không có model nào khớp)\n')); process.exit(0); }

const width = Math.min(34, Math.max(...all.map(m => m.name.length)));
const clip = s => (s.length > width ? `${s.slice(0, width - 1)}…` : s.padEnd(width));
const dot = m => (m.state === 'ok' ? c.green('●') : m.state === 'cooldown' ? c.yellow('◐') : c.red('○'));

for (const p of providers) {
  const shown = SHOW_ALL || filter ? p.models : p.models.filter(m => m.requests > 0 || m.state !== 'ok');
  const idle = p.models.filter(m => !shown.includes(m));
  console.log(`\n  ${c.bold(p.platform)} ${c.dim(`· ${p.models.length} model`)}`);
  for (const m of shown) {
    const usage = m.requests
      ? `${c.cyan('↑')} ${n(m.tokensIn).padStart(5)}  ${c.cyan('↓')} ${n(m.tokensOut).padStart(5)}  ${c.dim(`${m.ok}/${m.requests} req`)}`
      : c.dim('chưa dùng');
    const tail = [
      m.state === 'cooldown' ? c.yellow(`nghỉ ${dur(m.cooldownUntil - data.generatedAt)}`) : m.state === 'out' ? c.red('hết quota') : '',
      m.quotas.length ? '' : c.dim('∞'),
    ].filter(Boolean).join('  ');
    console.log(`    ${dot(m)} ${clip(m.name)}  ${usage}${tail ? `  ${tail}` : ''}`);
    for (const q of m.quotas) console.log(`      ${c.dim('└')} ${quotaLine(q)}`);
  }
  if (idle.length) {
    let list = '';
    for (const nm of idle.map(m => m.name)) {
      if ((list + nm).length > 70) { list += '…'; break; }
      list += (list ? ', ' : '') + nm;
    }
    console.log(`    ${c.dim(`○ +${idle.length} chưa dùng: ${list}`)}`);
  }
}
console.log();
