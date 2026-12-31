import { timingSafeEqual } from 'node:crypto';
import { HttpError, isObject, json, randomToken, rateLimiter, readBody, readJson, sha256 } from './http.js';
import { paymentMode } from './midtrans.js';
import { verifyPassword } from './password.js';

const MAX_DOC = 1.5 * 1024 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
const SEGMENT = '([\\w-]{1,80})';
const ACCESS = {
  private: ['GET', 'PUT', 'DELETE'],
  prices: ['GET', 'PUT', 'DELETE'],
  live: ['GET', 'PUT', 'DELETE'],
  ostate: ['GET', 'PUT', 'DELETE'],
  orders: ['GET'],
  payments: ['GET'],
  customers: ['GET', 'DELETE'],
  catalog: ['GET'], // version of the synced catalogue
};
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const IMAGES = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  'image/jpeg': (b) => b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
  'image/webp': (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

function assertSafeKeys(value, depth = 0) {
  if (depth > 40) throw new HttpError(400, 'bad_data');
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw new HttpError(400, 'bad_key');
    assertSafeKeys(child, depth + 1);
  }
}

/** Deep merge of plain objects; {"__delete__": true} removes the field. */
function merge(base, patch) {
  const result = isObject(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value?.__delete__ === true) delete result[key];
    else result[key] = isObject(value) ? merge(result[key], value) : value;
  }
  return result;
}

/** Live stock is JSON inside a string; a broken one would break the shop. */
function assertStock(collection, id, data) {
  if (collection !== 'live' || !/^stock\d$/.test(id)) return;
  let stock;
  try {
    stock = JSON.parse(data.v);
  } catch {
    stock = null;
  }
  if (!isObject(stock)) throw new HttpError(400, 'bad_data');
}

export function sellerRoutes({ config, db, docs, sessions, customers }) {
  const attempts = rateLimiter(5, 15 * 60_000);
  const perIp = rateLimiter(30, 600_000);

  async function login({ req, res, ip }) {
    const { user, password } = await readJson(req);
    const refused = new HttpError(401, 'login');
    if (typeof user !== 'string' || typeof password !== 'string' || !config.sellerHash) throw refused;
    // Counted before the slow check, so parallel guesses cannot slip past the lock.
    const key = `${ip} ${sha256(user)}`;
    if (!perIp.hit(ip) || !attempts.hit(key)) throw new HttpError(429, 'locked');
    const passwordOk = await verifyPassword(password, config.sellerHash);
    const userOk = timingSafeEqual(Buffer.from(sha256(user)), Buffer.from(sha256(config.sellerUser)));
    if (!passwordOk || !userOk || !config.sellerUser) throw refused;
    attempts.reset(key);
    sessions.create(req, 'seller', user)(res);
    json(res, 200, { user });
  }

  const signedIn = (req) => !!config.sellerHash && sessions.uid(req, 'seller') === config.sellerUser;

  const assertAccess = (collection, method) => {
    if (!Object.hasOwn(ACCESS, collection)) throw new HttpError(404, 'not_found');
    if (!ACCESS[collection].includes(method)) throw new HttpError(405, 'read_only');
  };

  const list = ({ res, url }) => {
    const collection = url.searchParams.get('collection') || '';
    assertAccess(collection, 'GET');
    json(res, 200, docs.list(collection));
  };

  async function document({ req, res, method, params: [collection, id] }) {
    assertAccess(collection, method);
    const path = `${collection}/${id}`;
    if (method === 'GET') {
      const entry = docs.entry(path);
      if (!entry) throw new HttpError(404, 'not_found');
      return json(res, 200, { id, ...entry });
    }
    if (method === 'DELETE') {
      db.tx(() => (collection === 'customers' ? customers.remove(id) : docs.delete(path)));
      return json(res, 200, { ok: true });
    }
    const body = await readJson(req, MAX_DOC);
    if (!isObject(body.data)) throw new HttpError(400, 'bad_data');
    assertSafeKeys(body.data);
    db.tx(() => {
      const data = merge(body.merge === true ? docs.get(path) : null, body.data);
      assertStock(collection, id, data);
      docs.set(path, data);
    });
    json(res, 200, { ok: true, version: docs.version() });
  }

  const changes = ({ res, url }) => {
    const since = Number(url.searchParams.get('since')) || 0;
    json(res, 200, { version: docs.version(), collections: docs.changedSince(since) });
  };

  async function upload({ req, res }) {
    const type = req.headers['content-type'];
    const bytes = await readBody(req, MAX_IMAGE);
    if (!IMAGES[type]?.(bytes)) throw new HttpError(415, 'not_an_image');
    const id = randomToken(16);
    db.q('INSERT INTO blobs VALUES(?, ?, ?)').run(id, type, bytes);
    json(res, 200, { id });
  }

  const logout = ({ req, res }) => {
    sessions.end(req, res, 'seller');
    json(res, 200, { ok: true });
  };

  const docPath = new RegExp(`^/api/docs/${SEGMENT}/${SEGMENT}$`);
  const routes = [
    ['POST', '/api/login', login, { public: true }],
    ['GET', '/api/session', ({ res }) => json(res, 200, { user: config.sellerUser })],
    ['POST', '/api/logout', logout],
    ['GET', '/api/payment', ({ res }) => json(res, 200, { payment: paymentMode(config.midtrans), erp: !!config.erp })],
    ['GET', '/api/docs', list],
    ...['GET', 'PUT', 'DELETE'].map((method) => [method, docPath, document]),
    ['GET', '/api/changes', changes],
    ['POST', '/api/upload', upload, { contentTypes: Object.keys(IMAGES) }],
  ];

  const sweep = () => {
    attempts.sweep();
    perIp.sweep();
  };

  return { routes, signedIn, sweep };
}
