import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fakeServer, one, order, startApp } from './helpers.js';

const KEY = 'SB-test-key';
const fake = { created: [], status: {}, redirect: null, down: false };
let env, midtrans, seller;

before(async () => {
  midtrans = await fakeServer((req, body) => {
    if (fake.down) return [500, {}];
    assert.equal(req.headers.authorization, `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`);
    if (req.method === 'POST') {
      const sent = JSON.parse(body);
      fake.created.push({ ...sent, notify: req.headers['x-override-notification'] });
      return [201, { redirect_url: fake.redirect ?? `${midtrans.url}/pay/${sent.transaction_details.order_id}` }];
    }
    const id = req.url.split('/')[2];
    return [200, fake.status[id] ?? { status_code: '404' }];
  });
  env = await startApp({ MIDTRANS_SERVER_KEY: KEY, MIDTRANS_SNAP_URL: midtrans.url, MIDTRANS_API_URL: midtrans.url });
  seller = await env.sellerClient();
  await seller.call('PUT', '/api/docs/live/stock0', { data: { v: '{"BL0000001":1000,"BL0000002":1}', asof: '2000-01-01' } });
});
after(async () => { await env.close(); midtrans.close(); });

async function place(body = one(), extra = {}) {
  const buyer = env.client();
  const { body: placed } = await buyer.call('POST', '/api/orders', { ...body, ...extra });
  return { buyer, id: placed.id };
}
const pickup = () => place(one(), { delivery: 'pickup' });
const pay = (buyer, id) => buyer.call('POST', `/api/orders/${id}/pay`, {});
const state = async (id) => (await seller.get(`/api/docs/ostate/${id}`)).body?.data;
const setState = (id, data) => seller.call('PUT', `/api/docs/ostate/${id}`, { data, merge: true });
const says = (id, transaction_status, extra = {}) =>
  (fake.status[id] = { status_code: '200', order_id: id, gross_amount: '10000.00', currency: 'IDR', payment_type: 'qris', transaction_status, ...extra });

