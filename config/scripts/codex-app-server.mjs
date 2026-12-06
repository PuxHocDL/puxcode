// Codex's native harness behind OpenCode's streaming model interface. No tokens are read here.
import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Codex app-server counts the Unicode code points across all text items in turn/start.
const MAX_TURN_TEXT_CHARS = 1_048_576;

export function findCodex() {
  const where = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['codex'], { encoding: 'utf8', windowsHide: true });
  return (where.stdout ?? '').split(/\r?\n/).map((s) => s.trim()).find((s) => process.platform !== 'win32' || /\.(cmd|exe)$/i.test(s));
}

export function codexHomes() {
  const home = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
  const extras = path.join(os.homedir(), '.codex-accounts');
  return [{ id: 'codex-agent', name: 'Codex Agent', home }, ...(fs.existsSync(extras)
    ? fs.readdirSync(extras, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[a-z0-9][a-z0-9-]*$/i.test(e.name))
      .map((e) => ({ id: `codex-agent-${e.name}`, name: `Codex Agent · ${e.name}`, home: path.join(extras, e.name) })) : [])]
    .flatMap((account) => {
      try {
        if (!fs.existsSync(path.join(account.home, 'auth.json'))) return [];
        const cache = JSON.parse(fs.readFileSync(path.join(account.home, 'models_cache.json'), 'utf8'));
        return [{ ...account, models: cache.models.filter((m) => m.visibility === 'list' && m.supported_in_api === true) }];
      } catch { return []; }
    });
}

