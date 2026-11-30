import test from 'node:test';
import assert from 'node:assert/strict';

test('Claude reads plan quota for the selected login without sending a prompt', async () => {
  const { readClaudeQuota } = await import('../config/scripts/claude-quota.mjs');
  const limits = { five_hour: { utilization: 0, resets_at: null }, seven_day: { utilization: 51, resets_at: null } };
  let input;
  let closed = false;
  const query = (request) => {
    input = request;
    return {
      initializationResult: async () => ({ account: { subscriptionType: 'pro', apiProvider: 'firstParty' } }),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async (options) => {
        assert.deepEqual(options, { skipBehaviors: true });
        return { subscription_type: 'pro', rate_limits_available: true, rate_limits: limits };
      },
      close: () => { closed = true; },
    };
  };

  assert.deepEqual(await readClaudeQuota('other-account', 'claude', query), { signedIn: true, plan: 'pro', limits });
  assert.equal(input.options.env.CLAUDE_CONFIG_DIR, 'other-account');
  assert.equal(input.options.persistSession, false);
  assert.equal(closed, true);
  assert.equal((await input.prompt.next()).done, true);
});

test('Claude distinguishes a signed-out account from missing quota data', async () => {
  const { readClaudeQuota } = await import('../config/scripts/claude-quota.mjs');
  const query = (tokenSource) => () => ({
    initializationResult: async () => ({ account: { tokenSource } }),
    close: () => {},
  });

  assert.deepEqual(await readClaudeQuota('account', 'claude', query('none')), { signedIn: false });
  assert.deepEqual(await readClaudeQuota('account', 'claude', query('claudeai')), { signedIn: true });
});

test('Claude finds the binary bundled with an IDE extension when it is not on PATH', async () => {
  const { findExtensionClaude } = await import('../config/scripts/claude-quota.mjs');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-home-'));
  try {
    assert.equal(findExtensionClaude(home, true), undefined);
    const bin = path.join(home, '.antigravity-ide', 'extensions', 'anthropic.claude-code-2.1.332-win32-x64', 'resources', 'native-binary');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'claude.exe'), '');
    fs.mkdirSync(path.join(home, '.vscode', 'extensions', 'other.extension'), { recursive: true });
    assert.equal(findExtensionClaude(home, true), path.join(bin, 'claude.exe'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
