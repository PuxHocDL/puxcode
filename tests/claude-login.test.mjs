import test from 'node:test';
import assert from 'node:assert/strict';
import { credentialDir, placeAccount } from '../config/scripts/claude-login.mjs';

const folders = [{ dir: 'C:/accounts/b', email: 'b@example.com' }];

test('Claude refuses only an account Settings already has', () => {
  assert.deepEqual(placeAccount('b@example.com', { mainEmail: 'a@example.com', added: ['b@example.com'], folders }), { taken: true });
});

test('Claude adds back its own login once Settings no longer lists it', () => {
  assert.deepEqual(placeAccount('a@example.com', { mainEmail: 'a@example.com', added: ['b@example.com'], folders }), { dir: '' });
  assert.deepEqual(placeAccount('a@example.com', { mainEmail: 'a@example.com', added: null, folders }), { dir: '' });
});

test('Claude reuses a signed-in folder Settings no longer lists, and keeps a new sign-in otherwise', () => {
  assert.deepEqual(placeAccount('b@example.com', { mainEmail: 'a@example.com', added: [], folders }), { dir: 'C:/accounts/b' });
  assert.deepEqual(placeAccount('c@example.com', { mainEmail: 'a@example.com', added: [], folders }), { dir: undefined });
});

test('Claude reads which login a Settings credential signs in with', () => {
  assert.equal(credentialDir({ value: { type: 'key', key: 'claude-config:C:/accounts/b' } }), 'C:/accounts/b');
  assert.equal(credentialDir({ value: { type: 'key', key: 'claude-config:' } }), '');
  assert.equal(credentialDir({ value: { type: 'external', methodID: 'claude-login' } }), '');
  assert.equal(credentialDir({ value: { type: 'key', key: 'sk-other' } }), undefined);
});