export class CodexAppServer {
  constructor({ child, home, executable = findCodex(), cwd, timeout = 30000 } = {}) {
    if (!child) {
      if (!executable || /["\r\n]/.test(executable)) throw new Error('Codex is not installed. Sign in with Codex first.');
      const windows = process.platform === 'win32';
      child = windows
        ? spawn(`"${executable}" app-server --listen stdio://`, { shell: true, windowsHide: true, cwd, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, CODEX_HOME: home } })
        : spawn(executable, ['app-server', '--listen', 'stdio://'], { cwd, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, CODEX_HOME: home } });
    }
    this.child = child;
    this.timeout = timeout;
    this.pending = new Map();
    this.next = 0;
    this.onNotification = () => {};
    this.onRequest = async () => { throw new Error('Unsupported Codex request'); };
    this.stopped = new Promise((resolve) => { this.resolveStopped = resolve; });
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += decoder.write(chunk);
      if (buffer.length > 16 * 1024 * 1024) return this.fail(new Error('Codex sent an oversized message'));
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        try { this.receive(JSON.parse(line)); }
        catch { this.fail(new Error('Codex sent an invalid protocol message')); }
      }
    });
    child.on('error', () => this.fail(new Error('Could not start Codex app-server')));
    child.on('exit', () => this.fail(new Error('Codex app-server stopped')));
    child.stdin.on('error', () => this.fail(new Error('Codex app-server input closed')));
  }

  fail(error) {
    if (this.error) return;
    this.error = error;
    for (const waiter of this.pending.values()) waiter.reject(error);
    this.pending.clear();
    this.resolveStopped(error);
  }

  write(message) {
    if (this.error) throw this.error;
    this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  receive(message) {
    if (message.method && message.id != null) {
      Promise.resolve().then(() => this.onRequest(message.method, message.params)).then(
        (result) => { if (!this.error) this.write({ id: message.id, result }); },
        () => { if (!this.error) this.write({ id: message.id, error: { code: -32601, message: 'Unsupported or rejected request' } }); },
      ).catch(() => {});
    } else if (message.method) this.onNotification(message.method, message.params);
    else {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      if (message.error) waiter.reject(new Error(message.error.message ?? 'Codex request failed'));
      else waiter.resolve(message.result);
    }
  }

  call(method, params, signal) {
    if (this.error) return Promise.reject(this.error);
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const finish = (fn, value) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        this.pending.delete(id);
        fn(value);
      };
      const abort = () => finish(reject, signal.reason);
      const timer = setTimeout(() => finish(reject, new Error(`Codex ${method} timed out`)), this.timeout);
      this.pending.set(id, { resolve: (v) => finish(resolve, v), reject: (e) => finish(reject, e) });
      signal?.addEventListener('abort', abort, { once: true });
      try { this.write({ id, method, params }); }
      catch (error) { finish(reject, error); }
    });
  }

  notify(method, params) { this.write({ method, ...(params === undefined ? {} : { params }) }); }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.fail(new Error('Codex app-server stopped'));
    this.child.stdin.end();
    if (process.platform === 'win32' && this.child.pid) {
      spawnSync('taskkill', ['/pid', String(this.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else this.child.kill();
  }
}

export async function codexApproval(method, params, { sessionID, threadID, assertPermission, changes = [] }) {
  if (params.threadId !== threadID) throw new Error('Codex requested approval for another thread');
  let action;
  let resources;
  if (method === 'item/commandExecution/requestApproval' && typeof params.command === 'string') {
    action = 'shell';
    resources = [params.command];
  } else if (method === 'item/fileChange/requestApproval' && changes.length) {
    action = 'edit';
    resources = changes.map((c) => c.path);
  } else throw new Error(`Unsupported Codex request: ${method}`);
  if (!sessionID) return { decision: 'decline' };
  try {
    await assertPermission({ sessionID, action, resources, save: [], metadata: { command: params.command, cwd: params.cwd, reason: params.reason, changes, harness: 'Codex' } });
    return { decision: 'accept' };
  } catch { return { decision: 'decline' }; }
}

function codexInput(prompt, history) {
  const messages = history ? prompt.filter((m) => m.role !== 'system') : [prompt.findLast((m) => m.role === 'user')].filter(Boolean);
  // A replayed history (a compaction, or a chat whose Codex thread is gone) can outgrow one turn. The oldest messages
  // go first; the last one, which says what to do with the rest, always stays.
  const kept = history ? recentMessages(messages) : { messages, omitted: 0 };
  const input = kept.omitted
    ? [{ type: 'text', text: `[${kept.omitted} earlier messages were left out to fit Codex's input limit.]`, text_elements: [] }]
    : [];
  for (const message of kept.messages) {
    for (const part of typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content) {
      if (part.type === 'text') input.push({ type: 'text', text: history && message.role !== 'user' ? `${message.role}: ${part.text}` : part.text, text_elements: [] });
      else if (part.type === 'file' && part.mediaType?.startsWith('image/')) {
        const data = part.data instanceof URL ? part.data.href : part.data;
        const base64 = typeof data === 'string'
          ? data.replace(/^data:image\/[^;,]+;base64,/i, '')
          : Buffer.from(data).toString('base64');
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error('Codex needs an inline image. Paste or upload the image instead of linking to it.');
        input.push({ type: 'image', url: `data:${part.mediaType};base64,${base64}` });
      } else if (part.type === 'file') throw new Error('Codex harness accepts image attachments. Reference other files by their workspace path.');
      else if (history && part.type === 'tool-result') input.push({ type: 'text', text: `${part.toolName}: ${JSON.stringify(part.output)}`, text_elements: [] });
    }
  }
  if (!input.length) throw new Error('Codex received no user input');
  const text = input.filter((part) => part.type === 'text');
  if (text.reduce((length, part) => length + part.text.length, 0) > MAX_TURN_TEXT_CHARS) {
    let characters = 0;
    for (const part of text) {
      for (const _ of part.text) characters++;
    }
    if (characters > MAX_TURN_TEXT_CHARS) {
      throw new Error(`Codex input contains ${characters.toLocaleString('en-US')} characters. The limit is 1,048,576 per turn. Shorten the message or refer to large content by workspace path. If a short message still fails, start a new chat to avoid replaying its history.`);
    }
  }
  return input;
}

// The newest messages whose text fits in one Codex turn, keeping at least the last message.
function recentMessages(messages) {
  const length = (message) => (typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content)
    .reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : part.type === 'tool-result' ? JSON.stringify(part.output ?? '').length + 64 : 0), 64);
  let total = 0;
  let start = messages.length;
  while (start > 0) {
    const next = total + length(messages[start - 1]);
    if (next > MAX_TURN_TEXT_CHARS - 256 && start < messages.length) break;
    total = next;
    start--;
  }
  return { messages: messages.slice(start), omitted: start };
}

