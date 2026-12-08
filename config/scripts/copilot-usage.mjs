import { pathToFileURL } from 'node:url';
import { createCopilotClient, loadCopilotSdk } from './copilot-harness.mjs';

// The quotas a Copilot plan can carry, the one the bar follows first.
const QUOTAS = [['ai_credits', 'AI credits'], ['premium_interactions', 'Premium requests'], ['chat', 'Chat'], ['completions', 'Completions']];

// A quota the plan includes: unlimited, or with requests to spend. Without an entitlement count, trust its percentage.
function included(snapshot) {
  if (!snapshot) return false;
  if (snapshot.isUnlimitedEntitlement) return true;
  if (snapshot.hasQuota === false || snapshot.entitlementRequests === 0) return false;
  return Number.isFinite(snapshot.remainingPercentage);
}

function quotaMetric(label, snapshot) {
  if (snapshot.isUnlimitedEntitlement) return { label, value: 'Unlimited', percent: 100, tone: 'ok' };
  if (!included(snapshot)) return { label, value: 'Not in this plan', percent: null, tone: 'muted' };
  const percent = Math.max(0, Math.min(100, snapshot.remainingPercentage));
  const total = snapshot.entitlementRequests;
  const left = Number.isFinite(total) && Number.isFinite(snapshot.usedRequests) ? Math.max(0, total - snapshot.usedRequests) : undefined;
  return {
    label,
    value: left === undefined ? `${Math.floor(percent)}% left` : `${left.toLocaleString('en-US')} / ${total.toLocaleString('en-US')} left`,
    percent,
    tone: percent <= 10 ? 'low' : percent <= 30 ? 'warn' : 'ok',
  };
}

export async function readCopilotUsage(openClient) {
  const client = openClient();
  try {
    await client.start();
    const { isAuthenticated, login } = await client.getAuthStatus();
    const quota = isAuthenticated ? await client.rpc.account.getQuota({}).catch(() => undefined) : undefined;
    const snapshots = quota?.quotaSnapshots ?? {};
    // The bar follows the first quota the plan includes. Copilot Free lists premium requests with none included
    // (entitlement 0, "0% left"), which read as a spent quota while its chat requests were all left.
    const limit = QUOTAS.map(([key]) => snapshots[key]).find(included);
    const percent = !limit?.isUnlimitedEntitlement && Number.isFinite(limit?.remainingPercentage)
      ? Math.max(0, Math.min(100, limit.remainingPercentage)) : null;
    const summary = !isAuthenticated ? 'Sign in to Copilot CLI'
      : limit?.isUnlimitedEntitlement ? 'Unlimited' : percent === null ? 'Signed in' : `${Math.floor(percent)}% left`;
    const metrics = QUOTAS.filter(([key]) => snapshots[key]).map(([key, label]) => quotaMetric(label, snapshots[key]));
    return {
      id: 'copilot', name: isAuthenticated && login ? `GitHub Copilot · ${login}` : 'GitHub Copilot',
      badge: 'CLI', status: !isAuthenticated ? 'warn' : percent !== null && percent < 10 ? 'low'
        : percent !== null && percent < 30 ? 'warn' : 'ok',
      percent, summary, detail: !isAuthenticated ? 'Use Add account to sign in to GitHub Copilot CLI.'
        : percent === null && !limit?.isUnlimitedEntitlement ? 'Signed in to Copilot CLI. Quota is unavailable.' : 'GitHub Copilot CLI quota',
      resetDate: limit?.resetDate ?? null, modelsReady: 0, modelsTotal: 0, metrics,
    };
  } finally {
    await client.stop();
  }
}

export async function checkCopilotLogin(openClient) {
  const client = openClient();
  try {
    await client.start();
    const auth = await client.getAuthStatus();
    if (!auth.isAuthenticated) throw new Error('PuxCode cannot see a Copilot CLI login. Complete `copilot login` in this Windows account.');
    if (!(await client.listModels()).length) {
      throw new Error('Copilot returned no models. Check Copilot access for the signed-in GitHub account.');
    }
    return auth.login;
  } finally {
    await client.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const sdk = await loadCopilotSdk();
    if (process.argv.includes('--check-login')) {
      if (!sdk) throw new Error('PuxCode could not load the GitHub Copilot SDK.');
      const login = await checkCopilotLogin(() => createCopilotClient(sdk));
      console.log(`Copilot CLI verified${login ? ` for ${login}` : ''}. Restart PuxCode and select GitHub Copilot in a new chat.`);
    } else if (sdk) {
      console.log(JSON.stringify(await readCopilotUsage(() => createCopilotClient(sdk))));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
