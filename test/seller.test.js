import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PASSWORD, one, startApp } from './helpers.js';

let env;
before(async () => { env = await startApp(); });
after(() => env.close());

test('login is generic, then locks after five failures', async () => {
  const c = env.client(env.seller);
  const login = (user, password) => c.call('POST', '/api/login', { user, password });
  const unknown = await login('nobody', PASSWORD);
  const wrong = await login('admin', 'nope');
  assert.deepEqual([unknown.status, unknown.body], [wrong.status, wrong.body]);
  for (let i = 0; i < 4; i++) assert.equal((await login('admin', 'nope')).status, 401);
  assert.equal((await login('admin', PASSWORD)).status, 429);
  const ok = await env.client(env.seller).call('POST', '/api/login', { user: 'admin', password: PASSWORD });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /^seller=.*HttpOnly; SameSite=Strict; Max-Age=43200/);
  assert.equal(ok.headers.get('x-robots-tag'), 'noindex');
  assert.equal(ok.headers.get('cache-control'), 'no-store');
});

test('a shop session cannot reach the seller API', async () => {
  const shopper = env.client();
  await shopper.call('POST', '/api/orders', one());
  const sid = shopper.jar.get('sid');
  const attacker = env.client(env.seller);
  for (const cookie of [`sid=${sid}`, `seller=${sid}`]) {
    assert.equal((await attacker.get('/api/docs?collection=customers', { Cookie: cookie })).status, 401);
  }
});

test('seeded documents, merge, delete and change polling', async () => {
  const c = await env.sellerClient();
  assert.equal((await c.get('/api/docs/private/settings')).body.data.mode, 'priority');
  const start = (await c.get('/api/changes?since=0')).body;
  assert.ok(start.collections.includes('private'));
  assert.ok(start.version > 0);

  await c.call('PUT', '/api/docs/private/a', { data: { x: { y: 1, z: 2 }, list: [1] } });
  await c.call('PUT', '/api/docs/private/a', { data: { x: { y: { __delete__: true }, w: 3 }, list: [2] }, merge: true });
  const doc = (await c.get('/api/docs/private/a')).body;
  assert.deepEqual(doc.data, { x: { z: 2, w: 3 }, list: [2] });
  assert.ok(doc.version > start.version);
  assert.ok((await c.get('/api/docs?collection=private')).body.some((d) => d.id === 'a'));

  const before = (await c.get('/api/changes?since=0')).body.version;
  assert.equal((await c.call('DELETE', '/api/docs/private/a', {})).status, 200);
  assert.equal((await c.get('/api/docs/private/a')).status, 404);
  assert.deepEqual((await c.get(`/api/changes?since=${before}`)).body.collections, ['private']);
});

test('enforces collections and blocks prototype pollution', async () => {
  const c = await env.sellerClient();
  assert.equal((await c.call('PUT', '/api/docs/orders/a', { data: {} })).status, 405);
  assert.equal((await c.call('PUT', '/api/docs/customers/a', { data: {} })).status, 405);
  assert.equal((await c.get('/api/docs?collection=sessions')).status, 404);
  assert.equal((await c.get('/api/docs/private/a.b')).status, 404);
  for (const payload of ['{"data":{"__proto__":{"polluted":1}},"merge":true}', '{"data":{"a":{"constructor":{}}}}']) {
    const response = await c.call('PUT', '/api/docs/private/p', Buffer.from(payload));
    assert.equal(response.body.error, 'bad_key');
  }
  assert.equal({}.polluted, undefined);
});

test('uploads only real images and serves them on both hosts', async () => {
  const c = await env.sellerClient();
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(8)]);
  const upload = (body, type) => c.call('POST', '/api/upload', body, { 'Content-Type': type });
  assert.equal((await upload(Buffer.from('<svg onload=x>'), 'image/png')).status, 415);
  assert.equal((await upload(png, 'image/jpeg')).status, 415);
  assert.equal((await upload(png, 'image/svg+xml')).status, 415);
  assert.equal((await upload(Buffer.alloc(3 * 1024 * 1024 + 1), 'image/png')).status, 413);
  const { body } = await upload(png, 'image/png');
  for (const base of [env.shop, env.seller]) {
    const blob = await env.client(base).get(`/_blob/${body.id}`);
    assert.equal(blob.headers.get('content-type'), 'image/png');
    assert.match(blob.headers.get('cache-control'), /immutable/);
    assert.equal(blob.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('logout ends the session', async () => {
  const c = await env.sellerClient();
  assert.deepEqual((await c.get('/api/session')).body, { user: 'admin' });
  const cookie = `seller=${c.jar.get('seller')}`;
  await c.call('POST', '/api/logout', {});
  assert.equal((await c.get('/api/session', { Cookie: cookie })).status, 401);
});