function toolItem(item) {
  if (item.type === 'commandExecution') return { name: 'shell', input: { command: item.command, cwd: item.cwd }, result: item.aggregatedOutput ?? '', error: item.status === 'failed' || (item.exitCode != null && item.exitCode !== 0) };
  if (item.type === 'fileChange') return { name: 'edit', input: { changes: item.changes }, result: { changes: item.changes }, error: item.status === 'failed' || item.status === 'declined' };
  if (item.type === 'mcpToolCall') return { name: `${item.server}/${item.tool}`, input: item.arguments ?? {}, result: item.result ?? item.error ?? '', error: item.status === 'failed' };
  if (item.type === 'webSearch') return { name: 'web_search', input: { query: item.query }, result: item.action ?? '', error: false };
}

export class CodexHarnessModel {
  specificationVersion = 'v3';
  provider = 'codex-agent';
  supportedUrls = {};

  constructor({ modelID, providerID = 'codex-agent', home, directory, storage, assertPermission, openServer = (options) => new CodexAppServer(options) }) {
    this.modelId = modelID;
    this.provider = providerID;
    Object.assign(this, { home, directory, storage, assertPermission, openServer });
  }

  async doGenerate() { throw new Error('Codex harness supports streaming only'); }

  async doStream(options) {
    const abort = new AbortController();
    const signal = options.abortSignal ? AbortSignal.any([abort.signal, options.abortSignal]) : abort.signal;
    const stream = new ReadableStream({
      start: (controller) => {
        this.run(options, signal, (part) => { if (!signal.aborted) controller.enqueue(part); }).then(
          () => { if (!signal.aborted) controller.close(); else controller.error(signal.reason); },
          (error) => { if (!abort.signal.aborted) controller.error(error); },
        );
      },
      cancel: () => abort.abort(),
    });
    return { stream };
  }

