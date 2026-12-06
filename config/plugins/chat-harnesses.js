import { CodexHarnessModel, codexHomes, findCodex } from '../scripts/codex-app-server.mjs';
import { CopilotHarnessModel, createCopilotClient, listCopilotModels, loadCopilotSdk } from '../scripts/copilot-harness.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE = '@puxcode/codex-agent';
const COPILOT_PACKAGE = '@puxcode/copilot-agent';
export const COPILOT_METHOD = 'gh-login';
export const CLAUDE_METHOD = 'claude-account';
export const harnessFor = (providerID) => providerID === 'claude-agent' ? 'claude'
  : providerID === 'codex-agent' || providerID.startsWith('codex-agent-') ? 'codex'
  : providerID === 'copilot-agent' ? 'copilot' : 'opencode';

// The Claude accounts added in Settings, each named as Settings names it; Claude Code's own login is the unnamed one.
// Each signed in to its own config folder, which its credential names (`claude-config:<folder>`).
export async function settingsClaudeAccounts(ctx) {
  const response = await ctx.integration?.get?.({ integrationID: 'claude-agent' })?.catch(() => undefined);
  const info = response?.data ?? response;
  const found = [];
  for (const connection of info?.connections ?? []) {
    if (connection.type !== 'credential') continue;
    const value = await ctx.integration.connection.resolve(connection).catch(() => undefined);
    const home = value?.type === 'key' ? value.key.match(/^claude-config:(.+)$/s)?.[1] : undefined;
    if (home && fs.existsSync(home)) found.push({ name: path.basename(home), label: connection.label, home });
  }
  return found;
}

