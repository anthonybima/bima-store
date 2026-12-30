import { createHash, randomBytes } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, error, extra) {
    super(error);
    this.status = status;
    this.body = { error, ...extra };
  }
}

export const sha256 = (value, encoding = 'hex') => createHash('sha256').update(value).digest(encoding);
export const etagOf = (body) => `"${sha256(body, 'base64url').slice(0, 27)}"`;
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function send(res, status, body = '', headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

const JSON_TYPE = 'application/json; charset=utf-8';

export const json = (res, status, data) => send(res, status, JSON.stringify(data), { 'Content-Type': JSON_TYPE });

export const redirect = (res, location) => send(res, 302, '', { Location: location });

/** JSON response revalidated by ETag. */
export function cachedJson(req, res, { body, etag }) {
  const headers = { ETag: etag, 'Cache-Control': 'no-cache' };
  if (req.headers['if-none-match'] === etag) return send(res, 304, '', headers);
  send(res, 200, body, { ...headers, 'Content-Type': JSON_TYPE });
}

export async function readBody(req, limit) {
  const tooLarge = () => new HttpError(413, 'too_large');
  if (Number(req.headers['content-length']) > limit) throw tooLarge();
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req, limit = 64 * 1024) {
  const text = (await readBody(req, limit)).toString('utf8');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'bad_json');
  }
  if (!isObject(data)) throw new HttpError(400, 'bad_json');
  return data;
}

/** __Host- cookies require Secure; plain HTTP development uses the bare name. */
export function cookieJar(dev) {
  const fullName = (name) => (dev ? name : `__Host-${name}`);
  const set = (res, name, value, { maxAge, sameSite = 'Lax' }) =>
    res.appendHeader('Set-Cookie',
      `${fullName(name)}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${dev ? '' : '; Secure'}`);
  return {
    set,
    clear: (res, name) => set(res, name, '', { maxAge: 0 }),
    get(req, name) {
      const prefix = `${fullName(name)}=`;
      const part = (req.headers.cookie || '').split(';').map((p) => p.trim()).find((p) => p.startsWith(prefix));
      return part ? part.slice(prefix.length) : null;
    },
  };
}

/** Sliding-window counter; hit() returns false once the limit is used up. */
export function rateLimiter(limit, windowMs) {
  const hits = new Map();
  const recent = (key) => (hits.get(key) || []).filter((time) => time > Date.now() - windowMs);
  return {
    hit(key) {
      const list = recent(key);
      if (list.length >= limit) return false;
      hits.set(key, [...list, Date.now()]);
      return true;
    },
    reset: (key) => hits.delete(key),
    sweep() {
      for (const key of hits.keys()) if (!recent(key).length) hits.delete(key);
    },
  };
}

export function securityHeaders(res, { dev, site, scriptHashes }) {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    ["script-src 'self'", ...scriptHashes].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (!dev) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (site === 'seller') res.setHeader('X-Robots-Tag', 'noindex');
}