  async run(options, signal, emit, rebuildHistory = false) {
    signal.throwIfAborted();
    const primary = options.headers?.['x-puxcode-harness-kind'] === 'primary';
    const sessionID = primary ? options.headers?.['x-opencode-session-id'] : undefined;
    if (primary && !sessionID) throw new Error('Codex harness needs an OpenCode session');
    const key = sessionID && `thread:${sessionID}`;
    const saved = key && !rebuildHistory ? await this.storage.get(key) : undefined;
    if (saved && (saved.home !== this.home || saved.directory !== this.directory)) throw new Error('This Codex session belongs to another account or folder. Start a new session.');
    const input = codexInput(options.prompt, !saved);
    signal.throwIfAborted();
    const server = this.openServer({ home: this.home, cwd: this.directory });
    let threadID;
    let turnID;
    let turnActivity = false;
    const text = new Map();
    const reasoning = new Set();
    const tools = new Map();
    let usage = {};
    let finish;
    let fail;
    const completed = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    // Early failure/abort can precede the turn/start response.
    completed.catch(() => {});
    const interrupt = () => {
      if (threadID && turnID) void server.call('turn/interrupt', { threadId: threadID, turnId: turnID }).catch(() => {});
      fail(signal.reason);
    };
    signal.addEventListener('abort', interrupt, { once: true });
    try {
      signal.throwIfAborted();
      if (!rebuildHistory) emit({ type: 'stream-start', warnings: [] });
      await server.call('initialize', { clientInfo: { name: 'puxcode', title: 'PuxCode', version: '1.0.0' }, capabilities: { experimentalApi: true, requiredHumanApproval: true, requestAttestation: false } }, signal);
      server.notify('initialized');
      const settings = { model: this.modelId, cwd: this.directory, sandbox: primary ? 'workspace-write' : 'read-only', approvalPolicy: primary ? 'on-request' : 'never',
        developerInstructions: primary ? 'You are running inside PuxCode. Communicate with the user through this conversation. Use your native tools and follow the workspace instructions.' : options.prompt.filter((m) => m.role === 'system').map((m) => m.content).join('\n') };
      const thread = saved
        ? await server.call('thread/resume', { threadId: saved.threadID, ...settings }, signal)
        : await server.call('thread/start', { ...settings, ephemeral: !primary }, signal);
      threadID = thread.thread.id;
      server.onRequest = (method, params) => {
        turnActivity = true;
        return codexApproval(method, params, { sessionID, threadID, assertPermission: this.assertPermission, changes: tools.get(params.itemId)?.changes ?? [] });
      };
      const startText = (id) => {
        turnActivity = true;
        if (!text.has(id)) { text.set(id, ''); emit({ type: 'text-start', id }); }
      };
      server.onNotification = (method, params) => {
        if (params?.threadId !== threadID) return;
        if (params.turnId && turnID && params.turnId !== turnID) return;
        if (method === 'item/agentMessage/delta') {
          startText(params.itemId);
          text.set(params.itemId, text.get(params.itemId) + params.delta);
          emit({ type: 'text-delta', id: params.itemId, delta: params.delta });
        } else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
          turnActivity = true;
          const id = params.itemId;
          if (!reasoning.has(id)) { reasoning.add(id); emit({ type: 'reasoning-start', id }); }
          emit({ type: 'reasoning-delta', id, delta: params.delta });
        } else if (method === 'item/started' || method === 'item/completed') {
          const item = params.item;
          if (item.type === 'agentMessage' && method === 'item/completed') {
            startText(item.id);
            if (!text.get(item.id) && item.text) emit({ type: 'text-delta', id: item.id, delta: item.text });
            emit({ type: 'text-end', id: item.id });
            text.delete(item.id);
          } else if (item.type === 'reasoning' && method === 'item/completed' && reasoning.delete(item.id)) emit({ type: 'reasoning-end', id: item.id });
          else {
            const tool = toolItem(item);
            if (!tool) return;
            turnActivity = true;
            if (!tools.has(item.id)) emit({ type: 'tool-call', toolCallId: item.id, toolName: tool.name, input: JSON.stringify(tool.input), providerExecuted: true });
            tools.set(item.id, item);
            if (method === 'item/completed') emit({ type: 'tool-result', toolCallId: item.id, toolName: tool.name, result: tool.result, isError: tool.error });
          }
        } else if (method === 'thread/tokenUsage/updated') usage = params.tokenUsage?.last ?? {};
        else if (method === 'turn/completed') {
          if (turnID && params.turn.id !== turnID) return;
          if (params.turn.status === 'failed') fail(new Error(params.turn.error?.message ?? 'Codex turn failed'));
          else if (params.turn.status === 'interrupted') fail(new DOMException('Codex turn interrupted', 'AbortError'));
          else finish();
        } else if (method === 'error' && !params.willRetry) fail(new Error(params.error?.message ?? 'Codex failed'));
      };
      const result = await server.call('turn/start', { threadId: threadID, model: this.modelId, input, effort: options.providerOptions?.[this.provider]?.reasoningEffort ?? null }, signal);
      turnID = result.turn.id;
      if (key) await this.storage.set(key, { threadID, home: this.home, directory: this.directory });
      await Promise.race([completed, server.stopped.then((error) => { throw error; })]);
      signal.throwIfAborted();
      for (const id of text.keys()) emit({ type: 'text-end', id });
      for (const id of reasoning) emit({ type: 'reasoning-end', id });
      emit({ type: 'finish', finishReason: { unified: 'stop', raw: 'completed' }, usage: {
        inputTokens: { total: usage.inputTokens, noCache: usage.inputTokens == null ? undefined : usage.inputTokens - (usage.cachedInputTokens ?? 0), cacheRead: usage.cachedInputTokens, cacheWrite: usage.cacheWriteInputTokens },
        outputTokens: { total: usage.outputTokens, text: usage.outputTokens == null ? undefined : usage.outputTokens - (usage.reasoningOutputTokens ?? 0), reasoning: usage.reasoningOutputTokens },
      } });
      return;
    } catch (error) {
      // Legacy threads can replay malformed image URLs even on a text-only follow-up.
      if (!saved || !turnID || turnActivity || signal.aborted || !error?.message?.includes('input_image image_url normalization error')) throw error;
    } finally {
      signal.removeEventListener('abort', interrupt);
      server.close();
    }
    return this.run(options, signal, emit, true);
  }
}
