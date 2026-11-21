#!/usr/bin/env node
// Trang web xem quota FreeLLMAPI: http://127.0.0.1:3099
//
//   node freellmapi-quota-web.mjs          # bật server (nếu chưa chạy) + mở trình duyệt, rồi thoát
//   node freellmapi-quota-web.mjs --serve  # chạy server ở foreground
//   node freellmapi-quota-web.mjs --stop   # tắt server
//
// Port đổi được bằng FREELLMAPI_QUOTA_PORT. Chỉ nghe trên 127.0.0.1.

import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collectQuota } from './freellmapi-quota-data.mjs';

const PORT = Number(process.env.FREELLMAPI_QUOTA_PORT || 3099);
const HOST = '127.0.0.1';
const URL_ = `http://${HOST}:${PORT}/`;
const SELF = fileURLToPath(import.meta.url);
const MARK = 'freellmapi-quota-web';

async function ping() {
  try {
    const r = await fetch(`${URL_}health`, { signal: AbortSignal.timeout(800) });
    return r.ok && (await r.text()) === MARK;
  } catch { return false; }
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).unref();
}

const mode = process.argv.includes('--serve') ? 'serve' : process.argv.includes('--stop') ? 'stop' : 'open';

if (mode === 'stop') {
  try { await fetch(`${URL_}shutdown`, { method: 'POST', signal: AbortSignal.timeout(1500) }); } catch { /* đã tắt */ }
  console.log('Đã tắt trang quota.');
  process.exit(0);
}

if (mode === 'open') {
  if (!(await ping())) {
    spawn(process.execPath, [SELF, '--serve'], { stdio: 'ignore', detached: true, windowsHide: true }).unref();
    for (let i = 0; i < 40 && !(await ping()); i++) await new Promise(r => setTimeout(r, 150));
  }
  openBrowser(URL_);
  console.log(`Quota FreeLLMAPI: ${URL_}`);
  process.exit(0);
}

const server = http.createServer((req, res) => {
  // Chặn DNS rebinding: chỉ phục vụ khi Host đúng là địa chỉ local của mình.
  const host = (req.headers.host || '').toLowerCase();
  if (host !== `${HOST}:${PORT}` && host !== `localhost:${PORT}`) {
    res.writeHead(403).end('forbidden');
    return;
  }
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }).end(MARK); return; }
  if (req.url === '/shutdown' && req.method === 'POST') { res.writeHead(200).end('bye'); server.close(); setTimeout(() => process.exit(0), 50); return; }
  if (req.url === '/data.json') {
    // Cho các trang local khác (vd. OpenCode web) đọc dữ liệu; trang ngoài internet thì không.
    const origin = req.headers.origin;
    const cors = origin && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
    try {
      const body = JSON.stringify(collectQuota());
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors }).end(body);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: String(err?.message || err) }));
    }
    return;
  }
  if (req.url === '/' || req.url === '/index.html') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    }).end(PAGE);
    return;
  }
  res.writeHead(404).end('not found');
});
server.listen(PORT, HOST, () => console.log(`Quota FreeLLMAPI: ${URL_}`));

