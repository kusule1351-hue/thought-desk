/**
 * The web page around a published page's body, and its one stylesheet. The page loads nothing but
 * that stylesheet and its own pictures, and runs no script (publish.ts sends the policy that says
 * so), so everything here is plain HTML and CSS. Light or dark follows the reader's system.
 */

import { esc } from './render';

export interface Shown {
  title: string;
  /** The page's icon, already as HTML (render.ts, `iconHtml`); empty for none. */
  icon: string;
  /** Its first words, for a link's preview. */
  description: string;
  /** The body, as render.ts made it. */
  body: string;
  /** Its address on the web. */
  url: string;
  /** Its first picture's address, for a link's preview; null if it has none. */
  image: string | null;
}

const HOME = 'https://thoughtdesk.org/';
const REPORT = 'support@thoughtdesk.org';

/**
 * What is the same on every page this address serves. `report`: the page's address, on a page
 * someone could report. `narrow`: a form's pages, in a narrower column (the footer too).
 */
export function shell(title: string, head: string, main: string, report = '', narrow = false): string {
  const mail = report ? `<a href="mailto:${REPORT}?subject=${encodeURIComponent('Report a published page')}&amp;body=${encodeURIComponent(report)}">Report this page</a>` : '';
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
${head}<link rel="stylesheet" href="/style.css?v=${STYLE_VERSION}">
</head>
<body${narrow ? ' class="narrow"' : ''}>
${main}
<footer lang="en"><a href="${HOME}">Made with Thought Desk</a>${mail}</footer>
</body>
</html>
`;
}

/** A published page. */
export function pageHtml(p: Shown): string {
  const title = p.title || 'Untitled';
  const meta = [
    p.description ? `<meta name="description" content="${esc(p.description)}">` : '',
    `<meta property="og:type" content="article">`,
    `<meta property="og:site_name" content="Thought Desk">`,
    `<meta property="og:title" content="${esc(title)}">`,
    p.description ? `<meta property="og:description" content="${esc(p.description)}">` : '',
    `<meta property="og:url" content="${esc(p.url)}">`,
    p.image ? `<meta property="og:image" content="${esc(p.image)}">` : '',
    `<meta name="twitter:card" content="${p.image ? 'summary_large_image' : 'summary'}">`,
    `<link rel="canonical" href="${esc(p.url)}">`,
  ]
    .filter(Boolean)
    .join('\n');
  const icon = p.icon ? `<div class="page-icon" aria-hidden="true">${p.icon}</div>\n` : '';
  return shell(title, `${meta}\n`, `<main>\n<header>\n${icon}<h1>${esc(title)}</h1>\n</header>\n<article>${p.body}</article>\n</main>`, p.url);
}

/** What an address with no page behind it shows: never published, or taken off the web. */
export function missingHtml(): string {
  return shell('Page not found', '', `<main lang="en">\n<header>\n<h1>This page isn’t here</h1>\n</header>\n<article><p>It may have been taken off the web by the person who published it.</p></article>\n</main>`);
}

export const STYLE = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --text: #1d1d1f;
  --text-2: #515154;
  --text-3: #6e6e73;
  --line: #d2d2d7;
  --soft: #f5f5f7;
  --c-red: #d70015; --c-orange: #b25000; --c-yellow: #8a6a00; --c-green: #1d7a34; --c-teal: #0c7489;
  --c-blue: #0058d0; --c-indigo: #4a48c8; --c-purple: #8d3dbb; --c-pink: #c2185b; --c-gray: #6e6e73;
  --tint: 18%;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #1c1c1e;
    --text: #f5f5f7;
    --text-2: #c7c7cc;
    --text-3: #98989d;
    --line: #3a3a3c;
    --soft: #2c2c2e;
    --c-red: #ff6961; --c-orange: #ffb340; --c-yellow: #ffd60a; --c-green: #30d158; --c-teal: #5ac8d8;
    --c-blue: #5eb0ff; --c-indigo: #8e8cff; --c-purple: #da8fff; --c-pink: #ff6ba0; --c-gray: #98989d;
    --tint: 28%;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 17px/1.6 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  overflow-wrap: break-word;
}
main, footer { max-width: 46rem; margin: 0 auto; padding: 0 1.5rem; }
header { padding-top: 4.5rem; }
.page-icon { font-size: 3rem; line-height: 1; margin-bottom: 1rem; }
.page-icon svg { width: 3rem; height: 3rem; display: block; }
h1 { font-size: 2.4rem; line-height: 1.15; letter-spacing: -0.02em; margin: 0 0 1.5rem; }
h2 { font-size: 1.7rem; line-height: 1.25; letter-spacing: -0.015em; margin: 2.2rem 0 0.6rem; }
h3 { font-size: 1.35rem; line-height: 1.3; margin: 1.8rem 0 0.5rem; }
h4 { font-size: 1.12rem; line-height: 1.35; margin: 1.5rem 0 0.4rem; }
p { margin: 0.55rem 0; }
a { color: var(--c-blue); text-decoration: underline; text-underline-offset: 0.15em; }
ul, ol { margin: 0.55rem 0; padding-left: 1.6rem; }
li > p { margin: 0.2rem 0; }
ul.tasks { list-style: none; padding-left: 0.2rem; }
ul.tasks > li { display: grid; grid-template-columns: 1.5rem 1fr; align-items: start; }
ul.tasks > li > input { margin: 0.55rem 0 0; width: 1rem; height: 1rem; accent-color: var(--text-3); }
ul.tasks > li > :not(input) { grid-column: 2; }
ul.tasks > li.done > p { color: var(--text-3); text-decoration: line-through; }
blockquote { margin: 0.9rem 0; padding: 0.1rem 0 0.1rem 1rem; border-left: 3px solid var(--line); color: var(--text-2); }
hr { border: 0; border-top: 1px solid var(--line); margin: 2rem 0; }
code { font: 0.88em/1.5 ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace; background: var(--soft); border-radius: 5px; padding: 0.12em 0.35em; }
pre { background: var(--soft); border-radius: 10px; padding: 1rem 1.1rem; overflow-x: auto; margin: 0.9rem 0; }
pre code { background: none; padding: 0; font-size: 0.86rem; }
mark { background: color-mix(in srgb, var(--c-yellow) var(--tint), transparent); color: inherit; border-radius: 3px; padding: 0.05em 0.1em; }
figure { margin: 1.2rem 0; }
img { max-width: 100%; height: auto; border-radius: 8px; display: block; box-shadow: 0 0 0 1px var(--line); }
.callout { display: flex; gap: 0.75rem; background: var(--soft); border-radius: 12px; padding: 0.85rem 1rem; margin: 0.9rem 0; }
.callout-icon { flex: none; width: 1.5rem; line-height: 1.6; text-align: center; }
.callout-icon svg { width: 1.25rem; height: 1.25rem; vertical-align: -0.2em; }
.callout-content { min-width: 0; flex: 1; }
.callout-content > :first-child { margin-top: 0; }
.callout-content > :last-child { margin-bottom: 0; }
details { margin: 0.55rem 0; }
summary { cursor: pointer; font-weight: 600; }
details > :not(summary) { margin-left: 1.15rem; }
.table-wrap { overflow-x: auto; margin: 1rem 0; }
table { border-collapse: collapse; min-width: 60%; }
th, td { border: 1px solid var(--line); padding: 0.45rem 0.7rem; text-align: left; vertical-align: top; }
th { background: var(--soft); font-weight: 600; }
td > p, th > p { margin: 0; }
div.math { margin: 1rem 0; overflow-x: auto; text-align: center; }
math { font-size: 1.1em; }
.flashcard { border: 1px solid var(--line); border-radius: 12px; margin: 0.9rem 0; }
.fc-front, .fc-back { padding: 0.75rem 1rem; }
.fc-front { font-weight: 600; }
.fc-back { border-top: 1px solid var(--line); color: var(--text-2); }
.mention, .page-link, .file { color: var(--text-2); }
.mention { background: var(--soft); border-radius: 5px; padding: 0.05em 0.35em; }
footer { display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; margin-top: 5rem; padding-top: 1.25rem; padding-bottom: 3rem; border-top: 1px solid var(--line); font-size: 0.85rem; }
footer a { color: var(--text-3); text-decoration: none; }
footer a:hover { color: var(--text); }
${['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'gray']
  .map((c) => `[data-text-color="${c}"], svg[data-color="${c}"] { color: var(--c-${c}); }\nmark[data-color="${c}"] { background: color-mix(in srgb, var(--c-${c}) var(--tint), transparent); }`)
  .join('\n')}
/* A database's form (form-page.ts): one narrower column, the footer under it as wide. */
.narrow main, .narrow footer { max-width: 38rem; }
.form-page h1 { font-size: 2.1rem; margin-bottom: 0.9rem; }
form { margin: 2rem 0 0; }
.intro { color: var(--text-2); }
.intro p { margin: 0.3rem 0; }
.q { margin: 0 0 1.75rem; border: 0; padding: 0; min-width: 0; }
.q > label:not(.choice), .q > legend { display: block; font-weight: 600; line-height: 1.4; margin: 0 0 0.5rem; padding: 0; }
.q > .help { color: var(--text-3); font-size: 0.9rem; line-height: 1.45; margin: -0.3rem 0 0.6rem; }
.q > .choice + .help { margin: 0.1rem 0 0 1.65rem; }
.req { color: var(--text-3); font-weight: 400; }
.q input[type="text"], .q input[type="email"], .q input[type="url"], .q input[type="tel"], .q input[type="number"], .q input[type="date"], .q textarea, .q select {
  display: block; width: 100%; min-height: 2.9rem; font: inherit; color: var(--text); background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 0.6rem 0.8rem;
  transition: border-color 0.15s ease;
}
.q input[type="number"] { appearance: textfield; -moz-appearance: textfield; }
.q input[type="number"]::-webkit-inner-spin-button, .q input[type="number"]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
.q input::placeholder, .q textarea::placeholder { color: var(--text-3); opacity: 1; }
.q input:hover, .q textarea:hover, .q select:hover { border-color: var(--text-3); }
.q textarea { min-height: 7rem; resize: vertical; }
.q input:focus-visible, .q textarea:focus-visible, .q select:focus-visible, button:focus-visible, .summary a:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
.q input:focus-visible, .q textarea:focus-visible, .q select:focus-visible { border-color: var(--text); outline-offset: 1px; }
.q [id], .q[id] { scroll-margin-top: 3rem; }
.choice { display: flex; align-items: center; gap: 0.65rem; padding: 0.35rem 0; font-weight: 400; line-height: 1.4; cursor: pointer; }
.choice input { width: 1.1rem; height: 1.1rem; margin: 0; accent-color: var(--text); flex: none; }
.q.bad input:not([type="checkbox"]):not([type="radio"]), .q.bad textarea, .q.bad select { border-color: var(--c-red); }
.error { color: var(--c-red); font-size: 0.88rem; margin: 0.4rem 0 0; }
.summary { margin: 1.75rem 0 0; padding: 0.9rem 1.1rem; border: 1px solid var(--c-red); border-radius: 12px; }
.summary p { margin: 0 0 0.25rem; font-weight: 600; }
.summary ul { margin: 0; padding-left: 1.2rem; }
.summary a { color: var(--c-red); }
/* The field nobody sees (form-page.ts, TRAP): off the page rather than display: none, which some robots skip. */
.hp { position: absolute; left: -10000px; top: auto; width: 1px; height: 1px; overflow: hidden; }
button[type="submit"] { display: block; min-width: 8rem; min-height: 2.9rem; margin-top: 2.25rem; font: inherit; font-weight: 600; color: var(--bg); background: var(--text); border: 0; border-radius: 10px; padding: 0.65rem 1.5rem; cursor: pointer; transition: opacity 0.15s ease; }
button[type="submit"]:hover { opacity: 0.85; }
button[type="submit"]:active { opacity: 0.7; }
.after { color: var(--text-2); }
.after p { margin: 0.3rem 0; }
.after .quiet { color: var(--text-3); font-size: 0.92rem; }
.again { margin: 1.5rem 0 0; }
.again a { color: var(--text); }
.done .mark { display: block; width: 2.75rem; height: 2.75rem; margin: 4.5rem 0 0; color: var(--text-3); }
.done .mark + header { padding-top: 1.25rem; }
@media (max-width: 600px) {
  body { font-size: 16px; }
  header { padding-top: 2.5rem; }
  h1 { font-size: 1.9rem; }
  .form-page h1 { font-size: 1.75rem; }
  .done .mark { margin-top: 2.5rem; }
  button[type="submit"] { width: 100%; }
}
@media print {
  footer { display: none; }
}
`;

/**
 * A short fingerprint of the stylesheet (FNV-1a), on its address in every page: a browser that kept
 * an older copy (it may, for an hour) fetches the new one, so a page never meets styles older than
 * it is. That matters for a form, whose hidden field (`.hp`) must never show.
 */
export const STYLE_VERSION = (() => {
  let h = 0x811c9dc5;
  for (let i = 0; i < STYLE.length; i++) {
    h ^= STYLE.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
})();
