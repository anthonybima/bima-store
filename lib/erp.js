// Live items and branch stock from the ERP (read only), and which website orders the ERP already holds.
import { cat, clean, ill, makes } from './classify.js';
import { callJson, jakartaDate, reason, single, SyncError } from './outside.js';

const BRANCHES = ['BB', 'PS', 'BA', 'BD'];
const CODE = /^BL\d{7}$/;
const PRIVATE_DOCS = 6;
const LIVE_DOCS = 4;
const CHECKS_PER_RUN = 20;
const MIN_ITEMS = 0.8;
const MIN_UNITS = 0.6;

const sorted = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)));

/** ERP item as the catalogue writes it: name, brand, type, oem, app, unit (row columns 1-6). */
const fields = (r) => [
  clean(r.name).slice(0, 200),
  clean(r.brand).toUpperCase().replace(/\.0/g, '').slice(0, 60) || '-',
  clean(r.code_ext).toUpperCase().slice(0, 200),
  clean(r.name_ext).slice(0, 200),
  clean(r.application).slice(0, 1000),
  clean(r.unit).toUpperCase().slice(0, 10) || 'PCS',
];

/** Report rows -> code -> {fields, w: {branch: {warehouse: whole quantity}}}. */
function readReport(rows) {
  const items = new Map();
  for (const r of rows) {
    if (!CODE.test(r?.code)) continue;
    if (!items.has(r.code)) items.set(r.code, { fields: fields(r), raw: new Map() });
    const qty = Number(r.available ?? r.qty); // without what sales orders already hold
    if (!BRANCHES.includes(r.branch) || !Number.isFinite(qty)) continue;
    const warehouse = clean(r.warehouse).replace(new RegExp(`^${r.branch}-`), '').slice(0, 40) || '-';
    const key = `${r.branch}\n${warehouse}`;
    const { raw } = items.get(r.code);
    raw.set(key, (raw.get(key) || 0) + qty);
  }
  let units = 0;
  for (const item of items.values()) {
    const w = {};
    for (const [key, qty] of item.raw) {
      const whole = Math.floor(qty + 1e-6);
      if (whole <= 0) continue;
      const [branch, warehouse] = key.split('\n');
      (w[branch] ||= new Map()).set(warehouse, whole);
      units += whole;
    }
    item.w = sorted(Object.fromEntries(Object.entries(w).map(([b, list]) => [b, sorted(Object.fromEntries(list))])));
  }
  return { items, units };
}

const totalOf = (w) => Object.values(w || {}).flatMap(Object.values).reduce((a, n) => a + (+n || 0), 0);

/** One call to the ERP API; a `body` makes it a POST. */
export const callErp = (config, path, { body, signal }) => callJson(config.url + path, {
  ...(body && { method: 'POST', body: JSON.stringify(body) }),
  headers: { Authorization: `Bearer ${config.token}`, ...(body && { 'Content-Type': 'application/json' }) },
  signal,
  timeout: 60_000,
  max: 128 * 1024 * 1024,
});

