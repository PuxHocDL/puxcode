import { CodexHarnessModel, codexHomes, findCodex } from '../scripts/codex-app-server.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PACKAGE = '@puxcode/codex-agent';
export const harnessFor = (providerID) => providerID === 'claude-agent' ? 'claude'
  : providerID === 'codex-agent' || providerID.startsWith('codex-agent-') ? 'codex' : 'opencode';

function claudeHomes() {
  const root = path.join(os.homedir(), '.claude-accounts');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[a-z0-9][a-z0-9-]*$/i.test(e.name)
    && fs.existsSync(path.join(root, e.name, '.credentials.json'))).map((e) => ({ name: e.name, home: path.join(root, e.name) }));
}

export async function registerChatHarnesses(ctx, { executable = findCodex(), accounts = codexHomes(), claudeAccounts = claudeHomes(), openServer } = {}) {
  if (claudeAccounts.length) {
    await ctx.provider.transform((editor) => {
      const base = editor.get('claude-agent');
      if (!base) return;
      const models = [...base.models.values()].filter((m) => !m.id.includes('/'));
      editor.models.set('claude-agent', [...models, ...claudeAccounts.flatMap((account) => models.map((m) => ({
        ...m, id: `${account.name}/${m.id}`, modelID: m.modelID ?? m.id, name: `${m.name} · ${account.name}`,
        settings: { ...m.settings, claudeConfigDir: account.home },
      })))]);
    });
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
    if (harnessFor(event.model.providerID) !== 'codex') return;
    event.headers['x-opencode-session-id'] = event.sessionID;
    event.headers['x-puxcode-harness-kind'] = event.kind;
  });
  await ctx.session.hook('context', (event) => {
    if (harnessFor(event.model.providerID) === 'codex') {
      // Codex runs its own tools; OpenCode only renders its provider-executed tool events.
      event.tools = {};
      delete event.options.maxTokens;
    }
  });
  await ctx.session.hook('retry', (event) => {
    // Replaying an entire native turn can repeat edits or commands after a transport failure.
    if (harnessFor(event.model.providerID) === 'codex') event.decision = { retry: false };
  });
  await ctx.permission.hook('evaluate', (event) => {
    // A native Codex approval (especially humanCommand) requires a fresh in-chat decision.
    if (event.metadata?.harness === 'Codex' && event.effect === 'allow') event.effect = 'ask';
  });
}

export default { id: 'puxcode-chat-harnesses', setup: (ctx) => registerChatHarnesses(ctx) };
