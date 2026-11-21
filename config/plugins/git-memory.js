// git-memory — OpenCode V2 branch-scoped git notes memory plugin
// Adapted from mcmunder/opencode-git-memory (MIT) for OpenCode V2.
//
// Attaches technical summaries & decisions to git commits via `refs/notes/opencode`,
// injects a lightweight index of recent commit memories into the system prompt,
// and exposes `git_notes_memory` (read / write / list) so context travels with git branches.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const NOTES_REF = 'refs/notes/opencode';

async function runGit(cwd, args) {
  const { stdout } = await execFileAsync('git', args, { cwd, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  return stdout.trim();
}

async function listCommitsWithNotes(cwd, limit = 10) {
  try {
    const logOut = await runGit(cwd, ['log', `--format=%H%x00%s%x00%at`, '-n', String(limit), 'HEAD']);
    if (!logOut) return [];
    const notesRaw = await runGit(cwd, ['notes', `--ref=${NOTES_REF}`, 'list']).catch(() => '');
    if (!notesRaw) return [];
    const notedCommits = new Set(
      notesRaw
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/)[1])
        .filter(Boolean),
    );
    const commits = [];
    for (const line of logOut.split(/\r?\n/)) {
      const [hash, subject, ts] = line.split('\0');
      if (hash && notedCommits.has(hash)) {
        commits.push({ hash, subject: subject || '', authorDate: Number(ts || 0) * 1000 });
      }
    }
    return commits;
  } catch {
    return [];
  }
}

async function readCommitNote(cwd, commit = 'HEAD') {
  try {
    return await runGit(cwd, ['notes', `--ref=${NOTES_REF}`, 'show', commit]);
  } catch {
    return null;
  }
}

async function writeCommitNote(cwd, noteText, commit = 'HEAD', append = true) {
  let finalNote = noteText.trim();
  if (append) {
    const existing = await readCommitNote(cwd, commit);
    if (existing) finalNote = `${existing}\n\n---\n\n${finalNote}`;
  }
  await runGit(cwd, ['notes', `--ref=${NOTES_REF}`, 'add', '-f', '-m', finalNote, commit]);
  const hash = await runGit(cwd, ['rev-parse', '--short', commit]);
  return hash;
}

const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['list', 'read', 'write'],
      description: 'Action to perform: "list" recent commits with notes, "read" note for a commit, or "write" a memory note to a commit.',
    },
    commit: {
      type: 'string',
      description: 'Commit hash or ref (defaults to "HEAD" for write, or all recent commits for read).',
    },
    note: {
      type: 'string',
      description: 'Memory summary, architectural decisions, or context to attach when action is "write".',
    },
    append: {
      type: 'boolean',
      description: 'Append to existing note on the commit instead of overwriting (default: true).',
    },
  },
  required: ['action'],
  additionalProperties: false,
};

export default {
  id: 'puxcode.git-memory',

  async setup(ctx) {
    const cwd = ctx.location?.directory || process.cwd();
    let cachedCommits = null;
    let cacheTime = 0;

    async function getCommits() {
      if (!cachedCommits || Date.now() - cacheTime > 15_000) {
        cachedCommits = await listCommitsWithNotes(cwd, 10);
        cacheTime = Date.now();
      }
      return cachedCommits;
    }

    await ctx.tool.transform((editor) => {
      editor.add({
        name: 'git_notes_memory',
        options: { codemode: false },
        description:
          'Read, list, or write persistent AI technical memory attached directly to Git commits via git notes (refs/notes/opencode). Use this to recall why past commits were made or to record architectural decisions on HEAD after a commit.',
        input: INPUT_SCHEMA,
        async execute(input) {
          const action = input?.action || 'list';
          if (action === 'list') {
            const commits = await listCommitsWithNotes(cwd, 15);
            if (!commits.length) return { content: 'No commits with git notes found in recent history.' };
            const rows = commits.map((c) => `- ${c.hash.slice(0, 8)}: ${c.subject}`).join('\n');
            return { content: `Commits with git notes (${NOTES_REF}):\n${rows}` };
          }
          if (action === 'read') {
            if (input?.commit) {
              const note = await readCommitNote(cwd, input.commit);
              return { content: note ?? `No git note found for commit ${input.commit}.` };
            }
            const commits = await listCommitsWithNotes(cwd, 10);
            if (!commits.length) return { content: 'No commits with git notes found.' };
            const out = [];
            for (const c of commits) {
              const note = await readCommitNote(cwd, c.hash);
              if (note) out.push(`## ${c.hash.slice(0, 8)} — ${c.subject}\n\n${note}`);
            }
            return { content: out.join('\n\n---\n\n') || 'No git notes found.' };
          }
          if (action === 'write') {
            if (!input?.note || !String(input.note).trim()) {
              return { content: 'Error: "note" text is required when action is "write".' };
            }
            try {
              const shortHash = await writeCommitNote(cwd, String(input.note), input.commit || 'HEAD', input.append !== false);
              cachedCommits = null;
              return { content: `Saved git memory note to commit ${shortHash} (${NOTES_REF}).` };
            } catch (err) {
              return { content: `Failed to write git note: ${err?.message || String(err)}` };
            }
          }
          return { content: `Unknown action "${action}". Use list, read, or write.` };
        },
      });
    });

    await ctx.session.hook('context', async (event) => {
      try {
        const commits = await getCommits();
        if (!commits.length) return;
        const lines = [
          '## Git Notes Memory',
          'Recent commits carry persistent AI memory notes (`refs/notes/opencode`). Call `git_notes_memory` with `action: "read"` when you need their background:',
          ...commits.map((c) => `- \`${c.hash.slice(0, 8)}\`: ${c.subject}`),
        ];
        event.system.push({ type: 'text', text: lines.join('\n') });
      } catch {}
    });
  },
};
