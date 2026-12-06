import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

const runtime = await import('../config/scripts/codex-app-server.mjs').catch(() => ({}));
const plugin = await import('../config/plugins/chat-harnesses.js').catch(() => ({}));
const connections = await import('../tools/connect-chat-harnesses.mjs').catch(() => ({}));

function childProcess() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stdin = new PassThrough();
  child.kill = () => { child.killed = true; child.emit('exit', 0); };
  child.killed = false;
  return child;
}

test('Codex transport frames partial UTF-8 JSONL and routes responses by id', async () => {
  assert.equal(typeof runtime.CodexAppServer, 'function');
  const child = childProcess();
  const client = new runtime.CodexAppServer({ child });
  try {
    const a = client.call('first', {});
    const b = client.call('second', {});
    const bytes = Buffer.from(JSON.stringify({ id: 2, result: 'Tiếng Việt' }) + '\n');
    const split = bytes.indexOf(Buffer.from('ế')) + 1;
    child.stdout.write(bytes.subarray(0, split));
    child.stdout.write(bytes.subarray(split));
    child.stdout.write(JSON.stringify({ id: 1, result: 'first' }) + '\n');
    assert.deepEqual(await Promise.all([a, b]), ['first', 'Tiếng Việt']);
  } finally { client.close(); }
});

test('Codex transport rejects pending calls on abort and process exit', async () => {
  assert.equal(typeof runtime.CodexAppServer, 'function');
  const child = childProcess();
  const client = new runtime.CodexAppServer({ child });
  const abort = new AbortController();
  const a = client.call('waiting', {}, abort.signal);
  abort.abort();
  await assert.rejects(a, { name: 'AbortError' });
  const b = client.call('waiting', {});
  child.emit('exit', 1);
  await assert.rejects(b, /stopped/);
  await assert.rejects(client.call('after-exit', {}), /stopped/);
  client.close();
});

function modelFixture(events = [], { corruptThread, turnStartError } = {}) {
  const calls = [];
  const store = new Map();
  const servers = [];
  let pending = false;
  const openServer = () => {
    const server = {
      onNotification: () => {}, onRequest: async () => ({ decision: 'decline' }),
      stopped: new Promise(() => {}),
      closed: false,
      notify: (...args) => calls.push(args),
      close() { this.closed = true; },
      async call(method, params) {
        calls.push([method, params]);
        if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: params.threadId ?? 'thread-one' } };
        if (method === 'turn/start') {
          if (turnStartError) throw turnStartError;
          if (!pending) setTimeout(() => {
            if (params.threadId === corruptThread) {
              server.onNotification('turn/completed', { threadId: params.threadId, turn: {
                id: 'turn-one', status: 'failed', error: { message: 'invalid_request_error: input_image image_url normalization error' },
              } });
              return;
            }
            for (const [method, params] of events) server.onNotification(method, { threadId: 'thread-one', turnId: 'turn-one', ...params });
            server.onNotification('turn/completed', { threadId: 'thread-one', turn: { id: 'turn-one', status: 'completed' } });
          }, 0);
          return { turn: { id: 'turn-one' } };
        }
        return {};
      },
    };
    servers.push(server);
    return server;
  };
  const model = () => new runtime.CodexHarnessModel({ modelID: 'gpt-test', home: 'test-home', directory: 'test-project',
    storage: { get: async (k) => store.get(k), set: async (k, v) => store.set(k, v) }, openServer,
    assertPermission: async () => {},
  });
  const options = (kind = 'primary', signal) => ({
    headers: { 'x-opencode-session-id': 'session-one', 'x-puxcode-harness-kind': kind },
    prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }], abortSignal: signal,
  });
  return { model, options, calls, store, servers, hang: () => { pending = true; } };
}

