// thoughtdesk.org: the download buttons, the version and star count, and the
// header's hairline once the page scrolls.

// The system this computer runs, as the Worker's /download tells them apart
// (src/index.ts: systemOf). An iPad says it's a Mac, but has a touch screen.
const ua = navigator.userAgent;
const system = /iPhone|iPad|Android|CrOS/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  ? null
  : /Macintosh|Mac OS X/.test(ua) ? 'mac' : /Linux/.test(ua) ? 'linux' : 'windows';

// This system's button stands out, and the other two step back.
if (system) for (const el of document.querySelectorAll('[data-system]')) el.classList.toggle('secondary', el.dataset.system !== system);
// On Linux, the .deb is there for Ubuntu and Debian.
if (system === 'linux') for (const el of document.querySelectorAll('[data-deb]')) el.hidden = false;
// A phone or a tablet: there's no app for it.
if (!system) for (const el of document.querySelectorAll('[data-os-note]')) el.hidden = false;

// The download page: this system's card first. /install?os=windows|mac|linux
// also starts that download (a file download leaves the page where it is).
const installers = document.querySelector('[data-installers]');
if (installers) {
  const mine = system && installers.querySelector(`[data-installer="${system}"]`);
  if (mine) installers.prepend(mine);
  const asked = new URLSearchParams(location.search).get('os');
  if (asked === 'windows' || asked === 'mac' || asked === 'linux') location.assign(`/download/${asked}`);
}

// The pricing page: monthly or annual. It shows in the address (?cadence=yearly)
// so a link keeps the choice, and the Pro button opens the app on that choice.
const choices = document.querySelectorAll('[data-choose]');
if (choices.length) {
  const choose = (cadence) => {
    for (const el of choices) el.setAttribute('aria-pressed', String(el.dataset.choose === cadence));
    for (const el of document.querySelectorAll('[data-cadence]')) el.hidden = el.dataset.cadence !== cadence;
    for (const el of document.querySelectorAll('[data-pro-link]')) el.href = `thoughtdesk://pro?cadence=${cadence}`;
  };
  for (const el of choices) {
    el.addEventListener('click', () => {
      choose(el.dataset.choose);
      const url = new URL(location.href);
      if (el.dataset.choose === 'yearly') url.searchParams.set('cadence', 'yearly');
      else url.searchParams.delete('cadence');
      history.replaceState(null, '', url);
    });
  }
  if (new URLSearchParams(location.search).get('cadence') === 'yearly') choose('yearly');
}

// The latest version, from the Worker.
fetch('/api/release')
  .then((res) => (res.ok ? res.json() : null))
  .then((release) => {
    if (!release) return;
    for (const el of document.querySelectorAll('[data-version]')) el.textContent = `Version ${release.version} · free`;
  })
  .catch(() => {});

// The repository's stars on GitHub, from the Worker (it asks GitHub every 10
// minutes): beside the top bar's GitHub link, and under the download buttons.
fetch('/api/stars')
  .then((res) => (res.ok ? res.json() : null))
  .then((repo) => {
    if (typeof repo?.stars !== 'number') return;
    const count = repo.stars < 1000 ? String(repo.stars) : `${(repo.stars / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    for (const el of document.querySelectorAll('[data-star-count]')) el.textContent = count;
    for (const el of document.querySelectorAll('[data-stars], [data-stars-line]')) el.hidden = false;
  })
  .catch(() => {});

const nav = document.querySelector('.nav');
const onScroll = () => nav?.classList.toggle('scrolled', scrollY > 4);
addEventListener('scroll', onScroll, { passive: true });
onScroll();
