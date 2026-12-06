import test from 'node:test';
import assert from 'node:assert/strict';
import * as plugin from '../config/plugins/chat-harnesses.js';

test('GitHub Copilot has its own harness and leaves proxy models on OpenCode', () => {
  assert.equal(plugin.harnessFor('copilot-agent'), 'copilot');
  assert.equal(plugin.harnessFor('copilot-proxy'), 'opencode');
});

test('Copilot registers the signed-in account models and keeps Auto as the default', async () => {
  let authenticated = true;
  let stopped = 0;
  let listed = 0;
  const copilotSdk = {
    RuntimeConnection: { forSpawnedStdio() {} },
    CopilotClient: class {
      async start() {}
      async stop() { stopped++; }
      async getAuthStatus() { return { isAuthenticated: authenticated }; }
      async listModels() {
        listed++;
        return [
          { id: 'example-model', name: 'Example Model', capabilities: { limits: { max_context_window_tokens: 200000, max_output_tokens: 16000 } } },
          { id: 'auto', name: 'Auto' },
          { id: 'disabled-model', name: 'Disabled', policy: { state: 'disabled' } },
        ];
      }
    },
  };
  const hook = async () => {};
  const providers = [];
  const methods = [];
  const ctx = {
    provider: { transform: async (fn) => fn({ add: (provider) => providers.push(provider) }) },
    integration: { transform: async (fn) => fn({ update: () => {}, method: { update: (method) => methods.push(method) } }) },
    aisdk: { hook }, session: { hook }, permission: { hook },
  };
  const options = { executable: null, accounts: [], claudeAccounts: [], copilotSdk };
  await plugin.registerChatHarnesses(ctx, options);
  assert.deepEqual(providers[0].models.map(({ id }) => id), ['auto', 'example-model']);
  // Listed only while its Settings marker is connected, so removing it there hides it without signing gh out.
  assert.equal(providers[0].info.activation, 'auto');
  // Add account signs in to Claude in the browser through the installed script.
  const claude = methods.find((method) => method.integrationID === 'claude-agent').method;
  assert.equal(claude.type, 'command');
  assert.match(claude.command[1], /claude-login.mjs$/);
  assert.deepEqual(methods.find((method) => method.integrationID === 'copilot-agent'), {
    integrationID: 'copilot-agent',
    method: { id: 'gh-login', type: 'external', label: 'Use the GitHub CLI (gh) login on this computer' },
  });
  const { modelID, providerID, name, limit } = providers[0].models[1];
  assert.deepEqual({ modelID, providerID, name, limit }, {
    modelID: 'example-model', providerID: 'copilot-agent', name: 'Example Model', limit: { context: 200000, output: 16000 },
  });

  authenticated = false;
  await plugin.registerChatHarnesses(ctx, options);
  assert.deepEqual(providers[1].models.map(({ id }) => id), ['auto']);
  assert.equal(listed, 1);
  assert.equal(stopped, 2);
});

