import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { cat, ill } from '../lib/classify.js';
import { one, order, startApp } from './helpers.js';

const KEY = 'partner-secret-key';
const PARTNER = 1234;

async function serve(handler) {
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const [status, data] = handler(new URL(req.url, 'http://fake'), body, req);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  });
  server.listen(0);
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

const row = (code, branch, qty, extra = {}) => ({
  item_id: code, code, name: code.replace('BL000000', 'BRG-'), code_ext: 'BEARING', name_ext: '', brand: 'ACME', application: '', unit: 'PCS',
  branch, warehouse: branch && `${branch}-KD48`, qty, ...extra,
});
const stock = () => [
  row('BL0000001', 'BB', 4.6), row('BL0000001', 'PS', -2), row('BL0000002', 'BB', 1), row('BL0000003', 'BA', 3),
  row('BL0000004', 'BB', 7, { name: 'NEW\u0007 PART', application: 'Tyt Avanza 2004-2011', unit: 'PIECESPIECES' }),
  row('OTHER-1', 'BB', 5),
];
const erp = { rows: stock(), invoices: [], down: false, seen: [] };

const shop = { items: new Map(), calls: [], tokens: 0, bad: 0, expire: 14_400 };
const listed = (id, sku, price, status = 'NORMAL') =>
  ({ item_id: id, item_sku: sku, item_status: status, has_model: false, price_info: [{ original_price: price, current_price: 1 }] });
const catalogues = { 11: [], 22: [] };

function fakeShopee(url, body) {
  const q = url.searchParams;
  const signedBy = q.get('access_token') ? `${q.get('access_token')}${q.get('shop_id')}` : '';
  const sign = createHmac('sha256', KEY).update(`${PARTNER}${url.pathname}${q.get('timestamp')}${signedBy}`).digest('hex');
  if (q.get('sign') !== sign) { shop.bad++; return [403, { error: 'error_sign' }]; }
  shop.calls.push(url.pathname);
  const path = url.pathname.replace('/api/v2/', '');
  if (path.startsWith('auth/')) {
    const n = ++shop.tokens;
    return [200, { error: '', access_token: `access-${n}`, refresh_token: `refresh-${n}`, expire_in: shop.expire }];
  }
  if (path === 'shop/get_shop_info') return [200, { error: '', shop_name: `Toko ${q.get('shop_id')}` }];
  const own = catalogues[q.get('shop_id')];
  if (path === 'product/get_item_list') return [200, { error: '', response: { item: own.map((i) => ({ item_id: i.item_id })), has_next_page: false } }];
  if (path === 'product/get_item_base_info') {
    const ids = q.get('item_id_list').split(',').map(Number);
    return [200, { error: '', response: { item_list: own.filter((i) => ids.includes(i.item_id)) } }];
  }
  return [200, { error: '', response: { model: own.find((i) => i.item_id === Number(q.get('item_id'))).models } }];
}

let env, seller, erpServer, shopeeServer;
const texts = [];
before(async () => {
  erpServer = await serve((url, body, req) => {
    erp.seen.push(req.headers.authorization);
    if (erp.down) return [500, {}];
    if (url.pathname === '/api/docs') return [200, { rows: erp.invoices.filter((d) => d.ext_ref.includes(url.searchParams.get('q'))) }];
    return [200, { to: '2026-01-02', rows: erp.rows }];
  });
  shopeeServer = await serve(fakeShopee);
  env = await startApp({ ERP_URL: erpServer.url, ERP_TOKEN: 'erp-secret', SHOPEE_PARTNER_ID: String(PARTNER), SHOPEE_PARTNER_KEY: KEY, SHOPEE_URL: shopeeServer.url });
  seller = await env.sellerClient();
});
after(async () => {
  await env.close();
  erpServer.close();
  shopeeServer.close();
});

const sync = async (path, body) => {
  const response = await (path ? seller.call('POST', `/api/sync/${path}`, body ?? {}) : seller.get('/api/sync'));
  texts.push(response.text);
  assert.equal(response.status, 200, response.text);
  return response.body;
};
const items = async () => (await env.client().get('/api/items')).body;
const priceRow = async (code) => (await items()).rows.find((r) => r[0] === code);
const stockOf = async (code) => (await env.client().get('/api/stock')).body.v[code];
/** The answer is cached for a minute; any document write renews it. */
const freshStock = (code) => { env.app.docs.set('ostate/WEB-000000-NONE', {}); return stockOf(code); };
const docOf = (path) => JSON.parse(env.app.docs.get(path).v);
const branches = () => Object.assign({}, ...[0, 1, 2, 3, 4, 5].map((n) => docOf(`private/stock${n}`)));