test('Codex streams chat and native tool events, then resumes its saved thread', async () => {
  assert.equal(typeof runtime.CodexHarnessModel, 'function');
  const f = modelFixture([
    ['item/agentMessage/delta', { itemId: 'message-one', delta: 'Hello' }],
    ['item/completed', { item: { type: 'agentMessage', id: 'message-one', text: 'Hello' } }],
    ['item/started', { item: { type: 'commandExecution', id: 'cmd-one', command: 'Get-Location', cwd: 'test-project' } }],
    ['item/completed', { item: { type: 'commandExecution', id: 'cmd-one', command: 'Get-Location', aggregatedOutput: 'test-project', exitCode: 0 } }],
  ]);
  const result = await f.model().doStream(f.options());
  const parts = await Array.fromAsync(result.stream);
  assert.deepEqual(parts.filter((p) => p.type === 'text-delta').map((p) => p.delta), ['Hello']);
  assert.equal(parts.find((p) => p.type === 'tool-call').providerExecuted, true);
  assert.equal(parts.find((p) => p.type === 'tool-result').toolCallId, 'cmd-one');
  assert.equal(parts.at(-1).type, 'finish');
  assert.equal(f.servers[0].closed, true);
  await Array.fromAsync((await f.model().doStream(f.options())).stream);
  assert.equal(f.calls.filter(([m]) => m === 'thread/start').length, 1);
  assert.equal(f.calls.find(([m]) => m === 'thread/resume')[1].threadId, 'thread-one');
  const before = JSON.stringify([...f.store]);
  await Array.fromAsync((await f.model().doStream(f.options('title'))).stream);
  assert.equal(JSON.stringify([...f.store]), before, 'Utility turns must not overwrite the main thread');
  assert.equal(f.calls.filter(([m]) => m === 'thread/start').at(-1)[1].ephemeral, true);
});

test('Codex sends both pasted images as inline base64 data URLs', async () => {
  const f = modelFixture();
  const options = f.options();
  options.prompt[0].content.push(
    { type: 'file', mediaType: 'image/png', data: 'AQID' },
    { type: 'file', mediaType: 'image/jpeg', data: 'BAUG' },
  );

  await Array.fromAsync((await f.model().doStream(options)).stream);

  assert.deepEqual(f.calls.find(([method]) => method === 'turn/start')[1].input, [
    { type: 'text', text: 'Hello', text_elements: [] },
    { type: 'image', url: 'data:image/png;base64,AQID' },
    { type: 'image', url: 'data:image/jpeg;base64,BAUG' },
  ]);
});

test('A compaction of a history too long for one Codex turn keeps the newest messages and the request', async () => {
  const f = modelFixture();
  const options = f.options('compaction');
  const old = (n) => ({ role: n % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: `${n}:${'x'.repeat(300_000)}` }] });
  options.prompt = [old(0), old(1), old(2), old(3), old(4), { role: 'user', content: [{ type: 'text', text: 'Summarize this chat' }] }];
  await Array.fromAsync((await f.model().doStream(options)).stream);

  const input = f.calls.find(([method]) => method === 'turn/start')[1].input;
  const texts = input.map((part) => part.text);
  assert.match(texts[0], /^\[2 earlier messages were left out/);
  assert.equal(texts.at(-1), 'Summarize this chat');
  assert.ok(texts.some((text) => text.includes('2:')) && !texts.some((text) => text.includes('1:')));
  assert.ok(texts.join('').length <= 1_048_576);
});

test('Codex rejects oversized text before starting a native thread', async () => {
  const f = modelFixture();
  const options = f.options();
  options.prompt[0].content = [
    { type: 'text', text: 'x'.repeat(524288) },
    { type: 'text', text: 'y'.repeat(524289) },
  ];
  const { stream } = await f.model().doStream(options);
  await assert.rejects(Array.fromAsync(stream), /1,048,577 characters.*1,048,576.*workspace path/);
  assert.equal(f.servers.length, 0);
  assert.equal(f.store.size, 0);
});

test('Codex counts Unicode code points at the input limit', async () => {
  const f = modelFixture();
  const options = f.options();
  const text = '\u{1F680}'.repeat(524288) + 'x'.repeat(524288);
  options.prompt[0].content = [{ type: 'text', text }];
  await Array.fromAsync((await f.model().doStream(options)).stream);
  assert.equal(f.calls.find(([method]) => method === 'turn/start')[1].input[0].text, text);
});

