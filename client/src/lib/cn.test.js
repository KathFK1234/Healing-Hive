import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cn } from './cn.js';

const classes = (value) => value.split(/\s+/).sort();

test("the caller's class replaces the component's class it conflicts with", () => {
  // Card on /companion and the admin table: no padding at any width
  assert.deepEqual(classes(cn('rounded-3xl border border-border bg-card p-6 sm:p-8', 'flex-col p-0 sm:p-0')),
    classes('rounded-3xl border border-border bg-card flex-col p-0 sm:p-0'));
  // Spinner inside a card
  assert.deepEqual(classes(cn('flex items-center justify-center gap-2 py-10 text-muted-foreground', 'py-2')),
    classes('flex items-center justify-center gap-2 text-muted-foreground py-2'));
  // Narrow time inputs and the round directory search box
  assert.deepEqual(classes(cn('w-full rounded-2xl px-4 h-12', 'w-32')), classes('rounded-2xl px-4 h-12 w-32'));
  assert.deepEqual(classes(cn('w-full rounded-2xl px-4 h-12', 'h-14 rounded-full pl-14')),
    classes('w-full px-4 h-14 rounded-full pl-14'));
  // Coloured cards
  assert.deepEqual(classes(cn('rounded-3xl border border-border bg-card p-6 sm:p-8', 'border-transparent bg-primary-soft')),
    classes('rounded-3xl border p-6 sm:p-8 border-transparent bg-primary-soft'));
});

test('classes that do not conflict are all kept, whatever their variant', () => {
  const button = 'inline-flex whitespace-nowrap max-[22.4375rem]:h-auto max-[22.4375rem]:whitespace-normal rounded-full bg-primary text-primary-foreground hover:bg-primary/90 h-12 px-6 text-base disabled:opacity-60';
  assert.deepEqual(classes(cn(button)), classes(button));
  assert.deepEqual(classes(cn('text-base', 'text-primary')), classes('text-base text-primary'));
  const off = false;
  assert.equal(cn('a', off && 'b', null, { c: true, d: false }), 'a c');
});

test('the UI components join classes with cn, so a className passed in wins', () => {
  const dir = new URL('../components/ui/', import.meta.url);
  for (const file of fs.readdirSync(dir).filter((name) => /\.jsx?$/.test(name) && !name.endsWith('.test.js'))) {
    const source = fs.readFileSync(new URL(file, dir), 'utf8');
    if (!/\bclassName\b[,})]/.test(source) && !/className \}/.test(source)) continue;
    assert.doesNotMatch(source, /from 'classnames'/, `${file} joins classes without cn`);
  }
});
