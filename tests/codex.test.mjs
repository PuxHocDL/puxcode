import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Codex quota lets pending handles finish before the process exits', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-quota-exit-'));
  try {
    const marker = path.join(directory, 'cleanup-finished');
    const preload = path.join(directory, 'preload.cjs');
    fs.writeFileSync(preload, `
      require('node:os').homedir = () => process.env.QUOTA_TEST_HOME;
      setTimeout(() => require('node:fs').writeFileSync(process.env.QUOTA_TEST_MARKER, 'done'), 300);
    `);
    const result = spawnSync(process.execPath, ['--require', preload,
      fileURLToPath(new URL('../config/scripts/codex-quota.mjs', import.meta.url))], {
      env: { ...process.env, PATH: '', CODEX_HOME: directory, XDG_CONFIG_HOME: directory,
        APPDATA: directory, QUOTA_TEST_HOME: directory, QUOTA_TEST_MARKER: marker },
      encoding: 'utf8', timeout: 10000, windowsHide: true,
    });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    assert.ok(Array.isArray(JSON.parse(result.stdout).accounts));
    assert.ok(fs.existsSync(marker), 'quota output must not force exit while handles are still closing');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

const module = await import('../tools/connect-codex.mjs');

test('Codex discovery imports only compatible ChatGPT accounts and visible API models', () => {
  assert.equal(typeof module.readCodexAccounts, 'function', 'Codex discovery must exist');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-codex-'));
  try {
    const home = path.join(root, 'main');
    fs.mkdirSync(home);
    const jwt = `header.${Buffer.from(JSON.stringify({ exp: 2000000000 })).toString('base64url')}.signature`;
    fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ tokens: {
      access_token: jwt, refresh_token: 'test-refresh', account_id: 'test-account',
      oauth_provenance: { issuer: 'https://auth.openai.com', client_id: 'app_EMoamEEZ73f0CkXaXp7hrann' },
    } }));
    fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({ models: [
      { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', visibility: 'list', supported_in_api: true, context_window: 500000,
        input_modalities: ['text', 'image'], supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }] },
      { slug: 'hidden', visibility: 'hide', supported_in_api: true },
      { slug: 'internal', visibility: 'list', supported_in_api: false },
    ] }));
    const accounts = module.readCodexAccounts(home, path.join(root, 'extras'));
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].value.expires, 2000000000000);
    assert.equal(accounts[0].value.metadata.accountID, 'test-account');
    const config = { providers: { openai: { models: { custom: { name: 'Custom' } } } } };
    module.mergeCodexModels(config, accounts);
    assert.deepEqual(Object.keys(config.providers.openai.models), ['custom', 'gpt-6.2-sol']);
    const model = config.providers.openai.models['gpt-6.2-sol'];
    assert.equal(model.limit.context, 500000);
    assert.equal(model.family, 'gpt-6.2-sol', 'Codex models must appear separately in the picker');
    assert.deepEqual(model.variants.map((v) => v.id), ['low', 'high']);
    assert.equal(JSON.stringify(config).includes('test-refresh'), false);
    fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'test-key' }));
    assert.deepEqual(module.readCodexAccounts(home, path.join(root, 'extras')), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Codex credential sync preserves existing accounts and never overwrites refreshed tokens', async () => {
  assert.equal(typeof module.syncCodexCredentials, 'function', 'Codex credential sync must exist');
  const calls = [];
  const service = { api: async (...args) => calls.push(args) };
  const account = { id: 'cred_puxcode_codex_test', label: 'Codex', value: { type: 'oauth', access: 'test-access' } };
  await module.syncCodexCredentials(service, { data: [] }, [account]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2].activate, true);
  calls.length = 0;
  await module.syncCodexCredentials(service, { data: [{ integrationID: 'openai', active: true, id: 'other' }] }, [account]);
  assert.equal(calls[0][2].activate, false);
  calls.length = 0;
  await module.syncCodexCredentials(service, { data: [{ integrationID: 'openai', id: account.id }] }, [account]);
  assert.equal(calls.length, 0);
});
