// workflow-visualizer — OpenCode V2 live AI workflow & tool-call visualizer plugin
// Inspired by patoles/agent-flow, rishabhpoddar/agentgraph, and LangGraphics.
//
// Automatically records every AI tool call (Read, Search, Edit, Shell, Office, Memory) into
// ~/.config/opencode/workflow/events.jsonl (with automatic secret redaction) and exposes the
// `workflow_visualize` tool + `/workflow` command to inspect live flowcharts, file heatmaps,
// or open the interactive real-time web visualizer at http://127.0.0.1:4398.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const WORKFLOW_VIS_DIR = '__WORKFLOW_VIS_DIR__';
const RUST_BIN_DIR = '__RUST_BIN_DIR__';
const RUST_SERVER_EXE = path.join(RUST_BIN_DIR, process.platform === 'win32' ? 'puxcode-workflow.exe' : 'puxcode-workflow');
const SERVER_PATH = path.join(WORKFLOW_VIS_DIR, 'server.mjs');
const PORT = Number(process.env.PUXCODE_WORKFLOW_PORT || 4398);

const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const WORKFLOW_DIR = path.join(configHome, 'opencode', 'workflow');
const EVENTS_FILE = path.join(WORKFLOW_DIR, 'events.jsonl');

const SECRET_RE = /\b(sk-[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,}|Bearer\s+[A-Za-z0-9._~+/-]{20,})\b/gi;

function sanitize(value, maxLen = 280) {
  const str = (typeof value === 'string' ? value : JSON.stringify(value ?? '')).replace(SECRET_RE, '[REDACTED]');
  return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
}

function estimateTokens(value) {
  if (!value) return 0;
  const len = typeof value === 'string' ? value.length : JSON.stringify(value).length;
  return Math.max(1, Math.ceil(len / 4));
}

function classifyTool(tool) {
  const t = String(tool || '').toLowerCase();
  if (['read', 'view_file', 'list_dir'].includes(t)) return 'read';
  if (['grep', 'glob', 'search_web', 'websearch'].includes(t)) return 'search';
  if (['edit', 'write', 'patch', 'apply_patch'].includes(t)) return 'edit';
  if (['shell', 'bash', 'terminal'].includes(t)) return 'shell';
  if (t.startsWith('office')) return 'office';
  if (t.includes('memory')) return 'memory';
  return 'other';
}

const PURPOSE_LABELS = {
  read: 'Đọc file nạp vào context (Read)',
  search: 'Tìm kiếm code / web (Search)',
  edit: 'Gửi nội dung sửa / viết code (Edit/Write)',
  shell: 'Chạy lệnh & đọc log terminal (Shell)',
  office: 'Tạo / đọc tài liệu Office & PDF',
  memory: 'Đọc / lưu bộ nhớ dự án (Memory)',
  other: 'Gọi tool / MCP khác',
};

function fmtTok(n) {
  if (!n) return '0';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

function extractTarget(tool, input) {
  if (!input || typeof input !== 'object') return { target: '', file: null };
  const filePath = input.path || input.filePath || input.templatePath;
  if (typeof filePath === 'string' && filePath.trim()) {
    const clean = filePath.replaceAll('\\', '/');
    const short = clean.split('/').slice(-2).join('/');
    return { target: short, file: short };
  }
  if (typeof input.command === 'string') {
    return { target: sanitize(input.command, 60), file: null };
  }
  if (typeof input.pattern === 'string') {
    return { target: `/${input.pattern}/`, file: null };
  }
  if (typeof input.action === 'string') {
    return { target: input.action, file: null };
  }
  if (typeof input.mode === 'string') {
    return { target: input.mode, file: null };
  }
  return { target: tool, file: null };
}

function appendEvent(obj) {
  try {
    fs.mkdirSync(WORKFLOW_DIR, { recursive: true });
    fs.appendFileSync(EVENTS_FILE, JSON.stringify(obj) + '\n', 'utf8');
  } catch {}
}

function readMergedEvents(limit = 100) {
  try {
    if (!fs.existsSync(EVENTS_FILE)) return [];
    const lines = fs
      .readFileSync(EVENTS_FILE, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim());
    const byId = new Map();
    const order = [];
    for (const line of lines.slice(-limit * 2)) {
      try {
        const ev = JSON.parse(line);
        const key = ev.id || `${ev.startedAt}-${ev.tool}`;
        if (!byId.has(key)) {
          byId.set(key, { ...ev });
          order.push(key);
        } else {
          Object.assign(byId.get(key), ev);
        }
      } catch {}
    }
    return order.slice(-limit).map((k) => byId.get(k));
  } catch {
    return [];
  }
}

function isPortListening(port) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    const done = (ok) => {
      sock.removeAllListeners();
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(500);
    sock.once('connect', () => done(true));
    sock.once('error', () => done(false));
    sock.once('timeout', () => done(false));
  });
}