// ─────────────────────────────────────────────────────────────────────────────
const PAGE = /* html */ `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FreeLLMAPI Quota</title>
<style>
:root {
  color-scheme: light;
  --page: #f4f3f0; --surface-1: #fcfcfb; --surface-2: #f0efec; --border: #e2e1dc;
  --text-primary: #0b0b0b; --text-secondary: #52514e; --text-muted: #7a7975;
  --series-in: #2a78d6; --series-out: #eb6834;
  --meter-track: #cde2fb; --meter-fill: #2a78d6;
  --good: #0ca30c; --warning: #fab219; --serious: #ec835a; --critical: #d03b3b;
  --good-ink: #006300; --warning-ink: #8a5a00; --critical-ink: #b02a2a;
  --chip-good: #e3f4e3; --chip-warning: #fdf0d2; --chip-critical: #fbe3e3;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --page: #111110; --surface-1: #1a1a19; --surface-2: #232321; --border: #2f2f2c;
    --text-primary: #f0efec; --text-secondary: #c3c2b7; --text-muted: #8f8e86;
    --series-in: #3987e5; --series-out: #d95926;
    --meter-track: #0d366b; --meter-fill: #3987e5;
    --good-ink: #5fd35f; --warning-ink: #fab219; --critical-ink: #f07c7c;
    --chip-good: #12301a; --chip-warning: #352a10; --chip-critical: #3a1616;
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --page: #111110; --surface-1: #1a1a19; --surface-2: #232321; --border: #2f2f2c;
  --text-primary: #f0efec; --text-secondary: #c3c2b7; --text-muted: #8f8e86;
  --series-in: #3987e5; --series-out: #d95926;
  --meter-track: #0d366b; --meter-fill: #3987e5;
  --good-ink: #5fd35f; --warning-ink: #fab219; --critical-ink: #f07c7c;
  --chip-good: #12301a; --chip-warning: #352a10; --chip-critical: #3a1616;
}
* { box-sizing: border-box; }
body {
  margin: 0; background: var(--page); color: var(--text-primary);
  font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-variant-numeric: tabular-nums;
}
.wrap { max-width: 980px; margin: 0 auto; padding: 24px 16px 48px; }
header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
h1 { font-size: 20px; margin: 0; letter-spacing: -0.01em; }
.updated { color: var(--text-muted); font-size: 12px; }
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 20px 0; }
.kpi { background: var(--surface-1); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
.kpi .label { color: var(--text-secondary); font-size: 12px; display: flex; align-items: center; gap: 6px; }
.kpi .value { font-size: 26px; font-weight: 650; letter-spacing: -0.02em; margin-top: 2px; }
.kpi .sub { color: var(--text-muted); font-size: 12px; }
.swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
.controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
.controls input[type=search] {
  flex: 1 1 220px; min-width: 0; padding: 8px 12px; border-radius: 8px; border: 1px solid var(--border);
  background: var(--surface-1); color: var(--text-primary); font: inherit;
}
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.seg button { border: 0; background: var(--surface-1); color: var(--text-secondary); padding: 7px 12px; font: inherit; cursor: pointer; }
.seg button[aria-pressed=true] { background: var(--surface-2); color: var(--text-primary); font-weight: 600; }
label.toggle { color: var(--text-secondary); display: inline-flex; gap: 6px; align-items: center; cursor: pointer; user-select: none; }
.legend { display: flex; gap: 14px; color: var(--text-secondary); font-size: 12px; margin: 0 0 8px; }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
section.provider { background: var(--surface-1); border: 1px solid var(--border); border-radius: 12px; margin-top: 14px; overflow: hidden; }
section.provider > h2 {
  font-size: 13px; margin: 0; padding: 12px 16px; display: flex; justify-content: space-between; gap: 8px;
  border-bottom: 1px solid var(--border); text-transform: uppercase; letter-spacing: 0.04em;
}
section.provider > h2 .meta { color: var(--text-muted); font-weight: 500; text-transform: none; letter-spacing: 0; }
.row { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr) auto; gap: 6px 16px; align-items: center; padding: 12px 16px; border-top: 1px solid var(--border); }
.row:first-of-type { border-top: 0; }
.name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.chip.ok { background: var(--chip-good); color: var(--good-ink); }
.chip.cooldown { background: var(--chip-warning); color: var(--warning-ink); }
.chip.out { background: var(--chip-critical); color: var(--critical-ink); }
.bar-col { min-width: 0; }
.usage { position: relative; display: flex; gap: 2px; height: 8px; border-radius: 999px; background: var(--surface-2); cursor: default; }
.usage .seg-in { background: var(--series-in); border-radius: 999px; }
.usage .seg-out { background: var(--series-out); border-radius: 999px; }
.usage-hit { padding: 8px 0; margin: -8px 0; }
.figs { color: var(--text-secondary); font-size: 12px; margin-top: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.figs b { color: var(--text-primary); font-weight: 600; }
.quotas { grid-column: 1 / -1; display: grid; gap: 6px; }
.meter { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr) 9rem; gap: 16px; align-items: center; font-size: 12px; color: var(--text-secondary); }
.meter .track { height: 6px; border-radius: 999px; background: var(--meter-track); overflow: hidden; }
.meter .fill { height: 100%; border-radius: 999px; background: var(--meter-fill); }
.meter.warn .fill { background: var(--warning); }
.meter.crit .fill { background: var(--critical); }
.meter.is-empty .track { background: var(--chip-critical); }
.meter.is-empty .num { color: var(--critical-ink); font-weight: 600; }
.meter .num { text-align: right; color: var(--text-primary); }
.meter .num small { color: var(--text-muted); }
.unlimited { grid-column: 1 / -1; color: var(--text-muted); font-size: 12px; }
details.idle { border-top: 1px solid var(--border); padding: 10px 16px; color: var(--text-secondary); }
details.idle summary { cursor: pointer; font-size: 13px; }
details.idle .names { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
details.idle .names span { background: var(--surface-2); border-radius: 6px; padding: 2px 8px; font-size: 12px; color: var(--text-secondary); }
table { width: 100%; border-collapse: collapse; background: var(--surface-1); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; font-size: 13px; }
th, td { padding: 8px 12px; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; }
th { color: var(--text-secondary); font-weight: 600; font-size: 12px; background: var(--surface-2); }
td.n, th.n { text-align: right; }
.table-wrap { overflow-x: auto; }
.empty, .error { padding: 32px 16px; text-align: center; color: var(--text-muted); }
.error { color: var(--critical-ink); }
#tip {
  position: fixed; pointer-events: none; z-index: 10; background: var(--surface-1); color: var(--text-primary);
  border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-size: 12px;
  box-shadow: 0 6px 20px rgba(0,0,0,.15); display: none; min-width: 160px;
}
#tip .t { font-weight: 600; margin-bottom: 4px; }
#tip .r { display: flex; justify-content: space-between; gap: 12px; color: var(--text-secondary); }
#tip .r b { color: var(--text-primary); font-weight: 600; }
@media (max-width: 720px) {
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .row { grid-template-columns: minmax(0, 1fr) auto; }
  .row .bar-col { grid-column: 1 / -1; order: 3; }
  .row .quotas, .row .unlimited { order: 4; }
  .meter { grid-template-columns: 6.5rem minmax(0, 1fr) auto; gap: 10px; }
  header .updated { width: 100%; }
}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>FreeLLMAPI Quota</h1>
    <span class="updated" id="updated">Đang tải…</span>
  </header>

  <div class="kpis" id="kpis"></div>

  <div class="controls">
    <input type="search" id="q" placeholder="Lọc theo model hoặc provider…" aria-label="Lọc">
    <label class="toggle"><input type="checkbox" id="showIdle"> Hiện cả model chưa dùng</label>
    <div class="seg" role="group" aria-label="Kiểu xem">
      <button type="button" data-view="cards" aria-pressed="true">Thẻ</button>
      <button type="button" data-view="table" aria-pressed="false">Bảng</button>
    </div>
  </div>

  <div class="legend" id="legend">
    <span><i class="swatch" style="background:var(--series-in)"></i>Token vào</span>
    <span><i class="swatch" style="background:var(--series-out)"></i>Token ra</span>
  </div>
  <div id="list"></div>
</div>
<div id="tip" role="tooltip"></div>

<script>
const REFRESH_MS = 15000;
const state = { data: null, q: '', showIdle: false, view: 'cards' };
try {
  const saved = JSON.parse(localStorage.getItem('fq.prefs') || '{}');
  if (typeof saved.showIdle === 'boolean') state.showIdle = saved.showIdle;
  if (saved.view === 'table' || saved.view === 'cards') state.view = saved.view;
} catch {}
const savePrefs = () => { try { localStorage.setItem('fq.prefs', JSON.stringify({ showIdle: state.showIdle, view: state.view })); } catch {} };

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = v => {
  if (v === null || v === undefined) return '–';
  if (v >= 1e9) return (v / 1e9).toFixed(1) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e4) return Math.round(v / 1e3) + 'K';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return String(v);
};
const dur = ms => {
  const m = Math.max(1, Math.round(ms / 60000));
  return m >= 60 ? Math.floor(m / 60) + ' giờ ' + String(m % 60).padStart(2, '0') + ' phút' : m + ' phút';
};
const METRIC = { 'tokens/day': 'Token / ngày', 'tokens/minute': 'Token / phút', 'requests/day': 'Request / ngày', 'requests/minute': 'Request / phút' };
const isIdle = m => m.requests === 0 && m.state === 'ok';

function chip(m) {
  if (m.state === 'cooldown') return '<span class="chip cooldown">◐ Nghỉ ' + esc(dur(m.cooldownUntil - Date.now())) + '</span>';
  if (m.state === 'out') return '<span class="chip out">✕ Hết quota</span>';
  return '<span class="chip ok">● Sẵn sàng</span>';
}

function meter(q) {
  const label = METRIC[q.metric + '/' + q.window] || q.metric;
  if (!q.limit) {
    return '<div class="meter' + (q.remaining === 0 ? ' crit is-empty' : '') + '"><span>' + label + '</span>' +
      '<div class="track" aria-hidden="true"><div class="fill" style="width:' + (q.remaining === 0 ? 0 : 100) + '%"></div></div>' +
      '<span class="num">' + (q.remaining === 0 ? 'Hết' : fmt(q.remaining) + ' còn') + ' <small>(provider báo)</small></span></div>';
  }
  const frac = Math.max(0, Math.min(1, q.remaining / q.limit));
  const cls = (q.remaining === 0 ? ' crit is-empty' : frac <= 0.1 ? ' crit' : frac <= 0.3 ? ' warn' : '');
  return '<div class="meter' + cls + '" role="meter" aria-valuemin="0" aria-valuemax="' + q.limit + '" aria-valuenow="' + q.remaining + '" aria-label="' + label + '">' +
    '<span>' + label + '</span><div class="track"><div class="fill" style="width:' + (frac * 100).toFixed(1) + '%"></div></div>' +
    '<span class="num">' + fmt(q.remaining) + ' <small>/ ' + fmt(q.limit) + ' còn</small></span></div>';
}

function filtered() {
  const q = state.q.trim().toLowerCase();
  return state.data.providers
    .map(p => ({ platform: p.platform, models: p.models.filter(m => !q || (m.name + ' ' + p.platform).toLowerCase().includes(q)) }))
    .filter(p => p.models.length);
}

function renderKpis(d) {
  const all = d.providers.flatMap(p => p.models);
  const ready = all.filter(m => m.state === 'ok').length;
  const resting = all.length - ready;
  $('#kpis').innerHTML =
    '<div class="kpi"><div class="label"><i class="swatch" style="background:var(--series-in)"></i>Token vào · 24h</div><div class="value">' + fmt(d.totals.tokensIn) + '</div><div class="sub">prompt + ngữ cảnh gửi đi</div></div>' +
    '<div class="kpi"><div class="label"><i class="swatch" style="background:var(--series-out)"></i>Token ra · 24h</div><div class="value">' + fmt(d.totals.tokensOut) + '</div><div class="sub">model trả về</div></div>' +
    '<div class="kpi"><div class="label">Request · 24h</div><div class="value">' + d.totals.ok + '<span style="font-size:15px;color:var(--text-muted)"> / ' + d.totals.requests + '</span></div><div class="sub">thành công / tổng</div></div>' +
    '<div class="kpi"><div class="label">Model sẵn sàng</div><div class="value">' + ready + '<span style="font-size:15px;color:var(--text-muted)"> / ' + all.length + '</span></div><div class="sub">' + (resting ? resting + ' đang nghỉ hoặc hết quota' : 'không model nào bị khóa') + '</div></div>';
}

function renderCards(providers) {
  const all = providers.flatMap(p => p.models);
  const maxUsed = Math.max(1, ...all.map(m => m.tokensIn + m.tokensOut));
  let html = '';
  for (const p of providers) {
    const shown = state.showIdle || state.q ? p.models : p.models.filter(m => !isIdle(m));
    const idle = p.models.filter(m => !shown.includes(m));
    const ready = p.models.filter(m => m.state === 'ok').length;
    html += '<section class="provider"><h2><span>' + esc(p.platform) + '</span><span class="meta">' + ready + '/' + p.models.length + ' sẵn sàng</span></h2>';
    for (const m of shown) {
      const used = m.tokensIn + m.tokensOut;
      const wIn = (m.tokensIn / maxUsed) * 100, wOut = (m.tokensOut / maxUsed) * 100;
      const bar = used
        ? '<div class="usage-hit" data-tip="' + esc(JSON.stringify({ n: m.name, i: m.tokensIn, o: m.tokensOut, r: m.requests, k: m.ok, mo: m.monthTokens })) + '">' +
          '<div class="usage" aria-label="' + esc(m.name + ': ' + m.tokensIn + ' token vào, ' + m.tokensOut + ' token ra') + '">' +
          (m.tokensIn ? '<div class="seg-in" style="width:' + wIn.toFixed(2) + '%"></div>' : '') +
          (m.tokensOut ? '<div class="seg-out" style="width:' + wOut.toFixed(2) + '%"></div>' : '') + '</div></div>'
        : '<div class="usage" aria-label="Chưa dùng"></div>';
      const figs = m.requests
        ? '<b>' + fmt(m.tokensIn) + '</b> vào · <b>' + fmt(m.tokensOut) + '</b> ra · ' + m.ok + '/' + m.requests + ' request thành công'
        : 'Chưa dùng trong 24h';
      html += '<div class="row"><div class="name" title="' + esc(m.platform + ' / ' + m.modelId) + '">' + esc(m.name) + '</div>' +
        '<div class="bar-col">' + bar + '<div class="figs">' + figs + '</div></div>' + chip(m);
      html += m.quotas.length
        ? '<div class="quotas">' + m.quotas.map(meter).join('') + '</div>'
        : '<div class="unlimited">Provider không công bố giới hạn</div>';
      html += '</div>';
    }
    if (idle.length) {
      html += '<details class="idle"><summary>' + idle.length + ' model chưa dùng, vẫn sẵn sàng</summary><div class="names">' +
        idle.map(m => '<span>' + esc(m.name) + '</span>').join('') + '</div></details>';
    }
    html += '</section>';
  }
  return html;
}

function renderTable(providers) {
  const rows = providers.flatMap(p => p.models).filter(m => state.showIdle || state.q || !isIdle(m));
  const qtxt = m => m.quotas.length
    ? m.quotas.map(q => (METRIC[q.metric + '/' + q.window] || q.metric) + ': ' + (q.limit ? fmt(q.remaining) + '/' + fmt(q.limit) : (q.remaining === 0 ? 'hết' : fmt(q.remaining)))).join(' · ')
    : 'không công bố';
  const st = m => m.state === 'cooldown' ? 'Nghỉ ' + dur(m.cooldownUntil - Date.now()) : m.state === 'out' ? 'Hết quota' : 'Sẵn sàng';
  return '<div class="table-wrap"><table><thead><tr><th>Model</th><th>Provider</th><th class="n">Vào</th><th class="n">Ra</th><th class="n">Request</th><th class="n">Tháng này</th><th>Trạng thái</th><th>Hạn mức còn</th></tr></thead><tbody>' +
    rows.map(m => '<tr><td>' + esc(m.name) + '</td><td>' + esc(m.platform) + '</td><td class="n">' + fmt(m.tokensIn) + '</td><td class="n">' + fmt(m.tokensOut) +
      '</td><td class="n">' + m.ok + '/' + m.requests + '</td><td class="n">' + fmt(m.monthTokens) + '</td><td>' + st(m) + '</td><td>' + esc(qtxt(m)) + '</td></tr>').join('') +
    '</tbody></table></div>';
}

function render() {
  if (!state.data) return;
  renderKpis(state.data);
  const providers = filtered();
  $('#legend').style.display = state.view === 'cards' ? '' : 'none';
  $('#list').innerHTML = !providers.length ? '<div class="empty">Không có model nào khớp.</div>'
    : state.view === 'table' ? renderTable(providers) : renderCards(providers);
  document.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  $('#showIdle').checked = state.showIdle;
}

async function load() {
  try {
    const r = await fetch('data.json', { cache: 'no-store' });
    const d = await r.json();
    if (d.error) throw new Error(d.error);
    state.data = d;
    $('#updated').textContent = 'Cập nhật ' + new Date(d.generatedAt).toLocaleTimeString('vi-VN') + ' · tự làm mới mỗi 15 giây';
    render();
  } catch (e) {
    $('#updated').textContent = 'Lỗi tải dữ liệu';
    if (!state.data) $('#list').innerHTML = '<div class="error">' + esc(e.message || e) + '</div>';
  }
}

// Tooltip cho thanh token
const tip = $('#tip');
document.addEventListener('pointermove', e => {
  const el = e.target.closest && e.target.closest('[data-tip]');
  if (!el) { tip.style.display = 'none'; return; }
  const t = JSON.parse(el.dataset.tip);
  tip.innerHTML = '<div class="t">' + esc(t.n) + '</div>' +
    '<div class="r"><span><i class="swatch" style="background:var(--series-in)"></i> Vào</span><b>' + t.i.toLocaleString('vi-VN') + '</b></div>' +
    '<div class="r"><span><i class="swatch" style="background:var(--series-out)"></i> Ra</span><b>' + t.o.toLocaleString('vi-VN') + '</b></div>' +
    '<div class="r"><span>Request</span><b>' + t.k + '/' + t.r + '</b></div>' +
    '<div class="r"><span>Tháng này</span><b>' + t.mo.toLocaleString('vi-VN') + '</b></div>';
  tip.style.display = 'block';
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
  const y = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8);
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
});

$('#q').addEventListener('input', e => { state.q = e.target.value; render(); });
$('#showIdle').addEventListener('change', e => { state.showIdle = e.target.checked; savePrefs(); render(); });
document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => { state.view = b.dataset.view; savePrefs(); render(); }));

load();
setInterval(load, REFRESH_MS);
</script>
</body>
</html>`;
