const vscode = require('vscode');
const cp = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

/** @type {vscode.WebviewPanel | undefined} */
let activePanel;
/** @type {cp.ChildProcess | undefined} */
let serverProc;

function findRepo() {
  const cfg = vscode.workspace.getConfiguration('puxcode');
  const configured = cfg.get('repoPath');
  const home = os.homedir();
  const candidates = [
    configured,
    ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
    path.join(home, 'Desktop', 'Free Agent', 'puxcode'),
    path.join(home, 'Desktop', 'puxcode'),
    path.join(home, 'puxcode'),
  ];
  const found = candidates.find((dir) => dir && fs.existsSync(path.join(dir, 'puxcode.ps1')));
  if (found && !configured) {
    // Remember the discovered repoPath so opening PuxCode from any other project folder works immediately.
    void cfg.update('repoPath', found, vscode.ConfigurationTarget.Global);
  }
  return found;
}

function getPort() {
  return Number(vscode.workspace.getConfiguration('puxcode').get('port') || 4096);
}

function checkPort(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 1200 }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function readAuthUrl(repo, port) {
  const pwFile = path.join(repo, '.deps', 'opencode-password.txt');
  let url = `http://127.0.0.1:${port}/`;
  try {
    if (fs.existsSync(pwFile)) {
      const pw = fs.readFileSync(pwFile, 'utf8').trim();
      if (pw) {
        const token = Buffer.from(`opencode:${pw}`, 'utf8').toString('base64');
        url = `http://127.0.0.1:${port}/?auth_token=${encodeURIComponent(token)}`;
      }
    }
  } catch {
    // Fall back to unauthenticated URL; OpenCode will prompt if needed.
  }
  return url;
}

function ensureWebServer(repo) {
  if (serverProc && serverProc.exitCode === null) return;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  serverProc = cp.spawn(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'puxcode.ps1'), '-Web', '-NoBrowser', '-Headless'],
    {
      cwd: repo,
      env,
      windowsHide: true,
      stdio: 'ignore',
      detached: true,
    }
  );
  serverProc.unref();
}

function loadingHtml(statusText, subText) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: var(--vscode-editor-background, #181715);
    color: var(--vscode-editor-foreground, #e8e4dc);
    font-family: var(--vscode-font-family, system-ui, sans-serif);
    display: flex; align-items: center; justify-content: center;
  }
  .card {
    text-align: center; max-width: 420px; padding: 28px 24px;
    border: 1px solid var(--vscode-panel-border, #333);
    border-radius: 12px; background: var(--vscode-sideBar-background, #1f1e1b);
  }
  .dot {
    width: 12px; height: 12px; border-radius: 50%; background: #e3350d;
    margin: 0 auto 14px; animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse { 0%,100% { transform: scale(1); opacity: 0.5; } 50% { transform: scale(1.35); opacity: 1; } }
  h2 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
  p { margin: 0; font-size: 12px; opacity: 0.75; line-height: 1.5; }
</style>
</head>
<body>
  <div class="card">
    <div class="dot"></div>
    <h2>${statusText}</h2>
    <p>${subText}</p>
  </div>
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

async function waitForServerAndMount(panel, repo, port) {
  let ready = await checkPort(port);
  if (!ready) {
    panel.webview.html = loadingHtml(
      'Starting PuxCode…',
      'Launching FreeLLMAPI, GitHub Copilot Proxy, and OpenCode web server in the background.'
    );
    ensureWebServer(repo);

    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (!activePanel || activePanel !== panel) return;
      await new Promise((r) => setTimeout(r, 900));
      ready = await checkPort(port);
      if (ready) break;
    }
  }

  if (!activePanel || activePanel !== panel) return;

  if (!ready) {
    panel.webview.html = loadingHtml(
      'PuxCode server did not respond on port ' + port,
      'Run "PuxCode: Open Desktop App" or check .deps\\puxcode.log in your puxcode folder, then run "PuxCode: Reload Tab".'
    );
    return;
  }

  const url = readAuthUrl(repo, port);
  panel.webview.html = frameHtml(url);
}

async function openTab(context, column) {
  if (process.platform !== 'win32') {
    return vscode.window.showErrorMessage('PuxCode runs on Windows only.');
  }

  const repo = findRepo();
  if (!repo) {
    const pick = await vscode.window.showErrorMessage(
      'puxcode.ps1 not found. Set "puxcode.repoPath" to your clone of PuxHocDL/puxcode.',
      'Open settings',
      'Open repository'
    );
    if (pick === 'Open settings') vscode.commands.executeCommand('workbench.action.openSettings', 'puxcode.repoPath');
    if (pick === 'Open repository') vscode.env.openExternal(vscode.Uri.parse('https://github.com/PuxHocDL/puxcode'));
    return;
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

  await waitForServerAndMount(panel, repo, getPort());
}

async function runInTerminal(flags) {
  if (process.platform !== 'win32') return vscode.window.showErrorMessage('PuxCode runs on Windows only.');
  const repo = findRepo();
  if (!repo) {
    const pick = await vscode.window.showErrorMessage(
      'puxcode.ps1 not found. Set "puxcode.repoPath" to your clone of PuxHocDL/puxcode.',
      'Open settings',
      'Open repository'
    );
    if (pick === 'Open settings') vscode.commands.executeCommand('workbench.action.openSettings', 'puxcode.repoPath');
    if (pick === 'Open repository') vscode.env.openExternal(vscode.Uri.parse('https://github.com/PuxHocDL/puxcode'));
    return;
  }
  const term = vscode.window.createTerminal({ name: 'PuxCode', cwd: repo });
  term.show();
  term.sendText(`powershell -NoProfile -ExecutionPolicy Bypass -File .\\puxcode.ps1 ${flags}`.trim());
}

exports.activate = (context) => {
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.text = '$(sparkle) PuxCode';
  statusBar.tooltip = 'Open PuxCode coding agent in a VS Code tab (Ctrl+Alt+P)';
  statusBar.command = 'puxcode.openTab';
  statusBar.show();
  context.subscriptions.push(statusBar);

  context.subscriptions.push(
    vscode.commands.registerCommand('puxcode.openTab', () => openTab(context, vscode.ViewColumn.Beside)),
    vscode.commands.registerCommand('puxcode.openTabActive', () => openTab(context, vscode.ViewColumn.Active)),
    vscode.commands.registerCommand('puxcode.reloadTab', async () => {
      const repo = findRepo();
      if (activePanel && repo) {
        await waitForServerAndMount(activePanel, repo, getPort());
      } else {
        await openTab(context, vscode.ViewColumn.Beside);
      }
    }),
    vscode.commands.registerCommand('puxcode.start', () => runInTerminal('')),
    vscode.commands.registerCommand('puxcode.web', () => runInTerminal('-Web')),
    vscode.commands.registerCommand('puxcode.copilotAuth', () => runInTerminal('-CopilotAuth')),
    vscode.commands.registerCommand('puxcode.stop', () => {
      if (activePanel) activePanel.dispose();
      return runInTerminal('-Stop');
    })
  );
};

exports.deactivate = () => {
  if (activePanel) activePanel.dispose();
};
