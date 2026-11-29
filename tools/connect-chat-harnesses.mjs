import { spawnSync } from 'node:child_process';

export function claudeLoggedIn() {
  const where = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['claude'], { encoding: 'utf8', windowsHide: true });
  const executable = (where.stdout ?? '').split(/\r?\n/).map((s) => s.trim()).find((s) => process.platform !== 'win32' || /\.exe$/i.test(s));
  if (!executable) return false;
  const result = spawnSync(executable, ['auth', 'status', '--json'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  try { return result.status === 0 && JSON.parse(result.stdout).loggedIn === true; }
  catch { return false; }
}

export async function syncClaudeHarness(service, list, loggedIn = claudeLoggedIn()) {
  if (!loggedIn || (list.data ?? list).some((c) => c.integrationID === 'claude-agent')) return;
  await service.api('POST', '/api/credential', {
    id: 'cred_puxcode_claude_agent', integrationID: 'claude-agent', label: 'Claude Agent (local Claude login)',
    value: { type: 'external', methodID: 'claude-login' }, activate: true,
  });
  console.log('    OpenCode connected Claude Agent using its local login');
}
