// Shared core: catalogue, prices, language, and cart. No DOM building here.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('bbg_' + k)) ?? d } catch { return d } }, set(k, v) { try { localStorage.setItem('bbg_' + k, JSON.stringify(v)) } catch { } } };
export { store };

export let lang = store.get('lang', 'id');
export const setLang = l => { lang = l; store.set('lang', l); document.documentElement.lang = l };
export const t = (id, en) => lang === 'en' ? en : id;
export const num = n => Math.round(n).toLocaleString('en-US');
export const rp = n => 'Rp ' + num(n);

export const SHOPS = [['Bima Bearing', 'https://shopee.co.id/bimabearing'], ['Auto Engine', 'https://shopee.co.id/autoengine'], ['Garasi Sparepart', 'https://shopee.co.id/garasisparepartonline'], ['Bima Heavy Duty', 'https://shopee.co.id/bimabearingonline']];
export const WA = '6285777090384';
export const CATS = [
  ['bearing', 'Bearing & laker', 'Bearings'], ['brake', 'Rem', 'Brakes'], ['susp', 'Kaki-kaki & kemudi', 'Suspension & steering'],
  ['clutch', 'Kopling', 'Clutch'], ['gear', 'Gardan & transmisi', 'Drivetrain'], ['piston', 'Piston & ring', 'Pistons & rings'],
  ['metal', 'Metal mesin', 'Engine bearings'], ['valve', 'Klep & packing', 'Valves & gaskets'], ['elec', 'Kelistrikan', 'Electrical'],
  ['cool', 'Pendingin, belt & BBM', 'Cooling, belts & fuel'], ['seal', 'Oil seal', 'Oil seals'], ['body', 'Filter, kabel & body', 'Filters, cables & body'],
];
export const catName = k => { const c = CATS.find(c => c[0] === k); return c ? t(c[1], c[2]) : k };
const LOGOS = new Set('555 aisan aisin akebono art asb bando bbc bensco bosch brinton btk carshow chinden ctr daido daikin denso dyg eiko fbj fcc fim fyh gates ginseng gmb gns gp hdk hitec hkt iko ina iyo jck kamakura kgw kinei kitano kkk knorr konokia koyo kto kyosan laisin lucas luk masano mec monroe mrk nachi napco national nck new-era nis nissei nissin nkn nok npr npw nsk nsm ntn orca ori-plus pogine prima rbi rc rik rocky sakura sam sanwa sanyco sbm sea-master seiken seiwa taiho takara tama tcic tdk te teikin teishin tlc toa top tp trim trivindo trw tto turbo unifar urawa usi valeo voc yamakawa ybk yec'.split(' ')); // file names in img/b, = ERP brand in lower case, spaces as -
export const logo = b => { const f = b.toLowerCase().replace(/ /g, '-'); return LOGOS.has(f) ? `img/b/${f}.webp` : '' };
export const STATUS = { // order status key: [id, en]
  wait: ['Menunggu pembayaran', 'Awaiting payment'], paid: ['Lunas', 'Paid'], invoiced: ['Invoice dibuat', 'Invoiced'],
  shipped: ['Dikirim', 'Shipped'], done: ['Selesai', 'Completed'], cancelled: ['Dibatalkan', 'Cancelled'],
};

