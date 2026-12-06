import { pathToFileURL } from 'node:url';

const sdkEntry = "__COPILOT_SDK_ENTRY__";
const sdkURL = sdkEntry.startsWith('__')
  ? new URL('../../.deps/copilot-harness/node_modules/@microsoft/copilot-sdk/dist/index.js', import.meta.url)
  : pathToFileURL(sdkEntry);

export async function loadCopilotSdk() {
  try {
    return await import(sdkURL.href);
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' && !error.message?.includes('Cannot find module')) throw error;
  }
}

export function createCopilotClient(sdk) {
  return new sdk.CopilotClient({
    mode: 'coding-agent', runtime: sdk.RuntimeConnection.forSpawnedStdio(),
  });
}

// The Copilot CLI's models and the GitHub login they belong to; without a login it lists none.
export async function listCopilotModels(sdk) {
  const client = createCopilotClient(sdk);
  let timer;
  try {
    const load = async () => {
      await client.start();
      const { isAuthenticated, login } = await client.getAuthStatus();
      return isAuthenticated ? { login, models: await client.listModels() } : { models: [] };
    };
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Copilot model discovery timed out')), 8000);
    });
    return await Promise.race([load(), timeout]);
  } finally {
    clearTimeout(timer);
    await client.stop().catch(() => {});
  }
}

export async function copilotPermission(request, sessionID, assertPermission, signal) {
  const actions = {
    shell: ['shell', request.fullCommandText],
    write: ['edit', request.fileName],
    read: ['read', request.path],
    url: ['webfetch', request.url],
    mcp: ['mcp', request.serverName && request.toolName && `${request.serverName}/${request.toolName}`],
  };
  const [action, resource] = Object.hasOwn(actions, request.kind) ? actions[request.kind] : [];
  if (!sessionID || !resource || signal?.aborted) return { kind: 'reject' };
  try {
    await assertPermission({ sessionID, action, resources: [resource], save: [], metadata: {
      harness: 'GitHub Copilot', command: request.fullCommandText, diff: request.diff, reason: request.intention,
    } }, { signal });
    return { kind: signal?.aborted ? 'reject' : 'approve-once' };
  } catch {
    return { kind: 'reject' };
  }
}

function promptText(messages, primary, resumed) {
  const latest = primary && messages.findLast((message) => message.role === 'user');
  if (primary && !latest) throw new Error('GitHub Copilot received no input.');
  if (Array.isArray(latest?.content) && latest.content.some((part) => part.type === 'file')) {
    throw new Error('The GitHub Copilot harness accepts text. Refer to workspace files by path.');
  }
  // A fork has visible history without a native session ID of its own.
  const input = !primary ? messages : resumed ? [latest] : messages.filter(({ role }) => role === 'user' || role === 'assistant');
  const text = input.map(({ role, content }) => {
    const body = typeof content === 'string' ? content : content.filter((part) => part.type === 'text').map((part) => part.text).join('\n');
    return body && (primary && input.length === 1 ? body : `${role}: ${body}`);
  }).join('\n\n');
  if (!text.trim()) throw new Error('GitHub Copilot received no input.');
  return text;
}

export class CopilotHarnessModel {
  specificationVersion = 'v3';
  provider = 'copilot-agent';
  supportedUrls = {};

  constructor({ modelID, directory, storage, assertPermission, skillsDirectory, openClient }) {
    this.modelId = modelID;
    Object.assign(this, { directory, storage, assertPermission, skillsDirectory, openClient });
  }

  async doGenerate() { throw new Error('GitHub Copilot harness supports streaming only'); }

  async doStream(options) {
    const abort = new AbortController();
    const signal = options.abortSignal ? AbortSignal.any([abort.signal, options.abortSignal]) : abort.signal;
    let task;
    const stream = new ReadableStream({
      start: (controller) => {
        task = this.run(options, signal, (part) => { if (!signal.aborted) controller.enqueue(part); }).then(
          () => { if (!abort.signal.aborted) controller.close(); },
          (error) => { if (!abort.signal.aborted) controller.error(error); },
        );
      },
      cancel: () => { abort.abort(); return task; },
    });
    return { stream };
  }

