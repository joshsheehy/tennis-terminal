// Offline support for the website and the iOS app: keeps a copy of the pages
// someone has seen (and, in the app, the ones they are likely to want) so they
// still open with no connection or a very weak one. No build step, no
// dependency. The iOS app only runs this because tenniscuts.com is listed in
// WKAppBoundDomains (ios/App/App/Info.plist).
//
// Bump CACHE_VERSION on any change to what gets stored, so `activate` clears
// the old copies instead of serving them under new rules.
const CACHE_VERSION = 'v5';
const ASSETS = `tc-assets-${CACHE_VERSION}`; // scripts, styles, fonts, icons
const PAGES = `tc-pages-${CACHE_VERSION}`; // pages that are the same for everyone
const PRIVATE = `tc-private-${CACHE_VERSION}`; // the signed-in person's own pages
const CURRENT = [ASSETS, PAGES, PRIVATE];

const OFFLINE_URL = '/offline';
const SAVED_AT = 'x-tc-saved-at';
// How long a page may take before a saved copy is shown instead.
const SLOW_MS = 3500;
// After one slow answer, stop making the person wait for a while.
const SLOW_MEMORY_MS = 20000;
const MAX_PAGES = 300;
const MAX_ASSETS = 400;
const PRECACHE_ASSETS = ['/icons/icon-192.png', '/icons/icon-512.png', '/logo-mark-v2.png'];

// Only these are ever stored. Anything not listed (sign-in, alert settings,
// Ask, shared private links) is never written to the phone.
const PUBLIC_PAGES = ['/', '/cuts', '/schedule', '/support', '/privacy', OFFLINE_URL];

function pageKind(pathname) {
  if (pathname === '/account' || pathname === '/expenses' || pathname.startsWith('/expenses/')) return 'private';
  if (PUBLIC_PAGES.includes(pathname) || pathname.startsWith('/tournaments/')) return 'public';
  return null;
}

// Parameters that change only a Back link or which tab or week starts open.
function pageKey(url) {
  const key = new URL(url);
  for (const name of ['from', 'tab', 'week', '_rsc']) key.searchParams.delete(name);
  key.hash = '';
  return key.href;
}

// Counts wipes, so a private page still on its way in when someone signs out
// is dropped rather than stored after the wipe.
let privateGeneration = 0;
let slowUntil = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const storeFor = (kind) => caches.open(kind === 'private' ? PRIVATE : PAGES);

async function wipePrivate() {
  privateGeneration += 1;
  await caches.delete(PRIVATE);
}

async function findPage(url, kind) {
  const cache = await storeFor(kind);
  const exact = await cache.match(pageKey(url), { ignoreVary: true });
  if (exact) return exact;
  // A tournament's page shows every season, so any copy of it will do.
  if (url.pathname.startsWith('/tournaments/')) return cache.match(url.href, { ignoreVary: true, ignoreSearch: true });
  return undefined;
}

const ASSET_RE = /(?:\/_next\/)?static\/(?:chunks|css|media)\/[A-Za-z0-9_\-.~%()[\]/]+?\.(?:js|css|woff2)/g;

// Cloudflare hides email addresses in the pages and puts them back with its own
// script. Without it a saved page doesn't match what React expects.
const CDN_SCRIPT_RE = /\/cdn-cgi\/scripts\/[A-Za-z0-9_\-./]+?\.js/g;

function assetPaths(text) {
  const built = (text.match(ASSET_RE) || []).map((path) => (path.startsWith('/_next/') ? path : `/_next/${path}`));
  return new Set([...built, ...(text.match(CDN_SCRIPT_RE) || [])]);
}

const saveAssets = (text) => saveFiles([...assetPaths(text)]);

// A saved page is only any use with the files it loads.
async function saveFiles(paths) {
  const cache = await caches.open(ASSETS);
  await Promise.all(
    paths.map(async (path) => {
      try {
        if (await cache.match(path, { ignoreVary: true })) return;
        const response = await fetch(path);
        if (!response.ok) return;
        await cache.put(path, response.clone());
        if (path.endsWith('.css')) await saveAssets(await response.text());
      } catch {
        // One missing file must not lose the page.
      }
    })
  );
}

