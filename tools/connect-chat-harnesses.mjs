import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Harnesses connected once already. A harness the user then removes in Settings stays removed on the next launch.
const STATE_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.deps', 'connected-harnesses.json');

export function claudeLoggedIn() {
  const where = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8', windowsHide: true });
  const executable = (where.stdout ?? '').split(/\r?\n/).map((s) => nativeClaude(s.trim())).find((s) => process.platform !== 'win32' || /\.exe$/i.test(s));
  if (!executable) return false;
  const result = spawnSync(executable, ['auth', 'status', '--json'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  try { return result.status === 0 && JSON.parse(result.stdout).loggedIn === true; }
  catch { return false; }
}

// The GitHub CLI login the Copilot CLI uses, or undefined when the Copilot harness or `gh` is not set up.
export function copilotCliLogin(sdkDir = path.resolve(path.dirname(STATE_FILE), 'copilot-harness')) {
  if (!fs.existsSync(sdkDir)) return undefined;
  const result = spawnSync('gh', ['api', 'user', '--jq', '.login'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  return result.status === 0 ? result.stdout.trim() || undefined : undefined;
}

export async function syncClaudeHarness(service, list, loggedIn = claudeLoggedIn(), stateFile = STATE_FILE) {
  await connectOnce(service, list, stateFile, loggedIn && {
    id: 'cred_puxcode_claude_agent', integrationID: 'claude-agent', label: 'Claude Agent (local Claude login)',
    value: { type: 'external', methodID: 'claude-login' },
  });
}

export async function syncCopilotHarness(service, list, login = copilotCliLogin(), stateFile = STATE_FILE) {
  await connectOnce(service, list, stateFile, login && {
    id: 'cred_puxcode_copilot_agent', integrationID: 'copilot-agent', label: `GitHub Copilot CLI · ${login}`,
    value: { type: 'external', methodID: 'gh-login' },
  });
}

async function connectOnce(service, list, stateFile, credential) {
  if (!credential || connectedBefore(credential.integrationID, stateFile)) return;
  if (!(list.data ?? list).some((c) => c.integrationID === credential.integrationID)) {
    await service.api('POST', '/api/credential', { ...credential, activate: true });
    console.log(`    OpenCode connected ${credential.label}`);
  }
  markConnected(credential.integrationID, stateFile);
}

// Whether puxcode connected this integration on an earlier launch; one with no account now was removed by the user.
export function connectedBefore(integrationID, stateFile = STATE_FILE) {
  return readState(stateFile)[integrationID] === true;
}

export function markConnected(integrationID, stateFile = STATE_FILE) {
  const state = readState(stateFile);
  if (state[integrationID]) return;
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, `${JSON.stringify({ ...state, [integrationID]: true }, null, 2)}\n`);
}

function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return {}; }
}

// npm installs Claude Code on Windows as a claude.cmd shim beside the package's own claude.exe, which is what runs.
export function nativeClaude(file) {
  if (!/\.cmd$/i.test(file)) return file;
  const exe = path.join(path.dirname(file), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  return fs.existsSync(exe) ? exe : file;
}
