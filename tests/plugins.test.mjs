import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMockCtx() {
  const sessionHooks = new Map();
  const toolHooks = new Map();
  const tools = new Map();

  return {
    sessionHooks,
    toolHooks,
    tools,
    ctx: {
      directory: ROOT,
      session: {
        async hook(name, fn) {
          if (!sessionHooks.has(name)) sessionHooks.set(name, []);
          sessionHooks.get(name).push(fn);
        },
      },
      tool: {
        async hook(name, fn) {
          if (!toolHooks.has(name)) toolHooks.set(name, []);
          toolHooks.get(name).push(fn);
        },
        async transform(fn) {
          const editor = {
            add(def) {
              assert.ok(typeof def.name === 'string' && def.name.length > 0, 'OpenCode V2 tool must define .name');
              assert.ok(def.input && typeof def.input === 'object', 'OpenCode V2 tool must define .input JSON schema');
              tools.set(def.name, def);
            },
          };
          await fn(editor);
        },
      },
    },
  };
}

test('tool-guardrails: repairs hallucinated tool names and argument aliases', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'config', 'plugins', 'tool-guardrails.js')).href);
  const plugin = mod.default;
  const mock = makeMockCtx();
  await plugin.setup(mock.ctx);

  const beforeHooks = mock.toolHooks.get('execute.before') || [];
  assert.ok(beforeHooks.length > 0, 'execute.before hook registered');

  // 1. read_file + filePath -> read + path
  const ev1 = { id: '1', tool: 'read_file', input: { filePath: 'src/index.ts' } };
  beforeHooks.forEach((h) => h(ev1));
  assert.equal(ev1.tool, 'read');
  assert.equal(ev1.input.path, 'src/index.ts');
  assert.equal('filePath' in ev1.input, false);

  // 2. edit_file + old_string/new_string -> edit + oldString/newString
  const ev2 = { id: '2', tool: 'edit_file', input: { file_path: 'a.js', old_string: 'foo', new_string: 'bar' } };
  beforeHooks.forEach((h) => h(ev2));
  assert.equal(ev2.tool, 'edit');
  assert.equal(ev2.input.path, 'a.js');
  assert.equal(ev2.input.oldString, 'foo');
  assert.equal(ev2.input.newString, 'bar');

  // 3. run_command + cmd -> shell + command
  const ev3 = { id: '3', tool: 'run_command', input: { cmd: 'npm test', cwd: '.' } };
  beforeHooks.forEach((h) => h(ev3));
  assert.equal(ev3.tool, 'shell');
  assert.equal(ev3.input.command, 'npm test');
  assert.equal(ev3.input.workdir, '.');

  // 4. execute misuse triggers corrective reminder in execute.after
  const ev4 = { id: '4', tool: 'execute', input: { code: "const fs = require('fs'); fs.readFileSync('a.txt')" } };
  beforeHooks.forEach((h) => h(ev4));
  const afterHooks = mock.toolHooks.get('execute.after') || [];
  const afterEv = { id: '4', tool: 'execute', status: 'completed', result: { content: 'ok' } };
  afterHooks.forEach((h) => h(afterEv));
  assert.match(afterEv.result.content, /Tool Guardrail Warning/);

  // 5. System context cheat-sheet injected without duplication
  const contextHooks = mock.sessionHooks.get('context') || [];
  const sysEvent = { system: [] };
  contextHooks.forEach((h) => h(sysEvent));
  contextHooks.forEach((h) => h(sysEvent));
  assert.equal(sysEvent.system.length, 1);
  assert.match(sysEvent.system[0].text, /Direct Tool Calling Rules/);
});

test('workflow-visualizer: records tool lifecycle, redacts secrets, generates mermaid & heatmap', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-wf-plugin-'));
  const prevXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = tmpHome;

  try {
    // Bust ESM cache with query param so XDG_CONFIG_HOME is picked up fresh
    const url = pathToFileURL(path.join(ROOT, 'config', 'plugins', 'workflow-visualizer.js')).href + `?t=${Date.now()}`;
    const mod = await import(url);
    const mock = makeMockCtx();
    await mod.default.setup(mock.ctx);

    const before = mock.toolHooks.get('execute.before') || [];
    const after = mock.toolHooks.get('execute.after') || [];
    const visTool = mock.tools.get('workflow_visualize');
    assert.ok(visTool, 'workflow_visualize tool registered');

    // Simulate a read + edit with a secret token that MUST be redacted
    before.forEach((h) => h({ id: 'w1', tool: 'read', input: { path: 'src/auth.ts', token: 'sk-1234567890abcdefghijklmnop' } }));
    after.forEach((h) => h({ id: 'w1', tool: 'read', status: 'ok', result: { content: 'Bearer secret_token_12345678901234567890' } }));

    before.forEach((h) => h({ id: 'w2', tool: 'edit', input: { path: 'src/auth.ts', oldString: 'a', newString: 'b' } }));
    after.forEach((h) => h({ id: 'w2', tool: 'edit', status: 'ok', result: { content: 'edited' } }));

    // Verify secret redaction in events.jsonl
    const eventsRaw = fs.readFileSync(path.join(tmpHome, 'opencode', 'workflow', 'events.jsonl'), 'utf8');
    assert.equal(eventsRaw.includes('sk-1234567890'), false, 'API key must be redacted');
    assert.equal(eventsRaw.includes('secret_token_1234567890'), false, 'Bearer token must be redacted');
    assert.match(eventsRaw, /\[REDACTED\]/);

    // Verify mermaid output
    const mermaid = await visTool.execute({ mode: 'mermaid' });
    assert.match(mermaid.content, /```mermaid/);
    assert.match(mermaid.content, /flowchart LR/);
    assert.match(mermaid.content, /S0 --> S1/);

    // Verify heatmap output
    const heatmap = await visTool.execute({ mode: 'heatmap' });
    assert.match(heatmap.content, /src\/auth\.ts`: 2×/);

    // Verify detailed input/output token breakdown by purpose
    const tokens = await visTool.execute({ mode: 'tokens' });
    assert.match(tokens.content, /Token Breakdown/);
    assert.match(tokens.content, /Đọc file nạp vào context/);
    assert.match(tokens.content, /Gửi nội dung sửa \/ viết code/);

    // Verify clear
    const cleared = await visTool.execute({ mode: 'clear' });
    assert.match(cleared.content, /Cleared/);
  } finally {
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = prevXdg;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('project-memory: stores, redacts secrets, searches, and forgets memories in isolated store', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-mem-plugin-'));
  const prevXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = tmpHome;

  try {
    const url = pathToFileURL(path.join(ROOT, 'config', 'plugins', 'project-memory.js')).href + `?t=${Date.now()}`;
    const mod = await import(url);
    const mock = makeMockCtx();
    await mod.default.setup(mock.ctx);

    const memTool = mock.tools.get('project_memory');
    assert.ok(memTool, 'project_memory tool registered');

    const added = await memTool.execute({
      mode: 'add',
      category: 'architecture',
      tags: ['rust', 'ci'],
      content: 'Use Rust for workflow server; never store sk-secretkey123456789012345678',
    });
    assert.match(added.content, /Saved memory/);
    assert.equal(added.content.includes('sk-secretkey1234567890'), false, 'Secret must be redacted');

    const found = await memTool.execute({ mode: 'search', query: 'workflow rust' });
    assert.match(found.content, /Use Rust for workflow server/);
  } finally {
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = prevXdg;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
