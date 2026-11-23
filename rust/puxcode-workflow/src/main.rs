//! PuxCode Live AI Workflow Visualizer — pure Rust HTTP + SSE server.
//!
//! Incremental Rust port of `tools/workflow-visualizer/server.mjs` following `rust-anything`:
//! - Watches `~/.config/opencode/workflow/events.jsonl`
//! - Merges start/end tool events by `id` (preserving insertion order, last 300 entries)
//! - Serves:
//!   - `GET /`            → interactive Workflow Graph + File Attention Heatmap + Step Inspector UI
//!   - `GET /api/events`  → JSON `{ "events": [...] }`
//!   - `GET /api/stream`  → Server-Sent Events live stream (updates whenever `events.jsonl` changes)
//!   - `POST /api/clear`  → truncates `events.jsonl` and returns `{ "ok": true }`
//!
//! Zero Tokio/framework bloat: uses `std::net::TcpListener` + lightweight OS threads so idle RAM
//! stays ~2–3 MB and cold startup is < 5ms.

use serde_json::{Map, Value};
use std::collections::HashMap;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, SystemTime};

const DEFAULT_PORT: u16 = 4398;

fn workflow_events_path() -> PathBuf {
    if let Ok(explicit) = env::var("PUXCODE_WORKFLOW_EVENTS_FILE") {
        if !explicit.trim().is_empty() {
            return PathBuf::from(explicit.trim());
        }
    }
    let config_home = env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let home = env::var("USERPROFILE")
                .or_else(|_| env::var("HOME"))
                .unwrap_or_else(|_| ".".to_string());
            PathBuf::from(home).join(".config")
        });
    config_home.join("opencode").join("workflow").join("events.jsonl")
}

fn ensure_events_file(path: &Path) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if !path.exists() {
        let _ = OpenOptions::new().create(true).append(true).open(path);
    }
}

/// Reads and merges start/end events by `id`, preserving insertion order (parity with `server.mjs`).
pub fn read_merged_events(path: &Path, limit: usize) -> Vec<Value> {
    let raw = match fs::read_to_string(path) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };

    let non_empty: Vec<&str> = raw
        .trim_start_matches('\u{feff}')
        .lines()
        .filter(|l| !l.trim().is_empty())
        .collect();
    let start = non_empty.len().saturating_sub(limit);

    let mut by_id: HashMap<String, Map<String, Value>> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    for line in &non_empty[start..] {
        let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let key = obj
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| {
                let ts = obj
                    .get("ts")
                    .or_else(|| obj.get("startedAt"))
                    .map(|v| v.to_string())
                    .unwrap_or_default();
                let tool = obj
                    .get("tool")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                format!("{ts}-{tool}")
            });

        if let Some(existing) = by_id.get_mut(&key) {
            for (k, v) in obj {
                existing.insert(k, v);
            }
        } else {
            order.push(key.clone());
            by_id.insert(key, obj);
        }
    }

    order
        .into_iter()
        .filter_map(|k| by_id.remove(&k).map(Value::Object))
        .collect()
}

fn events_json_payload(path: &Path) -> String {
    let events = read_merged_events(path, 300);
    serde_json::json!({ "events": events }).to_string()
}

fn file_signature(path: &Path) -> Option<(u64, SystemTime)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta.modified().ok()?;
    Some((meta.len(), mtime))
}

fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) {
    let header = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_sse(mut stream: TcpStream, events_path: PathBuf) {
    let header = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n";
    if stream.write_all(header.as_bytes()).is_err() {
        return;
    }

    let mut last_sig = file_signature(&events_path);
    let initial = format!("data: {}\n\n", events_json_payload(&events_path));
    if stream.write_all(initial.as_bytes()).is_err() || stream.flush().is_err() {
        return;
    }

    let mut heartbeat_ticks: u32 = 0;
    loop {
        thread::sleep(Duration::from_millis(250));
        let sig = file_signature(&events_path);
        if sig != last_sig {
            last_sig = sig;
            heartbeat_ticks = 0;
            let frame = format!("data: {}\n\n", events_json_payload(&events_path));
            if stream.write_all(frame.as_bytes()).is_err() || stream.flush().is_err() {
                break;
            }
        } else {
            heartbeat_ticks += 1;
            if heartbeat_ticks >= 40 {
                heartbeat_ticks = 0;
                if stream.write_all(b": keepalive\n\n").is_err() || stream.flush().is_err() {
                    break;
                }
            }
        }
    }
}

fn handle_client(mut stream: TcpStream, events_path: PathBuf) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() || request_line.is_empty() {
        return;
    }

    // Drain remaining request headers
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) if line == "\r\n" || line == "\n" => break,
            Ok(_) => {}
        }
    }

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let raw_target = parts.next().unwrap_or("/");
    let pathname = raw_target.split('?').next().unwrap_or("/");

    match (method, pathname) {
        ("GET", "/api/events") => {
            let body = events_json_payload(&events_path);
            write_http_response(&mut stream, "200 OK", "application/json", body.as_bytes());
        }
        ("GET", "/api/stream") => {
            let _ = stream.set_read_timeout(None);
            handle_sse(stream, events_path);
        }
        ("POST", "/api/clear") => {
            let _ = fs::write(&events_path, "");
            write_http_response(&mut stream, "200 OK", "application/json", br#"{"ok":true}"#);
        }
        ("GET", "/healthz") => {
            write_http_response(
                &mut stream,
                "200 OK",
                "application/json",
                br#"{"status":"ok","runtime":"rust"}"#,
            );
        }
        _ => {
            write_http_response(&mut stream, "200 OK", "text/html; charset=utf-8", HTML.as_bytes());
        }
    }
}

fn main() {
    let port: u16 = env::var("PUXCODE_WORKFLOW_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_PORT);
    let events_path = workflow_events_path();
    ensure_events_file(&events_path);

    let addr = format!("127.0.0.1:{port}");
    let listener = TcpListener::bind(&addr).unwrap_or_else(|e| {
        eprintln!("Failed to bind {addr}: {e}");
        std::process::exit(1);
    });
    println!("PuxCode Workflow Visualizer (Rust) running at http://{addr}");

    for stream in listener.incoming().flatten() {
        let path_clone = events_path.clone();
        thread::spawn(move || handle_client(stream, path_clone));
    }
}

const HTML: &str = r#"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>PuxCode · Live AI Workflow Visualizer (Rust)</title>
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
  .rust-tag { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 99px; background: rgba(227,53,13,.18); color: #fb923c; border: 1px solid rgba(251,146,60,.35); }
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
    <div class="brand"><span class="live-dot"></span> PuxCode · AI Workflow Visualizer <span class="rust-tag">RUST</span></div>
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

  function selectNode(id) { selectedId = id; render(); }

  function copyMermaid() {
    const lines = ['flowchart LR'];
    events.slice(-25).forEach((ev, i) => {
      const label = (ev.tool + (ev.target ? ': ' + ev.target.slice(0, 28) : '')).replace(/"/g, "'");
      lines.push('  N' + i + '["' + label + '"]');
      if (i > 0) lines.push('  N' + (i - 1) + ' --> N' + i);
    });
    navigator.clipboard.writeText(lines.join('\n'));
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
</html>"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_start_and_end_events_in_order() {
        let dir = env::temp_dir().join("puxcode-wf-test");
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("events.jsonl");
        let sample = [
            r#"{"id":"e1","tool":"read","category":"read","target":"a.ts","status":"running","startedAt":100}"#,
            r#"{"id":"e2","tool":"edit","category":"edit","target":"b.ts","status":"running","startedAt":120}"#,
            r#"{"id":"e1","tool":"read","status":"ok","durationMs":15}"#,
            "invalid json line should be skipped",
            r#"{"id":"e2","tool":"edit","status":"error","durationMs":42}"#,
        ]
        .join("\n");
        fs::write(&file, sample).unwrap();

        let merged = read_merged_events(&file, 300);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0]["id"], "e1");
        assert_eq!(merged[0]["status"], "ok");
        assert_eq!(merged[0]["durationMs"], 15);
        assert_eq!(merged[1]["id"], "e2");
        assert_eq!(merged[1]["status"], "error");
        assert_eq!(merged[1]["durationMs"], 42);

        let _ = fs::remove_dir_all(&dir);
    }
}
