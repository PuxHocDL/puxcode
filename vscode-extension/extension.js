const vscode = require('vscode');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

/** @type {vscode.WebviewPanel | undefined} */
let activePanel;
/** @type {vscode.WebviewView | undefined} */
let activeSidebarView;
const webStartups = new Map();
let output;
let extensionContext;
let repoInstall;
const repoUrl = 'https://github.com/PuxHocDL/puxcode.git';

function hasLauncher(dir) {
  try { return Boolean(dir && fs.statSync(path.join(dir, 'puxcode.ps1'), { throwIfNoEntry: false })?.isFile()); }
  catch { return false; }
}

function findRepo() {
  const cfg = vscode.workspace.getConfiguration('puxcode');
  const home = os.homedir();
  const candidates = [
    cfg.get('repoPath'),
    extensionContext.globalState.get('selectedRepoPath'),
    ...(vscode.workspace.workspaceFolders ?? []).flatMap(({ uri }) => [uri.fsPath, path.join(uri.fsPath, 'puxcode')]),
    path.join(home, 'Desktop', 'Free Agent', 'puxcode'),
    path.join(home, 'Desktop', 'puxcode'),
    path.join(home, 'puxcode'),
    path.join(extensionContext.globalStorageUri.fsPath, 'puxcode'),
  ];
  return candidates.find(hasLauncher);
}

function installRepo() {
  if (repoInstall) return repoInstall;
  const storage = extensionContext.globalStorageUri.fsPath;
  const destination = path.join(storage, 'puxcode');
  repoInstall = (async () => {
    if (hasLauncher(destination)) return;
    if (fs.existsSync(destination)) throw new Error('The managed PuxCode folder already exists. Choose an existing PuxCode folder to continue.');
    fs.mkdirSync(storage, { recursive: true });
    const staging = fs.mkdtempSync(path.join(storage, 'download-'));
    const checkout = path.join(staging, 'puxcode');
    try {
      output.appendLine('Downloading PuxCode from GitHub...');
      await new Promise((resolve, reject) => {
        cp.execFile('git', ['clone', '--depth', '1', repoUrl, checkout], { windowsHide: true, timeout: 300_000 },
          (error, _stdout, stderr) => {
            if (stderr) output.appendLine(stderr);
            if (!error) return resolve();
            output.appendLine(error.message);
            reject(new Error(error.code === 'ENOENT'
              ? 'Install Git for Windows, then restart VS Code and try again.'
              : 'Could not download PuxCode from GitHub. See PuxCode in the Output panel for details.'));
          });
      });
      if (!hasLauncher(checkout)) throw new Error('The downloaded folder is missing puxcode.ps1. Try installing again.');
      try {
        fs.renameSync(checkout, destination);
      } catch (error) {
        if (!hasLauncher(destination)) throw error;
      }
    } finally {
      try { fs.rmSync(staging, { recursive: true, force: true }); }
      catch (error) { output.appendLine(`Could not remove temporary download: ${error.message}`); }
    }
  })().finally(() => { repoInstall = undefined; });
  return repoInstall;
}

async function chooseRepo() {
  const [folder] = await vscode.window.showOpenDialog({
    canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Use PuxCode folder',
  }) ?? [];
  if (!folder) return;
  if (!hasLauncher(folder.fsPath)) throw new Error('Choose the PuxCode folder that contains puxcode.ps1.');
  await extensionContext.globalState.update('selectedRepoPath', folder.fsPath);
}

function getPort() {
  const port = Number(vscode.workspace.getConfiguration('puxcode').get('port'));
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 4096;
}

function checkPort(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const done = (ok) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(800);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });
}

function checkWebServer(port) {
  return new Promise((resolve) => {
    const request = http.request(`http://127.0.0.1:${port}/`, { method: 'HEAD', timeout: 2_000 }, (response) => {
      response.resume();
      resolve(response.statusCode === 200 && response.headers['content-type']?.startsWith('text/html'));
    });
    request.once('error', () => resolve(false));
    request.once('timeout', () => request.destroy());
    request.end();
  });
}

function ensurePassword(repo) {
  const deps = path.join(repo, '.deps');
  const pwFile = path.join(deps, 'opencode-password.txt');
  try {
    if (fs.existsSync(pwFile)) {
      const existing = fs.readFileSync(pwFile, 'utf8').trim();
      if (existing) return existing;
    }
    fs.mkdirSync(deps, { recursive: true });
    const generated = crypto.randomBytes(24).toString('base64url');
    fs.writeFileSync(pwFile, generated, 'ascii');
    return generated;
  } catch {
    return '';
  }
}

