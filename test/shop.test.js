import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { one, order, startApp } from './helpers.js';

let env;
before(async () => { env = await startApp(); });
after(() => env.close());

/** Raw request, for Host headers and paths that fetch would rewrite. */
const raw = (path, host) =>
  new Promise((resolve, reject) => {
    const port = env.app.ports[0];
    request({ port, path, headers: { Host: host ?? `localhost:${port}` } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject).end();
  });

describe('hosts and static files', () => {
  test('routes by host and rejects unknown ones', async () => {
    assert.equal(await raw('/', 'shop.bimabearing.cloud'), 200);
    assert.equal(await raw('/login.html', 'seller.bimabearing.cloud'), 200);
    assert.equal(await raw('/', 'evil.example'), 421);
    assert.equal(await raw('/healthz', 'evil.example'), 200);
  });

  test('keeps the two sites apart', async () => {
    const shop = env.client();
    for (const url of ['/seller.js', '/login.html', '/api/docs?collection=private', '/api/session', '/api/changes']) {
      assert.equal((await shop.get(url)).status, 404, url);
    }
    assert.equal((await shop.call('POST', '/api/login', {})).status, 404);
    const seller = await env.sellerClient();
    for (const url of ['/app.js', '/data/catalog.json', '/api/me', '/api/stock', '/auth/google']) {
      assert.equal((await seller.get(url)).status, 404, url);
    }
  });

  test('only login assets are public on the seller site', async () => {
    const guest = env.client(env.seller);
    for (const url of ['/login.html', '/login.css', '/login.js']) assert.equal((await guest.get(url)).status, 200, url);
    for (const url of ['/', '/seller.js', '/login/../seller.js', '/loginx']) {
      const response = await guest.get(url);
      assert.equal(response.status, 302, url);
      assert.equal(response.headers.get('location'), '/login.html');
    }
  });

  test('blocks traversal and dotfiles', async () => {
    for (const path of ['/.hidden', '/%2ehidden', '/..%2f..%2fserver.js', '/%2e%2e/seller/index.html', '/img/..%5c..%5cpackage.json', '/%00']) {
      assert.equal(await raw(path), 404, path);
    }
  });

  test('sends security, cache and compression headers', async () => {
    const page = await env.client().get('/', { 'Accept-Encoding': 'br' });
    assert.match(page.headers.get('content-security-policy'), /script-src 'self' 'sha256-[^']+';/);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.get('content-encoding'), 'br');
    assert.equal((await env.client().get('/', { 'Accept-Encoding': 'br', 'If-None-Match': page.headers.get('etag') })).status, 304);
    assert.match((await env.client().get('/img/icon.svg')).headers.get('cache-control'), /max-age=2592000/);
  });

  test('rejects writes from another origin or with another type', async () => {
    const c = env.client();
    assert.equal((await c.call('POST', '/api/orders', one(), { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await c.call('POST', '/api/orders', one(), { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await c.call('PUT', '/api/me', { pad: 'x'.repeat(70_000) })).status, 413);
  });
});

describe('orders and customer data', () => {
  test('a guest orders and is remembered', async () => {
    const c = env.client();
    assert.deepEqual((await c.get('/api/me')).body, { uid: null, signedIn: [], profile: null, orders: [] });
    assert.equal(c.jar.size, 0);
    const placed = await c.call('POST', '/api/orders', one());
    assert.equal(placed.status, 200);
    assert.match(placed.body.id, /^WEB-\d{6}-[A-HJ-NP-Z2-9]{6}$/);
    const { body } = await c.get('/api/me');
    assert.equal(body.profile.phone, '6281234567890');
    assert.equal(body.profile.city, 'Surabaya');
    assert.ok(body.profile.consentAt);
    assert.equal(body.orders[0].id, placed.body.id);
    assert.equal(body.orders[0].status, 'wait');
  });

  test('the server decides prices', async () => {
    const c = env.client();
    const tampered = await c.call('POST', '/api/orders', order([{ c: 'BL0000001', q: 1 }], 1));
    assert.deepEqual([tampered.status, tampered.body.error], [409, 'price_changed']);
    for (const code of ['BL0000003', 'NOPE']) {
      assert.equal((await c.call('POST', '/api/orders', one(code, 1, 0))).body.error, 'item', code);
    }
    assert.equal((await c.call('POST', '/api/orders', one('BL0000001', 1.5))).status, 400);

    const seller = await env.sellerClient();
    const before = await c.get('/api/prices');
    await seller.call('PUT', '/api/docs/prices/b1', { data: { BL0000001: { p: 9000 } } });
    const after = await c.get('/api/prices', { 'If-None-Match': before.headers.get('etag') });
    assert.equal(after.body.BL0000001.p, 9000);
    assert.equal((await c.call('POST', '/api/orders', one())).body.error, 'price_changed');
    await seller.call('PUT', '/api/docs/prices/b1', { data: { BL0000001: { p: 9000, hide: true } } });
    assert.equal((await c.call('POST', '/api/orders', one('BL0000001', 1, 9000))).body.error, 'item');
    await seller.call('DELETE', '/api/docs/prices/b1', {});
  });

  test('20 parallel orders sell the last unit once', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => env.client().call('POST', '/api/orders', one('BL0000002', 1, 20000))),
    );
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    for (const r of results.filter((x) => x.status !== 200)) {
      assert.deepEqual(r.body, { error: 'stock', items: [{ c: 'BL0000002', available: 0 }] });
    }
    assert.equal((await env.client().get('/api/stock')).body.v.BL0000002, 0);
  });

  test('cancelled and lapsed orders release stock; live stock replaces the catalogue', async () => {
    const seller = await env.sellerClient();
    const id = (await seller.get('/api/docs?collection=orders')).body
      .flatMap((d) => Object.values(d.data.o)).find((o) => o.items[0].c === 'BL0000002').id;
    const stock = async () => (await env.client().get('/api/stock')).body;
    await seller.call('PUT', `/api/docs/ostate/${id}`, { data: { status: 'cancelled' } });
    assert.equal((await stock()).v.BL0000002, 1);
    await seller.call('PUT', '/api/docs/live/stock0', { data: { v: '{"BL0000002":7}', asof: '2999-01-01' } });
    assert.deepEqual(await stock(), { asof: '2999-01-01', v: { BL0000001: 0, BL0000002: 7, BL0000003: 0 } });
    assert.equal((await seller.call('PUT', '/api/docs/live/stock1', { data: { v: 'junk' } })).status, 400);
    await seller.call('DELETE', '/api/docs/live/stock0', {});

    await seller.call('DELETE', `/api/docs/ostate/${id}`, {});
    assert.equal((await stock()).v.BL0000002, 0);
    const [{ id: uid, data }] = env.app.docs.list('orders').filter((d) => d.data.o[id]);
    data.o[id].at = new Date(Date.now() - 25 * 3_600_000).toISOString();
    env.app.docs.set(`orders/${uid}`, data);
    assert.equal((await stock()).v.BL0000002, 1);
  });

  test('a retry without the lost cookie returns the first order and signs the guest in', async () => {
    const headers = { 'Idempotency-Key': 'lostreply-0123456789' };
    const first = await env.client().call('POST', '/api/orders', one(), headers);
    const again = env.client();
    const retry = await again.call('POST', '/api/orders', one(), headers);
    assert.equal(retry.body.id, first.body.id);
    assert.equal((await again.call('GET', '/api/me')).body.orders.length, 1);
  });

  test('a repeated idempotency key returns the first order', async () => {
    const c = env.client();
    await c.call('PUT', '/api/me', { name: 'Ani', consent: true });
    const headers = { 'Idempotency-Key': 'abcdefgh12345678' };
    const first = await c.call('POST', '/api/orders', one(), headers);
    const again = await c.call('POST', '/api/orders', one(), headers);
    assert.equal(again.body.id, first.body.id);
    assert.equal(first.body.idem, undefined);
    assert.equal((await c.get('/api/me')).body.orders.length, 1);
    assert.equal((await c.call('POST', '/api/orders', one(), { 'Idempotency-Key': 'short' })).status, 400);
  });

  test('validates and normalises the profile', async () => {
    const c = env.client();
    assert.equal((await c.call('PUT', '/api/me', { name: 'Ani' })).body.field, 'consent');
    const bad = {
      name: '', phone: '12345', email: 'a@b', gender: 'x', birth: new Date().toISOString().slice(0, 10),
      type: 'vip', npwp: '123', postal: '12', maps: 'http://x.test', city: 'x'.repeat(81), promo: 'yes',
    };
    for (const [field, value] of Object.entries(bad)) {
      const response = await c.call('PUT', '/api/me', { [field]: value, consent: true });
      assert.deepEqual([response.status, response.body.field], [400, field]);
    }
    const saved = await c.call('PUT', '/api/me', {
      name: ' Ani ', phone: '+62 812 0000 1111', email: 'ani@example.com', gender: 'f', birth: '1990-02-28',
      type: 'company', company: 'PT A', npwp: '01.234.567.8-901.000', postal: '60261', consent: true, admin: true,
    });
    assert.equal(saved.status, 200);
    const { profile } = saved.body;
    assert.deepEqual([profile.name, profile.phone, profile.npwp, profile.admin], ['Ani', '6281200001111', '012345678901000', undefined]);
    const personal = (await c.call('PUT', '/api/me', { type: 'personal' })).body.profile;
    assert.deepEqual([personal.company, personal.npwp, personal.email], ['', '012345678901000', 'ani@example.com']);
  });

  test('delete me removes the profile and keeps the orders', async () => {
    const c = env.client();
    const { body: placed } = await c.call('POST', '/api/orders', one());
    const { uid } = (await c.get('/api/me')).body;
    const sid = c.jar.get('sid');
    assert.equal((await c.call('DELETE', '/api/me', {})).status, 200);
    assert.equal(c.jar.size, 0);
    c.jar.set('sid', sid);
    assert.equal((await c.get('/api/me')).body.uid, null);
    const seller = await env.sellerClient();
    assert.equal((await seller.get(`/api/docs/customers/${uid}`)).status, 404);
    assert.ok((await seller.get(`/api/docs/orders/${uid}`)).body.data.o[placed.id]);
  });
});
