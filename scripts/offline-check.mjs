// End-to-end check of offline support against a production build. Puts a
// switchable connection between the browser and the app, so it can be cut,
// slowed or made to fail for real.
//
//   DATABASE_URL=... REVIEW_LOGIN_EMAIL=review@example.com REVIEW_LOGIN_CODE=123456 \
//     npx next start -p 3218          (after `npm run build`)
//   node scripts/offline-check.mjs [chromium|webkit]
//
// Needs a throwaway database with a tournament slug "soon-challenger" starting
// within the next six weeks and a singles main cut of 234.
import http from 'node:http';
import { chromium, webkit, devices } from '@playwright/test';

const APP = 3218;
const PORT = 3217;
const BASE = `http://localhost:${PORT}`;
const EMAIL = process.env.REVIEW_LOGIN_EMAIL ?? 'review@example.com';
const CODE = process.env.REVIEW_LOGIN_CODE ?? '123456';
const engine = process.argv[2] === 'webkit' ? webkit : chromium;

let mode = 'ok'; // ok | down | slow | error
const hits = [];
const proxy = http.createServer((req, res) => {
  if (mode === 'down') return req.socket.destroy();
  if (mode === 'error' && !req.url.startsWith('/_next/')) {
    res.writeHead(502, { 'content-type': 'text/html' });
    return res.end('<html><head></head><body>Application failed to respond</body></html>');
  }
  const forward = () => {
    hits.push(req.url);
    const upstream = http.request(
      { port: APP, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        // Safari's engine won't keep a Secure cookie on plain http://localhost
        // (the real site is https), so the test drops the flag.
        const headers = { ...answer.headers };
        if (headers['set-cookie']) headers['set-cookie'] = headers['set-cookie'].map((c) => c.replace(/;\s*Secure/i, ''));
        res.writeHead(answer.statusCode, headers);
        answer.pipe(res);
      }
    );
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  };
  if (mode === 'slow') setTimeout(forward, 9000);
  else forward();
});
await new Promise((resolve) => proxy.listen(PORT, resolve));

let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failed += 1;
};

const browser = await engine.launch();
const context = await browser.newContext({
  ...devices['iPhone 14'],
  userAgent: `${devices['iPhone 14'].userAgent} TennisCutsApp`,
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => {
  errors.push(e.message);
  if (process.env.DEBUG_ERR) console.log('   pageerror', mode, page.url().replace(BASE, ''), '|', e.name, e.message, '|', (e.stack ?? '').slice(0, 400));
});
page.on('console', (m) => {
  if (m.type() === 'error' && /hydrat|Minified React/i.test(m.text())) errors.push(m.text());
});

const stored = () =>
  page.evaluate(async () => {
    const out = {};
    for (const name of await caches.keys()) {
      out[name.replace(/-v\d+$/, '')] = (await (await caches.open(name)).keys()).map(
        (r) => new URL(r.url).pathname + new URL(r.url).search
      );
    }
    return out;
  });
const has = async (cache, path) => ((await stored())[cache] ?? []).includes(path);
async function until(test, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await page.waitForTimeout(500);
  }
  return false;
}
const savedAhead = () => page.evaluate(() => Number(localStorage.getItem('tc-saved-ahead') ?? 0));
const bar = () => page.locator('.offline-bar');
const text = () => page.locator('main').innerText();
const tab = (name) => page.locator('.app-tabbar').getByText(name, { exact: true }).click();

