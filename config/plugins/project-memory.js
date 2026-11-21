// project-memory — OpenCode V2 persistent cross-session & project memory plugin
// Zero-dependency persistent memory store (inspired by opencode-mem & open-mem).
//
// Features:
// - Stores project-scoped and global user memories in ~/.config/opencode/memory/
// - Automatic privacy & credential redaction (API keys, Bearer tokens, PEM keys, <private> tags)
// - Keyword + tag + recency ranked search across current project or all projects
// - Automatic injection of top relevant memories & user profile into session system context
// - Native `project_memory` tool (`add`, `search`, `list`, `profile`, `forget`, `clear`)
// - Slash command `/memory` to view or manage saved memories

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const MEMORY_DIR = path.join(configHome, 'opencode', 'memory');
const STORE_FILE = path.join(MEMORY_DIR, 'memories.json');

const SECRET_PATTERNS = [
  /<private>[\s\S]*?<\/private>/gi,
  /-----BEGIN [A-Z ]+ PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]+ PRIVATE KEY-----|$)/g,
  /\b(sk-[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,}|gsk_[a-zA-Z0-9]{20,}|xox[baprs]-[a-zA-Z0-9-]{15,})\b/g,
  /\b(Bearer\s+)[A-Za-z0-9._~+/-]{20,}\b/gi,
];

function sanitize(text) {
  let out = String(text || '');
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, '[REDACTED]');
  }
  return out.trim();
}

function projectKey(dir) {
  const norm = path.resolve(dir || process.cwd()).replaceAll('\\', '/').toLowerCase();
  const base = path.basename(norm) || 'root';
  const hash = crypto.createHash('sha1').update(norm).digest('hex').slice(0, 8);
  return `${base}-${hash}`;
}

function loadStore() {
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8').replace(/^\uFEFF/, '');
    const data = JSON.parse(raw);
    return {
      memories: Array.isArray(data.memories) ? data.memories : [],
      profile: Array.isArray(data.profile) ? data.profile : [],
    };
  } catch {
    return { memories: [], profile: [] };
  }
}

function saveStore(store) {
  fs.mkdirSync(MEMORY_DIR, { recursive: true });
  const tmp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, STORE_FILE);
}

function scoreMemory(mem, queryTokens, currentProject) {
  let score = 0;
  if (mem.project === currentProject) score += 2;
  if (mem.pinned) score += 1.5;
  const hay = `${mem.content} ${(mem.tags || []).join(' ')} ${mem.category || ''}`.toLowerCase();
  for (const tok of queryTokens) {
    if (hay.includes(tok)) score += 3;
  }
  const ageDays = Math.max(0, (Date.now() - (mem.updatedAt || mem.createdAt || 0)) / 86_400_000);
  score += Math.max(0, 1 - ageDays / 30);
  return score;
}

const INPUT_SCHEMA = {
  type: 'object',
  properties: {
    mode: {
      type: 'string',
      enum: ['add', 'search', 'list', 'profile', 'forget', 'help'],
      description: 'Operation: "add" a memory, "search" memories, "list" recent memories, "profile" view/add user preferences, "forget" by id.',
    },
    content: {
      type: 'string',
      description: 'Memory fact, decision, bug root-cause, or user preference to save (for "add" or "profile").',
    },
    query: {
      type: 'string',
      description: 'Search keywords when mode is "search".',
    },
    tags: {
      type: 'string',
      description: 'Comma-separated tags (e.g. "architecture,auth,windows").',
    },
    category: {
      type: 'string',
      enum: ['architecture', 'bugfix', 'convention', 'decision', 'preference', 'note'],
      description: 'Memory category (default: "note").',
    },
    scope: {
      type: 'string',
      enum: ['project', 'all-projects'],
      description: 'Scope for search or list (default: "project").',
    },
    memoryId: {
      type: 'string',
      description: 'Memory ID to delete when mode is "forget", or update when mode is "add".',
    },
    pinned: {
      type: 'boolean',
      description: 'Pin this memory so it is always injected into project context.',
    },
    limit: {
      type: 'number',
      description: 'Max results to return (default: 10).',
    },
  },
  required: ['mode'],
  additionalProperties: false,
};

