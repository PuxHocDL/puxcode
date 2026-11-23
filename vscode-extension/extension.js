const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');

function findRepo() {
  const configured = vscode.workspace.getConfiguration('puxcode').get('repoPath');
  const candidates = [configured, ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)];
  return candidates.find((dir) => dir && fs.existsSync(path.join(dir, 'puxcode.ps1')));
}

async function run(flags) {
  if (process.platform !== 'win32') return vscode.window.showErrorMessage('PuxCode runs on Windows only.');
  let repo = findRepo();
  if (!repo) {
    const pick = await vscode.window.showErrorMessage('puxcode.ps1 not found. Set "puxcode.repoPath" to your clone of PuxHocDL/puxcode.', 'Open settings', 'Open repository');
    if (pick === 'Open settings') vscode.commands.executeCommand('workbench.action.openSettings', 'puxcode.repoPath');
    if (pick === 'Open repository') vscode.env.openExternal(vscode.Uri.parse('https://github.com/PuxHocDL/puxcode'));
    return;
  }
  const term = vscode.window.createTerminal({ name: 'PuxCode', cwd: repo });
  term.show();
  term.sendText(`powershell -NoProfile -ExecutionPolicy Bypass -File .\\puxcode.ps1 ${flags}`.trim());
}

exports.activate = (context) => {
  for (const [id, flags] of [['start', ''], ['web', '-Web'], ['copilotAuth', '-CopilotAuth'], ['stop', '-Stop']]) {
    context.subscriptions.push(vscode.commands.registerCommand(`puxcode.${id}`, () => run(flags)));
  }
};
