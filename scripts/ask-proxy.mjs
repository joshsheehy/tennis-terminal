// A gatekeeper for phone testing. The real dev server listens on this Mac only (127.0.0.1). This listens on the
// Wi-Fi and forwards ONLY the assistant page, its endpoint, and the site's own assets. Everything else, above all
// the admin /api routes (which dev mode leaves unlocked), gets a 404 and never reaches the dev server.
//
//   node scripts/ask-proxy.mjs <listen port> <dev server port>
import http from 'node:http';

const listenPort = Number(process.argv[2] ?? 3001);
const targetPort = Number(process.argv[3] ?? 3000);

const ALLOWED = [
  /^\/ask$/,
  /^\/ask\/$/,
  /^\/api\/ask$/,
  /^\/_next\/(static|image)\//,
  /^\/_next\/webpack-hmr$/,
  /^\/(favicon\.ico|icon\.png|apple-icon\.png|manifest\.webmanifest|robots\.txt)$/,
  /^\/(icons|brand|fonts)\/[A-Za-z0-9._-]+$/,
];

function allowed(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/')) return false;
  const rawPath = rawUrl.split('?')[0];
  // No tricks: dot segments, encoded dots or slashes, backslashes, doubled slashes.
  if (/%2e|%2f|%5c|\\|\/\/|\/\.\.?(\/|$)/i.test(rawPath)) return false;
  let pathname;
  try {
    pathname = new URL(rawUrl, 'http://x').pathname;
  } catch {
    return false;
  }
  if (pathname !== rawPath) return false;
  return ALLOWED.some((re) => re.test(pathname));
}

const server = http.createServer((req, res) => {
  if (!allowed(req.url)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const upstream = http.request(
    { host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers: req.headers },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    }
  );
  upstream.on('error', () => {
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('The test server is still starting. Reload in a few seconds.');
  });
  req.pipe(upstream);
});

// Live-reload sockets are not needed on a phone; refuse upgrades rather than forward them.
server.on('upgrade', (_req, socket) => socket.destroy());

server.listen(listenPort, '0.0.0.0', () => console.log(`[ask-proxy] forwarding /ask only, :${listenPort} -> 127.0.0.1:${targetPort}`));
