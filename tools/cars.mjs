// Turns the ERP "fits" text of every item into a car list: public-shop/data/cars.json.
// Run: npm run cars (after a new catalog.json).
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { MODELS, parse } from '../lib/cars.js';

export { MODELS, parse, years } from '../lib/cars.js';

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = f => new URL('../public-shop/data/' + f, import.meta.url), items = JSON.parse(readFileSync(at('catalog.json'), 'utf8'));
  const notes = [''], ix = new Map([['', 0]]), fits = {}, used = new Map(); let all = 0;
  for (const r of items) { const F = parse(r[5] || ''); if (!F.length) continue; all++;
    fits[r[0]] = F.flatMap(([m, a, b, n]) => { if (!ix.has(n)) ix.set(n, notes.push(n) - 1); used.set(m, (used.get(m) || 0) + 1); return [m, a, b, ix.get(n)] }) }
  writeFileSync(at('cars.json'), JSON.stringify({ models: MODELS, notes, fits }));
  console.log(`${all} of ${items.length} items have a car list, ${used.size} of ${MODELS.length} models used, ${notes.length} notes`);
}