test('Codex propagates terminal failures and interruptions without a success finish', async () => {
  for (const [status, error] of [['failed', { message: 'Native turn failed' }], ['interrupted', undefined]]) {
    const f = modelFixture([
      ['error', { willRetry: true, error: { message: 'Retrying' } }],
      ['turn/completed', { turn: { id: 'turn-one', status, error } }],
    ]);
    const parts = [];
    await assert.rejects(f.model().run(f.options(), new AbortController().signal, (part) => parts.push(part)),
      error ? { message: error.message } : { name: 'AbortError' });
    assert.equal(parts.some((part) => part.type === 'finish'), false);
    assert.equal(f.servers[0].closed, true);
  }
});

test('Codex does not save a thread when turn/start fails before terminal events can fire', async () => {
  const f = modelFixture([], { turnStartError: new Error('Turn rejected') });
  const parts = [];
  await assert.rejects(f.model().run(f.options(), new AbortController().signal, (part) => parts.push(part)), /Turn rejected/);
  assert.equal(parts.some((part) => part.type === 'finish'), false);
  assert.equal(f.store.size, 0);
  assert.equal(f.servers[0].closed, true);
});

test('Codex recovers an existing chat whose saved thread contains malformed images', async () => {
  const f = modelFixture([], { corruptThread: 'old-thread' });
  f.store.set('thread:session-one', { threadID: 'old-thread', home: 'test-home', directory: 'test-project' });
  const options = f.options();
  options.prompt.unshift({ role: 'user', content: [
    { type: 'file', mediaType: 'image/png', data: 'AQID' },
    { type: 'file', mediaType: 'image/jpeg', data: 'BAUG' },
  ] });

  const { stream } = await f.model().doStream(options);
  const parts = await Array.fromAsync(stream);

  assert.deepEqual(f.calls.filter(([method]) => method === 'turn/start').map(([, params]) => params.input), [
    [{ type: 'text', text: 'Hello', text_elements: [] }],
    [
      { type: 'image', url: 'data:image/png;base64,AQID' },
      { type: 'image', url: 'data:image/jpeg;base64,BAUG' },
      { type: 'text', text: 'Hello', text_elements: [] },
    ],
  ]);
  assert.equal(parts.filter((part) => part.type === 'stream-start').length, 1);
  assert.equal(parts.at(-1).type, 'finish');
  assert.equal(f.store.get('thread:session-one').threadID, 'thread-one');
  assert.equal(f.servers.every((server) => server.closed), true);
});

test('Codex cancellation interrupts the running turn and closes its process', async () => {
  assert.equal(typeof runtime.CodexHarnessModel, 'function');
  const f = modelFixture();
  f.hang();
  const abort = new AbortController();
  const { stream } = await f.model().doStream(f.options('primary', abort.signal));
  const reading = Array.fromAsync(stream);
  await new Promise((resolve) => setTimeout(resolve, 5));
  abort.abort();
  await assert.rejects(reading, { name: 'AbortError' });
  assert.equal(f.calls.some(([m]) => m === 'turn/interrupt'), true);
  assert.equal(f.servers[0].closed, true);
});

test('Codex approvals accept once, respect denials, and reject unknown requests', async () => {
  assert.equal(typeof runtime.codexApproval, 'function');
  const calls = [];
  const params = { threadId: 'thread-one', command: 'Get-Location', cwd: 'test-project' };
  const allow = async (input) => calls.push(input);
  assert.deepEqual(await runtime.codexApproval('item/commandExecution/requestApproval', params, { sessionID: 'session-one', threadID: 'thread-one', assertPermission: allow }), { decision: 'accept' });
  assert.equal(calls[0].action, 'shell');
  const deny = async () => { throw new Error('denied'); };
  assert.deepEqual(await runtime.codexApproval('item/commandExecution/requestApproval', params, { sessionID: 'session-one', threadID: 'thread-one', assertPermission: deny }), { decision: 'decline' });
  await assert.rejects(runtime.codexApproval('unknown/requestApproval', params, { sessionID: 'session-one', threadID: 'thread-one', assertPermission: allow }), /Unsupported/);
  await assert.rejects(runtime.codexApproval('item/commandExecution/requestApproval', { ...params, threadId: 'another-thread' }, { sessionID: 'session-one', threadID: 'thread-one', assertPermission: allow }), /another thread/);
});