/** `listed` tells which codes a connected shop sells. */
export function erpSync({ config, docs, store, signal, listed }) {
  async function get(path) {
    const { status, data } = await callErp(config, path, { signal });
    if (status !== 200) throw new SyncError(`http_${status}`);
    return data;
  }

  const stockDocs = () => Array.from({ length: PRIVATE_DOCS }, (_, n) => {
    const data = docs.get(`private/stock${n}`);
    return data ? JSON.parse(data.v) : {};
  });

  /** Orders whose every branch invoice is posted in the ERP. Asked before the stock, so that stock includes them. */
  async function findEntered() {
    const open = docs.list('ostate')
      .filter(({ data }) => ['invoiced', 'shipped', 'done'].includes(data.status) && data.erp !== true)
      .map(({ id }) => id);
    // Takes turns, so that orders never found do not keep the others from being checked.
    const last = store.meta('erpChecked') ?? '';
    const turn = [...open.filter((id) => id > last), ...open.filter((id) => id <= last)].slice(0, CHECKS_PER_RUN);
    const entered = [];
    for (const id of turn) {
      const branches = docs.get(`private/inv_${id}`)?.invoices?.map((v) => v.branch) ?? [];
      if (!branches.length) continue;
      const { rows } = await get(`/api/docs?type=SI&q=${encodeURIComponent(id)}&limit=20`);
      const found = (branch) => rows?.some((d) => d.branch === branch && ['posted', 'closed'].includes(d.status)
        && `${d.ext_ref ?? ''} ${d.notes ?? ''}`.includes(id));
      if (branches.every(found)) entered.push(id);
    }
    if (turn.length) store.meta('erpChecked', turn.at(-1));
    return entered;
  }

  function applyRows(items) {
    let added = 0;
    const sold = listed();
    for (const [code, { fields: next, w }] of items) {
      const now = store.entry(code);
      if (!now) {
        if (!totalOf(w) && !sold.has(code)) continue; // never stocked nor listed: not for sale
        const [, , type, , app] = next;
        store.put([code, ...next, cat(type), 0, 0, '', '', ill(type), makes(app)]);
        added++;
        continue;
      }
      const row = [...now.row];
      const old = fields({ name: row[1], brand: row[2], code_ext: row[3], name_ext: row[4], application: row[5], unit: row[6] });
      next.forEach((value, n) => { if (value !== old[n]) row[n + 1] = value; });
      if (next[2] !== old[2]) Object.assign(row, { 7: cat(next[2]), 12: ill(next[2]) });
      if (next[4] !== old[4]) row[13] = makes(next[4]);
      store.put(row);
    }
    for (const code of store.codes()) if (!items.has(code)) store.put(store.entry(code).row, true);
    return added;
  }

  const write = (path, v, asof, at) => {
    const old = docs.get(path);
    if (old?.live && old.v === v && old.asof === asof) return;
    docs.set(path, { v, asof, live: true, at });
  };

  /** Branch stock keeps each code in its document, with the seller-only fields s and f. */
  function applyStock(items, asof, at) {
    const chunks = stockDocs();
    const home = new Map(chunks.flatMap((chunk, n) => Object.keys(chunk).map((code) => [code, n])));
    for (const [code, n] of home) chunks[n][code] = { ...chunks[n][code], w: items.get(code)?.w ?? {} };
    const size = chunks.map((chunk) => Object.keys(chunk).length);
    for (const code of [...items.keys()].sort()) {
      if (home.has(code) || !totalOf(items.get(code).w)) continue;
      const n = size.indexOf(Math.min(...size));
      chunks[n][code] = { w: items.get(code).w };
      size[n]++;
    }
    const live = Array.from({ length: LIVE_DOCS }, () => ({}));
    [...items.keys()].filter((code) => totalOf(items.get(code).w)).sort()
      .forEach((code, n) => { live[n % LIVE_DOCS][code] = totalOf(items.get(code).w); });
    chunks.forEach((chunk, n) => write(`private/stock${n}`, JSON.stringify(chunk), asof, at));
    live.forEach((totals, n) => write(`live/stock${n}`, JSON.stringify(totals), asof, at));
  }

  async function attempt(accept) {
    // A failing order search must not stop the stock: those orders just stay deducted.
    let entered = [], error = '';
    try {
      entered = await findEntered();
    } catch (failed) {
      error = `docs ${reason(failed)}`;
    }
    const at = new Date().toISOString();
    const answer = await get('/api/reports/stock?all=1&per_wh=1&only_nonzero=0&consign=0');
    if (!Array.isArray(answer?.rows)) throw new SyncError('bad_answer');
    // The ERP can be reachable and still be behind: the date of its newest sales invoice tells.
    const newest = String((await get('/api/docs?type=SI&limit=1&sort=date&dir=desc')).rows?.[0]?.date ?? '').slice(0, 10);
    const { items, units } = readReport(answer.rows);
    if (!items.size) throw new SyncError('empty_answer');
    const state = store.meta('erp') ?? {};
    // Before the first run the catalogue and the uploaded stock are what a short answer is measured against.
    const before = {
      items: state.items ?? store.codes().length,
      units: state.units ?? stockDocs().flatMap(Object.values).reduce((a, x) => a + totalOf(x.w), 0),
    };
    if (!accept && (items.size < before.items * MIN_ITEMS || units < before.units * MIN_UNITS)) {
      return { ...state, status: 'held', error: '', tried: at, held: { items: items.size, units, wasItems: before.items, wasUnits: before.units } };
    }
    const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);
    const today = isDate(answer.to) ? answer.to : jakartaDate();
    const asof = isDate(newest) && newest < today ? newest : today;
    const added = store.update(() => {
      const count = applyRows(items);
      applyStock(items, asof, at);
      for (const id of entered) docs.set(`ostate/${id}`, { ...docs.get(`ostate/${id}`), erp: true });
      return count;
    });
    return { status: 'ok', error, at, tried: at, items: items.size, units, added, newest: asof };
  }

  const run = single(async (accept = false) => {
    try {
      store.meta('erp', await attempt(accept));
    } catch (error) {
      if (signal.aborted) return;
      store.meta('erp', { ...store.meta('erp'), status: 'error', error: reason(error), tried: new Date().toISOString() });
    }
  });

  return { run };
}
