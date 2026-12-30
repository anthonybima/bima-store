import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';
import { etagOf, send, sha256 } from './http.js';

const compressors = { br: promisify(brotliCompress), gzip: promisify(gzip) };

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};
const COMPRESSIBLE = /^(text\/|application\/(json|manifest|xml)|image\/svg)/;

/** Decoded, safe path relative to the site root ('' is the root), or null. */
export function cleanPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (/[\0\\]/.test(decoded)) return null;
  const parts = decoded.split('/').filter(Boolean);
  return parts.some((part) => part.startsWith('.')) ? null : parts.join('/');
}

export function staticSite(dir) {
  const cache = new Map();

  async function load(relative) {
    let file = path.join(dir, relative);
    try {
      if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
      const [real, base] = await Promise.all([realpath(file), realpath(dir)]);
      if (!real.startsWith(base + path.sep)) return null;
      const info = await stat(real);
      const tag = `${info.mtimeMs}-${info.size}`;
      let entry = cache.get(real);
      if (entry?.tag !== tag) {
        const body = await readFile(real);
        const type = TYPES[path.extname(real).toLowerCase()] || 'application/octet-stream';
        entry = { tag, body, type, etag: etagOf(body), encoded: {} };
        cache.set(real, entry);
      }
      return entry;
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(error.code)) return null;
      throw error;
    }
  }

  /** Returns false when there is no such file. */
  async function serve(req, res, relative, cacheControl) {
    const entry = await load(relative || 'index.html');
    if (!entry) return false;
    const compressible = COMPRESSIBLE.test(entry.type);
    const accepted = req.headers['accept-encoding'] || '';
    const encoding = compressible && Object.keys(compressors).find((name) => new RegExp(`\\b${name}\\b`).test(accepted));
    const headers = {
      'Content-Type': entry.type,
      'Cache-Control': cacheControl,
      ETag: encoding ? entry.etag.replace(/"$/, `-${encoding}"`) : entry.etag,
      ...(compressible && { Vary: 'Accept-Encoding' }),
    };
    if (req.headers['if-none-match'] === headers.ETag) {
      send(res, 304, '', headers);
      return true;
    }
    let { body } = entry;
    if (encoding) {
      entry.encoded[encoding] ??= compressors[encoding](entry.body);
      body = await entry.encoded[encoding];
      headers['Content-Encoding'] = encoding;
    }
    send(res, 200, body, { ...headers, 'Content-Length': body.length });
    return true;
  }

  /** CSP sources for every inline script (import maps included) in the site's HTML. */
  async function scriptHashes() {
    let files;
    try {
      files = await readdir(dir, { recursive: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const hashes = new Set();
    for (const name of files.filter((file) => file.endsWith('.html'))) {
      const html = (await readFile(path.join(dir, name), 'utf8')).replace(/\r\n?/g, '\n');
      for (const [, attributes, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        if (!/\ssrc\s*=/i.test(attributes)) hashes.add(`'sha256-${sha256(code, 'base64')}'`);
      }
    }
    return [...hashes];
  }

  return { serve, scriptHashes };
}