export async function registerChatHarnesses(ctx, { executable = findCodex(), accounts = codexHomes(), claudeAccounts, openServer, copilotSdk } = {}) {
  // Add account signs in to Claude in the browser; the credential names the account's config folder.
  await ctx.integration.transform((editor) => {
    editor.method.update({
      integrationID: 'claude-agent',
      method: {
        id: CLAUDE_METHOD, type: 'command', label: 'Sign in to Claude in your browser',
        command: ['node', fileURLToPath(new URL('../scripts/claude-login.mjs', import.meta.url))],
      },
    });
  });
  // Each added Claude account gets its own copy of every Claude model, named after the account, so the model picker
  // and the composer say whose plan a chat uses. The unnamed models run Claude Code's own login.
  let claude = claudeAccounts ?? await settingsClaudeAccounts(ctx);
  await ctx.provider.transform((editor) => {
    if (!claude.length) return;
    const base = editor.get('claude-agent');
    if (!base) return;
    const models = [...base.models.values()].filter((m) => !m.id.includes('/'));
    editor.models.set('claude-agent', [...models, ...claude.flatMap((account) => models.map((m) => ({
      ...m, id: `${account.name}/${m.id}`, modelID: m.modelID ?? m.id, name: `${m.name} · ${account.label || account.name}`,
      settings: { ...m.settings, claudeConfigDir: account.home },
    })))]);
  });
  // An account added, renamed or removed in Settings updates the models without restarting.
  if (!claudeAccounts && ctx.event?.subscribe) {
    void (async () => {
      for await (const event of ctx.event.subscribe({ types: ['credential.updated'] })) {
        if (event.data?.integrationID !== 'claude-agent') continue;
        claude = await settingsClaudeAccounts(ctx);
        await ctx.provider.reload();
      }
    })().catch((error) => console.warn('Claude accounts stopped following Settings:', error?.message ?? error));
  }
  if (executable) {
    await ctx.provider.transform((editor) => {
      for (const account of accounts) {
        editor.add({
          info: { id: account.id, name: account.name, package: `aisdk:${PACKAGE}`, activation: 'enabled' },
          models: account.models.map((m) => ({
            id: m.slug, modelID: m.slug, providerID: account.id, name: m.display_name || m.slug, family: m.slug,
            package: `aisdk:${PACKAGE}`, type: 'chat',
            capabilities: { tools: true, input: m.input_modalities ?? ['text', 'image'], output: ['text'] },
            variants: (m.supported_reasoning_levels ?? []).map(({ effort }) => ({ id: effort, settings: { reasoningEffort: effort } })),
            time: { released: 0 }, cost: [], status: 'active', enabled: true,
            limit: { context: m.context_window ?? 272000, output: 32000 },
          })),
        });
      }
    });
    await ctx.aisdk.hook('sdk', (event) => {
      if (event.package !== PACKAGE) return;
      const account = accounts.find((a) => a.id === event.model.providerID);
      if (!account) throw new Error('Codex account is no longer available');
      event.sdk = { languageModel: (modelID) => new CodexHarnessModel({
        modelID, providerID: account.id, home: account.home, directory: ctx.location.directory,
        storage: ctx.storage, assertPermission: (input) => ctx.permission.assert(input),
        ...(openServer ? { openServer } : {}),
      }) };
    });
  }
  if (copilotSdk) {
    const packageName = `aisdk:${COPILOT_PACKAGE}`;
    const { login, models: catalog } = await listCopilotModels(copilotSdk).catch((error) => {
      console.warn('GitHub Copilot models could not load:', error.message);
      return { models: [] };
    });
    const models = new Map([['auto', { id: 'auto', name: 'Auto' }]]);
    for (const model of catalog) {
      if (model.id && model.policy?.state !== 'disabled' && !models.has(model.id)) models.set(model.id, model);
    }
    // The Copilot CLI signs in through `gh`, which other tools share, so removing it from PuxCode only deletes this
    // marker; the provider is listed while the marker is there.
    await ctx.integration.transform((editor) => {
      editor.update('copilot-agent', (integration) => { integration.name = 'GitHub Copilot CLI'; });
      editor.method.update({
        integrationID: 'copilot-agent',
        method: { id: COPILOT_METHOD, type: 'external', label: 'Use the GitHub CLI (gh) login on this computer' },
      });
    });
    await ctx.provider.transform((editor) => {
      editor.add({
        // The GitHub login names the account, as Copilot Proxy's accounts are named in Settings.
        info: { id: 'copilot-agent', name: login ? `GitHub Copilot CLI · ${login}` : 'GitHub Copilot CLI', package: packageName, activation: 'auto' },
        models: [...models.values()].map(({ id, name, capabilities }) => ({
          id, modelID: id, providerID: 'copilot-agent', name: name || id, family: 'copilot',
          package: packageName, type: 'chat', capabilities: { tools: true, input: ['text'], output: ['text'] },
          variants: [], time: { released: 0 }, cost: [], status: 'active', enabled: true,
          limit: {
            context: capabilities?.limits?.max_context_window_tokens ?? 128000,
            output: capabilities?.limits?.max_output_tokens ?? 8192,
          },
        })),
      });
    });
    await ctx.aisdk.hook('sdk', (event) => {
      if (event.package !== COPILOT_PACKAGE) return;
      event.sdk = { languageModel: (modelID) => new CopilotHarnessModel({
        modelID, directory: ctx.location.directory, storage: ctx.storage, assertPermission: (input, options) => ctx.permission.assert(input, options),
        skillsDirectory: fileURLToPath(new URL('../skills', import.meta.url)),
        openClient: () => createCopilotClient(copilotSdk),
      }) };
    });
  }

  // Utility calls can use another provider without changing the session's harness.
  await ctx.session.hook('experimental.model.resolve', async (event) => {
    if (event.kind !== 'primary') return;
    const session = await ctx.session.get({ sessionID: event.sessionID });
    const selected = harnessFor(event.model.providerID);
    const account = selected === 'claude' ? (event.model.id.includes('/') ? event.model.id.split('/')[0] : 'main') : undefined;
    const owner = session.metadata?.puxcodeHarness ?? (session.time.idle != null ? { id: 'opencode' } : undefined);
    if (owner && (owner.id !== selected || (owner.id !== 'opencode' && owner.providerID && owner.providerID !== event.model.providerID)
      || (owner.account !== undefined && owner.account !== account))) {
      throw new Error(`This conversation uses ${owner.id}. Start a new session to use another harness or account.`);
    }
    if (!session.metadata?.puxcodeHarness) {
      await ctx.session.update({ sessionID: event.sessionID, metadata: { ...session.metadata, puxcodeHarness: {
        id: selected, providerID: event.model.providerID, ...(account ? { account } : {}),
      } } });
    }
  });

  await ctx.session.hook('model.request', (event) => {
    const harness = harnessFor(event.model.providerID);
    if (harness !== 'codex' && harness !== 'copilot') return;
    event.headers['x-opencode-session-id'] = event.sessionID;
    event.headers['x-puxcode-harness-kind'] = event.kind;
  });
  await ctx.session.hook('context', (event) => {
    const harness = harnessFor(event.model.providerID);
    if (harness === 'codex' || harness === 'copilot') {
      // Native harnesses execute their own tools; OpenCode renders their tool events.
      event.tools = {};
      delete event.options.maxTokens;
    }
  });
  await ctx.session.hook('retry', (event) => {
    // Replaying an entire native turn can repeat edits or commands after a transport failure.
    const harness = harnessFor(event.model.providerID);
    if (harness === 'codex' || harness === 'copilot') event.decision = { retry: false };
  });
  await ctx.permission.hook('evaluate', (event) => {
    if (['Codex', 'GitHub Copilot'].includes(event.metadata?.harness) && event.effect === 'allow') event.effect = 'ask';
  });
}

export default {
  id: 'puxcode-chat-harnesses',
  async setup(ctx) {
    const copilotSdk = await loadCopilotSdk().catch((error) => {
      console.warn('GitHub Copilot SDK could not load:', error.message);
    });
    await registerChatHarnesses(ctx, { copilotSdk });
  },
};