// ---- catalogue. item: {c code, name, brand, type, title, oem, app, unit, cat, base Shopee price, price current, stock, shop, pid, ill, mk, pn photo number (0 = none), fits [[model index, from, to, note]], hide, img, hay}
export const D = { items: [], by: new Map(), models: [], asof: '2026-11-13', priceAsof: '2026-12-30' };
const small = new Set(['CV', 'IC', 'AC', 'A/C', 'CM', 'CO', 'BMC', 'TMC', 'CDI', 'ABS', 'V-BELT', 'JP', 'W/CYL', 'CVT', 'PTO', 'RH', 'LH', 'ASSY', 'O-RING']);
const title = s => s.replace(/(\w{3,})\s*\/\s*(\w{3,})/g, '$1 / $2').replace(/(\w)\(/g, '$1 (').split(' ').map(w => small.has(w) ? w : w.replace(/[A-Z][A-Z']*/g, (m, i) => m[0] + m.slice(1).toLowerCase())).join(' ');
let base = [], cars = null, itemsTag = ''; // the static rows and car lists, and the live changes last merged
const item = a => { const [c, name, brand, type, oem, app, unit, cat, base, stock, shop, pid, ill, , pn = 0] = a;
  return { c, name, brand, type, title: title(type), oem, app, unit, cat, base, price: base, stock, shop, pid, ill, pn, fits: [], hide: false, img: '', hay: `${c} ${name} ${oem} ${type} ${app} ${brand}`.toUpperCase() } };
// static rows + /api/items. Items keep their object, live stock, hide and photo; the caller applies seller prices again.
function merge({ rows = [], gone = [], cars: own = {} } = {}) {
  const all = new Map(base.map(a => [a[0], a])); for (const a of rows) all.set(a[0], a); for (const c of gone) all.delete(c);
  const keys = new Map(D.models.map((m, k) => [m.key, k]));
  const model = ([make, name, kind]) => { const key = make + '|' + name; if (!keys.has(key)) keys.set(key, D.models.push({ make, name, kind, key }) - 1); return keys.get(key) };
  D.items = [...all.values()].map(a => { const next = item(a), old = D.by.get(next.c), F = own[next.c] || cars?.fits[next.c] || [];
    for (let k = 0; k < F.length; k += 4) next.fits.push(own[next.c] ? [model(F[k]), F[k + 1], F[k + 2], F[k + 3]] : [F[k], F[k + 1], F[k + 2], cars.notes[F[k + 3]]]);
    return old ? Object.assign(old, next, { stock: old.stock, hide: old.hide, img: old.img }) : next });
  D.by.clear(); for (const i of D.items) D.by.set(i.c, i);
}
/** Merges the live changes of items and prices; true when they are new. */
export async function loadItems() {
  const r = await fetch('/api/items'); if (!r.ok) throw new Error('items ' + r.status);
  const tag = r.headers.get('etag'); if (tag === itemsTag) return false;
  merge(await r.json()); itemsTag = tag; return true;
}
export async function loadCatalog() {
  const lists = fetch('data/cars.json').then(r => r.ok ? r.json() : null).catch(() => null); // the shop also works without the car lists
  const r = await fetch('data/catalog.json'); if (!r.ok) throw new Error('catalog ' + r.status);
  base = await r.json(); cars = await lists;
  D.models = (cars?.models || []).map(([make, name, kind]) => ({ make, name, kind, key: make + '|' + name }));
  itemsTag = '';
  await loadItems().catch(e => { console.warn(e); merge() }); // without it the static catalogue stands
}
// ---- cars. A fit is [model index, first year (0 = not stated), last year (9999 = still made), note from the ERP text]
export const fitYears = ([, a, b]) => !a ? '' : b === 9999 ? `${a}–${t('sekarang', 'now')}` : a === b ? `${a}` : `${a}–${b}`;
export const noteText = n => n.replace(/[A-Z]{4,}|\b(?:ALL|NEW|OLD|DSL|BSN)\b/g, w => ({ DSL: 'Diesel', BSN: t('Bensin', 'Petrol') })[w] || w[0] + w.slice(1).toLowerCase());
// the types a note names: generation, chassis or engine code, engine size, fuel
export const fitTypes = n => [...new Set(n.match(/(?:ALL|GRAND) NEW|\bNEW\b|\bOLD\b|\b(?:[A-Z]{1,4}-?\d{1,3}[A-Z]{0,2}|\d[A-Z]{1,2}\d{0,2}|\d\.\d|EURO ?\d|DSL|DIESEL|BENSIN|BSN|TURBO|INTERCOOLER|TOURING|KAPSUL|REBORN|DLX|EXTRA)\b/g) || [])].map(x => ({ DIESEL: 'DSL', BSN: 'BENSIN' })[x] || x);
/** Items per model index, for the items given. */
export const countModels = items => { const n = Array(D.models.length).fill(0); for (const i of items) for (const m of new Set(i.fits.map(f => f[0]))) n[m]++; return n };
export const bucket = c => 'b' + (+c.slice(2) % 32);
// seller overrides: data = {BLxxxxxxx:{p:number|null, hide:bool, img:assetId}}. p null/absent = Shopee price.
export function applyPrices(data) {
  for (const [c, o] of Object.entries(data || {})) { const i = D.by.get(c); if (!i || !o) continue;
    i.price = typeof o.p === 'number' && o.p >= 0 ? o.p : i.base; i.hide = !!o.hide; i.img = typeof o.img === 'string' && /^[\w-]+$/.test(o.img) ? o.img : '' }
}
export function applyStock(map, asof) { for (const i of D.items) i.stock = map[i.c] | 0; if (asof) D.asof = asof }
export const photo = i => i.img ? { src: '/_blob/' + i.img, own: true } : i.pn ? { src: `img/p/${(i.pn - 1) / 25 | 0}.webp`, own: true, cell: (i.pn - 1) % 25 } : i.ill ? { src: `img/t/${i.ill}.webp`, own: false } : null;
// Shop photos are stored 25 to a sheet (5 x 5); a cell is shown as a background.
export const photoTag = (p, cls = '', attr = '') => p.cell === undefined ? `<img${cls && ` class="${cls}"`} src="${esc(p.src)}" alt="" loading="lazy" decoding="async"${attr}>`
  : `<i class="sp ${cls}" style="background-image:url(${p.src});background-position:${p.cell % 5 * 25}% ${(p.cell / 5 | 0) * 25}%"></i>`;

// ---- platform handles, each null when this view has none
const use = n => { try { return Promise.race([Promise.resolve(window.claude?.use?.(n) ?? null).catch(() => null), new Promise(r => setTimeout(r, 15000, null))]) } catch { return Promise.resolve(null) } };
export const P = { db: use('db'), user: use('user'), assets: use('assets'), downloads: use('downloads') };

// ---- cart {code: qty}
export const cart = { q: store.get('cart', {}), save() { store.set('cart', this.q); dispatchEvent(new Event('cart')) },
  set(c, n) { const i = D.by.get(c); n = Math.max(0, Math.min(i ? i.stock : 0, n | 0)); if (n) this.q[c] = n; else delete this.q[c]; this.save() },
  add(c, n = 1) { this.set(c, (this.q[c] || 0) + n) }, clear() { this.q = {}; this.save() },
  lines() { return Object.entries(this.q).map(([c, q]) => ({ i: D.by.get(c), q })).filter(l => l.i && l.i.price > 0 && !l.i.hide) } };

let tm; export function toast(m) { let e = $('#toast'); if (!e) { e = document.createElement('div'); e.id = 'toast'; e.setAttribute('role', 'status'); document.body.append(e) } e.textContent = m; e.className = 'on'; clearTimeout(tm); tm = setTimeout(() => e.className = '', 2600) }

// ---- jump bar: buttons with data-jump="<selector>"; marks the section now on screen
export const jumpTo = el => el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' });
export function jumpBar(bar, before) {
  const ac = new AbortController(), o = { signal: ac.signal, passive: true }; let pin = '', raf = 0;
  const mark = () => { raf = 0; const L = [...bar.querySelectorAll('[data-jump]')].map(b => [b, document.querySelector(b.dataset.jump)]).filter(x => x[1]?.getClientRects().length); if (!L.length) return;
    const end = scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 4, line = bar.offsetHeight + 60;
    const on = L.find(x => x[0].dataset.jump === pin) || (end ? L.at(-1) : L.findLast(x => x[1].getBoundingClientRect().top <= line) || L[0]);
    for (const b of bar.querySelectorAll('[data-jump]')) { if (b !== on[0]) b.removeAttribute('aria-current'); else if (!b.hasAttribute('aria-current')) { b.setAttribute('aria-current', 'true'); bar.scrollTo({ left: b.offsetLeft - 40 }) } } };
  const soon = () => { raf ||= requestAnimationFrame(mark) }, free = e => { if (!bar.contains(e.target)) { pin = ''; soon() } };
  bar.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; pin = b.dataset.jump || ''; before?.(pin); pin ? jumpTo(document.querySelector(pin)) : jumpTo(document.body); soon() }, { signal: ac.signal });
  addEventListener('scroll', soon, o); addEventListener('resize', soon, o); for (const k of ['wheel', 'touchmove', 'keydown', 'pointerdown']) addEventListener(k, free, o); soon();
  return { mark: soon, destroy: () => ac.abort() };
}