// Keeps a copy of a good answer. Errors and redirects never replace one.
async function storePage(key, kind, response, generation) {
  const isPage =
    response.ok &&
    response.type === 'basic' &&
    !response.redirected &&
    (response.headers.get('content-type') || '').includes('text/html');
  if (!isPage) return false;
  const html = await response.text();
  if (kind === 'private' && generation !== privateGeneration) return false;
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.set(SAVED_AT, String(Date.now()));
  const cache = await storeFor(kind);
  await cache.put(key, new Response(html, { status: 200, headers }));
  await saveAssets(html);
  return true;
}

// What a fresh answer from the server means for the saved copy.
async function settle(key, kind, response, generation) {
  if (response.type === 'opaqueredirect' || response.redirected) {
    // These two only redirect to sign-in, so whoever was signed in isn't now.
    const path = new URL(key).pathname;
    if (path === '/account' || path === '/expenses') await wipePrivate();
    return false;
  }
  if (response.status === 404) {
    await (await storeFor(kind)).delete(key, { ignoreVary: true });
    return false;
  }
  return storePage(key, kind, response, generation);
}

// A saved copy, marked so the page can say when it is from.
async function savedCopy(cached) {
  const savedAt = Number(cached.headers.get(SAVED_AT)) || 0;
  const html = await cached.text();
  const marked = html.replace(/<head[^>]*>/, (head) => `${head}<script>window.__tcSavedAt=${savedAt}</script>`);
  return new Response(marked, { status: 200, headers: cached.headers });
}

async function notSaved(url) {
  if (url.pathname !== OFFLINE_URL) return Response.redirect(new URL(OFFLINE_URL, self.location.origin).href);
  return Response.error();
}

// Page loads: the network first so data stays fresh, the saved copy when the
// connection is gone, too slow, or the server is failing.
async function handleNavigate(event) {
  const url = new URL(event.request.url);
  const kind = pageKind(url.pathname);
  if (!kind) return fetch(event.request).catch(() => notSaved(url));

  const generation = privateGeneration;
  const cached = await findPage(url, kind);
  const network = fetch(event.request);
  // Registered before anything reads the body, so the copy is taken first.
  // It carries on after a slow page has been answered from the saved copy.
  event.waitUntil(
    network.then((response) => settle(pageKey(url), kind, response.clone(), generation)).catch(() => {})
  );
  if (!cached) return network.catch(() => notSaved(url));

  const wait = Date.now() < slowUntil ? 0 : SLOW_MS;
  const first = await Promise.race([network.catch(() => null), sleep(wait).then(() => 'slow')]);
  if (first === 'slow') {
    // Only a real wait counts: pages answered at once inside the window must
    // not keep pushing it further out.
    if (wait) slowUntil = Date.now() + SLOW_MEMORY_MS;
    return savedCopy(cached);
  }
  if (!first || first.status >= 500) return savedCopy(cached);
  return first;
}

// Tapping a link asks for page data, not a whole page. When that fails, Next
// falls back to loading the whole page, which handleNavigate can answer from
// a saved copy. So on a weak connection, give up on the data for it.
async function handlePageData(request, url, kind) {
  if (!(await findPage(url, kind))) return fetch(request);
  if (Date.now() < slowUntil) return Response.error();
  const first = await Promise.race([fetch(request), sleep(SLOW_MS).then(() => 'slow')]);
  if (first !== 'slow') return first;
  slowUntil = Date.now() + SLOW_MEMORY_MS;
  return Response.error();
}

// The map's background code is two files, the second loaded by the first where
// the page can't see it.
const MAP_FILES = ['/maplibre/maplibre-gl-worker.mjs', '/maplibre/maplibre-gl-shared.mjs'];

function keepable(files) {
  const built = files.map(String).filter((f) => f.startsWith('/_next/static/'));
  return files.some((f) => MAP_FILES.includes(f)) ? [...built, ...MAP_FILES] : built;
}

