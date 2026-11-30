import { pathToFileURL } from 'node:url';
import { createCopilotClient, loadCopilotSdk } from './copilot-harness.mjs';

export async function readCopilotUsage(openClient) {
  const client = openClient();
  try {
    await client.start();
    const { isAuthenticated, login } = await client.getAuthStatus();
    const quota = isAuthenticated ? await client.rpc.account.getQuota({}).catch(() => undefined) : undefined;
    const snapshots = quota?.quotaSnapshots;
    const limit = snapshots?.ai_credits ?? snapshots?.premium_interactions ?? snapshots?.chat;
    const percent = !limit?.isUnlimitedEntitlement && Number.isFinite(limit?.remainingPercentage)
      ? Math.max(0, Math.min(100, limit.remainingPercentage)) : null;
    const summary = !isAuthenticated ? 'Sign in to Copilot CLI'
      : limit?.isUnlimitedEntitlement ? 'Unlimited' : percent === null ? 'Signed in' : `${percent}% left`;
    return {
      id: 'copilot', name: isAuthenticated && login ? `GitHub Copilot · ${login}` : 'GitHub Copilot',
      badge: 'CLI', status: !isAuthenticated ? 'warn' : percent !== null && percent < 10 ? 'low'
        : percent !== null && percent < 30 ? 'warn' : 'ok',
      percent, summary, detail: !isAuthenticated ? 'Use Add account to sign in to GitHub Copilot CLI.'
        : percent === null && !limit?.isUnlimitedEntitlement ? 'Signed in to Copilot CLI. Quota is unavailable.' : 'GitHub Copilot CLI quota',
      resetDate: limit?.resetDate ?? null, modelsReady: 0, modelsTotal: 0, metrics: [],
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
