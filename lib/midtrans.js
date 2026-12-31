import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError, json, readJson } from './http.js';
import { PENDING_TTL, isDead, isLive } from './inventory.js';
import { shippingOf } from './orders.js';

const EXPIRY_MINUTES = 1440;
const REUSE_MARGIN = 5 * 60_000;
const REFUNDED = ['refund', 'partial_refund', 'chargeback', 'partial_chargeback'];

export const paymentMode = (config) => !!config && (config.production ? 'live' : 'sandbox');

/** Midtrans Snap (redirect) payments. Attempts live in payments/<orderId>. */
export function midtransPayments(config, { db, docs, inventory, customers }) {
  const authorization = `Basic ${Buffer.from(`${config.serverKey}:`).toString('base64')}`;
  const opening = new Map(); // order id -> link being made

  const failed = () => new HttpError(502, 'payment');

  async function call(url, { headers, ...options } = {}) {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: authorization, Accept: 'application/json', ...headers },
    }).catch(() => null);
    return { ok: !!response?.ok, status: response?.status, data: await response?.json().catch(() => null) };
  }

  const attemptsOf = (orderId) => docs.get(`payments/${orderId}`)?.attempts ?? [];
  const save = (orderId, attempts) => docs.set(`payments/${orderId}`, { attempts });
  const update = (orderId, id, patch) =>
    save(orderId, attemptsOf(orderId).map((a) => (a.id === id ? { ...a, ...patch } : a)));
  const statusOf = (orderId) => docs.get(`ostate/${orderId}`)?.status ?? 'wait';

  /** Takes over what Midtrans' status API says about one attempt. */
  function apply(orderId, id, data) {
    db.tx(() => {
      const attempt = attemptsOf(orderId).find((a) => a.id === id);
      const order = inventory.allOrders().find((o) => o.id === orderId);
      if (!attempt || !order) return;
      const path = `ostate/${orderId}`;
      const state = docs.get(path);
      const status = data.transaction_status;
      if (REFUNDED.includes(status)) return docs.set(path, { ...state, refund: status });
      if (attempt.status === 'paid') return; // nothing later undoes a payment
      const matches = data.order_id === id && (data.currency ?? 'IDR') === 'IDR' && Number(data.gross_amount) === attempt.amount;
      if (!matches) return update(orderId, id, { status: 'mismatch' });
      const paid = status === 'settlement' || (status === 'capture' && data.fraud_status === 'accept');
      const type = String(data.payment_type ?? '');
      update(orderId, id, { status: paid ? 'paid' : status, type });
      if (!paid) return;
      if (statusOf(orderId) !== 'wait') return docs.set(path, { ...state, extraPaid: { id, amount: attempt.amount } });
      const now = new Date().toISOString();
      docs.set(path, {
        ...state, status: 'paid', paid: order.total, shipPaid: attempt.ship, paidAt: now, at: now,
        via: 'midtrans', payType: type, ...(!config.production && { test: true }),
      });
    });
  }

  async function refresh(orderId, id) {
    const { ok, status, data } = await call(`${config.apiUrl}/v2/${id}/status`);
    // No transaction yet: the buyer has not chosen a payment method.
    if (status === 404 || data?.status_code === '404') return;
    if (!ok || typeof data?.transaction_status !== 'string') throw failed();
    apply(orderId, id, data);
  }

  /** What is to be paid now, from stored data only. */
  function due(order) {
    if (statusOf(order.id) !== 'wait') throw new HttpError(409, 'status');
    const ship = shippingOf(order, docs.get(`ostate/${order.id}`));
    if (ship === null) throw new HttpError(409, 'shipping');
    return { ship, amount: order.total + ship };
  }

  /** An order that lost its stock hold must still be in stock. */
  function assertStock(order) {
    if (Date.parse(order.at) >= Date.now() - PENDING_TTL || attemptsOf(order.id).some(isLive)) return;
    const { available } = inventory.availability();
    const short = order.items.filter((i) => i.q > available.get(i.c)).map((i) => ({ c: i.c, available: available.get(i.c) ?? 0 }));
    if (short.length) throw new HttpError(409, 'stock', { items: short });
  }

  async function createTransaction(order, attempt, origin) {
    const items = order.items.map(({ c, p, q }) => ({ id: c, price: p, quantity: q, name: c.slice(0, 50) }));
    if (attempt.ship > 0) items.push({ id: 'ONGKIR', price: attempt.ship, quantity: 1, name: 'ONGKIR' });
    const { ok, data } = await call(`${config.snapUrl}/snap/v1/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Override-Notification': `${origin}/api/midtrans/notify` },
      body: JSON.stringify({
        transaction_details: { order_id: attempt.id, gross_amount: attempt.amount },
        item_details: items,
        customer_details: { first_name: order.name, phone: order.phone },
        expiry: { unit: 'minutes', duration: EXPIRY_MINUTES },
        callbacks: { finish: `${origin}/?pay=return` },
      }),
    });
    const url = ok && URL.parse(data?.redirect_url);
    if (!url || url.origin !== new URL(config.snapUrl).origin) throw failed();
    return url.href;
  }

  async function open(order, origin) {
    const { amount } = due(order);
    const last = attemptsOf(order.id).at(-1);
    if (last?.url && isLive(last) && last.exp > Date.now() + REUSE_MARGIN && last.amount === amount) return last.url;
    if (last) await refresh(order.id, last.id);
    const now = due(order);
    assertStock(order);
    const attempts = attemptsOf(order.id);
    const attempt = {
      id: `${order.id}-${attempts.length + 1}`, ...now, url: null, exp: 0,
      at: new Date().toISOString(), status: 'new', type: '',
    };
    // Saved first: a lost reply must not make the next try reuse this Midtrans order_id.
    save(order.id, [...attempts, attempt]);
    const url = await createTransaction(order, attempt, origin);
    db.tx(() => {
      if (due(order).amount !== attempt.amount) throw new HttpError(409, 'shipping');
      assertStock(order);
      update(order.id, attempt.id, { url, exp: Date.parse(attempt.at) + EXPIRY_MINUTES * 60_000 });
    });
    return url;
  }

  function owned({ req, params: [id] }) {
    const uid = customers.current(req);
    const order = uid && customers.orders(uid).find((o) => o.id === id);
    if (!order) throw new HttpError(404, 'not_found');
    return order;
  }

  async function pay(ctx) {
    const order = owned(ctx);
    if (!opening.has(order.id)) opening.set(order.id, open(order, ctx.origin).finally(() => opening.delete(order.id)));
    json(ctx.res, 200, { url: await opening.get(order.id) });
  }

  async function check(ctx) {
    const order = owned(ctx);
    const pending = attemptsOf(order.id).findLast((a) => a.status !== 'paid' && !isDead(a));
    if (pending) await refresh(order.id, pending.id);
    json(ctx.res, 200, { status: statusOf(order.id) });
  }

  /** Called by Midtrans. The body only says which attempt to look up. */
  async function notify({ req, res }) {
    const { order_id: id, status_code: code, gross_amount: gross, signature_key: signature } = await readJson(req);
    const refused = new HttpError(403, 'signature');
    if (![id, code, gross, signature].every((v) => typeof v === 'string')) throw refused;
    const expected = Buffer.from(createHash('sha512').update(id + code + gross + config.serverKey).digest('hex'));
    const given = Buffer.from(signature);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw refused;
    const orderId = /^([\w-]{1,80})-\d+$/.exec(id)?.[1];
    if (orderId && attemptsOf(orderId).some((a) => a.id === id)) await refresh(orderId, id);
    json(res, 200, { ok: true });
  }

  return { pay, check, notify };
}