  async run(options, signal, emit) {
    signal.throwIfAborted();
    const primary = options.headers?.['x-puxcode-harness-kind'] === 'primary';
    const sessionID = primary ? options.headers?.['x-opencode-session-id'] : undefined;
    if (primary && !sessionID) throw new Error('GitHub Copilot needs a PuxCode session.');
    const key = sessionID && `copilot-session:${sessionID}`;
    const saved = key && await this.storage.get(key);
    const prompt = promptText(options.prompt, primary, Boolean(saved));
    const client = this.openClient();
    let session;
    let unsubscribe;
    let rejectAbort;
    const aborted = new Promise((_, reject) => { rejectAbort = reject; });
    aborted.catch(() => {});
    const interrupt = () => {
      if (session) void session.abort().catch(() => {});
      rejectAbort(signal.reason);
    };
    signal.addEventListener('abort', interrupt, { once: true });

    try {
      signal.throwIfAborted();
      emit({ type: 'stream-start', warnings: [] });
      await Promise.race([client.start(), aborted]);
      const auth = await Promise.race([client.getAuthStatus(), aborted]);
      if (!auth.isAuthenticated) throw new Error('Sign in with `copilot login` before using the GitHub Copilot harness.');
      const account = `${auth.host ?? 'github.com'}/${auth.login ?? ''}`;
      if (saved && (saved.account !== account || saved.directory !== this.directory)) {
        throw new Error('This Copilot conversation belongs to another account or folder. Start a new session.');
      }
      const config = {
        model: this.modelId, clientName: 'puxcode', workingDirectory: this.directory,
        events: { streaming: true, includeSubAgentStreamingEvents: false },
        permissions: { mode: 'manual', onRequest: (request) => copilotPermission(request, sessionID, this.assertPermission, signal) },
        ...(primary ? {
          skills: { directories: [this.skillsDirectory].filter(Boolean) },
          systemMessage: { mode: 'append', content: 'You are running inside PuxCode. Follow the workspace instructions and communicate through this conversation.' },
        } : { tools: { availableTools: [] }, skills: { enabled: false }, state: { infiniteSessions: { enabled: false } } }),
      };
      session = await Promise.race([saved
        ? client.resumeSession(saved.sessionId, config)
        : client.createSession(primary ? { ...config, name: 'PuxCode conversation' } : config), aborted]);
      if (key && !saved) await this.storage.set(key, { sessionId: session.sessionId, account, directory: this.directory });
      signal.throwIfAborted();

      const text = new Set();
      const finished = new Set();
      const tools = new Map();
      const append = (id, delta) => {
        if (!delta || finished.has(id)) return;
        if (!text.has(id)) { text.add(id); emit({ type: 'text-start', id }); }
        emit({ type: 'text-delta', id, delta });
      };
      const endText = (id) => {
        if (text.delete(id)) emit({ type: 'text-end', id });
        finished.add(id);
      };
      const event = ({ type, data, agentId }) => {
        if (agentId) return;
        if (type === 'assistant.message_delta') append(data.messageId, data.deltaContent);
        else if (type === 'assistant.message') {
          if (!text.has(data.messageId)) append(data.messageId, data.content);
          endText(data.messageId);
        } else if (type === 'tool.execution_start' && !tools.has(data.toolCallId)) {
          tools.set(data.toolCallId, data.toolName);
          emit({ type: 'tool-call', toolCallId: data.toolCallId, toolName: data.toolName, input: JSON.stringify(data.arguments ?? {}), providerExecuted: true });
        } else if (type === 'tool.execution_complete' && tools.has(data.toolCallId)) {
          const toolName = tools.get(data.toolCallId);
          tools.delete(data.toolCallId);
          emit({ type: 'tool-result', toolCallId: data.toolCallId, toolName, result: data.result ?? data.error ?? '', isError: !data.success });
        }
      };
      unsubscribe = session.on(event);
      const result = await Promise.race([session.sendAndWait({ prompt }, 30 * 60_000), aborted]);
      if (result) event(result);
      signal.throwIfAborted();
      for (const id of text) endText(id);
      emit({
        type: 'finish', finishReason: { unified: 'stop', raw: 'completed' },
        usage: { inputTokens: { total: undefined }, outputTokens: { total: undefined } },
      });
    } finally {
      signal.removeEventListener('abort', interrupt);
      unsubscribe?.();
      await client.stop().catch(() => {});
    }
  }
}
