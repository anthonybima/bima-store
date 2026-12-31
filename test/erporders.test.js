import assert from 'node:assert/strict';
import { after, before, describe, mock, test } from 'node:test';
import { npwpKey } from '../lib/erporders.js';
import { fakeServer, one, startApp } from './helpers.js';

const NPWP = '012345678901000';
const erp = { customers: [], docs: [], seq: 0, fail: null, posts: [] };

/** `erp.fail(path, body)` may answer instead; 'lost' creates the record and still answers 500. */
function fakeErp(req, body) {
  const url = new URL(req.url, 'http://fake');
  const data = body ? JSON.parse(body) : null;
  if (req.method === 'GET') {
    if (url.pathname === '/api/m/customers') return [200, { rows: erp.customers, total: erp.customers.length }];
    if (url.pathname === '/api/docs') return [200, { rows: erp.docs.filter((d) => d.ext_ref.includes(url.searchParams.get('q'))) }];
    return [200, { rows: [{ code: 'BL0000001', name: 'BRG', brand: 'ACME', unit: 'PCS', branch: 'BB', warehouse: 'BB-KD48', qty: 1000 }] }];
  }
  const forced = erp.fail?.(url.pathname, data);
  if (forced && forced !== 'lost') return forced;
  const id = ++erp.seq;
  erp.posts.push({ path: url.pathname, data });
  let record;
  if (url.pathname === '/api/m/customers') erp.customers.push(record = { ...data, id, code: `CL${id}` });
  else {
    const total = data.lines.reduce((a, l) => a + l.qty * l.price, 0);
    erp.docs.push(record = { ...data, id, no: `SI-${id}`, total, status: 'posted' });
  }
  return forced === 'lost' ? [500, { error: 'boom' }] : [200, record];
}

let env, seller, server;
const logged = [];
before(async () => {
  for (const name of ['log', 'warn', 'error']) mock.method(console, name, (...args) => logged.push(args.join(' ')));
  server = await fakeServer(fakeErp);
  env = await startApp({ ERP_URL: server.url, ERP_TOKEN: 'erp-secret' });
  seller = await env.sellerClient();
  env.app.docs.set('live/stock0', { v: '{"BL0000001":1000}', asof: '2999-01-01' });
});
after(async () => {
  await env.close();
  server.close();
  mock.restoreAll();
});

const tax = (extra = {}) => ({ npwp: '01.234.567.8-901.000', name: 'PT Maju Jaya', address: 'Jl. Pajak 1', ...extra });
/** An order with saved invoices, one per branch, as the dashboard leaves them. */
async function invoiced(taxData, branches = ['BB'], status = 'invoiced', extra = {}) {
  const placed = await env.client().call('POST', '/api/orders', { ...one(), ...(taxData && { tax: taxData }) });
  assert.equal(placed.status, 200, placed.text);
  const { id } = placed.body;
  env.app.docs.set(`ostate/${id}`, { status, ...extra });
  env.app.docs.set(`private/inv_${id}`, {
    invoices: branches.map((branch) => ({ branch, total: 10000, lines: [{ c: 'BL0000001', q: 1, p: 10000, wh: [['KD48', 1]] }] })),
  });
  return id;
}
const send = (order, customer) => seller.call('POST', '/api/erp/send', { order, customer });
const preview = async (order) => (await seller.call('POST', '/api/erp/customer', { order })).body;
const made = (path) => erp.posts.filter((p) => p.path === path).map((p) => p.data);
const reset = (customers = []) => Object.assign(erp, { customers, docs: [], posts: [], fail: null });
const customer = (id, name, extra = {}) => ({ id, code: `CL${id}`, name, active: 1, ...extra });

