// Adds an "Add GitHub Copilot account" button to the Copilot provider's connect dialog.
const ROOT = '__PUXCODE_ROOT__';

export default {
  id: 'puxcode-copilot-accounts',

  async setup(ctx) {
    await ctx.integration.transform((editor) => {
      for (const integrationID of ['copilot-proxy', 'copilot-claude']) {
        editor.method.update({
          integrationID,
          method: {
            id: 'add-account',
            type: 'command',
            label: 'Add GitHub Copilot account (browser sign-in)',
            command: ['node', `${ROOT}/tools/copilot-add-account.mjs`],
          },
        });
      }
    });
  },
};
