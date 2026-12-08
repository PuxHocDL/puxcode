import test from 'node:test';
import assert from 'node:assert/strict';

test('native Copilot usage shows the signed-in account and SDK quota', async () => {
  const { readCopilotUsage } = await import('../config/scripts/copilot-usage.mjs');
  let stopped = false;
  const usage = await readCopilotUsage(() => ({
    async start() {},
    async stop() { stopped = true; },
    async getAuthStatus() { return { isAuthenticated: true, login: 'demo' }; },
    rpc: { account: { async getQuota() {
      return { quotaSnapshots: { premium_interactions: { remainingPercentage: 73.5, resetDate: '2026-12-01' } } };
    } } },
  }));
  assert.equal(usage.id, 'copilot');
  assert.match(usage.name, /demo/);
  assert.equal(usage.percent, 73.5);
  assert.equal(usage.resetDate, '2026-12-01');
  assert.equal(stopped, true);
});

test('an unavailable quota keeps the signed-in account visible', async () => {
  const { readCopilotUsage } = await import('../config/scripts/copilot-usage.mjs');
  const usage = await readCopilotUsage(() => ({
    async start() {},
    async stop() {},
    async getAuthStatus() { return { isAuthenticated: true, login: 'demo' }; },
    rpc: { account: { async getQuota() { throw new Error('offline'); } } },
  }));
  assert.match(usage.name, /demo/);
  assert.equal(usage.percent, null);
  assert.equal(usage.summary, 'Signed in');
});

test('native Copilot login is only ready when SDK auth and model access work', async () => {
  const { checkCopilotLogin } = await import('../config/scripts/copilot-usage.mjs');
  let ready = false;
  const client = () => ({
    async start() {},
    async stop() {},
    async getAuthStatus() { return { isAuthenticated: true, login: 'demo' }; },
    async listModels() { return ready ? [{ id: 'test-model' }] : []; },
  });
  await assert.rejects(checkCopilotLogin(client), /no models/i);
  ready = true;
  assert.equal(await checkCopilotLogin(client), 'demo');
});

test('a plan without premium requests follows the quota it includes instead of reading as spent', async () => {
  const { readCopilotUsage } = await import('../config/scripts/copilot-usage.mjs');
  const snapshot = (entitlementRequests, usedRequests, remainingPercentage) =>
    ({ isUnlimitedEntitlement: false, entitlementRequests, usedRequests, remainingPercentage, hasQuota: entitlementRequests > 0 });
  const usage = await readCopilotUsage(() => ({
    async start() {},
    async stop() {},
    async getAuthStatus() { return { isAuthenticated: true, login: 'demo' }; },
    rpc: { account: { async getQuota() {
      return { quotaSnapshots: { premium_interactions: snapshot(0, 0, 0), chat: snapshot(200, 1, 99.5), completions: snapshot(2000, 0, 100) } };
    } } },
  }));
  assert.equal(usage.percent, 99.5);
  assert.equal(usage.status, 'ok');
  assert.deepEqual(usage.metrics.map((m) => `${m.label}: ${m.value}`), [
    'Premium requests: Not in this plan', 'Chat: 199 / 200 left', 'Completions: 2,000 / 2,000 left',
  ]);
});
