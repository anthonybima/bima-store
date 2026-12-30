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
export const MAKES = ['Toyota', 'Mitsubishi', 'Suzuki', 'Honda', 'Daihatsu', 'Isuzu', 'Nissan', 'Hyundai', 'Hino', 'Mazda', 'Ford', 'Kia', 'Chevrolet', 'Wuling', 'Yamaha'];
const LOGOS = new Set('555 aisan aisin akebono art asb bando bbc bensco bosch brinton btk carshow chinden ctr daido daikin denso dyg eiko fbj fcc fim fyh gates ginseng gmb gns gp hdk hitec hkt iko ina iyo jck kamakura kgw kinei kitano kkk knorr konokia koyo kto kyosan laisin lucas luk masano mec monroe mrk nachi napco national nck new-era nis nissei nissin nkn nok npr npw nsk nsm ntn orca ori-plus pogine prima rbi rc rik rocky sakura sam sanwa sanyco sbm sea-master seiken seiwa taiho takara tama tcic tdk te teikin teishin tlc toa top tp trim trivindo trw tto turbo unifar urawa usi valeo voc yamakawa ybk yec'.split(' ')); // file names in img/b, = ERP brand in lower case, spaces as -
export const logo = b => { const f = b.toLowerCase().replace(/ /g, '-'); return LOGOS.has(f) ? `img/b/${f}.webp` : '' };
export const STATUS = { // order status key: [id, en]
  wait: ['Menunggu pembayaran', 'Awaiting payment'], paid: ['Lunas', 'Paid'], invoiced: ['Invoice dibuat', 'Invoiced'],
  shipped: ['Dikirim', 'Shipped'], done: ['Selesai', 'Completed'], cancelled: ['Dibatalkan', 'Cancelled'],
};

// ---- catalogue. item: {c code, name, brand, type, title, oem, app, unit, cat, base Shopee price, price current, stock, shop, pid, ill, mk, pn photo number (0 = none), hide, img, hay}
export const D = { items: [], by: new Map(), asof: '2026-11-13', priceAsof: '2026-12-30' };
const small = new Set(['CV', 'IC', 'AC', 'A/C', 'CM', 'CO', 'BMC', 'TMC', 'CDI', 'ABS', 'V-BELT', 'JP', 'W/CYL', 'CVT', 'PTO', 'RH', 'LH', 'ASSY', 'O-RING']);
const title = s => s.replace(/(\w{3,})\s*\/\s*(\w{3,})/g, '$1 / $2').replace(/(\w)\(/g, '$1 (').split(' ').map(w => small.has(w) ? w : w.replace(/[A-Z][A-Z']*/g, (m, i) => m[0] + m.slice(1).toLowerCase())).join(' ');
export async function loadCatalog() {
  const r = await fetch('data/catalog.json'); if (!r.ok) throw new Error('catalog ' + r.status);
  D.items = (await r.json()).map(a => { const [c, name, brand, type, oem, app, unit, cat, base, stock, shop, pid, ill, mk, pn = 0] = a;
    return { c, name, brand, type, title: title(type), oem, app, unit, cat, base, price: base, stock, shop, pid, ill, mk, pn, hide: false, img: '', hay: `${c} ${name} ${oem} ${type} ${app} ${brand}`.toUpperCase() } });
  for (const i of D.items) D.by.set(i.c, i);
}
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