test('Harness ownership is saved once, permits model changes, and rejects another harness or account', async () => {
  assert.equal(typeof plugin.registerChatHarnesses, 'function');
  const hooks = new Map();
  const providers = [];
  const session = { id: 'session-one', time: {}, metadata: { other: 'keep' } };
  const ctx = {
    location: { directory: 'project' }, storage: {}, permission: { hook: async (name, fn) => hooks.set(`permission.${name}`, fn) },
    provider: { transform: async (fn) => fn({ add: (p) => providers.push(p), get: () => undefined }) },
    integration: { transform: async () => {} },
    aisdk: { hook: async () => {} },
    session: {
      hook: async (name, fn) => hooks.set(name, fn),
      get: async () => session,
      update: async ({ metadata }) => { session.metadata = metadata; },
    },
  };
  await plugin.registerChatHarnesses(ctx, { executable: 'codex', accounts: [{ id: 'codex-agent', name: 'Codex Agent', home: 'home', models: [
    { slug: 'gpt-test', display_name: 'GPT Test', context_window: 128000, input_modalities: ['text'], supported_reasoning_levels: [{ effort: 'high' }] },
  ] }] });
  assert.equal(providers[0].models[0].providerID, 'codex-agent');
  const hook = hooks.get('experimental.model.resolve');
  const event = { sessionID: session.id, kind: 'primary', model: { providerID: 'codex-agent', id: 'gpt-test' } };
  await hook(event);
  assert.deepEqual(session.metadata, { other: 'keep', puxcodeHarness: { id: 'codex', providerID: 'codex-agent' } });
  await hook({ ...event, model: { providerID: 'codex-agent', id: 'gpt-another' } });
  await assert.rejects(hook({ ...event, model: { providerID: 'claude-agent', id: 'sonnet' } }), /new session/i);
  await assert.rejects(hook({ ...event, model: { providerID: 'codex-agent-work', id: 'gpt-test' } }), /new session/i);
  await hook({ ...event, kind: 'title', model: { providerID: 'openai', id: 'gpt-test' } });
  session.metadata = {};
  session.time.idle = 1;
  await assert.rejects(hook(event), /new session/i);
  await hook({ ...event, model: { providerID: 'copilot-proxy', id: 'gpt-test' } });
  assert.equal(session.metadata.puxcodeHarness.id, 'opencode');
  const approval = { metadata: { harness: 'Codex' }, effect: 'allow' };
  hooks.get('permission.evaluate')(approval);
  assert.equal(approval.effect, 'ask');
  approval.effect = 'deny';
  hooks.get('permission.evaluate')(approval);
  assert.equal(approval.effect, 'deny');
});

test('Claude connects through an external login without copying credentials or replacing an existing selection', async () => {
  assert.equal(typeof connections.syncClaudeHarness, 'function');
  const calls = [];
  const service = { api: async (...args) => calls.push(args) };
  const first = stateFile();
  await connections.syncClaudeHarness(service, { data: [] }, true, first);
  assert.deepEqual(calls[0][2].value, { type: 'external', methodID: 'claude-login' });
  assert.equal(calls[0][2].integrationID, 'claude-agent');
  calls.length = 0;
  await connections.syncClaudeHarness(service, { data: [{ integrationID: 'claude-agent' }] }, true, stateFile());
  await connections.syncClaudeHarness(service, { data: [] }, false, stateFile());
  assert.equal(calls.length, 0);
  // Removed in Settings after the first launch: the next launch leaves it removed.
  await connections.syncClaudeHarness(service, { data: [] }, true, first);
  assert.equal(calls.length, 0);
});