async function ensureServerRunning() {
  if (await isPortListening(PORT)) return true;
  if (fs.existsSync(RUST_SERVER_EXE)) {
    const child = spawn(RUST_SERVER_EXE, [], {
      cwd: RUST_BIN_DIR,
      windowsHide: true,
      stdio: 'ignore',
      detached: true,
    });
    child.unref();
  } else if (fs.existsSync(SERVER_PATH)) {
    const child = spawn('node', [SERVER_PATH], {
      cwd: WORKFLOW_VIS_DIR,
      windowsHide: true,
      stdio: 'ignore',
      detached: true,
    });
    child.unref();
  } else {
    return false;
  }
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await isPortListening(PORT)) return true;
  }
  return false;
}

const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    mode: {
      type: 'string',
      enum: ['open', 'summary', 'tokens', 'mermaid', 'heatmap', 'clear'],
      description: 'open: start live web visualizer at http://127.0.0.1:4398; summary: step timeline; tokens: detailed input/output token breakdown by purpose; mermaid: flowchart LR; heatmap: most-touched files; clear: reset trace.',
    },
    limit: {
      type: 'number',
      description: 'Max recent steps to include (default 20).',
    },
  },
};

export default {
  id: 'puxcode-workflow-visualizer',

  async setup(ctx) {
    const inflight = new Map();

    await ctx.tool.hook('execute.before', (event) => {
      if (!event?.tool || event.tool === 'workflow_visualize') return;
      const id = event.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const startedAt = Date.now();
      const category = classifyTool(event.tool);
      const { target, file } = extractTarget(event.tool, event.input);
      const inputTokens = estimateTokens(event.input);
      inflight.set(id, { startedAt, inputTokens, category });
      appendEvent({
        id,
        tool: event.tool,
        category,
        purpose: PURPOSE_LABELS[category] || PURPOSE_LABELS.other,
        target,
        file,
        status: 'running',
        startedAt,
        inputTokens,
        inputPreview: sanitize(event.input, 300),
      });
    });

    await ctx.tool.hook('execute.after', (event) => {
      if (!event?.tool || event.tool === 'workflow_visualize') return;
      const id = event.id;
      const endedAt = Date.now();
      const started = id ? inflight.get(id) : undefined;
      if (id) inflight.delete(id);
      const outputText =
        event.status === 'error'
          ? event.error?.message || 'Error'
          : typeof event.result?.content === 'string'
            ? event.result.content
            : Array.isArray(event.result?.content)
              ? event.result.content.map((p) => p?.text || '').join('\n')
              : '';
      const outputTokens = estimateTokens(outputText);
      appendEvent({
        id: id || `${endedAt}-${event.tool}`,
        tool: event.tool,
        status: event.status === 'error' ? 'error' : 'ok',
        endedAt,
        durationMs: started?.startedAt ? Math.max(0, endedAt - started.startedAt) : undefined,
        outputTokens,
        totalTokens: (started?.inputTokens || 0) + outputTokens,
        outputPreview: sanitize(outputText, 320),
      });
    });

    await ctx.tool.transform((editor) => {
      editor.add({
        name: 'workflow_visualize',
        options: { codemode: false },
        description:
          'Visualize what the AI agent is doing: launch the live interactive Workflow Graph UI (http://127.0.0.1:4398), render a Mermaid flowchart, show a step timeline, or inspect the file attention heatmap.',
        input: INPUT_SCHEMA,
        async execute(input) {
          const mode = input?.mode || 'summary';
          const limit = Math.min(60, Math.max(5, Number(input?.limit) || 20));

          if (mode === 'clear') {
            fs.mkdirSync(WORKFLOW_DIR, { recursive: true });
            fs.writeFileSync(EVENTS_FILE, '', 'utf8');
            return { content: 'Cleared AI workflow trace log.' };
          }

          const events = readMergedEvents(limit);

          if (mode === 'open') {
            const up = await ensureServerRunning();
            const url = `http://127.0.0.1:${PORT}`;
            return {
              content: up
                ? `Live AI Workflow Visualizer is running at ${url} (${events.length} recent steps recorded). Open it in your browser to watch tool calls, file heatmaps, and step timings live.`
                : `Could not start Workflow Visualizer server at ${SERVER_PATH}.`,
              isError: !up,
            };
          }

          if (!events.length) {
            return { content: 'No AI workflow steps recorded yet.' };
          }

          if (mode === 'mermaid') {
            const lines = ['```mermaid', 'flowchart LR'];
            events.forEach((ev, i) => {
              const dur = ev.durationMs != null ? ` (${ev.durationMs}ms)` : '';
              const label = `${i + 1}. ${ev.tool}${ev.target ? ': ' + ev.target.slice(0, 26) : ''}${dur}`.replace(/"/g, "'");
              lines.push(`  S${i}["${label}"]`);
              if (i > 0) lines.push(`  S${i - 1} --> S${i}`);
            });
            lines.push('```');
            return { content: lines.join('\n') };
          }

          if (mode === 'tokens') {
            const byCat = new Map();
            let sumIn = 0;
            let sumOut = 0;
            for (const ev of events) {
              const cat = ev.category || 'other';
              const iTok = Number(ev.inputTokens) || 0;
              const oTok = Number(ev.outputTokens) || 0;
              sumIn += iTok;
              sumOut += oTok;
              const cur = byCat.get(cat) || { calls: 0, inTok: 0, outTok: 0, purpose: ev.purpose || PURPOSE_LABELS[cat] || PURPOSE_LABELS.other };
              cur.calls += 1;
              cur.inTok += iTok;
              cur.outTok += oTok;
              byCat.set(cat, cur);
            }
            const grand = Math.max(1, sumIn + sumOut);
            const rows = [...byCat.entries()]
              .sort((a, b) => (b[1].inTok + b[1].outTok) - (a[1].inTok + a[1].outTok))
              .map(([cat, s]) => {
                const pct = Math.round(((s.inTok + s.outTok) / grand) * 100);
                return `| ${cat} | ${s.purpose} | ${s.calls} | ↑ ${fmtTok(s.inTok)} | ↓ ${fmtTok(s.outTok)} | ${pct}% |`;
              });
            const heaviest = [...events]
              .sort((a, b) => ((b.inputTokens || 0) + (b.outputTokens || 0)) - ((a.inputTokens || 0) + (a.outputTokens || 0)))
              .slice(0, 5)
              .map((ev) => `- **${ev.tool}** \`${ev.target || '-'}\`: ↑ ${fmtTok(ev.inputTokens || 0)} in / ↓ ${fmtTok(ev.outputTokens || 0)} out (${ev.purpose || ev.category})`);

            return {
              content: [
                `### Token Breakdown (${events.length} steps · ↑ ${fmtTok(sumIn)} input · ↓ ${fmtTok(sumOut)} output · Total ~${fmtTok(sumIn + sumOut)} tok)`,
                `- **Input tokens (↑)**: tham số AI gửi vào tool (nội dung code sửa/viết, lệnh shell, câu truy vấn).`,
                `- **Output tokens (↓)**: kết quả tool trả ngược vào context của AI (nội dung file đọc được, log terminal, kết quả tìm kiếm).`,
                '',
                '| Nhóm | Mục đích sử dụng | Lượt | ↑ Input | ↓ Output | Tỷ trọng |',
                '|---|---|---:|---:|---:|---:|',
                ...rows,
                '',
                '#### Top bước tốn token nhất',
                ...heaviest,
              ].join('\n'),
            };
          }

          if (mode === 'heatmap') {
            const counts = new Map();
            for (const ev of events) {
              if (ev.file) counts.set(ev.file, (counts.get(ev.file) || 0) + 1);
            }
            const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
            if (!sorted.length) return { content: 'No files touched in recent steps.' };
            const rows = sorted.map(([f, n]) => `- \`${f}\`: ${n}×`).join('\n');
            return { content: `### File Attention Heatmap (last ${events.length} steps)\n${rows}` };
          }

          const timeline = events
            .map((ev, i) => {
              const icon = ev.status === 'error' ? '✗' : ev.status === 'running' ? '⏳' : '✓';
              const dur = ev.durationMs != null ? ` (${ev.durationMs}ms)` : '';
              return `${i + 1}. ${icon} **${ev.tool}**${ev.target ? ` \`${ev.target}\`` : ''}${dur}`;
            })
            .join('\n');
          return { content: `### AI Workflow Timeline (${events.length} steps)\n${timeline}` };
        },
      });
    });
  },
};