/** The redirect to Shopee and back, as the browser would do it. */
async function connect(id) {
  const started = await seller.get('/auth/shopee/start');
  const to = new URL(started.headers.get('location'));
  assert.equal(to.pathname, '/api/v2/shop/auth_partner');
  const back = new URL(to.searchParams.get('redirect'));
  const state = back.searchParams.get('state');
  // Coming back from Shopee the Strict seller cookie is not sent, the Lax one is.
  const browser = env.client(env.seller);
  browser.jar.set('shopee', seller.jar.get('shopee'));
  const url = `${back.pathname}?state=${state}&code=abc&shop_id=${id}`;
  const done = await browser.get(url);
  texts.push(done.text);
  return { browser, url, state, done };
}
const settled = async () => { for (let n = 0; n < 200 && (await sync()).shopee.running; n++) await new Promise((r) => setTimeout(r, 50)); };

test('new items are classified like the built catalogue', () => {
  const rows = JSON.parse(readFileSync(new URL('../public-shop/data/catalog.json', import.meta.url)));
  for (const [name, rule, column] of [['cat', cat, 7], ['ill', ill, 12]]) {
    const same = rows.filter((r) => rule(r[3]) === r[column]).length;
    assert.ok(same / rows.length >= 0.99, `${name} ${same}/${rows.length}`);
  }
});

describe('ERP', () => {
  test('brings new items and branch stock', async () => {
    const state = await sync('run');
    assert.equal(state.erp.status, 'ok');
    assert.equal(state.erp.added, 1);
    assert.equal(erp.seen.at(-1), 'Bearer erp-secret');
    const { rows, cars, v } = await items();
    assert.ok(v > 0);
    const added = rows.find((r) => r[0] === 'BL0000004');
    assert.deepEqual([added[1], added[6], added[7], added[8]], ['NEW PART', 'PIECESPIEC', 'bearing', 0]);
    assert.deepEqual(cars.BL0000004.slice(0, 3), [['Toyota', 'Avanza', 'c'], 2004, 2011]);
    assert.ok(!rows.some((r) => r[0] === 'OTHER-1'));
    assert.deepEqual(branches().BL0000001, { w: { BB: { KD48: 4 } } });
    assert.equal(Object.assign({}, ...[0, 1, 2, 3].map((n) => docOf(`live/stock${n}`))).BL0000004, 7);
    assert.equal(env.app.docs.get('live/stock0').live, true);

    const version = env.app.docs.entry('private/stock0').version;
    await sync('run');
    assert.equal(env.app.docs.entry('private/stock0').version, version, 'unchanged documents are not rewritten');

    env.app.docs.set('prices/b4', { BL0000004: { p: 5000 } });
    const placed = await env.client().call('POST', '/api/orders', one('BL0000004', 1, 5000));
    assert.equal(placed.status, 200, placed.text);
    assert.equal(await freshStock('BL0000004'), 6);
  });

  test('switches off items the ERP no longer lists, and holds a much smaller answer', async () => {
    erp.rows = stock().filter((r) => r.code !== 'BL0000003');
    erp.rows.push(row('BL0000005', '', 0), row('BL0000006', '', 0));
    await sync('run');
    assert.deepEqual((await items()).gone, ['BL0000003']);
    assert.equal((await env.client().call('POST', '/api/orders', one('BL0000003', 1, 1))).body.error, 'item');

    erp.rows = [row('BL0000001', 'BB', 4)];
    const held = await sync('run');
    assert.equal(held.erp.status, 'held');
    assert.equal(held.erp.held.items, 1);
    assert.equal(await freshStock('BL0000002'), 1);
    assert.equal((await sync('accept', { erp: true })).erp.status, 'ok');
    assert.ok((await items()).gone.includes('BL0000002'), 'accepted: what is not listed is switched off');
    erp.rows = stock();
    assert.equal((await sync('run')).erp.status, 'ok');
    assert.ok(!(await items()).gone.includes('BL0000003'), 'an item listed again comes back');
  });

  test('keeps a website order deducted until the ERP has its invoices', async () => {
    const placed = (await env.client().call('POST', '/api/orders', one('BL0000001', 2))).body;
    const { id } = placed;
    // A stock date after the order: an uploaded report would count it, the synced stock does not.
    env.app.docs.set(`ostate/${id}`, { status: 'invoiced' });
    env.app.docs.set(`private/inv_${id}`, { at: new Date().toISOString(), invoices: [{ branch: 'BB', lines: [] }, { branch: 'PS', lines: [] }] });
    assert.equal(await freshStock('BL0000001'), 2);
    erp.invoices = [{ branch: 'BB', status: 'posted', ext_ref: `${id}/BB`, notes: '' }];
    await sync('run');
    assert.equal(env.app.docs.get(`ostate/${id}`).erp, undefined, 'one branch is still missing');
    erp.invoices.push({ branch: 'PS', status: 'posted', ext_ref: `${id}/PS`, notes: '' });
    erp.rows = stock().map((r) => (r.code === 'BL0000001' && r.branch === 'BB' ? { ...r, qty: 2 } : r));
    await sync('run');
    assert.deepEqual(env.app.docs.get(`ostate/${id}`), { status: 'invoiced', erp: true });
    assert.equal(await freshStock('BL0000001'), 2);
  });

  test('keeps the data while the ERP is down', async () => {
    erp.down = true;
    const state = await sync('run');
    assert.equal(state.erp.status, 'error');
    assert.equal(state.erp.error, 'http_500');
    assert.equal(await freshStock('BL0000001'), 2);
    erp.down = false;
    erp.rows = stock();
  });
});

