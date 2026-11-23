#!/usr/bin/env node
// Live AI Workflow Visualizer server for PuxCode (http://127.0.0.1:4398).
// Zero-dependency local HTTP + Server-Sent Events UI inspired by patoles/agent-flow and agentgraph.
// Watches ~/.config/opencode/workflow/events.jsonl and streams every AI tool step live.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.PUXCODE_WORKFLOW_PORT || 4398);
const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const WORKFLOW_DIR = path.join(configHome, 'opencode', 'workflow');
const EVENTS_FILE = path.join(WORKFLOW_DIR, 'events.jsonl');

fs.mkdirSync(WORKFLOW_DIR, { recursive: true });
if (!fs.existsSync(EVENTS_FILE)) fs.writeFileSync(EVENTS_FILE, '', 'utf8');

function readEvents(limit = 300) {
  try {
    const lines = fs
      .readFileSync(EVENTS_FILE, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim());
    const parsed = [];
    for (const line of lines.slice(-limit)) {
      try {
        parsed.push(JSON.parse(line));
      } catch {}
    }
    // Merge start/end events by id so each tool step is one coherent node
    const byId = new Map();
    const order = [];
    for (const ev of parsed) {
      const key = ev.id || `${ev.ts}-${ev.tool}`;
      if (!byId.has(key)) {
        byId.set(key, { ...ev });
        order.push(key);
      } else {
        Object.assign(byId.get(key), ev);
      }
    }
    return order.map((k) => byId.get(k));
  } catch {
    return [];
  }
}