/** A notification as Midtrans sends it: no Origin, no cookie. */
function notify(id, { key = KEY, ...body } = {}) {
  const sent = { order_id: id, status_code: '200', gross_amount: '10000.00', ...body };
  const signature_key = createHash('sha512').update(sent.order_id + sent.status_code + sent.gross_amount + key).digest('hex');
  return fetch(`${env.shop}/api/midtrans/notify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...sent, signature_key }),
  }).then((r) => r.status);
}

test('a pick-up order is payable at once and the link is reused', async () => {
  assert.equal((await env.client().get('/api/config')).body.payment, 'sandbox');
  const { buyer, id } = await pickup();
  const first = await pay(buyer, id);
  assert.equal(first.status, 200);
  assert.equal(first.body.url, `${midtrans.url}/pay/${id}-1`);
  const sent = fake.created.at(-1);
  assert.deepEqual(sent.transaction_details, { order_id: `${id}-1`, gross_amount: 10000 });
  assert.equal(sent.notify, `${env.shop}/api/midtrans/notify`);
  assert.equal(sent.callbacks.finish, `${env.shop}/?pay=return`);
  const count = fake.created.length;
  const again = await Promise.all([pay(buyer, id), pay(buyer, id)]);
  assert.deepEqual(again.map((r) => r.body.url), [first.body.url, first.body.url]);
  assert.equal(fake.created.length, count);
  const [mine] = (await buyer.get('/api/me')).body.orders;
  assert.deepEqual([mine.ship, mine.payable, mine.attempts], [0, true, undefined]);
  assert.equal((await seller.get(`/api/docs/payments/${id}`)).status, 200);
  assert.equal((await seller.call('PUT', `/api/docs/payments/${id}`, { data: {} })).status, 405);
});

test('delivery waits for the shipping cost; a changed cost makes a new link', async () => {
  const { buyer, id } = await place(order([{ c: 'BL0000001', q: 2 }], 20000));
  const early = await pay(buyer, id);
  assert.deepEqual([early.status, early.body.error], [409, 'shipping']);
  await setState(id, { ship: 15000 });
  await pay(buyer, id);
  const sent = fake.created.at(-1);
  assert.equal(sent.transaction_details.gross_amount, 35000);
  assert.equal(sent.item_details.reduce((sum, i) => sum + i.price * i.quantity, 0), 35000);
  assert.equal(sent.item_details.at(-1).id, 'ONGKIR');
  await setState(id, { ship: 0 });
  assert.equal((await pay(buyer, id)).body.url, `${midtrans.url}/pay/${id}-2`);
  assert.equal(fake.created.at(-1).transaction_details.gross_amount, 20000);
});

test('only the owner can pay or check', async () => {
  const { id } = await pickup();
  const { buyer: other } = await pickup();
  for (const c of [other, env.client()]) {
    assert.equal((await pay(c, id)).status, 404);
    assert.equal((await c.call('POST', `/api/orders/${id}/check`, {})).status, 404);
  }
});

test('only a signed notice and the status API can mark an order paid', async () => {
  const { buyer, id } = await pickup();
  await pay(buyer, id);
  const attempt = `${id}-1`;
  says(attempt, 'settlement');
  assert.equal(await notify(attempt, { key: 'wrong' }), 403);
  assert.equal(await state(id), undefined);
  says(attempt, 'pending');
  assert.equal(await notify(attempt, { transaction_status: 'settlement' }), 200);
  assert.equal(await state(id), undefined);
  says(attempt, 'capture', { fraud_status: 'challenge' });
  await notify(attempt);
  assert.equal(await state(id), undefined);
  fake.down = true;
  assert.equal(await notify(attempt), 502);
  fake.down = false;
  says(attempt, 'settlement');
  await notify(attempt);
  const paid = await state(id);
  assert.deepEqual([paid.status, paid.paid, paid.shipPaid, paid.via, paid.payType, paid.test], ['paid', 10000, 0, 'midtrans', 'qris', true]);
  await notify(attempt);
  says(attempt, 'expire');
  await notify(attempt);
  assert.deepEqual(await state(id), paid);
  says(attempt, 'refund');
  await notify(attempt);
  assert.deepEqual(await state(id), { ...paid, refund: 'refund' });
  assert.equal(await notify('WEB-000000-AAAAAA-1'), 200);
});

test('a wrong amount does not pay', async () => {
  const { buyer, id } = await pickup();
  await pay(buyer, id);
  says(`${id}-1`, 'settlement', { gross_amount: '100.00' });
  await notify(`${id}-1`);
  assert.equal(await state(id), undefined);
  assert.equal((await seller.get(`/api/docs/payments/${id}`)).body.data.attempts[0].status, 'mismatch');
});

test('money for a cancelled order is flagged; check reads the status', async () => {
  const { buyer, id } = await pickup();
  await pay(buyer, id);
  await setState(id, { status: 'cancelled' });
  says(`${id}-1`, 'settlement');
  assert.equal((await buyer.call('POST', `/api/orders/${id}/check`, {})).body.status, 'cancelled');
  assert.deepEqual((await state(id)).extraPaid, { id: `${id}-1`, amount: 10000 });
  assert.equal((await pay(buyer, id)).body.error, 'status');
});

test('a redirect to another host is refused and the next try uses a new id', async () => {
  const { buyer, id } = await pickup();
  fake.redirect = 'https://evil.example/pay';
  const refused = await pay(buyer, id);
  assert.deepEqual([refused.status, refused.body.error], [502, 'payment']);
  fake.redirect = null;
  assert.equal((await pay(buyer, id)).body.url, `${midtrans.url}/pay/${id}-2`);
});

test('an open link holds stock past a day; a lapsed order is re-checked', async () => {
  const { buyer, id } = await place(one('BL0000002', 1, 20000), { delivery: 'pickup' });
  const age = () => {
    const [{ id: uid, data }] = env.app.docs.list('orders').filter((d) => d.data.o[id]);
    data.o[id].at = new Date(Date.now() - 25 * 3_600_000).toISOString();
    env.app.docs.set(`orders/${uid}`, data);
  };
  const stock = async () => (await env.client().get('/api/stock')).body.v.BL0000002;
  await pay(buyer, id);
  age();
  assert.equal(await stock(), 0);
  env.app.docs.set(`payments/${id}`, { attempts: [] });
  assert.equal(await stock(), 1);
  await env.client().call('POST', '/api/orders', one('BL0000002', 1, 20000));
  const late = await pay(buyer, id);
  assert.deepEqual([late.status, late.body.error], [409, 'stock']);
});

test('without a key the feature is off', async () => {
  const off = await startApp();
  const buyer = off.client();
  const { body } = await buyer.call('POST', '/api/orders', one());
  assert.equal((await buyer.get('/api/config')).body.payment, false);
  assert.equal((await pay(buyer, body.id)).status, 404);
  assert.equal((await buyer.call('POST', '/api/midtrans/notify', {})).status, 404);
  assert.equal((await (await off.sellerClient()).get('/api/payment')).body.payment, false);
  await off.close();
});
