import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../lib/app.js';
import { loadConfig } from '../lib/config.js';
import { hashPassword } from '../lib/password.js';

const fixtures = fileURLToPath(new URL('fixtures', import.meta.url));
export const PASSWORD = 'correct horse';

export async function fakeServer(handler) {
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const [status, data, headers] = handler(req, body);
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(data));
  });
  server.listen(0);
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

async function fakeGoogle() {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const state = { claims: {}, forge: false, challenge: '' };
  const server = await fakeServer((req, body) => {
    if (req.url === '/jwks') {
      return [200, { keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k1' }] }, { 'Cache-Control': 'max-age=60' }];
    }
    const verifier = new URLSearchParams(body).get('code_verifier');
    if (createHash('sha256').update(verifier).digest('base64url') !== state.challenge) return [400, {}];
    const data = `${encode({ alg: 'RS256', kid: 'k1' })}.${encode(state.claims)}`;
    const signature = sign('RSA-SHA256', Buffer.from(data), (state.forge ? other : keys).privateKey);
    return [200, { id_token: `${data}.${signature.toString('base64url')}` }];
  });
  return Object.assign(state, server);
}

async function fakeWhatsApp() {
  const sent = [];
  const server = await fakeServer((req, body) => {
    sent.push({ url: req.url, auth: req.headers.authorization, ...JSON.parse(body) });
    return [200, {}];
  });
  return { ...server, sent, lastCode: () => sent.at(-1).template.components[0].parameters[0].text };
}

export async function startApp(extra = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'bima-'));
  const google = await fakeGoogle();
  const whatsapp = await fakeWhatsApp();
  const app = await createApp(loadConfig({
    DEV: '1', PORT: '0', TRUST_PROXY: '1', DATA_DIR: dataDir,
    SHOP_DIR: path.join(fixtures, 'shop'), SELLER_DIR: path.join(fixtures, 'seller'), SEED_DIR: path.join(fixtures, 'seed'),
    SELLER_USER: 'admin', SELLER_PASSWORD_HASH: await hashPassword(PASSWORD, 1024),
    GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret',
    GOOGLE_AUTH_URL: `${google.url}/auth`, GOOGLE_TOKEN_URL: `${google.url}/token`, GOOGLE_JWKS_URL: `${google.url}/jwks`,
    WA_PHONE_ID: '123', WA_TOKEN: 'wa-token', WA_TEMPLATE: 'otp', WA_API_URL: whatsapp.url,
    ...extra,
  }));
  const [shop, seller] = app.ports.map((port) => `http://localhost:${port}`);
  let clients = 0;

  /** A browser: its own cookies and IP address. */
  function client(base = shop) {
    const jar = new Map();
    const ip = `10.0.${Math.floor(++clients / 250)}.${clients % 250}`;
    async function call(method, url, body, headers = {}) {
      const raw = Buffer.isBuffer(body);
      const response = await fetch(base + url, {
        method,
        redirect: 'manual',
        headers: {
          'X-Forwarded-For': ip,
          Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
          ...(method !== 'GET' && { Origin: base, 'Content-Type': 'application/json' }),
          ...headers,
        },
        body: body === undefined || raw ? body : JSON.stringify(body),
      });
      for (const cookie of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie);
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
      const text = await response.text();
      const isJson = response.headers.get('content-type')?.startsWith('application/json');
      return { status: response.status, headers: response.headers, text, body: isJson && text ? JSON.parse(text) : null };
    }
    return { jar, call, get: (url, headers) => call('GET', url, undefined, headers) };
  }

  async function sellerClient() {
    const c = client(seller);
    await c.call('POST', '/api/login', { user: 'admin', password: PASSWORD });
    return c;
  }

  async function close() {
    await app.close();
    google.close();
    whatsapp.close();
    rmSync(dataDir, { recursive: true, force: true });
  }

  return { app, shop, seller, google, whatsapp, client, sellerClient, close };
}

export const order = (items, total, extra = {}) => ({
  name: 'Budi', phone: '0812-3456-7890', address: 'Jl. Mawar 1', city: 'Surabaya', delivery: 'ship', note: '',
  items, total, profile: {}, ...extra,
});
export const one = (c = 'BL0000001', q = 1, price = 10000) => order([{ c, q }], price * q);