test("A local login's marker is named after its account unless the user named it", async () => {
  const calls = [];
  const service = { api: async (...args) => calls.push(args) };
  const credential = (id, label) => ({ id, integrationID: 'claude-agent', label, value: { type: 'external', methodID: 'claude-login' } });
  await connections.syncClaudeHarness(service, { data: [credential('generic', 'Claude Agent'), credential('mine', 'Work')] }, 'dev@example.com', stateFile());
  assert.deepEqual(calls, [['PATCH', '/api/credential/generic', { label: 'Claude · dev@example.com' }]]);
});

test('The Copilot CLI connects once with a marker named after its GitHub login', async () => {
  const file = stateFile();
  const calls = [];
  const service = { api: async (...args) => calls.push(args) };
  await connections.syncCopilotHarness(service, { data: [] }, null, file);
  assert.equal(calls.length, 0);
  await connections.syncCopilotHarness(service, { data: [] }, 'octocat', file);
  assert.deepEqual(calls[0][2].value, { type: 'external', methodID: 'gh-login' });
  assert.equal(calls[0][2].label, 'GitHub Copilot CLI · octocat');
  await connections.syncCopilotHarness(service, { data: [] }, 'octocat', file);
  assert.equal(calls.length, 1);
});

function stateFile() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-harness-')), 'connected.json');
}

test("Claude accounts added in Settings get models named as Settings names them", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-claude-'));
  const connections = [
    { type: 'credential', id: 'main', label: 'Mine', method: 'external' },
    { type: 'credential', id: 'work', label: 'Work Claude', method: 'key' },
    { type: 'credential', id: 'gone', label: 'Deleted folder', method: 'key' },
  ];
  const values = {
    main: { type: 'external', methodID: 'claude-login' },
    work: { type: 'key', key: `claude-config:${home}` },
    gone: { type: 'key', key: `claude-config:${path.join(home, 'missing')}` },
  };
  const ctx = {
    integration: {
      get: async () => ({ data: { id: 'claude-agent', connections } }),
      connection: { resolve: async (connection) => values[connection.id] },
    },
  };
  assert.deepEqual(await plugin.settingsClaudeAccounts(ctx), [{ name: path.basename(home), label: 'Work Claude', home }]);
});

test('Claude account models retain native model ids and select isolated config directories', async () => {
  const hooks = new Map();
  const base = { id: 'sonnet', modelID: 'sonnet', providerID: 'claude-agent', name: 'Sonnet', settings: { effort: 'high' } };
  let models;
  const session = { id: 'session-one', time: {}, metadata: {} };
  await plugin.registerChatHarnesses({
    provider: { transform: async (fn) => fn({ get: () => ({ models: new Map([['sonnet', base]]) }), models: { set: (_, value) => { models = value; } } }) },
    integration: { transform: async () => {} },
    session: { get: async () => session, update: async ({ metadata }) => { session.metadata = metadata; }, hook: async (name, fn) => hooks.set(name, fn) },
    permission: { hook: async () => {} },
  }, { executable: null, accounts: [], claudeAccounts: [{ name: 'claude2', home: 'C:/accounts/claude2' }] });
  assert.equal(models[1].id, 'claude2/sonnet');
  assert.equal(models[1].modelID, 'sonnet');
  assert.equal(models[1].settings.claudeConfigDir, 'C:/accounts/claude2');
  const hook = hooks.get('experimental.model.resolve');
  await hook({ sessionID: 'session-one', kind: 'primary', model: { providerID: 'claude-agent', id: 'claude2/sonnet' } });
  assert.equal(session.metadata.puxcodeHarness.account, 'claude2');
  await assert.rejects(hook({ sessionID: 'session-one', kind: 'primary', model: { providerID: 'claude-agent', id: 'sonnet' } }), /new session/i);
});
