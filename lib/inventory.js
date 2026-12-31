import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DAY } from './db.js';
import { etagOf } from './http.js';

export const PENDING_TTL = DAY;
const STOCK_CACHE_MS = 60_000;

/** A payment attempt that can no longer be paid. */
export const isDead = (attempt) => ['expire', 'cancel', 'failure', 'mismatch'].includes(attempt.status);
export const isLive = (attempt) => attempt.exp > Date.now() && !isDead(attempt);

/** Code -> {price, stock} from the shop's catalogue file. */
export const loadRows = (shopDir) => JSON.parse(readFileSync(path.join(shopDir, 'data', 'catalog.json'), 'utf8'));
export const loadCatalog = (shopDir) => new Map(loadRows(shopDir).map((row) => [row[0], { price: row[8], stock: row[9] }]));

const bucket = (code) => `prices/b${Number(code.slice(2)) % 32}`;
const endOfJakartaDay = (date) => Date.parse(`${date}T23:59:59.999+07:00`);

export function inventory(docs, catalog) {
  let cache = {};
  docs.onWrite(() => { cache = {}; });

  const priceOverrides = () =>
    Object.fromEntries(docs.list('prices')
      .filter(({ id }) => /^b\d+$/.test(id))
      .flatMap(({ data }) => Object.entries(data)));

  /** Selling price of a code, or null when it cannot be sold. */
  const priceOf = (code) => {
    const item = catalog.get(code);
    if (!item) return null;
    const override = docs.get(bucket(code))?.[code];
    if (override?.hide) return null;
    const price = override?.p ?? item.price;
    return price > 0 ? price : null;
  };

  const allOrders = () => docs.list('orders').flatMap(({ data }) => Object.values(data.o || {}));

  const stockDocs = (collection) => docs.list(collection).filter(({ id }) => /^stock\d$/.test(id));

  /** Available quantity of every catalogue code right now. */
  function availability() {
    const live = stockDocs('live');
    const used = live.length ? live : stockDocs('private');
    const asof = used.map(({ data }) => data.asof).filter(Boolean).sort()[0] ?? null;
    const totals = new Map(live.flatMap(({ data }) => Object.entries(JSON.parse(data.v))));
    const available = new Map();
    for (const [code, item] of catalog) {
      available.set(code, Number(live.length ? totals.get(code) : item.stock) || 0);
    }
    // Stock synced from the ERP holds no order until the ERP has it; an uploaded report holds all up to its date.
    const synced = used.some(({ data }) => data.live);
    const since = asof && !synced ? endOfJakartaDay(asof) : 0;
    const states = new Map(docs.list('ostate').map(({ id, data }) => [id, data]));
    // An open payment link keeps the hold past the usual day.
    const paying = new Set(docs.list('payments').filter(({ data }) => data.attempts.some(isLive)).map(({ id }) => id));
    for (const order of allOrders()) {
      const at = Date.parse(order.at);
      const state = states.get(order.id);
      const status = state?.status ?? 'wait';
      const lapsed = status === 'wait' && at < Date.now() - PENDING_TTL && !paying.has(order.id);
      if (at <= since || status === 'cancelled' || lapsed || (synced && state?.erp === true)) continue;
      for (const { c, q } of order.items) if (available.has(c)) available.set(c, available.get(c) - q);
    }
    for (const [code, quantity] of available) available.set(code, Math.max(0, quantity));
    return { asof, available };
  }

  const cached = (name, ttl, build) => {
    if (!(cache[name]?.expires > Date.now())) {
      const body = JSON.stringify(build());
      cache[name] = { body, etag: etagOf(body), expires: Date.now() + ttl };
    }
    return cache[name];
  };

  return {
    priceOf,
    allOrders,
    availability,
    pricesResponse: () => cached('prices', Infinity, priceOverrides),
    // Unpaid orders lapse with time, so stock cannot be cached until the next write.
    stockResponse: () =>
      cached('stock', STOCK_CACHE_MS, () => {
        const { asof, available } = availability();
        return { asof, v: Object.fromEntries(available) };
      }),
  };
}
