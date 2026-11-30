import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const source = fs.readFileSync(new URL('../vscode-extension/extension.js', import.meta.url), 'utf8');
const manifest = require('../vscode-extension/package.json');

function openSidebar(t, { readyAt, fails = false, nested = false, port = 4096, launcher }) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-extension-test-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const repo = nested ? path.join(workspace, 'puxcode') : workspace;
  fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'puxcode.ps1'), launcher ?? '');
  let elapsed = 0;
  let startup;
  let provider;
  let terminal;
  const commands = new Map();
  const webview = { html: '', onDidReceiveMessage() {} };
  const output = { append() {}, appendLine() {}, dispose() {} };
  const vscode = {
    workspace: {
      workspaceFolders: [{ uri: { fsPath: workspace } }],
      getConfiguration: () => ({ get: (key) => key === 'port' ? port : undefined }),
    },
    StatusBarAlignment: { Right: 1 },
    window: {
      registerWebviewViewProvider(_id, value) { provider = value; },
      createStatusBarItem: () => ({ show() {} }),
      createOutputChannel: () => output,
      createTerminal(options) {
        terminal = { options, show() {}, sendText: (text) => { terminal.text = text; } };
        return terminal;
      },
    },
    commands: { registerCommand: (id, handler) => commands.set(id, handler) },
  };
  const exports = {};
  vm.runInNewContext(source, {
    exports, process: { platform: 'win32', env: process.env }, Buffer, Date: { now: () => elapsed },
    setTimeout(callback, delay) {
      elapsed += delay;
      if (launcher) return globalThis.setTimeout(callback, delay);
      queueMicrotask(callback);
    },
    require(id) {
      if (id === 'vscode') return vscode;
      if (id === 'node:os') return { homedir: () => workspace };
      if (id === 'node:child_process' && launcher) return require(id);
      if (id === 'node:child_process') return {
        spawn(_command, args) {
          startup = args;
          const child = new EventEmitter();
          child.exitCode = null;
          child.signalCode = null;
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          child.unref = () => {};
          if (fails) queueMicrotask(() => {
            child.exitCode = 1;
            child.emit('exit', 1, null);
          });
          return child;
        },
      };
      if (id === 'node:net') return {
        createConnection({ port }) {
          const socket = new EventEmitter();
          socket.setTimeout = () => {};
          socket.destroy = () => {};
          queueMicrotask(() => socket.emit(port !== 4397 && elapsed >= readyAt ? 'connect' : 'error'));
          return socket;
        },
      };
      if (id === 'node:http') return {
        request(_url, _options, callback) {
          const request = new EventEmitter();
          request.end = () => queueMicrotask(() => {
            const response = {
              statusCode: elapsed >= readyAt ? 200 : 503,
              headers: { 'content-type': 'text/html' },
              resume() {},
            };
            callback(response);
          });
          return request;
        },
      };
      return require(id);
    },
  });
  exports.activate({ extensionPath: workspace, subscriptions: [] });
  provider.resolveWebviewView({ webview, onDidDispose() {} });
  return { repo, webview, elapsed: () => elapsed, startup: () => startup, commands, terminal: () => terminal };
}

test('Copilot provider action connects to the sidebar web server on its configured port', async (t) => {
  const { repo, commands, terminal } = openSidebar(t, { readyAt: 0, port: 4196 });
  await commands.get('puxcode.copilotAuth')();
  assert.equal(terminal().options.cwd, repo);
  assert.match(terminal().text, /-Web -CopilotAuth -NoBrowser -NoShortcut -WebPort 4196$/);
  assert.ok(manifest.contributes.menus['view/title'].some(({ command, when }) =>
    command === 'puxcode.copilotAuth' && when === 'view == puxcode.sidebarView'));
});

test('Copilot harness sign-in opens the native login command', async (t) => {
  const { commands, terminal } = openSidebar(t, { readyAt: 0 });
  await commands.get('puxcode.copilotHarnessLogin')();
  assert.match(terminal().text, /-CopilotHarnessLogin$/);
});

test('first startup opens the webview when setup takes longer than 90 seconds', async (t) => {
  const { webview } = openSidebar(t, { readyAt: 100_000 });
  await setImmediate();
  assert.ok(webview.html.includes('<iframe'), 'sidebar opens the web app');
});

test('a failed startup promptly offers to try again', async (t) => {
  const { webview, elapsed } = openSidebar(t, { readyAt: Infinity, fails: true });
  await setImmediate();
  assert.match(webview.html, /Try again/);
  assert.ok(elapsed() < 5_000);
});

test('startup discovers the clone inside a parent workspace and uses the configured port', async (t) => {
  const { repo, webview, startup } = openSidebar(t, { readyAt: 2_000, nested: true, port: 4196 });
  await setImmediate();
  assert.ok(startup().includes(path.join(repo, 'puxcode.ps1')));
  assert.deepEqual(Array.from(startup().slice(-2)), ['-WebPort', '4196']);
  assert.match(webview.html, /127\.0\.0\.1:4196/);
});

test('Windows executes the PowerShell launcher and reports its real exit code', { skip: process.platform !== 'win32' }, async (t) => {
  const { webview } = openSidebar(t, {
    readyAt: Infinity,
    launcher: 'param([switch]$Web, [switch]$NoBrowser, [switch]$Headless)\nexit 19\n',
  });
  for (let i = 0; i < 100 && !webview.html.includes('Try again'); i++) {
    await delay(100);
  }
  assert.ok(webview.html.includes('The launcher exited (19).'), 'sidebar reports the exit code from the script');
});
