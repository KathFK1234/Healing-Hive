import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTokenStore } from './tokenStore.js';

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