describe('faktur pajak at checkout', () => {
  test('validates the tax data and stores the NPWP as digits', async () => {
    for (const [field, value] of [['npwp', '123'], ['npwp', '1'.repeat(15)], ['name', ''], ['address', 'x'.repeat(301)]]) {
      const response = await env.client().call('POST', '/api/orders', { ...one(), tax: tax({ [field]: value }) });
      assert.deepEqual([response.status, response.body.field], [400, `tax.${field}`]);
    }
    const c = env.client();
    const { body } = await c.call('POST', '/api/orders', { ...one(), tax: tax(), profile: { type: 'personal' } });
    assert.deepEqual(body.tax, { npwp: NPWP, name: 'PT Maju Jaya', address: 'Jl. Pajak 1' });
    const { profile } = (await c.get('/api/me')).body;
    assert.deepEqual([profile.npwp, profile.taxName, profile.taxAddress], [NPWP, 'PT Maju Jaya', 'Jl. Pajak 1']);
    assert.equal((await c.call('PUT', '/api/me', { type: 'personal' })).body.profile.npwp, NPWP);
  });

  test('an order without tax has none', async () => {
    const { body } = await env.client().call('POST', '/api/orders', one());
    assert.equal(Object.hasOwn(body, 'tax'), false);
  });
});

