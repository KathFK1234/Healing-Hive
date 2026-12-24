import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountOf, createTokenStore, takenOver } from './tokenStore.js';

const working = () => {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: (key) => items.delete(key) };
};

test('the token is kept in storage, and signing out in another tab counts here', () => {
  const storage = working();
  const [here, otherTab] = [createTokenStore(() => storage), createTokenStore(() => storage)];
  here.set('abc');
  assert.equal(otherTab.get(), 'abc');
  otherTab.set(null);
  assert.equal(here.get(), null);
});

test('with storage blocked, the session lasts until the page is reloaded', () => {
  // Blocked outright (naming it throws), or readable but refusing to save
  const blocked = () => { throw new Error('SecurityError'); };
  const full = { ...working(), setItem: () => { throw new Error('QuotaExceededError'); } };
  for (const storage of [blocked, () => full]) {
    const store = createTokenStore(storage);
    assert.equal(store.get(), null);
    store.set('abc');
    assert.equal(store.get(), 'abc');
    store.set(null);
    assert.equal(store.get(), null);
    store.set('abc');
    assert.equal(createTokenStore(storage).get(), null, 'gone after a reload');
  }
});

const tokenWith = (payload) => `x.${btoa(JSON.stringify(payload)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}.y`;

test('a token says whose session it is, and a broken one says nobody', () => {
  assert.equal(accountOf(tokenWith({ sub: 'one', note: '\u00ff\u00fe?>' })), 'one');
  assert.notEqual(accountOf(tokenWith({ sub: 'one' })), accountOf(tokenWith({ sub: 'two' })));
  for (const broken of [null, undefined, '', 'abc', 'a.b.c', tokenWith({})]) assert.equal(accountOf(broken), null);
});

test('an answer is only for the account that asked, whatever its session', () => {
  const [one, oneAgain, two] = [{ sub: 'one', iat: 1 }, { sub: 'one', iat: 2 }, { sub: 'two' }].map(tokenWith);
  assert.equal(takenOver(one, two), true);
  assert.equal(takenOver(one, one), false);
  assert.equal(takenOver(one, oneAgain), false, 'a new session after a password change');
  assert.equal(takenOver(null, two), false, 'asked for while signed out');
  assert.equal(takenOver(one, null), false, 'signed out since: there is nobody to mix it up with');
});
