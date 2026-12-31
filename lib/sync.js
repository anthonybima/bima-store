// Live sync: the ERP (items, stock) and Shopee (listings, prices) on top of the static catalogue.
import { setTimeout as delay } from 'node:timers/promises';
import { erpSync } from './erp.js';
import { erpOrders } from './erporders.js';
import { HttpError, cachedJson, json, readJson } from './http.js';
import { reason } from './outside.js';
import { overlayStore } from './overlay.js';
import { shopeeSync } from './shopee.js';

const EVERY_MS = 5 * 60_000;
const FIRST_MS = 10_000;
const ANSWER_MS = 20_000; // a longer run goes on after the answer
const SHOPEE_ENV = ['SHOPEE_PARTNER_ID', 'SHOPEE_PARTNER_KEY'];

export const syncConfig = (env, endpoint) => ({
  erp: env.ERP_TOKEN ? { url: (env.ERP_URL || 'http://bima-erp:8080').replace(/\/+$/, ''), token: env.ERP_TOKEN } : null,
  shopee: SHOPEE_ENV.every((name) => env[name])
    ? { partnerId: Number(env.SHOPEE_PARTNER_ID), key: env.SHOPEE_PARTNER_KEY, url: endpoint('SHOPEE_URL', 'https://partner.shopeemobile.com') }
    : null,
  shopeeMissing: SHOPEE_ENV.filter((name) => !env[name]),
});

export function syncService({ config, db, docs, cookies }, catalog) {
  const store = overlayStore(db, docs, config.dirs.shop, catalog);
  const abort = new AbortController();
  const shared = { db, docs, cookies, store, signal: abort.signal };
  const shopee = config.shopee && shopeeSync({ ...shared, config: config.shopee });
  const erp = config.erp && erpSync({ ...shared, config: config.erp, listed: () => shopee?.listed() ?? new Set() });
  const orders = config.erp && erpOrders({ config: config.erp, docs, signal: abort.signal });
  const busy = new Set();

  const track = (work) => {
    const done = work.catch(reason).finally(() => busy.delete(done));
    busy.add(done);
    return done;
  };
  const runErp = (accept) => track((async () => {
    if (accept) await erp.run.current();
    await erp.run(accept);
    shopee?.reprice(); // new items get their listed price at once
  })());
  const runAll = () => Promise.all([erp && runErp(), shopee && track(shopee.run())]);

  const state = () => ({
    erp: { on: !!erp, running: !!erp?.run.current(), ...store.meta('erp') },
    shopee: {
      on: !!shopee, missing: config.shopeeMissing, running: !!shopee?.run.current(),
      error: store.meta('shopeeError') ?? '', shops: shopee?.list() ?? [],
    },
    held: store.meta('held') ?? [],
    changes: store.meta('changes') ?? [],
  });
  const answer = (res) => json(res, 200, state());
  const need = (service) => {
    if (!service) throw new HttpError(404, 'not_found');
    return service;
  };
  const post = (name, handler) => ['POST', `/api/sync/${name}`, async ({ req, res }) => {
    await handler(await readJson(req));
    answer(res);
  }];
  const settle = (work) => Promise.race([work, delay(ANSWER_MS, undefined, { ref: false })]);

  const routes = [
    ['GET', '/api/sync', ({ res }) => answer(res)],
    ...(orders?.routes ?? []),
    post('run', () => settle(runAll())),
    post('accept', (body) => (body.erp === true ? (need(erp), settle(runErp(true))) : need(shopee).decide(body.code, true))),
    post('reject', (body) => need(shopee).decide(body.code, false)),
    post('slot', (body) => need(shopee).setSlot(Number(body.shop), body.slot)),
    post('disconnect', (body) => need(shopee).disconnect(Number(body.shop))),
    ...(shopee ? [
      ['GET', '/auth/shopee/start', shopee.start],
      ['GET', '/auth/shopee/callback', shopee.callback, { public: true }], // checks the session itself
    ] : []),
  ];

  let timers = [];
  if (erp || shopee) timers = [setTimeout(runAll, FIRST_MS), setInterval(runAll, EVERY_MS)];
  timers.forEach((timer) => timer.unref());

  return {
    routes,
    /** Public on both sites (the seller one asks for a login). */
    items: ['GET', '/api/items', ({ req, res }) => cachedJson(req, res, store.response())],
    async stop() {
      timers.forEach(clearTimeout);
      abort.abort();
      await Promise.all([...busy, shopee?.run.current(), orders?.idle()]); // a connect starts a run of its own
    },
  };
}
