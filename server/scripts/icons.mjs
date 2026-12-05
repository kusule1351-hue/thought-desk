// Writes src/publish/icons.ts: the app's line icons (src/lib/page-icons-data.ts), as the published
// pages draw them. Run with `npm run icons` after the app's table changes; test/icons.test.ts
// fails until it has been.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Each icon's name and drawing, read from the app's table as text (it can't be imported here: it brings the app's messages with it). */
export function appIcons() {
  const source = readFileSync(new URL('../../src/lib/page-icons-data.ts', import.meta.url), 'utf8');
  const string = String.raw`"(?:[^"\\]|\\.)*"`;
  const row = new RegExp(String.raw`\{ name: (${string}),[^\n]*? svg: (${string}) \}`, 'g');
  return [...source.matchAll(row)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]);
}

export function generated() {
  const rows = appIcons().map(([name, svg]) => `  [${JSON.stringify(name)}, ${JSON.stringify(svg)}],`);
  return `/**
 * The app's line icons (callouts and page icons wear them), so a published page draws the glyph
 * the app does. Made from the app's table (src/lib/page-icons-data.ts; Lucide, ISC licence) by
 * \`npm run icons\`: don't edit it by hand.
 */

const DRAWINGS = new Map<string, string>([
${rows.join('\n')}
]);

/** The inside of the <svg> for the line icon called \`name\`, or null if there is none. */
export const iconSvg = (name: string): string | null => DRAWINGS.get(name) ?? null;
`;
}

// Run as a script (not imported by the test): write the file.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL('../src/publish/icons.ts', import.meta.url), generated());
  console.log(`${appIcons().length} icons written`);
}
