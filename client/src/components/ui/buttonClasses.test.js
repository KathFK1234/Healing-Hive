import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buttonClasses, sizes } from './buttonClasses.js';

const padding = /(^|\s)(p|px|ps|pe|pl|pr)-\S+/;

test('an icon button is square and has no side padding to squeeze its icon', () => {
  const classes = buttonClasses({ size: 'icon' }).split(/\s+/);
  const height = classes.find((c) => /^h-\d+$/.test(c));
  const width = classes.find((c) => /^w-\d+$/.test(c));
  assert.ok(height && width, 'icon size sets a fixed height and width');
  assert.equal(height.slice(2), width.slice(2));
  assert.doesNotMatch(sizes.icon, padding);
});

test('every size keeps a touch target of at least 40 px', () => {
  for (const [name, value] of Object.entries(sizes)) {
    const h = Number(value.match(/(?:^|\s)h-(\d+)/)?.[1]);
    assert.ok(h >= 10, `${name}: h-${h}`);
  }
});
