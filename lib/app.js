import { createServer } from 'node:http';
import { customerStore } from './customers.js';
import { openDb, openDocs, seed } from './db.js';
import { HttpError, cookieJar, json, redirect, securityHeaders, send } from './http.js';
import { inventory, loadCatalog } from './inventory.js';
import { hashPassword } from './password.js';
import { sellerRoutes } from './seller.js';
import { sessionStore } from './sessions.js';
import { shopRoutes } from './shop.js';
import { cleanPath, staticSite } from './static.js';
import { syncService } from './sync.js';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]):(\d+)$/;
const ROUTED = /^\/(api|auth)\//;
const LOGIN_ASSETS = new Set(['login.html', 'login.css', 'login.js']);

export async function createApp(config) {
  if (!config.sellerHash && config.sellerPassword.length >= 12) config.sellerHash = await hashPassword(config.sellerPassword);
  if (!config.sellerHash) console.warn('Seller login is off: set SELLER_PASSWORD (12+ characters) or SELLER_PASSWORD_HASH');
  delete config.sellerPassword;
  const catalog = loadCatalog(config.dirs.shop);
  const db = openDb(config.dataDir);
  const docs = openDocs(db);
  seed(docs, config.seedDir, config.seedKey);
  delete config.seedKey;
  db.purge();

  const cookies = cookieJar(config.dev);
  const sessions = sessionStore(db, cookies);
  const context = {
    config, db, docs, cookies, sessions,
    inventory: inventory(docs, catalog),
    customers: customerStore(db, docs, sessions),
  };
  const sync = syncService(context, catalog);
  const sites = { shop: shopRoutes(context), seller: sellerRoutes(context) };
  sites.shop.routes.push(sync.items);
  sites.seller.routes.push(sync.items, ...sync.routes);
  for (const [name, site] of Object.entries(sites)) {
    site.files = staticSite(config.dirs[name]);
    site.scriptHashes = await site.files.scriptHashes();
  }

  const ports = [];

  function siteOf(host) {
    const local = config.dev && LOCAL.exec(host);
    if (local) return ['shop', 'seller'][ports.indexOf(Number(local[2]))];
    const name = host.replace(/:\d+$/, '');
    return Object.keys(config.hosts).find((site) => config.hosts[site] === name);
  }

  /** Value added by our own proxy (the last hop), when one is trusted. */
  const forwarded = (req, header) =>
    config.trustProxy ? req.headers[header]?.split(',').at(-1).trim() : undefined;

  function serveBlob(res, id) {
    const blob = db.q('SELECT type, bytes FROM blobs WHERE id = ?').get(id);
    if (!blob) throw new HttpError(404, 'not_found');
    send(res, 200, blob.bytes, { 'Content-Type': blob.type, 'Cache-Control': 'public, max-age=31536000, immutable' });
  }

  function matchRoute(routes, method, pathname) {
    for (const [routeMethod, pattern, handler, options = {}] of routes) {
      if (routeMethod !== method) continue;
      if (pattern === pathname) return { handler, options, params: [] };
      const match = pattern instanceof RegExp && pattern.exec(pathname);
      if (match) return { handler, options, params: match.slice(1) };
    }
    return null;
  }

  /** `external` routes are called by another server, which sends no Origin. */
  function assertSameOrigin(req, origin, { contentTypes = ['application/json'], external }) {
    if (!external && req.headers.origin !== origin) throw new HttpError(403, 'origin');
    const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!contentTypes.includes(type)) throw new HttpError(415, 'content_type');
  }

  async function handle(req, res) {
    const host = (req.headers.host || '').toLowerCase();
    // Only the path and query of the request line are used.
    const url = new URL(`http://internal${req.url.startsWith('/') ? req.url : '/'}`);
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (url.pathname === '/healthz') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });

    const name = siteOf(host);
    if (!name) return send(res, 421, 'Misdirected Request', { 'Content-Type': 'text/plain' });
    const site = sites[name];
    securityHeaders(res, { dev: config.dev, site: name, scriptHashes: site.scriptHashes });

    const blob = method === 'GET' && /^\/_blob\/([\w-]{1,80})$/.exec(url.pathname);
    if (blob) return serveBlob(res, blob[1]);

    if (ROUTED.test(url.pathname)) {
      res.setHeader('Cache-Control', 'no-store'); // answers that may be reused set their own
      const route = matchRoute(site.routes, method, url.pathname);
      if (!route) throw new HttpError(404, 'not_found');
      if (name === 'seller' && !route.options.public && !site.signedIn(req)) throw new HttpError(401, 'login');
      const scheme = forwarded(req, 'x-forwarded-proto') || (config.dev ? 'http' : 'https');
      const origin = `${scheme}://${config.dev ? host : config.hosts[name]}`;
      if (method !== 'GET') assertSameOrigin(req, origin, route.options);
      const ip = forwarded(req, 'x-forwarded-for') || req.socket.remoteAddress;
      return route.handler({ req, res, url, method, origin, ip, params: route.params });
    }

    const relative = method === 'GET' ? cleanPath(url.pathname) : null;
    if (relative === null) throw new HttpError(404, 'not_found');
    let cacheControl = relative.startsWith('img/') ? 'public, max-age=2592000' : 'no-cache';
    if (name === 'seller') {
      if (!LOGIN_ASSETS.has(relative) && !site.signedIn(req)) return redirect(res, '/login.html');
      cacheControl = 'private, no-cache';
    }
    if (!(await site.files.serve(req, res, relative, cacheControl))) throw new HttpError(404, 'not_found');
  }

  function onError(req, res, error) {
    const known = error instanceof HttpError;
    // Messages can quote request data, so only the error type and stack frames are logged.
    if (!known) console.error(error.name, error.stack?.split('\n').filter((l) => l.startsWith('    at ')).join('\n'));
    if (res.headersSent) return res.destroy();
    if (!req.complete) res.setHeader('Connection', 'close');
    json(res, known ? error.status : 500, known ? error.body : { error: 'server' });
  }

  const listen = (port) =>
    new Promise((resolve, reject) => {
      const server = createServer({ requestTimeout: 30_000, headersTimeout: 15_000 }, (req, res) => {
        handle(req, res).catch((error) => onError(req, res, error));
      });
      server.once('error', reject);
      server.listen(port, () => {
        ports.push(server.address().port);
        resolve(server);
      });
    });
  // In development the seller site has its own port (PORT + 1); PORT=0 picks free ones.
  const servers = [await listen(config.port)];
  if (config.dev) servers.push(await listen(config.port && config.port + 1));

  const timer = setInterval(() => {
    db.purge();
    Object.values(sites).forEach((site) => site.sweep());
  }, 3_600_000);
  timer.unref();

  let closing;
  const close = () =>
    (closing ??= (async () => {
      clearInterval(timer);
      const force = setTimeout(() => servers.forEach((s) => s.closeAllConnections()), 10_000);
      await Promise.all(servers.map((server) => new Promise((done) => {
        server.close(done);
        server.closeIdleConnections();
      })));
      clearTimeout(force);
      await sync.stop();
      db.close();
    })());

  return { ports, close, docs, db };
}
