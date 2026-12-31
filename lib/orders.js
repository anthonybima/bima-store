import { randomInt } from 'node:crypto';
import { HttpError, isObject } from './http.js';
import { jakartaDate } from './outside.js';
import { cleanProfile, invalid, phone, plainNpwp, text } from './profile.js';

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_LINES = 100;
const RETRY_MS = 3_600_000;

const publicOrder = ({ idem, ...order }) => order;

/** Shipping cost of an order, null until the seller has entered it. */
export const shippingOf = (order, state) => {
  if (order.delivery === 'pickup') return 0;
  return Number.isSafeInteger(state?.ship) && state.ship >= 0 ? state.ship : null;
};

/** Data for a tax invoice (faktur pajak); null when none is asked. */
function parseTax(tax) {
  if (tax == null) return null;
  if (!isObject(tax)) throw invalid('tax');
  const npwp = text(plainNpwp(tax.npwp), 'tax.npwp', 30, 1);
  if (!/^\d{15,16}$/.test(npwp) || /^(\d)\1+$/.test(npwp)) throw invalid('tax.npwp');
  return { npwp, name: text(tax.name, 'tax.name', 120, 1), address: text(tax.address, 'tax.address', 300, 1) };
}

function parseOrder(body) {
  const delivery = text(body.delivery, 'delivery', 10);
  if (delivery !== 'ship' && delivery !== 'pickup') throw invalid('delivery');
  const required = delivery === 'ship' ? 1 : 0;
  // Address and city arrive composed from several profile fields, hence the wider caps.
  const order = {
    name: text(body.name, 'name', 80, 1),
    phone: phone(body.phone),
    address: text(body.address, 'address', 400, required),
    city: text(body.city, 'city', 170, required),
    delivery,
    note: text(body.note, 'note', 500),
  };
  const tax = parseTax(body.tax);
  if (tax) order.tax = tax;
  const lines = body.items;
  const valid = Array.isArray(lines) && lines.length >= 1 && lines.length <= MAX_LINES
    && lines.every((l) => typeof l?.c === 'string' && Number.isSafeInteger(l.q) && l.q >= 1)
    && new Set(lines.map((l) => l.c)).size === lines.length;
  if (!valid) throw invalid('items');
  // Profile fields win over the order's composed address; blanks never erase saved data.
  const contact = { name: order.name, phone: order.phone, address: order.address.slice(0, 300), city: order.city.slice(0, 80) };
  const filled = (values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ''));
  const taxProfile = tax && { npwp: tax.npwp, taxName: tax.name, taxAddress: tax.address };
  return { order, lines, profile: { ...filled(contact), ...filled(cleanProfile(body.profile ?? {})), ...taxProfile } };
}

function newOrderId(taken) {
  const date = jakartaDate().slice(2).replaceAll('-', '');
  let id;
  do {
    id = `WEB-${date}-${Array.from({ length: 6 }, () => ID_ALPHABET[randomInt(ID_ALPHABET.length)]).join('')}`;
  } while (taken.has(id));
  return id;
}

export function orderService({ tx }, docs, inventory, customers) {
  /** Returns the order and a function that sets a new guest's cookie. */
  function place(req, body) {
    const key = req.headers['idempotency-key'];
    if (key !== undefined && !/^[\x21-\x7e]{16,64}$/.test(key)) throw invalid('idempotency-key');

    return tx(() => {
      const known = customers.current(req);
      if (key && known) {
        const first = customers.orders(known).find((o) => o.idem === key);
        if (first) return { order: publicOrder(first), commit: () => {} };
      }
      // A new guest who never received the reply has no cookie yet; the secret key proves it is the same buyer.
      const lost = key && !known && docs.list('orders')
        .map(({ id: uid, data }) => ({ uid, order: Object.values(data.o || {}).find((o) => o.idem === key) }))
        .find(({ order }) => order && Date.parse(order.at) > Date.now() - RETRY_MS);
      if (lost) return { order: publicOrder(lost.order), commit: customers.resume(req, lost.uid) };

      const { order, lines, profile } = parseOrder(body);
      const items = lines.map(({ c, q }) => ({ c, q, p: inventory.priceOf(c) }));
      const unsellable = items.filter((i) => i.p === null).map((i) => i.c);
      if (unsellable.length) throw new HttpError(400, 'item', { items: unsellable });

      const { available } = inventory.availability();
      const short = items.filter((i) => i.q > available.get(i.c)).map((i) => ({ c: i.c, available: available.get(i.c) }));
      if (short.length) throw new HttpError(409, 'stock', { items: short });

      const total = items.reduce((sum, i) => sum + i.p * i.q, 0);
      if (body.total !== total) throw new HttpError(409, 'price_changed');

      const { uid, commit } = customers.ensure(req);
      const id = newOrderId(new Set(inventory.allOrders().map((o) => o.id)));
      const record = { id, at: new Date().toISOString(), ...order, items, total, ...(key && { idem: key }) };
      customers.addOrders(uid, { [id]: record });
      customers.saveProfile(uid, profile);
      return { order: publicOrder(record), commit };
    });
  }

  /** A customer's orders with their status, newest first. */
  const history = (uid) =>
    customers.orders(uid)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .map((order) => {
        const state = docs.get(`ostate/${order.id}`);
        const status = state?.status ?? 'wait';
        const ship = shippingOf(order, state);
        return { ...publicOrder(order), status, resi: state?.resi ?? null, ship, payable: status === 'wait' && ship !== null };
      });

  return { place, history };
}
