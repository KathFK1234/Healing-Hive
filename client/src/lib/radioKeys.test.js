import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRadioKeyDown, radioTabIndex, radioTarget } from './radioKeys.js';

test('arrows move through the choices and wrap round; Home and End jump', () => {
  assert.equal(radioTarget('ArrowRight', 0, 5), 1);
  assert.equal(radioTarget('ArrowDown', 4, 5), 0);
  assert.equal(radioTarget('ArrowLeft', 0, 5), 4);
  assert.equal(radioTarget('ArrowUp', 3, 5), 2);
  assert.equal(radioTarget('Home', 3, 5), 0);
  assert.equal(radioTarget('End', 0, 5), 4);
});

test('other keys, and arrows with a modifier, are left to the browser', () => {
  assert.equal(radioTarget('Tab', 0, 5), null);
  assert.equal(radioTarget(' ', 0, 5), null);
  let stopped = false;
  onRadioKeyDown({ key: 'ArrowLeft', altKey: true, preventDefault: () => { stopped = true; } });
  assert.equal(stopped, false);
});

test('Tab stops once: at the picked choice, or the first when none is', () => {
  const stops = (picked) => [1, 2, 3].map((value) => radioTabIndex(picked, picked === value, value === 1));
  assert.deepEqual(stops(null), [0, -1, -1]);
  assert.deepEqual(stops(0), [0, -1, -1]);
  assert.deepEqual(stops(3), [-1, -1, 0]);
});