describe('Shopee', () => {
  test('the authorisation state is bound to the session and works once', async () => {
    const guest = env.client(env.seller);
    assert.equal((await guest.get('/auth/shopee/start')).status, 401);
    assert.equal((await guest.get('/auth/shopee/callback?state=x&code=a&shop_id=11')).status, 400);
    catalogues[11] = [
      listed(1, 'BL0000001', 11000), listed(2, 'x BL0000001', 11000), listed(3, 'BL0000001', 9000),
      listed(4, 'BL0000002 + BL0000004', 90000),
      { item_id: 5, item_sku: '', item_status: 'NORMAL', has_model: true, models: [{ model_id: 7, model_sku: 'BL0000004', price_info: [{ original_price: 8000 }] }] },
      listed(6, 'BL0000002', 99000),
    ];
    catalogues[22] = [listed(8, 'BL0000001', 15000), listed(9, 'BL0000003', 30000)];
    const first = await connect(11);
    assert.equal(first.done.status, 200);
    assert.equal((await first.browser.get(first.url)).status, 400, 'single use');
    const other = env.client(env.seller);
    other.jar.set('shopee', 'another');
    await seller.get('/auth/shopee/start');
    assert.equal((await other.get(`/auth/shopee/callback?state=${seller.jar.get('shopee')}&code=a&shop_id=11`)).status, 400);
    await settled();
    await connect(22);
    await settled();
    const { shops } = (await sync()).shopee;
    assert.deepEqual(shops.map((s) => [s.id, s.name, s.slot, s.status, !!s.synced]), [[11, 'Toko 11', '', 'ok', true], [22, 'Toko 22', '', 'ok', true]]);
    assert.equal(shop.bad, 0, 'every call was signed right');
  });

  test('takes the price of the first store that lists the code, and holds jumps', async () => {
    await sync('slot', { shop: 22, slot: 'auto' });
    assert.equal((await priceRow('BL0000003'))[8], 30000, 'a row without a price takes it');
    assert.equal(await priceRow('BL0000001'), undefined, 'priced by Bima, which is not connected yet');
    await sync('slot', { shop: 11, slot: 'bima' });
    const one1 = await priceRow('BL0000001');
    assert.deepEqual([one1[8], one1[10], one1[11]], [11000, 0, '1'], 'most common price of the first store');
    assert.equal((await priceRow('BL0000004'))[8], 8000, 'from a model; the bundle is ignored');
    let state = await sync();
    assert.deepEqual(state.held.map((h) => [h.code, h.old, h.new]), [['BL0000002', 20000, 99000]]);
    state = await sync('reject', { code: 'BL0000002' });
    assert.deepEqual(state.held, []);
    assert.deepEqual((await sync('run')).held, [], 'a rejected price is remembered');

    catalogues[11][5] = listed(6, 'BL0000002', 5000);
    catalogues[22] = [listed(8, 'BL0000001', 15000)];
    await sync('disconnect', { shop: 22 });
    // A new connection gets a full pass, which is what picks up the changes here.
    await connect(11);
    await settled();
    state = await sync();
    assert.equal(state.held[0].new, 5000);
    await sync('accept', { code: 'BL0000002' });
    assert.equal((await priceRow('BL0000002'))[8], 5000);
    assert.ok((await sync()).changes.some((c) => c.code === 'BL0000002' && c.new === 5000));
  });

  test('a price set by the seller wins', async () => {
    env.app.docs.set('prices/b1', { BL0000001: { p: 12345 } });
    const refused = await env.client().call('POST', '/api/orders', order([{ c: 'BL0000001', q: 1 }], 11000));
    assert.equal(refused.body.error, 'price_changed');
    assert.equal((await env.client().call('POST', '/api/orders', order([{ c: 'BL0000001', q: 1 }], 12345))).status, 200);
  });

  test('refreshes the access token before it runs out', async () => {
    shop.expire = 60;
    await connect(11);
    await settled();
    const before = shop.calls.filter((c) => c.endsWith('access_token/get')).length;
    await sync('run');
    assert.ok(shop.calls.filter((c) => c.endsWith('access_token/get')).length > before);
    assert.equal(shop.bad, 0);
  });

  test('no answer carries a secret', async () => {
    texts.push((await seller.get('/api/sync')).text, (await seller.get('/api/items')).text,
      (await seller.get('/api/docs?collection=private')).text, (await seller.get('/api/docs?collection=catalog')).text);
    for (const text of texts) assert.doesNotMatch(text, /access-\d|refresh-\d|partner-secret-key|erp-secret/);
  });
});