describe('send to ERP', () => {
  test('NPWP forms compare equal', () => {
    for (const value of [NPWP, `0${NPWP}`, '01.234.567.8-901.000']) assert.equal(npwpKey(value), npwpKey(NPWP));
    assert.notEqual(npwpKey('1234567890123456'), npwpKey('234567890123456'));
  });

  test('matches by NPWP, creates nothing for a preview, and sends once', async () => {
    reset([customer(1, 'OLD', { npwp: `0${NPWP}`, last_order: '2020-01-01' }), customer(2, 'MAJU', { npwp: '01.234.567.8-901.000', last_order: '2026-01-01' })]);
    const id = await invoiced(tax(), ['BB', 'BD'], 'shipped', { shipPaid: 15000 });
    assert.deepEqual(await preview(id), { kind: 'npwp', customer: { id: 2, code: 'CL2', name: 'MAJU' }, similar: [] });
    assert.equal(erp.posts.length, 0);
    const [first, second] = await Promise.all([send(id), send(id)]);
    assert.deepEqual(first.body, second.body);
    await send(id);
    assert.equal(erp.docs.length, 2);
    assert.equal(made('/api/m/customers').length, 0);
    const [doc] = made('/api/docs');
    assert.deepEqual([doc.type, doc.branch, doc.warehouse, doc.partner_id, doc.term_days, doc.ext_ref], ['SI', 'BB', 'BB-KD48', 2, 0, `${id}/BB`]);
    assert.deepEqual(doc.lines, [{ item_code: 'BL0000001', qty: 1, price: 10000, warehouse: 'BB-KD48' }]);
    assert.match(doc.notes, /Ongkir dibayar Rp 15\.000.*Faktur pajak/);
    assert.deepEqual(env.app.docs.get(`ostate/${id}`).erpDocs.map((d) => [d.branch, d.customer.id, d.diff]), [['BB', 2, undefined], ['BD', 2, undefined]]);
    await seller.call('POST', '/api/sync/accept', { erp: true }); // the fake stock is far smaller than the catalogue
    assert.equal(env.app.docs.get(`ostate/${id}`).erp, true, 'the stock sync finds these invoices');
  });

  test('creates the new customer from the tax data', async () => {
    reset();
    const id = await invoiced(tax());
    assert.equal((await send(id)).status, 200);
    assert.deepEqual(made('/api/m/customers'), [{
      name: 'PT MAJU JAYA', npwp: NPWP, tax_name: 'PT Maju Jaya', tax_address: 'Jl. Pajak 1', address: 'Jl. Pajak 1',
      city: 'Surabaya', phone: '6281234567890', tax_status: 'reguler', channel: 'offline', term_days: 0, active: 1,
    }]);
  });

  test('offers similar names, takes a chosen one and refuses any other', async () => {
    reset([customer(1, 'CV. Maju-Jaya', { city: 'Gresik' }), customer(2, 'OTHER'), customer(3, 'MAJU JAYA', { active: 0 })]);
    const id = await invoiced(tax());
    const found = await preview(id);
    assert.deepEqual([found.kind, found.similar.map((c) => c.id)], ['new', [1]]);
    const refused = await send(id, 2);
    assert.deepEqual([refused.status, refused.body.field], [400, 'customer']);
    assert.equal(erp.posts.length, 0);
    assert.equal((await send(id, 1)).body.docs[0].customer.id, 1);
    assert.equal(made('/api/m/customers').length, 0);
  });

  test('uses the CASH customer of each branch, or creates it', async () => {
    reset([customer(1, 'Cash ', { branch: 'BD' }), customer(2, 'CASH'), customer(3, 'CASH', { branch: 'PS' })]);
    const id = await invoiced(null, ['PS', 'BD', 'BA']);
    assert.deepEqual((await send(id)).body.docs.map((d) => d.customer.id), [3, 1, 2]);
    reset();
    await send(await invoiced(null, ['BB', 'PS']));
    assert.deepEqual(made('/api/m/customers'), [{ name: 'CASH', tax_status: 'gunggung', channel: 'cash', active: 1 }]);
    assert.equal(erp.docs.length, 2);
  });

  test('a lost reply does not make a second invoice or customer', async () => {
    reset();
    const id = await invoiced(tax());
    erp.fail = () => 'lost';
    for (let tries = 0; tries < 2; tries++) assert.equal((await send(id)).body.error, 'erp_unreachable');
    erp.fail = null;
    const done = await send(id);
    assert.equal(done.status, 200, done.text);
    assert.deepEqual([erp.customers.length, erp.docs.length], [1, 1]);
  });

  test('a partial failure resumes with the same customer, and shows the refusal', async () => {
    reset();
    const id = await invoiced(tax(), ['BB', 'BD']);
    erp.fail = (path, data) => data.branch === 'BD' && [400, { error: 'Period is closed '.repeat(30) }];
    const refused = await send(id);
    assert.deepEqual([refused.status, refused.body.error, refused.body.message.length], [409, 'erp', 300]);
    assert.equal(env.app.docs.get(`ostate/${id}`).erpDocs.length, 1);
    erp.fail = null;
    erp.customers.push(customer(99, 'NEWER', { npwp: NPWP, last_order: '2099-01-01' }));
    const { docs } = (await send(id)).body;
    assert.equal(docs[1].customer.id, docs[0].customer.id);
    assert.equal(erp.docs.length, 2);
  });

  test('flags a total that differs', async () => {
    reset([customer(1, 'CASH')]);
    const id = await invoiced(null);
    const saved = env.app.docs.get(`private/inv_${id}`);
    saved.invoices[0].total = 9000;
    env.app.docs.set(`private/inv_${id}`, saved);
    assert.equal((await send(id)).body.docs[0].diff, true);
  });

  test('refuses test payments, orders not invoiced, and visitors', async () => {
    reset();
    for (const id of [await invoiced(null, ['BB'], 'paid'), await invoiced(null, ['BB'], 'invoiced', { test: true })]) {
      assert.deepEqual([(await send(id)).status, erp.posts.length], [409, 0]);
    }
    assert.equal((await send('WEB-000000-NONE')).status, 404);
    assert.equal((await env.client(env.seller).call('POST', '/api/erp/send', {})).status, 401);
    assert.equal((await seller.get('/api/payment')).body.erp, true);
  });

  test('is off without an ERP, and logs no NPWP or token', async () => {
    const off = await startApp();
    const c = await off.sellerClient();
    assert.equal((await c.call('POST', '/api/erp/send', {})).status, 404);
    assert.equal((await c.get('/api/payment')).body.erp, false);
    await off.close();
    assert.doesNotMatch(logged.join('\n'), /erp-secret|012345678901000|Maju/);
  });
});