// Asked for by the page: keep this one for later.
async function savePage(path, maxAgeMs = 0) {
  const url = new URL(path, self.location.origin);
  if (url.origin !== self.location.origin) return false;
  const kind = pageKind(url.pathname);
  if (!kind) return false;
  const key = pageKey(url);
  const existing = await (await storeFor(kind)).match(key, { ignoreVary: true });
  if (existing && Date.now() - Number(existing.headers.get(SAVED_AT)) < maxAgeMs) return true;
  const generation = privateGeneration;
  const response = await fetch(url.href, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'manual',
    headers: { accept: 'text/html' },
  });
  return settle(key, kind, response, generation);
}

// Keeps storage in bounds: the oldest pages go first, then files no saved page
// still uses (every deploy adds a new set).
async function trim() {
  const pages = await caches.open(PAGES);
  const keys = await pages.keys();
  const offline = new URL(OFFLINE_URL, self.location.origin).href;
  const oldest = keys.filter((k) => k.url !== offline).slice(0, Math.max(0, keys.length - MAX_PAGES));
  await Promise.all(oldest.map((k) => pages.delete(k, { ignoreVary: true })));

  const assets = await caches.open(ASSETS);
  const files = await assets.keys();
  if (files.length <= MAX_ASSETS) return;
  const used = new Set();
  for (const name of [PAGES, PRIVATE]) {
    const cache = await caches.open(name);
    for (const response of await cache.matchAll()) {
      for (const path of assetPaths(await response.text())) used.add(path);
    }
  }
  await Promise.all(
    files.map((file) => {
      const path = new URL(file.url).pathname;
      // Fonts are named in the stylesheets, not the pages: leave them.
      const unused = /^\/_next\/static\/(chunks|css)\//.test(path) && !used.has(path);
      return unused ? assets.delete(file, { ignoreVary: true }) : null;
    })
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(ASSETS).then((cache) => cache.addAll(PRECACHE_ASSETS)),
      savePage(OFFLINE_URL),
    ]).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !CURRENT.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const { type, path, maxAgeMs, files } = event.data || {};
  const jobs = {
    save: () => savePage(path, maxAgeMs),
    // The person asked for a fresh page: try the network properly again.
    fresh: async () => {
      slowUntil = 0;
      return true;
    },
    // Files the open page has loaded. Some (the map's code) are fetched only
    // when needed, so no saved page names them, and on a first visit they are
    // loaded before this worker is there to see them.
    keep: () => saveFiles(keepable(files || [])).then(() => true),
    'wipe-private': () => wipePrivate().then(() => true),
    trim: () => trim().then(() => true),
  };
  if (!Object.hasOwn(jobs, type)) return;
  const reply = (ok) => event.ports[0]?.postMessage(ok);
  event.waitUntil(jobs[type]().then(reply, () => reply(false)));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Account and data requests are never stored or answered from here.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(event));
    return;
  }

  if (request.headers.get('RSC') === '1') {
    const kind = pageKind(url.pathname);
    // Prefetches and refreshes of the page being looked at are left alone: a
    // refresh after saving something must not turn into an older copy.
    const refresh = request.referrer && pageKey(new URL(request.referrer)) === pageKey(url);
    if (kind && !refresh && !request.headers.get('Next-Router-Prefetch')) {
      event.respondWith(handlePageData(request, url, kind));
    }
    return;
  }

  const hashed = /^\/(_next\/static|cdn-cgi\/scripts)\//.test(url.pathname);
  const staticFile = hashed || /^\/(icons\/|maplibre\/|logo-mark|manifest\.webmanifest|icon|apple-icon)/.test(url.pathname);
  if (!staticFile) return;

  const save = (response) => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(ASSETS).then((cache) => cache.put(request, copy)));
    }
    return response;
  };
  // The map's code must match the library in the build: fresh when possible.
  if (url.pathname.startsWith('/maplibre/')) {
    event.respondWith(
      fetch(request)
        .then(save)
        .catch(async () => (await caches.match(request, { ignoreVary: true })) || Response.error())
    );
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreVary: true }).then((cached) => {
      // Next's build files never change under one name, so a copy is as good
      // as the original. Others are answered at once and refreshed behind.
      if (cached && !hashed) event.waitUntil(fetch(request).then(save).catch(() => {}));
      return cached || fetch(request).then(save);
    })
  );
});