test('Copilot streams a native response and resumes its conversation on the next turn', async () => {
  const { CopilotHarnessModel } = await import('../config/scripts/copilot-harness.mjs');
  const sessions = [];
  const prompts = [];
  const store = new Map();
  const modelOptions = {
    directory: 'test-project', storage: { get: (key) => store.get(key), set: (key, value) => store.set(key, value) },
    openClient: () => ({
      async start() {},
      async getAuthStatus() { return { isAuthenticated: true, login: 'test-account' }; },
      createSession: async (config) => session(config, 'create'),
      resumeSession: async (id, config) => session(config, id),
      async stop() {},
    }),
  };
  function session(config, resumed) {
    sessions.push({ config, resumed });
    let onEvent;
    return {
      sessionId: 'native-session',
      on(handler) { onEvent = handler; return () => {}; },
      async sendAndWait({ prompt }) {
        prompts.push(prompt);
        onEvent({ type: 'tool.execution_start', data: { toolCallId: 'tool', toolName: 'view', arguments: { path: 'test.txt' } } });
        onEvent({ type: 'tool.execution_complete', data: { toolCallId: 'tool', success: true, result: { content: 'result' } } });
        onEvent({ type: 'assistant.message_delta', data: { messageId: 'message', deltaContent: 'Hi' } });
        onEvent({ type: 'assistant.message', data: { messageId: 'message', content: 'Hi' } });
      },
    };
  }
  for (const [expected, modelId] of [['create', 'example-model'], ['native-session', 'auto']]) {
    const selectedModel = new CopilotHarnessModel({ ...modelOptions, modelID: modelId });
    const { stream } = await selectedModel.doStream({
      headers: { 'x-puxcode-harness-kind': 'primary', 'x-opencode-session-id': 'chat' },
      prompt: [
        { role: 'system', content: 'Internal instructions' },
        { role: 'user', content: 'Previous question' },
        { role: 'assistant', content: [{ type: 'text', text: 'Previous answer' }] },
        { role: 'user', content: [{ type: 'text', text: 'Hello' }] },
      ],
    });
    const parts = await Array.fromAsync(stream);
    assert.deepEqual(parts.filter((part) => part.type === 'text-delta').map((part) => part.delta), ['Hi']);
    assert.equal(parts.find((part) => part.type === 'tool-call').providerExecuted, true);
    assert.equal(parts.find((part) => part.type === 'tool-result').isError, false);
    assert.equal(parts.at(-1).type, 'finish');
    assert.equal(sessions.at(-1).resumed, expected);
    assert.equal(sessions.at(-1).config.model, modelId);
    assert.equal(sessions.at(-1).config.workingDirectory, 'test-project');
  }
  assert.deepEqual(prompts, ['user: Previous question\n\nassistant: Previous answer\n\nuser: Hello', 'Hello']);
});

test('Cancelling Copilot interrupts the active turn and stops the runtime', async () => {
  const { CopilotHarnessModel } = await import('../config/scripts/copilot-harness.mjs');
  const started = Promise.withResolvers();
  const abort = new AbortController();
  let interrupted = false;
  let stopped = false;
  const model = new CopilotHarnessModel({
    modelID: 'auto', directory: 'test-project', storage: { get() {}, set() {} },
    openClient: () => ({
      async start() {},
      async getAuthStatus() { return { isAuthenticated: true }; },
      async createSession() {
        return {
          on() { return () => {}; },
          async sendAndWait() { started.resolve(); await new Promise(() => {}); },
          async abort() { interrupted = true; },
        };
      },
      async stop() { stopped = true; },
    }),
  });
  const { stream } = await model.doStream({
    abortSignal: abort.signal,
    headers: { 'x-puxcode-harness-kind': 'primary', 'x-opencode-session-id': 'chat' },
    prompt: [{ role: 'user', content: 'Hello' }],
  });
  const reading = Array.fromAsync(stream);
  await started.promise;
  abort.abort();
  await assert.rejects(reading, { name: 'AbortError' });
  assert.ok(interrupted && stopped);
});

test('Copilot relays shell requests to the conversation and denies unknown actions', async () => {
  const { copilotPermission } = await import('../config/scripts/copilot-harness.mjs');
  const requests = [];
  const allow = async (input) => requests.push(input);
  const shell = { kind: 'shell', fullCommandText: 'Get-Location' };
  assert.deepEqual(await copilotPermission(shell, 'chat', allow), { kind: 'approve-once' });
  assert.deepEqual(requests[0].resources, ['Get-Location']);
  assert.deepEqual(await copilotPermission(shell, 'chat', async () => { throw new Error('denied'); }), { kind: 'reject' });
  assert.deepEqual(await copilotPermission({ kind: 'unsupported' }, 'chat', allow), { kind: 'reject' });
  assert.equal(requests.length, 1);
});

test('Cancelling a Copilot approval aborts the permission request and rejects the tool', async () => {
  const { copilotPermission } = await import('../config/scripts/copilot-harness.mjs');
  const abort = new AbortController();
  const decision = copilotPermission({ kind: 'read', path: 'test.txt' }, 'chat', (_, { signal }) => new Promise((_, reject) => {
    assert.equal(signal, abort.signal);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), abort.signal);
  abort.abort();
  assert.deepEqual(await decision, { kind: 'reject' });
});
