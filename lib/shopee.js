// Shopee Open Platform v2: shop authorisation, listing sync and the price of each code.
import { createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { HttpError, randomToken, redirect, send, sha256 } from './http.js';
import { callJson, reason, single, SyncError } from './outside.js';

export const SLOTS = ['bima', 'auto', 'garasi', 'heavy']; // = the shop column of a catalogue row
const UNLISTED_BIMA = SLOTS.length; // lowest priority, after every other slot
const STATE_TTL_S = 600;
const GAP_MS = 200; // at most 5 requests a second
const DAY_S = 86_400;
const OVERLAP_S = 600;
const REFRESH_AHEAD_MS = 30 * 60_000;
const MAX_PAGES = 1000;
const LOG_SIZE = 200;
const DONE = '/#sync';

export function shopeeSync({ config, db: { q, tx }, cookies, store, signal }) {
  q(`CREATE TABLE IF NOT EXISTS shopee_shops(shop_id INTEGER PRIMARY KEY, name TEXT NOT NULL, slot INTEGER, access TEXT NOT NULL,
    refresh TEXT NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'ok', error TEXT NOT NULL DEFAULT '',
    synced INTEGER NOT NULL DEFAULT 0, full INTEGER NOT NULL DEFAULT 0)`).run();
  q(`CREATE TABLE IF NOT EXISTS listings(shop_id INTEGER NOT NULL, item_id INTEGER NOT NULL, model_id INTEGER NOT NULL, sku TEXT NOT NULL,
    price INTEGER, status TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(shop_id, item_id, model_id))`).run();

  const shops = () => q('SELECT * FROM shopee_shops ORDER BY shop_id').all();
  const shopOf = (id) => q('SELECT * FROM shopee_shops WHERE shop_id = ?').get(id);
  let free = 0;

  function signed(path, query, shop) {
    const timestamp = Math.floor(Date.now() / 1000);
    const who = shop ? `${shop.access}${shop.shop_id}` : '';
    const sign = createHmac('sha256', config.key).update(`${config.partnerId}${path}${timestamp}${who}`).digest('hex');
    const params = new URLSearchParams({ partner_id: config.partnerId, timestamp, sign, ...(shop && { access_token: shop.access, shop_id: shop.shop_id }) });
    for (const [key, value] of query) params.append(key, value);
    return `${config.url}${path}?${params}`;
  }

  /** One API call: spaced out, and repeated with growing pauses while Shopee says it is too fast. */
  async function call(path, { shop, query = [], body } = {}) {
    for (let attempt = 0; ; attempt++) {
      const wait = Math.max(0, free - Date.now());
      free = Date.now() + wait + GAP_MS;
      if (wait) await delay(wait, undefined, { signal });
      const { status, data } = await callJson(signed(path, query, shop),
        { signal, ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
      const error = String(data?.error ?? '');
      if ((status === 429 || /rate_?limit|too_?frequent/i.test(`${error} ${data?.message ?? ''}`)) && attempt < 3) {
        await delay(1000 * 2 ** attempt, undefined, { signal });
        continue;
      }
      if (error) throw new SyncError(error.replace(/[^\w.]/g, '').slice(0, 60));
      if (status !== 200 || !data) throw new SyncError(`http_${status}`);
      return data;
    }
  }

  function tokens(data) {
    if (typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') throw new SyncError('bad_answer');
    return [data.access_token, data.refresh_token, Date.now() + (Number(data.expire_in) || 14_400) * 1000];
  }

  const refreshing = new Map();
  /** The shop with a token that is good for a while; the refresh token works once, so one refresh at a time. */
  async function authorised(id) {
    const shop = shopOf(id);
    if (!shop) throw new SyncError('disconnected');
    if (shop.status === 'ok' && shop.expires - Date.now() > REFRESH_AHEAD_MS) return shop;
    if (!refreshing.has(id)) {
      refreshing.set(id, (async () => {
        try {
          const data = await call('/api/v2/auth/access_token/get', { body: { refresh_token: shop.refresh, shop_id: id, partner_id: config.partnerId } });
          q("UPDATE shopee_shops SET access = ?, refresh = ?, expires = ?, status = 'ok' WHERE shop_id = ? AND refresh = ?").run(...tokens(data), id, shop.refresh);
        } catch (error) {
          if (!signal.aborted) q("UPDATE shopee_shops SET status = 'reconnect' WHERE shop_id = ? AND refresh = ?").run(id, shop.refresh);
          throw error;
        }
      })().finally(() => refreshing.delete(id)));
    }
    await refreshing.get(id);
    return shopOf(id);
  }

  const api = async (id, path, query) => (await call(path, { shop: await authorised(id), query })).response ?? {};

  async function itemIds(id, since, until) {
    const ids = [];
    for (let offset = 0, page = 0; page < MAX_PAGES; page++) {
      const data = await api(id, '/api/v2/product/get_item_list', [['offset', offset], ['page_size', 100],
        ['item_status', 'NORMAL'], ['item_status', 'UNLIST'], ...(since ? [['update_time_from', since], ['update_time_to', until]] : [])]);
      ids.push(...(data.item ?? []).map((i) => i.item_id));
      if (!data.has_next_page) return ids;
      offset = data.next_offset;
    }
    throw new SyncError('too_many_items');
  }

  /** A SKU naming one code prices it; one naming several is a bundle and prices none. */
  function listing(item, model) {
    const sku = String(model?.model_sku || item.item_sku || '').slice(0, 200);
    const price = Math.round(Number((model ?? item).price_info?.[0]?.original_price));
    return { item: item.item_id, model: model?.model_id ?? 0, sku, price: price > 0 ? price : null, status: String(item.item_status || 'NORMAL') };
  }

  async function syncShop(shop) {
    const id = shop.shop_id;
    const now = Math.floor(Date.now() / 1000);
    const full = !shop.full || now - shop.full >= DAY_S;
    const ids = await itemIds(id, full ? 0 : shop.synced - OVERLAP_S, now);
    const found = [];
    for (let n = 0; n < ids.length; n += 50) {
      const data = await api(id, '/api/v2/product/get_item_base_info', [['item_id_list', ids.slice(n, n + 50).join(',')]]);
      for (const item of data.item_list ?? []) {
        if (!item.has_model) { found.push(listing(item)); continue; }
        const { model = [] } = await api(id, '/api/v2/product/get_model_list', [['item_id', item.item_id]]);
        found.push(...model.map((m) => listing(item, m)));
      }
    }
    tx(() => {
      if (!shopOf(id)) return;
      if (full) q('DELETE FROM listings WHERE shop_id = ?').run(id);
      else for (const item of ids) q('DELETE FROM listings WHERE shop_id = ? AND item_id = ?').run(id, item);
      for (const l of found) {
        q('INSERT OR REPLACE INTO listings VALUES(?, ?, ?, ?, ?, ?, ?)').run(id, l.item, l.model, l.sku, l.price, l.status, now);
      }
      q("UPDATE shopee_shops SET synced = ?, full = ?, error = '' WHERE shop_id = ?").run(now, full ? now : shop.full, id);
    });
  }

  // ---- prices
  /** Slots whose every connection works and has had a full pass. */
  function usableSlots() {
    const all = shops();
    return new Set(SLOTS.map((_, slot) => slot).filter((slot) => {
      const own = all.filter((s) => s.slot === slot);
      return own.length && own.every((s) => s.status === 'ok' && s.full);
    }));
  }

  /** Code -> {rank, shop, found: listings of the best slot that lists it}. */
  function candidates(usable) {
    const best = new Map();
    for (const l of q('SELECT l.sku, l.price, l.status, l.item_id, s.slot FROM listings l JOIN shopee_shops s USING(shop_id) WHERE l.price > 0').all()) {
      const codes = new Set(l.sku.toUpperCase().match(/BL\d{7}/g));
      if (codes.size !== 1 || !usable.has(l.slot)) continue;
      const [code] = codes;
      const rank = l.slot === 0 && l.status === 'UNLIST' ? UNLISTED_BIMA : l.slot;
      const seen = best.get(code);
      if (!seen || rank < seen.rank) best.set(code, { rank, shop: l.slot, found: [l] });
      else if (rank === seen.rank) seen.found.push(l);
    }
    return best;
  }

  /** Codes that a usable shop lists, for the ERP's choice of new items. */
  const listed = () => new Set(candidates(usableSlots()).keys());

  const setPrice = (row, { new: price, shop, pid }) => {
    const next = [...row];
    Object.assign(next, { 8: price, 10: shop, 11: pid });
    store.put(next);
  };
  const logged = (changes) => store.meta('changes',
    [...changes.map((c) => ({ at: new Date().toISOString(), ...c })), ...(store.meta('changes') ?? [])].slice(0, LOG_SIZE));

  /** Moves the best listed price onto each row; a jump waits for the seller. */
  function reprice() {
    const usable = usableSlots();
    const rejected = store.meta('rejected') ?? {};
    store.update(() => {
      const held = [], changes = [];
      for (const [code, { rank, shop, found }] of candidates(usable)) {
        const row = store.row(code);
        if (!row) continue;
        const count = new Map();
        for (const l of found) count.set(l.price, (count.get(l.price) || 0) + 1);
        const [price] = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
        const old = row[8] || 0;
        // A row priced by a slot of higher priority stays while that slot cannot be read.
        if (old && typeof row[10] === 'number' && !usable.has(row[10]) && row[10] < rank) continue;
        const change = { code, old, new: price, shop, pid: String(found.find((l) => l.price === price).item_id) };
        if (price !== old && old && (price < old * 0.6 || price > old * 2)) {
          if (rejected[code] !== price) held.push(change);
          continue;
        }
        setPrice(row, change);
        if (price !== old) changes.push({ code, old, new: price, shop });
      }
      store.meta('held', held);
      if (changes.length) logged(changes);
    });
  }

  /** The seller's answer to a held price. */
  function decide(code, accept) {
    store.update(() => {
      const held = store.meta('held') ?? [];
      const change = held.find((h) => h.code === code);
      if (!change) throw new HttpError(404, 'not_found');
      const row = store.row(code);
      if (!accept) store.meta('rejected', { ...store.meta('rejected'), [code]: change.new });
      else if (row) {
        setPrice(row, change);
        logged([{ code, old: change.old, new: change.new, shop: change.shop }]);
      }
      store.meta('held', held.filter((h) => h !== change));
    });
  }

  const run = single(async () => {
    const done = new Set();
    // Read again each round, so that a shop connected meanwhile is included.
    for (let shop; (shop = shops().find((s) => !done.has(s.shop_id)));) {
      done.add(shop.shop_id);
      try {
        await syncShop(shop);
      } catch (error) {
        if (signal.aborted) return;
        const why = reason(error);
        if (/auth|acce+ss_token/i.test(why)) q("UPDATE shopee_shops SET status = 'reconnect' WHERE shop_id = ?").run(shop.shop_id);
        q('UPDATE shopee_shops SET error = ? WHERE shop_id = ?').run(why, shop.shop_id);
      }
    }
    reprice();
  });

  // ---- authorisation. The seller cookie is not sent on the way back from Shopee (SameSite=Strict), so the
  // state is tied to the session that asked and to a short-lived Lax cookie of this browser.
  const sessionLive = (hash) =>
    !!q("SELECT 1 FROM sessions WHERE token_hash = ? AND kind = 'seller' AND expires_at > ?").get(hash, Date.now());

  function start({ req, res, origin }) {
    const state = randomToken();
    q('INSERT INTO oauth VALUES(?, ?, ?, ?, ?)')
      .run(sha256(state), 'shopee', '', sha256(cookies.get(req, 'seller') || ''), Date.now() + STATE_TTL_S * 1000);
    cookies.set(res, 'shopee', state, { maxAge: STATE_TTL_S });
    const back = `${origin}/auth/shopee/callback?state=${state}`;
    redirect(res, signed('/api/v2/shop/auth_partner', [['redirect', back]]));
  }

  async function callback({ req, res, url }) {
    const state = url.searchParams.get('state') || '';
    const known = state && state === cookies.get(req, 'shopee')
      && q("DELETE FROM oauth WHERE state_hash = ? AND nonce = 'shopee' AND expires_at > ? RETURNING uid").get(sha256(state), Date.now());
    if (!known || !sessionLive(known.uid)) throw new HttpError(400, 'state');
    cookies.clear(res, 'shopee');
    const code = url.searchParams.get('code') || '';
    const id = Number(url.searchParams.get('shop_id'));
    let error = '';
    try {
      if (!code || !Number.isSafeInteger(id) || id <= 0) throw new SyncError('no_shop');
      const data = await call('/api/v2/auth/token/get', { body: { code, shop_id: id, partner_id: config.partnerId } });
      q(`INSERT INTO shopee_shops(shop_id, name, access, refresh, expires) VALUES(?, ?, ?, ?, ?) ON CONFLICT(shop_id) DO UPDATE SET
        access = excluded.access, refresh = excluded.refresh, expires = excluded.expires, status = 'ok', error = '', full = 0`)
        .run(id, `Shop ${id}`, ...tokens(data));
      try {
        const info = await call('/api/v2/shop/get_shop_info', { shop: shopOf(id) });
        if (info.shop_name) q('UPDATE shopee_shops SET name = ? WHERE shop_id = ?').run(String(info.shop_name).slice(0, 80), id);
      } catch (failed) {
        reason(failed); // the name is only a label
      }
      run().catch(reason);
    } catch (failed) {
      error = reason(failed);
    }
    store.meta('shopeeError', error);
    // A page of our own that moves on: after it the Strict seller cookie is sent again.
    send(res, 200, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${DONE}"><a href="${DONE}">OK</a>`,
      { 'Content-Type': 'text/html; charset=utf-8' });
  }

  function setSlot(id, name) {
    const slot = SLOTS.indexOf(name);
    if (!q('UPDATE shopee_shops SET slot = ? WHERE shop_id = ?').run(slot < 0 ? null : slot, id).changes) throw new HttpError(404, 'not_found');
    reprice();
  }

  function disconnect(id) {
    tx(() => {
      q('DELETE FROM listings WHERE shop_id = ?').run(id);
      q('DELETE FROM shopee_shops WHERE shop_id = ?').run(id);
    });
    reprice();
  }

  /** What the seller may see: never a token. */
  const list = () => shops().map((s) => ({
    id: s.shop_id, name: s.name, slot: SLOTS[s.slot] ?? '', status: s.status, error: s.error,
    synced: s.synced ? new Date(s.synced * 1000).toISOString() : '',
  }));

  return { run, listed, reprice, decide, start, callback, setSlot, disconnect, list };
}
