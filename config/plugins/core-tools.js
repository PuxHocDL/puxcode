// core-tools: GitHub repo/code search and a prose checker, as native chat tools.

const GITHUB = 'https://api.github.com';
const WORD = /[\p{L}\p{N}'’-]+/gu;

const SEARCH_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['repositories', 'code', 'issues'], description: 'What to search (default: repositories).' },
    query: { type: 'string', description: 'GitHub search query, e.g. "vector database language:rust stars:>1000".' },
    limit: { type: 'number', description: 'Results to return, 1-15 (default 8).' },
  },
  required: ['query'],
};

const TEXT_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'The prose to check.' },
    longSentenceWords: { type: 'number', description: 'Flag sentences longer than this many words (default 30).' },
  },
  required: ['text'],
};

export async function githubSearch({ kind = 'repositories', query, limit = 8 }) {
  if (!query?.trim()) return { content: 'query is required.', isError: true };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  // Code search needs a token; the other kinds work anonymously at a lower rate limit.
  if (kind === 'code' && !token) return { content: 'GitHub code search needs a token: set GITHUB_TOKEN, or search repositories/issues instead.', isError: true };
  const url = `${GITHUB}/search/${kind}?q=${encodeURIComponent(query)}&per_page=${Math.max(1, Math.min(15, Number(limit) || 8))}`;
  let res;
  try {
    res = await fetch(url, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'puxcode', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return { content: `GitHub search failed: ${err.message}`, isError: true };
  }
  if (!res.ok) {
    const hint = res.status === 403 || res.status === 429 ? ' (rate limited; set GITHUB_TOKEN for a higher limit)' : '';
    return { content: `GitHub answered HTTP ${res.status}${hint}.`, isError: true };
  }
  const { total_count, items = [] } = await res.json();
  const lines = items.map((item) => {
    if (kind === 'repositories') return `${item.full_name}  ★${item.stargazers_count}  ${item.language ?? '-'}  ${item.html_url}\n  ${item.description ?? ''}`;
    if (kind === 'code') return `${item.repository.full_name}  ${item.path}  ${item.html_url}`;
    return `${item.repository_url.split('/').slice(-2).join('/')}#${item.number}  [${item.state}]  ${item.title}  ${item.html_url}`;
  });
  return { content: `${total_count} results for "${query}" (${kind}), showing ${items.length}:\n\n${lines.join('\n') || '(none)'}` };
}

export function textAnalyze({ text, longSentenceWords = 30 }) {
  if (!text?.trim()) return { content: 'text is required.', isError: true };
  const words = text.match(WORD) ?? [];
  const sentences = text.split(/(?<=[.!?…。])\s+|\n{2,}/u).map((s) => s.trim()).filter(Boolean);
  const long = sentences.filter((s) => (s.match(WORD) ?? []).length > longSentenceWords);
  const freq = new Map();
  for (const w of words.map((w) => w.toLowerCase()).filter((w) => w.length > 3)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const repeated = [...freq].filter(([, n]) => n >= 4).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w, n]) => `${w} ×${n}`);
  const lines = [
    `Words: ${words.length} · sentences: ${sentences.length} · avg ${(words.length / Math.max(1, sentences.length)).toFixed(1)} words/sentence · reading time ~${Math.max(1, Math.round(words.length / 200))} min`,
    `Paragraphs: ${text.split(/\n{2,}/).filter((p) => p.trim()).length}`,
    long.length
      ? `Long sentences (>${longSentenceWords} words): ${long.length}\n${long.slice(0, 5).map((s) => `  - ${s.slice(0, 120)}${s.length > 120 ? '…' : ''}`).join('\n')}`
      : `Long sentences (>${longSentenceWords} words): none`,
    repeated.length ? `Often repeated: ${repeated.join(', ')}` : 'Often repeated: nothing notable',
  ];
  return { content: lines.join('\n') };
}

export default {
  id: 'puxcode-core-tools',

  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: 'github_search',
        options: { codemode: false },
        description: 'Search GitHub for well-known repositories, code or issues (stars, language, URL). Use it to find reference implementations and popular libraries.',
        input: SEARCH_SCHEMA,
        execute: githubSearch,
      });
      editor.add({
        name: 'text_analyze',
        options: { codemode: false },
        description: 'Check a piece of prose before delivering it: word and sentence counts, reading time, overlong sentences and overused words.',
        input: TEXT_SCHEMA,
        execute: async (input) => textAnalyze(input),
      });
    });
  },
};