function readAuthUrl(repo, port) {
  const pw = ensurePassword(repo);
  if (!pw) return `http://127.0.0.1:${port}/`;
  const token = Buffer.from(`opencode:${pw}`, 'utf8').toString('base64');
  return `http://127.0.0.1:${port}/?auth_token=${encodeURIComponent(token)}`;
}

function findBunExe(repo) {
  const pinned = path.join(repo, '.deps', 'bun', 'node_modules', 'bun', 'bin', 'bun.exe');
  if (fs.existsSync(pinned)) return pinned;
  return 'bun.exe';
}

function ensureWebServer(repo, port) {
  if (webStartups.has(port)) return webStartups.get(port);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'puxcode.ps1'), '-Web', '-NoBrowser', '-Headless'];
  if (port !== 4096) args.push('-WebPort', String(port));
  output.appendLine(`Starting PuxCode web on port ${port}...`);
  // Windows PowerShell can exit without running -File when launched detached.
  const child = cp.spawn('powershell.exe', args, {
    cwd: repo,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const startup = { failure: undefined };
  webStartups.set(port, startup);
  child.stdout.on('data', (data) => output.append(data.toString()));
  child.stderr.on('data', (data) => output.append(data.toString()));
  child.once('error', (error) => {
    startup.failure = 'PowerShell could not start.';
    output.appendLine(error.message);
    webStartups.delete(port);
  });
  child.once('exit', (code, signal) => {
    startup.failure = code === 0 ? 'The launcher exited before the web app was ready.' : `The launcher exited (${signal ?? code}).`;
    output.appendLine(`PuxCode launcher exited (${signal ?? code}).`);
    webStartups.delete(port);
  });
  child.unref();
  return startup;
}

/**
 * The usage bar's data. The web app has no desktop main process, so PuxCode's usage server (Bun, port 4397) reads
 * every provider's quota and accounts on this machine, and the bar at the bottom of PuxCode asks it.
 */
async function ensureUsageServer(repo) {
  if (await checkPort(4397)) return;
  const ocDir = path.join(repo, '.deps', 'opencode');
  const script = path.join(ocDir, 'packages', 'gui-plugins', 'src', 'usage', 'serve.ts');
  if (!fs.existsSync(script)) return;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const proc = cp.spawn(findBunExe(repo), [script], {
    cwd: ocDir,
    env,
    windowsHide: true,
    stdio: 'ignore',
    detached: true,
  });
  proc.on('error', () => {});
  proc.unref();
}

function loadPixelAssets(repo, extensionPath) {
  let fontDataUri = '';
  let spriteDataUri = '';

  if (repo) {
    try {
      const fontPath = path.join(repo, 'assets', 'fonts', 'PixelifySans.ttf');
      if (fs.existsSync(fontPath)) {
        fontDataUri = `data:font/ttf;base64,${fs.readFileSync(fontPath).toString('base64')}`;
      }
    } catch {}

    try {
      const spritesDir = path.join(repo, 'assets', 'pokimg', 'images');
      if (fs.existsSync(spritesDir)) {
        const files = fs.readdirSync(spritesDir).filter((f) => f.endsWith('.png'));
        if (files.length > 0) {
          const pick = files[Math.floor(Math.random() * files.length)];
          spriteDataUri = `data:image/png;base64,${fs.readFileSync(path.join(spritesDir, pick)).toString('base64')}`;
        }
      }
    } catch {}
  }

  if (!spriteDataUri && extensionPath) {
    try {
      const fallbackIcon = path.join(extensionPath, 'icon.png');
      if (fs.existsSync(fallbackIcon)) {
        spriteDataUri = `data:image/png;base64,${fs.readFileSync(fallbackIcon).toString('base64')}`;
      }
    } catch {}
  }

  return { fontDataUri, spriteDataUri };
}

/**
 * Pixel loading screen matching the PuxCode Windows desktop app (splash.tsx + splash.css):
 * hard 3px pixel border, stepped shadow, hopping random Pokémon sprite, Pixelify Sans wordmark,
 * stepped block progress bar, and ticking 3-dot status text.
 */
function escapeHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function loadingHtml(repo, extensionPath, statusText, detailText, isError = false, setup = false) {
  const { fontDataUri, spriteDataUri } = loadPixelAssets(repo, extensionPath);
  const fontFace = fontDataUri
    ? `@font-face { font-family: "Pux Pixel"; src: url("${fontDataUri}") format("truetype"); font-weight: 400 700; font-display: block; }`
    : '';
  const spriteImg = spriteDataUri
    ? `<img class="partner" src="${spriteDataUri}" alt="PuxCode partner" draggable="false" />`
    : `<div class="partner-dot"></div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  ${fontFace}
  :root {
    --ink: var(--vscode-editor-foreground, #1f1d1a);
    --bg: var(--vscode-sideBar-background, var(--vscode-editor-background, #fbf9f5));
    --card-bg: var(--vscode-editor-background, #fbf9f5);
    --muted: var(--vscode-descriptionForeground, #8a847b);
    --track-bg: var(--vscode-input-background, #eae3d8);
    --accent: #e3350d;
    --step: color-mix(in srgb, var(--ink) 22%, transparent);
  }
  html, body {
    margin: 0; padding: 16px; width: 100%; height: 100%; box-sizing: border-box;
    background: var(--bg); color: var(--ink);
    display: flex; align-items: center; justify-content: center;
    font-family: "Pux Pixel", var(--vscode-font-family, ui-monospace, monospace);
    font-variant-ligatures: none;
  }
  .splash {
    display: flex; flex-direction: column; align-items: center; text-align: center;
    width: min(100%, 340px); padding: 28px 24px 24px; box-sizing: border-box;
    border: 3px solid var(--ink);
    background: var(--card-bg);
    box-shadow: 6px 6px 0 0 var(--step);
    animation: splash-in 420ms steps(4) both;
  }
  .stage {
    position: relative; display: flex; flex-direction: column; align-items: center;
    width: 120px; height: 112px;
  }
  .glow {
    position: absolute; top: 10px; width: 88px; height: 88px; border-radius: 50%;
    background: radial-gradient(circle, rgba(255, 138, 110, 0.35) 0%, rgba(255, 138, 110, 0) 70%);
    pointer-events: none;
  }
  .partner {
    position: relative; width: 96px; height: 96px; object-fit: contain;
    image-rendering: pixelated; user-select: none;
    animation: ${isError ? 'none' : 'hop 1.6s steps(1) infinite'};
  }
  .shadow {
    position: absolute; bottom: 4px; width: 52px; height: 6px;
    background: var(--step);
    animation: ${isError ? 'none' : 'shadow 1.6s steps(1) infinite'};
  }
  .wordmark {
    margin-top: 6px; font-size: 36px; font-weight: 700; line-height: 1.1; letter-spacing: 0.02em;
  }
  .tagline {
    margin-top: 4px; font-size: 13px; color: var(--muted);
  }
  .loader {
    position: relative; width: min(100%, 240px); height: 18px; margin-top: 22px;
    overflow: hidden; border: 3px solid var(--ink); background: var(--track-bg);
  }
  .loader span {
    position: absolute; inset-block: 2px; left: 0;
    width: ${isError ? '100%' : '56px'};
    background: ${isError ? '#c2413a' : 'var(--accent)'};
    animation: ${isError ? 'none' : 'sweep 1.6s steps(16) infinite'};
  }
  .status {
    display: flex; align-items: center; justify-content: center; gap: 6px;
    margin-top: 14px; font-size: 14px; font-weight: 600;
  }
  .status::after {
    content: ""; display: ${isError ? 'none' : 'inline-block'};
    width: 4px; height: 4px; margin-inline-end: 16px;
    animation: dots 1.2s steps(1) infinite;
  }
  .detail {
    margin-top: 6px; font-size: 11px; color: var(--muted); line-height: 1.4;
    font-family: var(--vscode-font-family, system-ui, sans-serif);
  }
  .actions {
    margin-top: 16px; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px;
  }
  .btn {
    border: 2px solid var(--ink); background: var(--accent); color: #fff;
    padding: 6px 14px; font-family: inherit; font-size: 12px; font-weight: 700;
    cursor: pointer; box-shadow: 3px 3px 0 0 var(--step);
  }
  .btn:hover { filter: brightness(1.08); }
  @keyframes splash-in {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes hop {
    0% { transform: translateY(0); }
    60% { transform: translateY(-14px); }
    70% { transform: translateY(0); }
    80% { transform: translateY(-6px); }
    88% { transform: translateY(0); }
  }
  @keyframes shadow {
    0% { transform: scaleX(1); }
    60% { transform: scaleX(0.6); }
    70% { transform: scaleX(1); }
    80% { transform: scaleX(0.8); }
    88% { transform: scaleX(1); }
  }
  @keyframes sweep {
    from { transform: translateX(-56px); }
    to { transform: translateX(260px); }
  }
  @keyframes dots {
    0% { background: transparent; box-shadow: 8px 0 0 transparent, 16px 0 0 transparent; }
    25% { background: currentColor; box-shadow: 8px 0 0 transparent, 16px 0 0 transparent; }
    50% { background: currentColor; box-shadow: 8px 0 0 currentColor, 16px 0 0 transparent; }
    75% { background: currentColor; box-shadow: 8px 0 0 currentColor, 16px 0 0 currentColor; }
  }
</style>
</head>
<body>
  <div class="splash">
    <div class="stage">
      <div class="glow"></div>
      ${spriteImg}
      <div class="shadow"></div>
    </div>
    <div class="wordmark">PuxCode</div>
    <div class="tagline">A wild coding agent appeared!</div>
    <div class="loader"><span></span></div>
    <div class="status" role="status">${escapeHtml(statusText)}</div>
    <div class="detail">${escapeHtml(detailText)}</div>
    ${setup ? `<div class="actions"><button class="btn" onclick="send('install')">Install PuxCode</button>
      <button class="btn" onclick="send('chooseRepo')">Choose existing folder</button></div>`
      : isError ? `<div class="actions"><button class="btn" onclick="send('retry')">Try again</button></div>` : ''}
  </div>
  <script>
    const vscodeApi = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
    function send(type) { if (vscodeApi) vscodeApi.postMessage({ type }); }
  </script>
</body>
</html>`;
}

function frameHtml(targetUrl) {
  const safeUrl = targetUrl.replace(/"/g, '&quot;');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
    background: var(--vscode-editor-background, #181715);
  }
  iframe {
    width: 100%; height: 100%; border: 0; display: block;
  }
</style>
</head>
<body>
  <iframe
    src="${safeUrl}"
    allow="clipboard-read; clipboard-write"
    sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals"
  ></iframe>
</body>
</html>`;
}

async function mountIntoWebview(webview, isAlive, repo, extensionPath, port, setupError) {
  if (process.platform !== 'win32') {
    webview.html = loadingHtml(undefined, extensionPath, 'Windows required', 'PuxCode runs on Windows only.');
    return;
  }
  if (!repo) {
    webview.html = loadingHtml(
      repo,
      extensionPath,
      'Setup required',
      setupError ?? 'Download PuxCode from GitHub or choose the folder where it is already installed.',
      Boolean(setupError),
      true
    );
    return;
  }

  let ready = await checkWebServer(port);
  if (!isAlive()) return;
  let failure;
  if (!ready) {
    webview.html = loadingHtml(
      repo,
      extensionPath,
      'Loading',
      'Setting up and starting PuxCode. A first run or update can take several minutes.'
    );
    const startup = ensureWebServer(repo, port);
    const deadline = Date.now() + 25 * 60_000;
    while (!startup.failure && Date.now() < deadline) {
      if (!isAlive()) return;
      await new Promise((r) => setTimeout(r, 900));
      ready = await checkWebServer(port);
      if (ready) break;
    }
    if (!ready && startup.failure) ready = await checkWebServer(port);
    failure = startup.failure ?? 'The web app is still starting after 25 minutes.';
  } else {
    void ensureUsageServer(repo);
  }

  if (!isAlive()) return;

  if (!ready) {
    webview.html = loadingHtml(
      repo,
      extensionPath,
      'Could not connect',
      `${failure} See PuxCode in the Output panel for details.`,
      true
    );
    return;
  }

  const url = readAuthUrl(repo, port);
  webview.html = frameHtml(url);
}

function connectWebview(webview, isAlive, extensionPath) {
  let busy = false;
  const mount = (setupError) => mountIntoWebview(webview, isAlive, findRepo(), extensionPath, getPort(), setupError);
  webview.onDidReceiveMessage(async (message) => {
    const type = message?.type;
    if (!isAlive() || busy || !['retry', 'install', 'chooseRepo'].includes(type)) return;
    busy = true;
    try {
      if (!findRepo() && process.platform === 'win32') {
        if (type === 'install') {
          webview.html = loadingHtml(undefined, extensionPath, 'Downloading PuxCode', 'Downloading from GitHub. Setup will start automatically.');
          await installRepo();
        } else if (type === 'chooseRepo') await chooseRepo();
      }
      if (isAlive()) await mount();
    } catch (error) {
      output.appendLine(error.message);
      if (isAlive()) await mount('Could not complete setup. ' + (error.code ? 'See PuxCode in the Output panel for details.' : error.message));
    } finally {
      busy = false;
    }
  });
  return mount();
}

async function openEditorTab(context, column) {
  if (process.platform !== 'win32') {
    return vscode.window.showErrorMessage('PuxCode runs on Windows only.');
  }

  if (activePanel) {
    activePanel.reveal(column);
    return;
  }

  const panel = vscode.window.createWebviewPanel('puxcode.chatTab', 'PuxCode', column, {
    enableScripts: true,
    retainContextWhenHidden: true,
  });

  const iconPath = vscode.Uri.file(path.join(context.extensionPath, 'icon.png'));
  if (fs.existsSync(iconPath.fsPath)) {
    panel.iconPath = iconPath;
  }

  activePanel = panel;
  panel.onDidDispose(() => {
    if (activePanel === panel) activePanel = undefined;
  });
  await connectWebview(panel.webview, () => activePanel === panel, context.extensionPath);
}

async function runInTerminal(...flags) {
  if (process.platform !== 'win32') return vscode.window.showErrorMessage('PuxCode runs on Windows only.');
  const repo = findRepo();
  if (!repo) {
    const pick = await vscode.window.showErrorMessage(
      'Set up PuxCode in the sidebar first.',
      'Open PuxCode'
    );
    if (pick === 'Open PuxCode') await vscode.commands.executeCommand('puxcode.sidebarView.focus');
    return;
  }
  const term = vscode.window.createTerminal({ name: 'PuxCode', cwd: repo, shellPath: 'powershell.exe' });
  term.show();
  const port = getPort();
  if (port !== 4096 && (flags.includes('-Web') || flags.includes('-Stop'))) {
    flags.push('-WebPort', String(port));
  }
  term.sendText(['powershell -NoProfile -ExecutionPolicy Bypass -File .\\puxcode.ps1', ...flags].join(' '));
}

exports.activate = (context) => {
  extensionContext = context;
  output = vscode.window.createOutputChannel('PuxCode');
  context.subscriptions.push(output);

  // 1. Secondary Side Bar WebviewView (joins Claude Code | Chat | Codex | Antigravity | PuxCode)
  const sidebarProvider = {
    resolveWebviewView(webviewView) {
      activeSidebarView = webviewView;
      webviewView.webview.options = { enableScripts: true };
      webviewView.onDidDispose(() => {
        if (activeSidebarView === webviewView) activeSidebarView = undefined;
      });
      void connectWebview(webviewView.webview, () => activeSidebarView === webviewView, context.extensionPath);
    },
  };

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('puxcode.sidebarView', sidebarProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  // 2. Status bar button
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.text = '$(sparkle) PuxCode';
  statusBar.tooltip = 'Open PuxCode in the Secondary Side Bar (Ctrl+Alt+P)';
  statusBar.command = 'puxcode.openSidebar';
  statusBar.show();
  context.subscriptions.push(statusBar);

  // 3. Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('puxcode.openSidebar', () =>
      vscode.commands.executeCommand('puxcode.sidebarView.focus')
    ),
    vscode.commands.registerCommand('puxcode.openTab', () => openEditorTab(context, vscode.ViewColumn.Beside)),
    vscode.commands.registerCommand('puxcode.reloadTab', async () => {
      const repo = findRepo();
      const port = getPort();
      if (activeSidebarView) {
        await mountIntoWebview(
          activeSidebarView.webview,
          () => Boolean(activeSidebarView),
          repo,
          context.extensionPath,
          port
        );
      }
      if (activePanel) {
        await mountIntoWebview(activePanel.webview, () => Boolean(activePanel), repo, context.extensionPath, port);
      }
      if (!activeSidebarView && !activePanel) {
        await vscode.commands.executeCommand('puxcode.sidebarView.focus');
      }
    }),
    vscode.commands.registerCommand('puxcode.start', () => runInTerminal()),
    vscode.commands.registerCommand('puxcode.web', () => runInTerminal('-Web')),
    vscode.commands.registerCommand('puxcode.copilotAuth', () =>
      runInTerminal('-Web', '-CopilotAuth', '-NoBrowser', '-NoShortcut')
    ),
    vscode.commands.registerCommand('puxcode.copilotHarnessLogin', () => runInTerminal('-CopilotHarnessLogin')),
    vscode.commands.registerCommand('puxcode.stop', () => {
      if (activePanel) activePanel.dispose();
      return runInTerminal('-Stop');
    })
  );
};

exports.deactivate = () => {
  if (activePanel) activePanel.dispose();
};
