// A fake "latest release" from GitHub, for the website's tests (see
// playwright.site.config.ts): the Worker is pointed at it with RELEASES_API,
// so the tests never ask the real GitHub.
import { createServer } from 'node:http';

const PORT = Number(process.env.FIXTURE_PORT ?? 8791);
const BASE = 'https://github.com/kusule1351-hue/thought-desk/releases/download/v0.10.0';
const hex = (c) => c.repeat(64);

const files = [
  ['Thought.Desk_0.10.0_x64-setup.exe', 4_852_448, hex('a')],
  ['Thought.Desk_0.10.0_universal.dmg', 9_437_184, hex('b')],
  ['Thought.Desk_0.10.0_amd64.AppImage', 78_643_200, hex('c')],
  ['Thought.Desk_0.10.0_amd64.deb', 5_242_880, hex('d')],
];

const release = {
  tag_name: 'v0.10.0',
  published_at: '2026-12-01T09:00:00Z',
  html_url: 'https://github.com/kusule1351-hue/thought-desk/releases/tag/v0.10.0',
  assets: files.map(([name, size, digest]) => ({ name, size, digest: `sha256:${digest}`, browser_download_url: `${BASE}/${name}` })),
};

createServer((req, res) => {
  if (req.url?.startsWith('/releases/latest')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(release));
  } else {
    res.writeHead(404).end();
  }
}).listen(PORT, '127.0.0.1', () => console.log(`fake release on http://127.0.0.1:${PORT}`));