export default {
  id: 'puxcode.project-memory',

  async setup(ctx) {
    const dir = ctx.location?.directory || process.cwd();
    const proj = projectKey(dir);

    await ctx.tool.transform((editor) => {
      editor.add({
        name: 'project_memory',
        options: { codemode: false },
        description:
          'Persistent cross-session memory for architectural decisions, project conventions, solved bug patterns, and user preferences. Use mode="add" to save key discoveries so future sessions do not re-investigate from scratch; use mode="search" or "list" to recall.',
        input: INPUT_SCHEMA,
        async execute(input) {
          const mode = input?.mode || 'list';
          const store = loadStore();

          if (mode === 'help') {
            return {
              content: [
                'project_memory modes:',
                '- add: save or update a project memory (content, tags, category, pinned)',
                '- search: find relevant memories by query (query, scope="project"|"all-projects")',
                '- list: list recent memories for this project',
                '- profile: view or save cross-project user preferences (pass content to add)',
                '- forget: delete a memory by memoryId',
              ].join('\n'),
            };
          }

          if (mode === 'profile') {
            if (input?.content) {
              const clean = sanitize(input.content);
              if (!clean) return { content: 'Error: empty profile content.' };
              if (!store.profile.includes(clean)) store.profile.push(clean);
              saveStore(store);
              return { content: `Added to user profile: "${clean}"` };
            }
            if (!store.profile.length) return { content: 'User profile is empty. Pass `content` with mode="profile" to add a preference.' };
            return { content: `User Profile Preferences:\n${store.profile.map((p, i) => `${i + 1}. ${p}`).join('\n')}` };
          }

          if (mode === 'forget') {
            const id = String(input?.memoryId || '').trim();
            if (!id) return { content: 'Error: memoryId is required for mode="forget".' };
            const before = store.memories.length;
            store.memories = store.memories.filter((m) => m.id !== id);
            const idx = parseInt(id, 10) - 1;
            if (store.memories.length === before && idx >= 0 && idx < store.profile.length) {
              const removed = store.profile.splice(idx, 1);
              saveStore(store);
              return { content: `Removed profile preference: "${removed[0]}"` };
            }
            if (store.memories.length === before) return { content: `No memory found with ID "${id}".` };
            saveStore(store);
            return { content: `Deleted memory "${id}".` };
          }

          if (mode === 'add') {
            const clean = sanitize(input?.content);
            if (!clean) return { content: 'Error: content is required for mode="add".' };
            const tags = String(input?.tags || '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean);
            const category = input?.category || 'note';
            const existing = input?.memoryId
              ? store.memories.find((m) => m.id === input.memoryId)
              : store.memories.find((m) => m.project === proj && m.content.toLowerCase() === clean.toLowerCase());

            if (existing) {
              existing.content = clean;
              if (tags.length) existing.tags = tags;
              existing.category = category;
              if (typeof input?.pinned === 'boolean') existing.pinned = input.pinned;
              existing.updatedAt = Date.now();
              saveStore(store);
              return { content: `Updated memory [${existing.id}] (${existing.category}): ${existing.content}` };
            }

            const entry = {
              id: crypto.randomBytes(4).toString('hex'),
              project: proj,
              projectPath: dir,
              category,
              tags,
              pinned: Boolean(input?.pinned),
              content: clean,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            };
            store.memories.unshift(entry);
            saveStore(store);
            return { content: `Saved memory [${entry.id}] (${entry.category}): ${entry.content}` };
          }

          const scope = input?.scope || 'project';
          const limit = Math.min(50, Math.max(1, Number(input?.limit) || 10));
          let pool = scope === 'all-projects' ? store.memories : store.memories.filter((m) => m.project === proj);

          if (mode === 'search' && input?.query) {
            const tokens = String(input.query)
              .toLowerCase()
              .split(/\s+/)
              .filter((t) => t.length > 1);
            pool = pool
              .map((m) => ({ m, s: scoreMemory(m, tokens, proj) }))
              .filter((x) => x.s > 2)
              .sort((a, b) => b.s - a.s)
              .map((x) => x.m);
          } else {
            pool = [...pool].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.updatedAt || 0) - (a.updatedAt || 0));
          }

          const items = pool.slice(0, limit);
          if (!items.length) return { content: `No memories found (${scope}).` };
          const formatted = items
            .map(
              (m) =>
                `- [${m.id}]${m.pinned ? ' 📌' : ''} (${m.category}${m.tags?.length ? ` · ${m.tags.join(', ')}` : ''}): ${m.content}`,
            )
            .join('\n');
          return { content: `Memories (${items.length}/${pool.length}):\n${formatted}` };
        },
      });
    });

    await ctx.session.hook('context', (event) => {
      const store = loadStore();
      const projMems = store.memories
        .filter((m) => m.project === proj)
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 6);

      if (!projMems.length && !store.profile.length) return;

      const blocks = ['## Persistent Memory (auto-recalled)'];
      if (store.profile.length) {
        blocks.push('### User Preferences', ...store.profile.slice(0, 6).map((p) => `- ${p}`));
      }
      if (projMems.length) {
        blocks.push(
          '### Project Context',
          ...projMems.map((m) => `- [${m.category}${m.tags?.length ? `: ${m.tags.join(',')}` : ''}] ${m.content}`),
        );
      }
      blocks.push('Use `project_memory` (`add`, `search`, `profile`, `forget`) to keep project knowledge up to date.');
      event.system.push({ type: 'text', text: blocks.join('\n') });
    });
  },
};