const clients = new Set();
function broadcast() {
  const payload = `data: ${JSON.stringify({ events: readEvents(300) })}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

let watchTimer;
fs.watch(WORKFLOW_DIR, (_evt, filename) => {
  if (filename && filename !== 'events.jsonl') return;
  clearTimeout(watchTimer);
  watchTimer = setTimeout(broadcast, 120);
});

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>PuxCode · Live AI Workflow Visualizer</title>
<style>
  :root {
    --bg: #111216; --panel: #181a21; --card: #1f222c; --border: #2c3140;
    --text: #eef1f7; --muted: #8b93a7; --accent: #e3350d;
    --read: #3b82f6; --search: #06b6d4; --edit: #10b981; --shell: #f59e0b;
    --office: #a855f7; --memory: #6366f1; --error: #ef4444; --other: #64748b;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; }
  header {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 12px 18px; border-bottom: 1px solid var(--border); background: var(--panel);
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; }
  .live-dot { width: 9px; height: 9px; border-radius: 50%; background: #10b981; box-shadow: 0 0 8px #10b981; }
  .controls { display: flex; align-items: center; gap: 8px; }
  button {
    border: 1px solid var(--border); background: var(--card); color: var(--text);
    padding: 6px 11px; border-radius: 7px; font-size: 12px; cursor: pointer;
  }
  button:hover { border-color: #4d566f; }
  .stats { display: flex; gap: 16px; font-size: 12px; color: var(--muted); }
  .stats b { color: var(--text); }
  main { display: grid; grid-template-columns: 1fr 330px; height: calc(100vh - 53px); }
  .canvas { overflow: auto; padding: 20px; display: flex; flex-direction: column; gap: 10px; }
  .flow { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .node {
    position: relative; width: 220px; padding: 10px 12px; border-radius: 10px;
    background: var(--card); border: 1px solid var(--border); border-left: 4px solid var(--other);
    cursor: pointer; transition: transform .12s, border-color .12s;
  }
  .node:hover { transform: translateY(-2px); border-color: #64748b; }
  .node.selected { outline: 2px solid #e3350d; }
  .node.cat-read { border-left-color: var(--read); }
  .node.cat-search { border-left-color: var(--search); }
  .node.cat-edit { border-left-color: var(--edit); }
  .node.cat-shell { border-left-color: var(--shell); }
  .node.cat-office { border-left-color: var(--office); }
  .node.cat-memory { border-left-color: var(--memory); }
  .node.status-error { border-left-color: var(--error); }
  .node-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 4px; }
  .tool-name { font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; }
  .dur { font-family: ui-monospace, monospace; font-size: 11px; color: var(--muted); }
  .target { font-family: ui-monospace, monospace; font-size: 11px; color: #cbd5e1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .badge { display: inline-block; margin-top: 6px; font-size: 10px; padding: 2px 6px; border-radius: 99px; background: rgba(255,255,255,.06); color: var(--muted); }
  .badge.running { background: rgba(245,158,11,.2); color: #fbbf24; }
  .badge.error { background: rgba(239,68,68,.2); color: #f87171; }
  .arrow { color: var(--muted); font-size: 16px; user-select: none; }
  .sidebar { border-left: 1px solid var(--border); background: var(--panel); display: flex; flex-direction: column; overflow: hidden; }
  .sec { padding: 14px; border-bottom: 1px solid var(--border); overflow: auto; }
  .sec h3 { margin: 0 0 10px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
  .heat-row { display: flex; flex-direction: column; gap: 3px; margin-bottom: 8px; font-size: 11px; }
  .heat-top { display: flex; justify-content: space-between; gap: 8px; }
  .heat-file { font-family: ui-monospace, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .heat-bar { height: 5px; border-radius: 99px; background: #262b38; overflow: hidden; }
  .heat-fill { height: 100%; background: linear-gradient(90deg, #3b82f6, #10b981); }
  pre {
    margin: 0; padding: 10px; border-radius: 8px; background: #101218; border: 1px solid var(--border);
    font-family: ui-monospace, monospace; font-size: 11px; white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow: auto;
  }
  .empty { margin: auto; text-align: center; color: var(--muted); max-width: 360px; }
</style>
</head>
<body>
  <header>
    <div class="brand"><span class="live-dot"></span> PuxCode · AI Workflow Visualizer</div>
    <div class="stats" id="stats"></div>
    <div class="controls">
      <button onclick="copyMermaid()">Copy Mermaid</button>
      <button onclick="clearTrace()">Clear</button>
    </div>
  </header>
  <main>
    <section class="canvas" id="canvas"></section>
    <aside class="sidebar">
      <div class="sec" style="max-height: 34%;">
        <h3>Token Usage by Purpose (↑ In / ↓ Out)</h3>
        <div id="tokenBreakdown"></div>
      </div>
      <div class="sec" style="max-height: 28%;">
        <h3>File Attention Heatmap</h3>
        <div id="heatmap"></div>
      </div>
      <div class="sec" style="flex: 1;">
        <h3>Step Inspector</h3>
        <div id="inspector" style="font-size:12px;color:var(--muted);">Click any node in the graph to inspect its input, output & token usage.</div>
      </div>
    </aside>
  </main>
<script>
  let events = [];
  let selectedId = null;

  const PURPOSE_MAP = {
    read: 'Đọc file nạp vào context (Read)',
    search: 'Tìm kiếm code / web (Search)',
    edit: 'Gửi nội dung sửa / viết code (Edit/Write)',
    shell: 'Chạy lệnh & đọc log terminal (Shell)',
    office: 'Tạo / đọc tài liệu Office & PDF',
    memory: 'Đọc / lưu bộ nhớ dự án (Memory)',
    other: 'Gọi tool / MCP khác'
  };

  function esc(s) {
    return String(s ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
  }

  function fmtTok(n) {
    n = Number(n) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(n);
  }

  function render() {
    const canvas = document.getElementById('canvas');
    const stats = document.getElementById('stats');
    const heatmap = document.getElementById('heatmap');
    const tokenBox = document.getElementById('tokenBreakdown');

    const total = events.length;
    const errors = events.filter(e => e.status === 'error').length;
    const totalMs = events.reduce((s, e) => s + (e.durationMs || 0), 0);
    const totalIn = events.reduce((s, e) => s + (Number(e.inputTokens) || 0), 0);
    const totalOut = events.reduce((s, e) => s + (Number(e.outputTokens) || 0), 0);
    stats.innerHTML =
      '<span>Steps: <b>' + total + '</b></span>' +
      '<span>↑ In: <b style="color:#60a5fa">' + fmtTok(totalIn) + '</b></span>' +
      '<span>↓ Out: <b style="color:#34d399">' + fmtTok(totalOut) + '</b></span>' +
      '<span>Errors: <b>' + errors + '</b></span>' +
      '<span>Time: <b>' + (totalMs / 1000).toFixed(1) + 's</b></span>';

    if (!events.length) {
      canvas.innerHTML = '<div class="empty"><h3>Waiting for AI activity…</h3><p>Start chatting or coding in PuxCode — every Read, Search, Edit, Shell, and Office step will appear here live with Input/Output token breakdown.</p></div>';
    } else {
      const parts = ['<div class="flow">'];
      events.forEach((ev, i) => {
        if (i > 0) parts.push('<span class="arrow">→</span>');
        const sel = ev.id === selectedId ? ' selected' : '';
        const dur = ev.durationMs != null ? (ev.durationMs >= 1000 ? (ev.durationMs/1000).toFixed(1)+'s' : ev.durationMs+'ms') : '…';
        const statusClass = ev.status === 'error' ? ' error' : ev.status === 'running' ? ' running' : '';
        const tokBadge = (ev.inputTokens || ev.outputTokens)
          ? '<span class="badge" style="margin-left:4px;color:#cbd5e1;">↑' + fmtTok(ev.inputTokens) + ' ↓' + fmtTok(ev.outputTokens) + '</span>'
          : '';
        parts.push(
          '<div class="node cat-' + esc(ev.category || 'other') + ' status-' + esc(ev.status || 'ok') + sel + '" onclick="selectNode(' + JSON.stringify(ev.id) + ')">' +
            '<div class="node-top"><span class="tool-name">' + (i + 1) + '. ' + esc(ev.tool) + '</span><span class="dur">' + esc(dur) + '</span></div>' +
            '<div class="target" title="' + esc(ev.target || '') + '">' + esc(ev.target || '(no target)') + '</div>' +
            '<span class="badge' + statusClass + '">' + esc(ev.category || 'step') + ' · ' + esc(ev.status || 'ok') + '</span>' + tokBadge +
          '</div>'
        );
      });
      parts.push('</div>');
      canvas.innerHTML = parts.join('');
    }

    // Token breakdown by purpose
    const byCat = new Map();
    for (const ev of events) {
      const cat = ev.category || 'other';
      const cur = byCat.get(cat) || { calls: 0, inTok: 0, outTok: 0, purpose: ev.purpose || PURPOSE_MAP[cat] || PURPOSE_MAP.other };
      cur.calls += 1;
      cur.inTok += Number(ev.inputTokens) || 0;
      cur.outTok += Number(ev.outputTokens) || 0;
      byCat.set(cat, cur);
    }
    const grand = Math.max(1, totalIn + totalOut);
    const catRows = [...byCat.entries()].sort((a, b) => (b[1].inTok + b[1].outTok) - (a[1].inTok + a[1].outTok));
    tokenBox.innerHTML = catRows.length
      ? catRows.map(([cat, s]) => {
          const sum = s.inTok + s.outTok;
          const pct = Math.round((sum / grand) * 100);
          const inPct = sum > 0 ? Math.round((s.inTok / sum) * 100) : 50;
          return '<div class="heat-row">' +
            '<div class="heat-top"><span class="heat-file" title="' + esc(s.purpose) + '">' + esc(s.purpose) + '</span><span style="white-space:nowrap;">' + pct + '% (' + s.calls + '×)</span></div>' +
            '<div style="display:flex;justify-content:space-between;font-size:10px;color:var(--muted);"><span>↑ In: ' + fmtTok(s.inTok) + '</span><span>↓ Out: ' + fmtTok(s.outTok) + '</span></div>' +
            '<div class="heat-bar" style="display:flex;"><div style="height:100%;width:' + inPct + '%;background:#3b82f6;"></div><div style="height:100%;width:' + (100 - inPct) + '%;background:#10b981;"></div></div>' +
          '</div>';
        }).join('')
      : '<div style="font-size:12px;color:var(--muted);">No token data yet.</div>';

    // Heatmap
    const counts = new Map();
    for (const ev of events) {
      if (ev.file) counts.set(ev.file, (counts.get(ev.file) || 0) + 1);
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const max = sorted[0]?.[1] || 1;
    heatmap.innerHTML = sorted.length
      ? sorted.map(([file, count]) =>
          '<div class="heat-row"><div class="heat-top"><span class="heat-file" title="' + esc(file) + '">' + esc(file) + '</span><span>' + count + '×</span></div>' +
          '<div class="heat-bar"><div class="heat-fill" style="width:' + Math.round((count / max) * 100) + '%"></div></div></div>'
        ).join('')
      : '<div style="font-size:12px;color:var(--muted);">No files touched yet.</div>';

    renderInspector();
  }

  function renderInspector() {
    const box = document.getElementById('inspector');
    const ev = events.find(e => e.id === selectedId) || events[events.length - 1];
    if (!ev) return;
    const purpose = ev.purpose || PURPOSE_MAP[ev.category || 'other'] || PURPOSE_MAP.other;
    box.innerHTML =
      '<div style="margin-bottom:4px;"><b>' + esc(ev.tool) + '</b> · ' + esc(ev.status) + (ev.durationMs != null ? ' (' + ev.durationMs + 'ms)' : '') + '</div>' +
      '<div style="margin-bottom:6px;font-size:11px;color:#fbbf24;">' + esc(purpose) + '</div>' +
      '<div style="margin-bottom:8px;font-size:11px;display:flex;gap:12px;"><span style="color:#60a5fa;">↑ Input: <b>' + fmtTok(ev.inputTokens) + '</b> tok</span><span style="color:#34d399;">↓ Output (context): <b>' + fmtTok(ev.outputTokens) + '</b> tok</span></div>' +
      (ev.target ? '<div style="margin-bottom:8px;font-family:monospace;font-size:11px;color:#93c5fd;">' + esc(ev.target) + '</div>' : '') +
      '<div style="margin:6px 0 4px;color:var(--muted);font-size:11px;">Input</div><pre>' + esc(ev.inputPreview || '{}') + '</pre>' +
      (ev.outputPreview ? '<div style="margin:10px 0 4px;color:var(--muted);font-size:11px;">Output</div><pre>' + esc(ev.outputPreview) + '</pre>' : '');
  }

  function selectNode(id) {
    selectedId = id;
    render();
  }

  function copyMermaid() {
    const lines = ['flowchart LR'];
    events.slice(-25).forEach((ev, i) => {
      const label = (ev.tool + (ev.target ? ': ' + ev.target.slice(0, 28) : '')).replace(/"/g, "'");
      lines.push('  N' + i + '["' + label + '"]');
      if (i > 0) lines.push('  N' + (i - 1) + ' --> N' + i);
    });
    navigator.clipboard.writeText(lines.join('\\n'));
    alert('Copied Mermaid flowchart to clipboard!');
  }

  async function clearTrace() {
    await fetch('/api/clear', { method: 'POST' });
    events = [];
    selectedId = null;
    render();
  }

  const es = new EventSource('/api/stream');
  es.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    events = data.events || [];
    render();
  };
</script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ events: readEvents(300) }));
    return;
  }

  if (url.pathname === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    clients.add(res);
    res.write(`data: ${JSON.stringify({ events: readEvents(300) })}\n\n`);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (url.pathname === '/api/clear' && req.method === 'POST') {
    fs.writeFileSync(EVENTS_FILE, '', 'utf8');
    broadcast();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(HTML);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`PuxCode Workflow Visualizer running at http://127.0.0.1:${PORT}`);
});
