import { githubSearch, textAnalyze } from '../config/plugins/core-tools.js';
import assert from 'node:assert/strict';
import test from 'node:test';

test('core-tools: text_analyze counts words and flags long sentences', () => {
  const long = 'word '.repeat(40).trim() + '.';
  const out = textAnalyze({ text: `Short one. ${long}`, longSentenceWords: 30 });
  assert.match(out.content, /sentences: 2/);
  assert.match(out.content, /Long sentences \(>30 words\): 1/);
  assert.equal(textAnalyze({ text: '  ' }).isError, true);
});

test('core-tools: github_search validates input and gates code search on a token', async () => {
  assert.equal((await githubSearch({ query: '' })).isError, true);
  const saved = [process.env.GITHUB_TOKEN, process.env.GH_TOKEN];
  delete process.env.GITHUB_TOKEN;
  delete process.env.GH_TOKEN;
  const out = await githubSearch({ kind: 'code', query: 'x' });
  [process.env.GITHUB_TOKEN, process.env.GH_TOKEN] = saved.map((v) => v ?? '');
  assert.equal(out.isError, true);
  assert.match(out.content, /GITHUB_TOKEN/);
});
