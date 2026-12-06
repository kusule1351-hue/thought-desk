import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
// @ts-expect-error a plain script, with no types of its own
import { appIcons, generated } from '../scripts/icons.mjs';
import { iconSvg } from '../src/publish/icons.ts';

const icons = appIcons() as [string, string][];

test('published pages have every line icon the app has, drawn the same', () => {
  assert.ok(icons.length > 100, 'the table of icons in the app was not read');
  for (const [name, svg] of icons) assert.equal(iconSvg(name), svg, name);
  assert.equal(iconSvg('no-such-icon'), null);
  assert.equal(iconSvg('__proto__'), null);
});

test('the table is the one `npm run icons` writes (run it after the icons in the app change)', () => {
  const kept = readFileSync(new URL('../src/publish/icons.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(kept, generated());
});

test('a drawing is shapes only: nothing in the table could run or load anything', () => {
  for (const [name, svg] of icons) assert.doesNotMatch(svg, /<script|<image|<use|<foreignObject|href|\son[a-z]+=|style=/i, name);
});
