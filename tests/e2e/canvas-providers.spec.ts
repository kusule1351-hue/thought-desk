// Which web addresses a canvas card can show inside itself, and how
// (src/lib/canvas/providers.ts). A pure module: these run without a page.
import { test, expect } from '@playwright/test';
import { CAPTION } from '../../src/lib/canvas/model';
import { embedCard, embedFor, KNOWN_SITES, webAddress, type Embed } from '../../src/lib/canvas/providers';

const YT = 'dQw4w9WgXcQ';
const GID = '1A2B3C4D5E6F7G8H9I0J1K2L3M4N5O6P7Q8R9S0T1U2V';

/** The parts of an embed a test cares about. */
const pick = (e: Embed | null) => (e ? { provider: e.provider, url: e.url, src: e.src } : null);

test('known sites: the official embed form, from the site’s own address', () => {
  const cases: [string, ReturnType<typeof pick>][] = [
    // YouTube, from youtube-nocookie.com (the address kept in one form).
    [`https://www.youtube.com/watch?v=${YT}&t=42`, { provider: 'youtube', url: `https://www.youtube.com/watch?v=${YT}`, src: `https://www.youtube-nocookie.com/embed/${YT}?autoplay=1&rel=0&playsinline=1` }],
    [`youtu.be/${YT}?si=shared`, { provider: 'youtube', url: `https://www.youtube.com/watch?v=${YT}`, src: `https://www.youtube-nocookie.com/embed/${YT}?autoplay=1&rel=0&playsinline=1` }],
    [`http://m.youtube.com/watch?v=${YT}`, { provider: 'youtube', url: `https://www.youtube.com/watch?v=${YT}`, src: `https://www.youtube-nocookie.com/embed/${YT}?autoplay=1&rel=0&playsinline=1` }],
    // Vimeo, without tracking (dnt=1); an unlisted video's hash comes along.
    ['https://vimeo.com/76979871', { provider: 'vimeo', url: 'https://vimeo.com/76979871', src: 'https://player.vimeo.com/video/76979871?dnt=1&autoplay=1' }],
    ['https://vimeo.com/76979871/abc123def0', { provider: 'vimeo', url: 'https://vimeo.com/76979871/abc123def0', src: 'https://player.vimeo.com/video/76979871?dnt=1&autoplay=1&h=abc123def0' }],
    ['https://player.vimeo.com/video/76979871?h=abc123', { provider: 'vimeo', url: 'https://vimeo.com/76979871/abc123', src: 'https://player.vimeo.com/video/76979871?dnt=1&autoplay=1&h=abc123' }],
    ['https://vimeo.com/channels/staffpicks/76979871', { provider: 'vimeo', url: 'https://vimeo.com/76979871', src: 'https://player.vimeo.com/video/76979871?dnt=1&autoplay=1' }],
    // Loom, even with the title in front of the id.
    ['https://www.loom.com/share/e5b8c04bca094dd8a5507925ab887002', { provider: 'loom', url: 'https://www.loom.com/share/e5b8c04bca094dd8a5507925ab887002', src: 'https://www.loom.com/embed/e5b8c04bca094dd8a5507925ab887002' }],
    ['https://loom.com/share/weekly-update-e5b8c04bca094dd8a5507925ab887002', { provider: 'loom', url: 'https://www.loom.com/share/e5b8c04bca094dd8a5507925ab887002', src: 'https://www.loom.com/embed/e5b8c04bca094dd8a5507925ab887002' }],
    // Figma: its embed page, given the file's address.
    [
      'https://figma.com/design/abcDEF1234567890/Roadmap?node-id=1-2',
      {
        provider: 'figma',
        url: 'https://www.figma.com/design/abcDEF1234567890/Roadmap?node-id=1-2',
        src: `https://www.figma.com/embed?embed_host=thoughtdesk&url=${encodeURIComponent('https://www.figma.com/design/abcDEF1234567890/Roadmap?node-id=1-2')}`,
      },
    ],
    // Google's documents: the preview, or a published one's embedded form.
    [`https://docs.google.com/document/d/${GID}/edit`, { provider: 'google-docs', url: `https://docs.google.com/document/d/${GID}/edit`, src: `https://docs.google.com/document/d/${GID}/preview` }],
    ['https://docs.google.com/document/d/e/2PACX-1vTabcdefghijklmnopqrstuv/pub', { provider: 'google-docs', url: 'https://docs.google.com/document/d/e/2PACX-1vTabcdefghijklmnopqrstuv/pub', src: 'https://docs.google.com/document/d/e/2PACX-1vTabcdefghijklmnopqrstuv/pub?embedded=true' }],
    [`https://docs.google.com/spreadsheets/d/${GID}/edit#gid=0`, { provider: 'google-sheets', url: `https://docs.google.com/spreadsheets/d/${GID}/edit#gid=0`, src: `https://docs.google.com/spreadsheets/d/${GID}/preview` }],
    [`https://docs.google.com/presentation/d/${GID}/edit`, { provider: 'google-slides', url: `https://docs.google.com/presentation/d/${GID}/edit`, src: `https://docs.google.com/presentation/d/${GID}/preview` }],
    ['https://docs.google.com/forms/d/e/1FAIpQLSfAbCdEfGhIjKlMnOpQrStUvWxYz/viewform', { provider: 'google-forms', url: 'https://docs.google.com/forms/d/e/1FAIpQLSfAbCdEfGhIjKlMnOpQrStUvWxYz/viewform', src: 'https://docs.google.com/forms/d/e/1FAIpQLSfAbCdEfGhIjKlMnOpQrStUvWxYz/viewform?embedded=true' }],
    [`https://drive.google.com/file/d/${GID}/view?usp=sharing`, { provider: 'google-drive', url: `https://drive.google.com/file/d/${GID}/view?usp=sharing`, src: `https://drive.google.com/file/d/${GID}/preview` }],
    // Music.
    ['https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=abc', { provider: 'spotify', url: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', src: 'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC' }],
    ['https://open.spotify.com/intl-de/album/4aawyAB9vmqN3uQ7FjRGTy', { provider: 'spotify', url: 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy', src: 'https://open.spotify.com/embed/album/4aawyAB9vmqN3uQ7FjRGTy' }],
    [
      'https://soundcloud.com/forss/flickermood',
      {
        provider: 'soundcloud',
        url: 'https://soundcloud.com/forss/flickermood',
        src: `https://w.soundcloud.com/player/?url=${encodeURIComponent('https://soundcloud.com/forss/flickermood')}&color=%23333333&auto_play=false&hide_related=true&show_comments=false&show_reposts=false&visual=false`,
      },
    ],
    // Code.
    ['https://codepen.io/team/pen/PNaGbb', { provider: 'codepen', url: 'https://codepen.io/team/pen/PNaGbb', src: 'https://codepen.io/team/embed/PNaGbb?default-tab=result' }],
    ['https://codesandbox.io/p/sandbox/react-new-abc12', { provider: 'codesandbox', url: 'https://codesandbox.io/s/react-new-abc12', src: 'https://codesandbox.io/embed/react-new-abc12' }],
    ['https://gist.github.com/octocat/6cad326836d38bd3a7ae', { provider: 'gist', url: 'https://gist.github.com/octocat/6cad326836d38bd3a7ae', src: 'https://gist.github.com/octocat/6cad326836d38bd3a7ae.pibb' }],
    // Boards and maths.
    ['https://excalidraw.com/#json=abc123,def456', { provider: 'excalidraw', url: 'https://excalidraw.com/#json=abc123,def456', src: 'https://excalidraw.com/#json=abc123,def456' }],
    ['https://link.excalidraw.com/readonly/AbCdEf123456', { provider: 'excalidraw', url: 'https://link.excalidraw.com/readonly/AbCdEf123456', src: 'https://link.excalidraw.com/readonly/AbCdEf123456' }],
    ['https://miro.com/app/board/uXjVOfjmQ5M=/', { provider: 'miro', url: 'https://miro.com/app/board/uXjVOfjmQ5M=/', src: 'https://miro.com/app/live-embed/uXjVOfjmQ5M=/' }],
    ['https://www.desmos.com/calculator/zukjgk9iry', { provider: 'desmos', url: 'https://www.desmos.com/calculator/zukjgk9iry', src: 'https://www.desmos.com/calculator/zukjgk9iry?embed' }],
    ['https://www.geogebra.org/m/kqs4rqmt', { provider: 'geogebra', url: 'https://www.geogebra.org/m/kqs4rqmt', src: 'https://www.geogebra.org/material/iframe/id/kqs4rqmt' }],
    ['https://www.geogebra.org/classic/kqs4rqmt', { provider: 'geogebra', url: 'https://www.geogebra.org/m/kqs4rqmt', src: 'https://www.geogebra.org/material/iframe/id/kqs4rqmt' }],
    // Wikipedia: the mobile site, which reads well in a narrow card.
    ['https://en.wikipedia.org/wiki/Fourier_series', { provider: 'wikipedia', url: 'https://en.wikipedia.org/wiki/Fourier_series', src: 'https://en.m.wikipedia.org/wiki/Fourier_series' }],
    ['https://de.m.wikipedia.org/wiki/Fourier-Reihe#Geschichte', { provider: 'wikipedia', url: 'https://de.wikipedia.org/wiki/Fourier-Reihe#Geschichte', src: 'https://de.m.wikipedia.org/wiki/Fourier-Reihe#Geschichte' }],
  ];
  for (const [address, want] of cases) expect(pick(embedFor(address)), address).toEqual(want);
  // Every one of the table's sites is covered above.
  const covered = new Set(cases.map(([, w]) => w!.provider));
  expect(KNOWN_SITES.filter((s) => !covered.has(s.id)).map((s) => s.id)).toEqual([]);
});

test('an address on a known site that isn’t one of its embeddable pages is any other web page', () => {
  for (const address of [
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/channel/UCabcdefghijk',
    'https://vimeo.com/about',
    'https://www.loom.com/share/not-an-id',
    'https://www.figma.com/community',
    'https://docs.google.com/document/u/0/',
    'https://open.spotify.com/track/short',
    'https://soundcloud.com/discover',
    'https://soundcloud.com/search/sounds',
    'https://codepen.io/trending',
    'https://gist.github.com/octocat',
    'https://excalidraw.com/',
    'https://miro.com/pricing/',
    'https://www.desmos.com/scientific',
    'https://en.wikipedia.org/w/index.php?title=Special:Search',
  ]) {
    const e = embedFor(address);
    expect(e?.provider, address).toBe('web');
    expect(e?.known, address).toBe(false);
  }
});

test('any other https page is tried as it is; everything else can only be a link', () => {
  const web = embedFor('https://example.com/notes/Fourier_series')!;
  expect(web).toMatchObject({ provider: 'web', label: '', glyph: 'globe', url: 'https://example.com/notes/Fourier_series', src: 'https://example.com/notes/Fourier_series', host: 'example.com', known: false, referrer: 'no-referrer' });
  expect(web.line).toBe('example.com/notes/Fourier series');
  // Without a scheme, read as https.
  expect(embedFor('example.com')?.url).toBe('https://example.com/');

  const never = [
    '',
    'notes about a page',
    'http://example.com/',
    'ftp://example.com/',
    'javascript:alert(1)',
    'data:text/html,<p>hi</p>',
    'file:///C:/Users/me/notes.html',
    'blob:https://example.com/0b1c',
    'tdfile://localhost/abc123.png',
    'https://user:secret@example.com/',
    `https://user@youtu.be/${YT}`,
    'https://example.com:8443/',
    `https://youtu.be:8443/${YT}`,
    'https://localhost/',
    'https://app.localhost/',
    'https://127.0.0.1/',
    'https://0x7f.0.0.1/',
    'https://10.0.0.1/admin',
    'https://192.168.1.10/',
    'https://[::1]/',
    'https://printer.local/',
    'https://intranet/',
    'https://router.home/',
    'https://exa mple.com/',
  ];
  for (const address of never) expect(embedFor(address), address).toBeNull();
  // The same rule for any address a card keeps.
  expect(webAddress('https://example.com/a')?.href).toBe('https://example.com/a');
  expect(webAddress('https://localhost/')).toBeNull();
});

test('every frame is https, on the site’s own host, with a short allow list', () => {
  const FEATURES = new Set(['autoplay', 'encrypted-media', 'picture-in-picture', 'fullscreen', 'clipboard-write']);
  const addresses = [
    `https://www.youtube.com/watch?v=${YT}`,
    'https://vimeo.com/76979871',
    'https://www.loom.com/share/e5b8c04bca094dd8a5507925ab887002',
    'https://www.figma.com/file/abcDEF1234567890/x',
    `https://docs.google.com/document/d/${GID}/edit`,
    'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
    'https://soundcloud.com/forss/flickermood',
    'https://codepen.io/team/pen/PNaGbb',
    'https://gist.github.com/octocat/6cad326836d38bd3a7ae',
    'https://excalidraw.com/#json=abc123,def456',
    'https://miro.com/app/board/uXjVOfjmQ5M=/',
    'https://www.desmos.com/calculator/zukjgk9iry',
    'https://www.geogebra.org/m/kqs4rqmt',
    'https://en.wikipedia.org/wiki/Fourier_series',
    'https://example.com/',
  ];
  for (const address of addresses) {
    const e = embedFor(address)!;
    const src = new URL(e.src);
    expect(src.protocol, address).toBe('https:');
    expect(src.username + src.password + src.port, address).toBe('');
    // The frame loads from the site itself (a sibling host at most: player.vimeo.com, w.soundcloud.com…).
    const base = (h: string) => h.split('.').slice(-2).join('.');
    expect(base(src.hostname), address).toBe(base(new URL(e.url).hostname).replace('youtube.com', 'youtube-nocookie.com'));
    for (const feature of e.allow.split(';').map((f) => f.trim()).filter(Boolean)) expect(FEATURES.has(feature), `${address}: ${feature}`).toBe(true);
    expect(['no-referrer', 'strict-origin-when-cross-origin']).toContain(e.referrer);
  }
});

test('each site’s card starts at its own size: videos wide (a Short upright), players short, documents tall', () => {
  const size = (address: string) => embedCard(embedFor(address)!, CAPTION);
  expect(size(`https://www.youtube.com/watch?v=${YT}`)).toEqual({ width: 480, height: 270 + CAPTION });
  expect(size(`https://www.youtube.com/shorts/${YT}`)).toEqual({ width: 270, height: 480 + CAPTION });
  expect(size('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC')).toEqual({ width: 480, height: 152 + CAPTION });
  expect(size('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')).toEqual({ width: 480, height: 352 + CAPTION });
  expect(size('https://soundcloud.com/forss/flickermood')).toEqual({ width: 480, height: 166 + CAPTION });
  expect(size('https://soundcloud.com/forss/sets/soulhack')).toEqual({ width: 480, height: 450 + CAPTION });
  expect(size(`https://docs.google.com/document/d/${GID}/edit`)).toEqual({ width: 480, height: 620 + CAPTION });
  expect(size('https://en.wikipedia.org/wiki/Fourier_series')).toEqual({ width: 420, height: 600 + CAPTION });
  expect(size('https://example.com/')).toEqual({ width: 640, height: 480 + CAPTION });
  // Only videos keep their shape, and show a play button.
  for (const video of [`https://youtu.be/${YT}`, 'https://vimeo.com/76979871', 'https://www.loom.com/share/e5b8c04bca094dd8a5507925ab887002']) {
    expect(embedFor(video), video).toMatchObject({ keepRatio: true, plays: true });
  }
  for (const other of [`https://docs.google.com/document/d/${GID}/edit`, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', 'https://example.com/']) {
    expect(embedFor(other), other).toMatchObject({ keepRatio: false, plays: false });
  }
});
