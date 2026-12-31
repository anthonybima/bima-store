// Live changes on top of the static catalogue: rows that are new or differ, and codes the ERP switched off.
// Keeps the inventory's code -> {price, stock} map in step, in place.
import { parse, MODELS } from './cars.js';
import { etagOf } from './http.js';
import { loadRows } from './inventory.js';

export function overlayStore({ q, tx }, docs, shopDir, catalog) {
  q('CREATE TABLE IF NOT EXISTS overlay(code TEXT PRIMARY KEY, row TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0)').run();
  q('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
  const base = new Map(loadRows(shopDir).map((row) => [row[0], row]));
  const changed = new Map(q('SELECT * FROM overlay').all().map((r) => [r.code, { row: JSON.parse(r.row), gone: !!r.gone }]));
  let cached = null;
  let dirty = false;

  const meta = (key, value) => {
    if (value !== undefined) {
      q('INSERT INTO meta VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
    }
    const row = q('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : null;
  };

  const entry = (code) => changed.get(code) ?? (base.has(code) ? { row: base.get(code), gone: false } : null);

  const expose = (code) => {
    const now = entry(code);
    if (!now || now.gone) catalog.delete(code);
    else catalog.set(code, { price: now.row[8], stock: now.row[9] });
  };

  /** Stores the row of a code; a row equal to the static one needs no entry. */
  function put(row, gone = false) {
    const code = row[0];
    const fixed = base.get(code);
    const next = [...row];
    if (fixed?.[14] !== undefined) next[14] = fixed[14]; // the photo number belongs to the built catalogue
    const before = entry(code);
    const text = JSON.stringify(next);
    if (before && before.gone === gone && JSON.stringify(before.row) === text) return;
    if (!gone && fixed && JSON.stringify(fixed) === text) {
      changed.delete(code);
      q('DELETE FROM overlay WHERE code = ?').run(code);
    } else {
      changed.set(code, { row: next, gone });
      q('INSERT INTO overlay VALUES(?, ?, ?) ON CONFLICT(code) DO UPDATE SET row = excluded.row, gone = excluded.gone').run(code, text, Number(gone));
    }
    expose(code);
    dirty = true;
  }

  /** One transaction; a change of rows bumps the version the shop and the seller watch. */
  const update = (fn) => tx(() => {
    dirty = false;
    const result = fn();
    if (dirty) {
      cached = null;
      const v = (meta('v') ?? 0) + 1;
      meta('v', v);
      docs.set('catalog/rev', { v });
    }
    return result;
  });

  function build() {
    const rows = [], gone = [], cars = {};
    for (const [code, item] of changed) {
      if (item.gone) { gone.push(code); continue; }
      rows.push(item.row);
      const app = item.row[5] || '';
      if (app !== base.get(code)?.[5]) cars[code] = parse(app).flatMap(([m, from, to, note]) => [MODELS[m], from, to, note]);
    }
    const body = JSON.stringify({ v: meta('v') ?? 0, rows, gone, cars });
    return { body, etag: etagOf(body) };
  }

  for (const code of changed.keys()) expose(code);
  // A newly built catalogue may carry new photo numbers for rows stored here.
  update(() => [...changed.values()].forEach((item) => put(item.row, item.gone)));

  return {
    meta,
    update,
    put,
    entry,
    /** Current row of a code that is on sale, or null. */
    row: (code) => (entry(code)?.gone === false ? entry(code).row : null),
    codes: () => [...new Set([...base.keys(), ...changed.keys()])].filter((code) => !entry(code).gone),
    response: () => (cached ??= build()),
  };
}