try {
  // 1. First launch, signed out.
  await page.goto(BASE);
  await page.evaluate(() => navigator.serviceWorker.ready);
  check(await until(async () => (await savedAhead()) > 0), 'first launch saves pages ahead');
  check(await has('tc-pages', '/cuts'), 'Cuts is saved without being opened');
  check(await has('tc-pages', '/tournaments/soon-challenger?year=2027'), 'an upcoming tournament is saved without being opened');
  check((await bar().count()) === 0, 'no offline bar while online');

  // 2. Sign in and save a tournament.
  await page.goto(`${BASE}/login?next=/account`);
  await page.locator('#login-email').fill(EMAIL);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first().fill(CODE);
  await page.getByRole('button', { name: /sign in|verify|continue/i }).first().click();
  await page.waitForURL(/\/account/);
  check(await until(() => has('tc-private', '/account')), 'Saved is stored after signing in');
  await page.goto(`${BASE}/tournaments/mine-open`);
  await page.getByRole('button', { name: /^Save 2026/ }).click();
  await page.getByRole('button', { name: /^Saved 2026/ }).waitFor();
  check(
    await until(async () =>
      page.evaluate(async () => {
        const hit = await caches.match(`${location.origin}/account`, { ignoreVary: true });
        return hit ? (await hit.text()).includes('Mine Open') : false;
      })
    ),
    'the stored Saved page picks up a newly saved tournament'
  );
  await until(async () => (await savedAhead()) > 0);
  const all = await stored();
  const everything = Object.entries(all).flatMap(([name, keys]) => (name === 'tc-assets' ? [] : keys));
  check(!everything.some((k) => /^\/(alerts|login|ask|api)/.test(k)), 'sign-in, alerts and Ask are never stored');

  // 3. Connection gone: cold reload, then look around with the tab bar.
  if (engine === chromium) await (await context.newCDPSession(page)).send('Network.clearBrowserCache');
  mode = 'down';
  await page.goto(BASE);
  check(await bar().innerText().then((t) => /Showing a copy saved today/.test(t)), 'offline launch shows the saved copy and says when it is from');
  await context.setOffline(true);
  check(await page.getByText('The map needs a connection.').isVisible(), 'the map says it needs a connection');
  await context.setOffline(false);
  await page.waitForTimeout(2000);
  check(!/Application error/i.test(await page.locator('body').innerText()), 'the Builder screen holds up offline');
  await tab('Cuts');
  await page.waitForURL(/\/cuts/);
  check(/Tournament calendar/.test(await text()), 'Cuts opens offline from the tab bar');
  await tab('Saved');
  await page.waitForURL(/\/account/);
  check(/Mine Open/.test(await text()), 'Saved shows the saved tournament offline');
  await page.goto(`${BASE}/tournaments/soon-challenger?year=2027&from=cuts`);
  check(/234/.test(await text()), 'a never-opened upcoming tournament shows its cut offline');
  check(await page.getByRole('button', { name: /^Save/ }).isDisabled(), 'Save is off while offline');
  await page.goto(`${BASE}/account`);
  await page.getByRole('link', { name: /Mine Open/ }).first().click();
  await page.waitForURL(/mine-open/);
  check(/Mine Open/.test(await text()), 'tapping a saved tournament works offline');
  await tab('Alerts');
  await page.waitForURL(/\/offline/);
  check(/isn’t saved on this phone/.test(await text()), 'a screen that was never stored says so');
  await page.goto(`${BASE}/cuts`);
  const styled = await page.evaluate(() => getComputedStyle(document.querySelector('.app-tabbar')).position);
  check(styled === 'fixed', 'saved pages keep their styling');
  const logo = await page.locator('.site-nav__logo').evaluate((img) => img.complete && img.naturalWidth > 0);
  check(logo, 'the logo shows offline');

  // 4. Weak signal: the saved copy rather than a long wait.
  mode = 'ok';
  await page.waitForTimeout(21000);
  mode = 'slow';
  const started = Date.now();
  // Timed to the page being on screen, not to every background request ending.
  await page.goto(`${BASE}/cuts`, { waitUntil: 'domcontentloaded' });
  await bar().waitFor();
  const seconds = (Date.now() - started) / 1000;
  check(seconds < 7, `weak signal shows the saved copy after ${seconds.toFixed(1)}s`);
  mode = 'ok';
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Refresh' }).click();
  check(await until(async () => (await bar().count()) === 0, 10000), 'Refresh gets a fresh page straight away');
  mode = 'slow';
  await page.goto(`${BASE}/cuts`, { waitUntil: 'domcontentloaded' });

  // 5. Server failing: the good copy shows and is not overwritten.
  mode = 'ok';
  await page.waitForTimeout(21000);
  mode = 'error';
  await page.goto(`${BASE}/cuts`);
  check(/Tournament calendar/.test(await text()), 'a server error shows the saved copy');
  await page.goto(`${BASE}/cuts`);
  check(/Tournament calendar/.test(await text()), 'and the error page never replaces it');

  // 6. Back online: fresh again, then sign out.
  mode = 'ok';
  await page.goto(`${BASE}/cuts`);
  check((await bar().count()) === 0, 'back online, no bar');
  await page.goto(`${BASE}/account`);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(`${BASE}/`);
  check(!(await has('tc-private', '/account')), 'signing out erases the stored Saved page');
  mode = 'down';
  await page.goto(`${BASE}/account`);
  check(!/Mine Open|review@/.test(await text()), 'nothing personal shows offline after sign-out');

  // Safari's engine reports every dropped connection as a page error, and its
  // workers don't load through the service worker (the map's helper).
  const real = errors.filter((e) => !/Load failed|cannot load|access control checks|Importing a module script failed|_rsc=/i.test(e));
  check(real.length === 0, `no page errors${real.length ? `: ${real.slice(0, 3).join(' | ')}` : ''}`);
} catch (error) {
  failed += 1;
  console.log(`FAIL  stopped early: ${error.message}`);
  console.log(`      at ${page.url()}`);
} finally {
  await browser.close();
  proxy.closeAllConnections();
  proxy.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
