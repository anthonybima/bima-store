// Seller dashboard ("Dasbor Penjual"). State lives in `S`; `paint()` redraws the open tab; every write goes through `write()`.
// Money and stock are never optimistic: local state changes only after a write has resolved.
import { esc, $, $$, t, num, rp, D, SHOPS, STATUS, CATS, catName, countModels, bucket, applyPrices, applyStock, photo, photoTag, logo, P, toast, lang, loadCatalog, loadItems, jumpBar } from './core.js';
import { BRANCHES, splitOrder } from './split.js';
import { syncView } from './syncview.js';
import { erpSend } from './erpsend.js';

const ORDER_ID = /^WEB-[0-9]{6}-[A-Z0-9]{4,8}$/;
const CODE = /BL\d{7}/i;
const PAGE = 50, STOCK_DOCS = 6, LIVE_DOCS = 4;
const BR = Object.keys(BRANCHES);
const DEL = { __delete__: true };
const SOLD = ['paid', 'invoiced', 'shipped', 'done'], ALLOCATED = ['invoiced', 'shipped', 'done'];
const TABS = [['home', 'Ringkasan', 'Overview'], ['orders', 'Pesanan', 'Orders'], ['customers', 'Pelanggan', 'Customers'], ['products', 'Produk & harga', 'Products & prices'], ['brands', 'Merek', 'Brands'], ['cars', 'Mobil', 'Cars'], ['stock', 'Stok cabang', 'Branch stock'], ['sync', 'Sinkronisasi', 'Sync'], ['settings', 'Pengaturan', 'Settings']];
const JUMP = { // sections of the long tabs
  home: [['.figures', 'Angka utama', 'Key figures'], ['.j-stock', 'Stok per cabang', 'Stock per branch'], ['.j-check', 'Perlu dicek', 'To check'], ['.j-last', 'Pesanan terbaru', 'Latest orders']],
  customers: [['[data-part=summary]', 'Ringkasan', 'Summary'], ['.orders', 'Daftar pelanggan', 'Customer list']],
  products: [['.filters', 'Filter', 'Filters'], ['.bulk', 'Ubah massal', 'Bulk change'], ['.products', 'Daftar barang', 'Item list'], ['[data-part=pager]', 'Halaman', 'Pages']],
  stock: [['.stockhead', 'Perbarui stok', 'Update stock'], ['.filters', 'Filter', 'Filters'], ['.stock', 'Daftar stok', 'Stock list'], ['[data-part=pager]', 'Halaman', 'Pages']],
  sync: [['.j-erp', 'ERP', 'ERP'], ['.j-shopee', 'Shopee', 'Shopee'], ['.j-held', 'Harga ditahan', 'Held prices'], ['.j-changes', 'Perubahan harga', 'Price changes']],
  settings: [['.j-split', 'Pembagian invoice', 'Invoice split'], ['.j-pay', 'Pembayaran', 'Payment'], ['.j-ship', 'Pengiriman', 'Shipping']],
};
const FLAGS = { cost: ['Harga Shopee di bawah modal', 'Shopee price below cost'], gap: ['Harga Shopee jauh dari harga online', 'Shopee price far from online price'], multi: ['Harga berbeda antar listing', 'Listings have different prices'], off: ['Produk Shopee sedang tidak ditampilkan', 'Shopee listing is currently not displayed'] };
const FLAG_SHORT = { cost: ['Di bawah modal', 'Below cost'], gap: ['Harga jauh', 'Price gap'], multi: ['Beda listing', 'Listings differ'], off: ['Tidak tampil', 'Not displayed'] };
const GENDERS = { m: ['Laki-laki', 'Male'], f: ['Perempuan', 'Female'] };
const TYPES = { personal: ['Perorangan', 'Personal'], workshop: ['Bengkel', 'Workshop'], shop: ['Toko', 'Shop'], company: ['Perusahaan', 'Company'] };
const AGES = [[0, 17, '<18'], [18, 24, '18-24'], [25, 34, '25-34'], [35, 44, '35-44'], [45, 54, '45-54'], [55, 200, '55+']];
const PROFILE_TEXT = { name: 120, phone: 40, email: 160, company: 160, npwp: 40, taxName: 160, taxAddress: 400, address: 500, district: 100, city: 100, province: 100, postal: 12 };
const STATES = [['', 'Semua', 'All'], ['noprice', 'Belum ada harga', 'No price yet'], ['changed', 'Harga diubah', 'Price changed'], ['hidden', 'Disembunyikan', 'Hidden'], ['nophoto', 'Belum ada foto', 'No photo'],
  ...Object.entries(FLAGS).map(([k, v]) => [k, ...v])];

// ---- small helpers
const tr2 = pair => t(pair[0], pair[1]);
const stName = k => tr2(STATUS[k]);
const bName = b => BRANCHES[b].short;
const str = (v, max = 500) => typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '';
const count = (v, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : 0 };
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
const day = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('en-CA') };
const when = iso => { const d = new Date(iso); return isNaN(d) ? '-' : d.toLocaleString(lang === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short' }) };
const unitOf = c => D.by.get(c)?.unit || '';
const nameOf = c => D.by.get(c)?.name || c;
const parsePrice = s => { const v = String(s).replace(/rp|\s/gi, ''); if (!/^(\d+|\d{1,3}([.,]\d{3})+)$/.test(v)) return null; const n = Number(v.replace(/[.,]/g, '')); return n <= 1e12 ? n : null };
const svg = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = { up: svg('M6 15l6-6 6 6'), down: svg('M6 9l6 6 6-6'), box: svg('M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8') };

const btn = (act, label, { cls = '', arg = '', off = false, id = '', aria = '' } = {}) =>
  `<button type="button" class="btn ${cls}" data-act="${act}" data-arg="${esc(arg)}"${id ? ` id="${id}"` : ''}${aria ? ` aria-label="${esc(aria)}"` : ''}${off ? ' disabled' : ''}>${label}</button>`;
const opts = (list, sel) => list.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(l)}</option>`).join('');
const field = (id, label, control, cls = '') => `<div class="field ${cls}"><label for="${id}">${label}</label>${control}</div>`;
const card = (title, body, cls = '') => `<div class="card ${cls}">${title ? `<h3>${title}</h3>` : ''}${body}</div>`;
const empty = text => `<p class="empty">${ICON.box}<span>${text}</span></p>`;
const badge = (text, cls = '') => `<span class="badge ${cls}">${text}</span>`;
const table = (cls, head, body = '') => `<table class="tbl ${cls}"><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
const td = (label, html, cls = '') => `<td data-label="${esc(label)}" class="${cls}">${html}</td>`;
// label/value bars, longest = 100 %
const bars = list => { const max = Math.max(1, ...list.map(x => x.value)); return `<ul class="bars">${list.map(x => `<li><span><b>${esc(x.label)}</b><span>${x.text ?? num(x.value)}</span></span><i><i style="width:${100 * x.value / max}%"></i></i></li>`).join('')}</ul>` };
// CSV: formulas typed by customers are neutralised; `text` columns keep leading zeros in spreadsheets (leading tab).
function toCSV(head, rows, text = []) {
  const cell = (v, n) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^\+?[\d\s().-]+$/.test(s)) s = "'" + s; if (s && text.includes(head[n])) s = '\t' + s; return /[",\t\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s };
  return '\uFEFF' + [head, ...rows].map(r => r.map((v, n) => cell(v, n)).join(',')).join('\r\n');
}
// two-pane list and detail, used by orders and customers
const master = (filters, above = '') => `${above}<div class="orders"><div class="card list"><div class="filters">${filters}</div><ul class="links" data-part="list"></ul></div><div class="detail" data-part="detail"></div></div>`;
const confirmRow = (msg, yes, no, yesLabel, { busy = false, danger = false } = {}) =>
  `<div class="confirm" role="group" aria-label="${t('Konfirmasi', 'Confirmation')}"><div>${msg}</div><div class="row">${btn(yes, busy ? t('Menyimpan...', 'Saving...') : yesLabel, { cls: danger ? 'danger' : 'primary', off: busy })}${btn(no, t('Batal', 'Cancel'), { off: busy })}</div></div>`;
const thumb = i => { const p = i && photo(i), src = i ? logo(i.brand) : '';
  if (p) return photoTag(p, 'thumb', ' width="48" height="48"');
  return src ? `<img class="thumb logo" src="${esc(src)}" alt="" loading="lazy" width="48" height="48">` : `<span class="thumb none">${ICON.box}</span>` };
const itemCell = (i, c = i?.c, extra = '') => `<div class="item">${thumb(i)}<div><code>${esc(c)}</code><b>${esc(i ? i.title : t('Barang tidak dikenal', 'Unknown item'))}</b>${i ? `<span>${esc(i.name)}</span><small>${esc(i.app)}</small>` : ''}${extra}</div></div>`;

// Redraw a block only when it changed, keeping focus and caret.
function setHTML(el, html) {
  if (!el || el._h === html) return;
  const f = el.contains(document.activeElement) ? document.activeElement : null, id = f?.id, sel = f && 'selectionStart' in f ? [f.selectionStart, f.selectionEnd] : null;
  el.innerHTML = html; el._h = html;
  const n = id && el.querySelector('#' + CSS.escape(id));
  if (n) { n.focus({ preventScroll: true }); if (sel && sel[0] != null) try { n.setSelectionRange(...sel) } catch { } }
}
// Keyed table rows: unchanged rows stay; the cell holding focus is never replaced.
function patchRows(body, keys, cells) {
  if (!body) return;
  const old = new Map([...body.children].map(r => [r.dataset.k, r]));
  keys.forEach((k, n) => {
    let row = old.get(k); const html = cells(k);
    if (!row) { row = document.createElement('tr'); row.dataset.k = k }
    old.delete(k);
    if (row._h !== html) {
      if (row.contains(document.activeElement)) { const tmp = document.createElement('tr'); tmp.innerHTML = html;
        [...row.children].forEach((c, x) => { if (!c.contains(document.activeElement) && tmp.children[x]) c.replaceWith(tmp.children[x].cloneNode(true)) }) }
      else row.innerHTML = html;
      row._h = html;
    }
    if (body.children[n] !== row) body.insertBefore(row, body.children[n] || null);
  });
  old.forEach(r => r.remove());
}

// ---- in-memory stand-in for the store (demo mode)
function memDb(demo) {
  const docs = new Map(), subs = new Set();
  const snap = p => ({ id: p.split('/')[1], exists: docs.has(p), data: () => structuredClone(docs.get(p)) });
  const colSnap = c => ({ docs: [...docs.keys()].filter(p => p.startsWith(c + '/')).map(snap) });
  const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) if (v?.__delete__) delete o[k]; else o[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(o[k], v) : v; return o };
  const put = (p, v) => { v === undefined ? docs.delete(p) : docs.set(p, v); subs.forEach(s => p.startsWith(s.c + '/') && s.cb(colSnap(s.c))) };
  if (demo.stock) docs.set('private/stock0', { v: JSON.stringify(demo.stock), asof: demo.asof || D.asof });
  for (const [u, list] of Map.groupBy(demo.orders || [], o => o.uid || 'demo')) docs.set('orders/' + u, { o: Object.fromEntries(list.map(o => [o.id, o])) });
  for (const c of demo.customers || []) docs.set('customers/' + c.id, c);
  return {
    doc: p => ({ get: async () => snap(p), set: async (v, o) => put(p, o?.merge ? merge(docs.get(p), v) : structuredClone(v)), update: async v => put(p, merge(docs.get(p), v)), delete: async () => put(p) }),
    collection: c => ({ get: async () => colSnap(c), onSnapshot: cb => { const s = { c, cb }; subs.add(s); queueMicrotask(() => cb(colSnap(c))); return () => subs.delete(s) } }),
  };
}

// ---- untrusted order documents -> clean orders
function readOrders(docs) {
  const out = new Map();
  for (const d of docs) for (const [id, o] of Object.entries(d.data()?.o || {})) {
    if (!ORDER_ID.test(id) || !o || typeof o !== 'object' || !Array.isArray(o.items)) continue;
    const items = o.items.slice(0, 500).filter(x => x && typeof x === 'object').map(x => ({ c: str(x.c, 40), q: count(x.q, 1e6), p: count(x.p, 1e12) })).filter(x => x.c && x.q);
    if (!items.length) continue;
    const order = { id, uid: d.id, items, at: day(o.at) ? new Date(o.at).toISOString() : '', delivery: o.delivery === 'pickup' ? 'pickup' : 'ship', total: sum(items, x => x.q * x.p), dup: out.has(id) };
    for (const k of ['name', 'phone', 'address', 'city', 'note']) order[k] = str(o[k]);
    if (o.tax?.npwp) order.tax = { npwp: str(o.tax.npwp, 20), name: str(o.tax.name, 160), address: str(o.tax.address, 400) };
    out.set(id, order);
  }
  return out;
}

// ---- untrusted customer profiles
const validDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const ageOf = birth => { if (!birth) return null; const now = day(new Date()), a = now.slice(0, 4) - birth.slice(0, 4) - (now.slice(5) < birth.slice(5) ? 1 : 0); return a >= 0 && a <= 120 ? a : null };
function readCustomers(docs) {
  return new Map(docs.map(d => {
    const x = d.data() || {}, c = { id: d.id, profile: true };
    for (const [k, max] of Object.entries(PROFILE_TEXT)) c[k] = str(x[k], max).trim();
    c.gender = Object.hasOwn(GENDERS, x.gender) ? x.gender : '';
    c.type = Object.hasOwn(TYPES, x.type) ? x.type : '';
    c.birth = validDate(x.birth) && ageOf(x.birth) !== null ? x.birth : '';
    c.maps = str(x.maps, 500).startsWith('https://') ? str(x.maps, 500) : '';
    c.promo = x.promo === true;
    for (const k of ['consentAt', 'at']) c[k] = typeof x[k] === 'string' && day(x[k]) ? new Date(x[k]).toISOString() : '';
    return [d.id, c];
  }));
}

// ---- stock report (.tsv/.csv/.txt)
function parseDelimited(text) {
  text = text.replace(/^\uFEFF/, '');
  const head = text.slice(0, (text + '\n').indexOf('\n'));
  const sep = ['\t', ';', ','].reduce((a, b) => head.split(b).length > head.split(a).length ? b : a);
  const rows = []; let row = [], cell = '', quoted = false;
  for (let n = 0; n < text.length; n++) {
    const ch = text[n];
    if (quoted) { if (ch !== '"') cell += ch; else if (text[n + 1] === '"') { cell += '"'; n++ } else quoted = false }
    else if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter(r => r.some(c => c.trim()));
}
const qtyOf = s => { let v = s.trim(); if (v.includes(',')) v = v.lastIndexOf(',') > v.lastIndexOf('.') && !/^-?\d{1,3}(,\d{3})+$/.test(v) ? v.replace(/\./g, '').replace(',', '.') : v.replace(/,/g, ''); return Number(v) };
function readStockReport(text) {
  const [head, ...rows] = parseDelimited(text);
  const col = name => (head || []).findIndex(h => h.trim().toLowerCase() === name);
  const [iB, iC, iW, iS] = ['cabang', 'kode barang', 'gudang', 'stok'].map(col);
  if ([iB, iC, iW, iS].includes(-1)) throw new Error(t('Kolom wajib: Cabang, Kode Barang, Gudang, Stok', 'Required columns: Cabang, Kode Barang, Gudang, Stok'));
  const raw = new Map(), unknown = new Set(); let bad = 0;
  for (const r of rows) {
    const b = (r[iB] || '').trim().toUpperCase(), c = (r[iC] || '').trim().toUpperCase(), g = (r[iW] || '').trim() || '-', q = qtyOf(r[iS] || '');
    if (!BR.includes(b) || !c || !Number.isFinite(q)) { bad++; continue }
    if (!D.by.has(c)) { unknown.add(c); continue }
    const key = `${c}\n${b}\n${g}`; raw.set(key, (raw.get(key) || 0) + q);
  }
  const w = new Map();
  for (const [key, q] of raw) { const [c, b, g] = key.split('\n'); if (!w.has(c)) w.set(c, {}); const n = Math.max(0, Math.round(q)); if (n) ((w.get(c)[b] ||= {}))[g] = n }
  return { rows: rows.length, w, unknown: unknown.size, bad };
}

export async function mountSeller(root, { db, uid, demo, payment, erp }) {
  root.classList.add('seller');
  root.innerHTML = `<p class="card">${t('Memuat...', 'Loading...')}</p>`;
  try { if (!D.items.length) await loadCatalog() } catch (e) { root.innerHTML = `<p class="card bad">${esc(e.message)}</p>` }
  if (!db && demo) db = memDb(demo);
  if (!db || !D.items.length) {
    if (D.items.length) root.innerHTML = `<p class="card">${t('Penyimpanan tidak tersedia di tampilan ini.', 'Storage is not available in this view.')}</p>`;
    return { destroy() { root.innerHTML = ''; root.classList.remove('seller') } };
  }

  const S = {
    tab: 'home', ready: {}, errors: [], stock: Object.create(null), chunkOf: new Map(), stockAsof: '', settings: { prio: [...BR], mode: 'priority' },
    over: Object.create(null), orders: new Map(), customers: new Map(), ostate: new Map(), inv: new Map(), assets: null, downloads: null,
    b: { q: '' }, v: { q: '' },
    c: { q: '', type: '', gender: '', province: '', sort: 'new', sel: '' },
    o: { status: '', q: '', sel: '', prio: null, mode: '', ask: '', resi: '', ship: null, busy: '', manual: '' },
    f: { q: '', cat: '', brand: '', model: '', state: '', page: 0, list: [] }, k: { q: '', cat: '', brand: '', model: '', page: 0, list: [], open: new Set() },
    picked: new Set(), scope: 'picked', pending: null, bulkBusy: '', saving: new Set(), imp: null, draft: null, setBusy: false,
  };
  const abort = new AbortController(), unsubs = [], queues = new Map(), parsed = new Map();
  let paintTimer = 0, searchTimer = 0, dead = false;
  const soon = () => { if (!dead && !paintTimer) paintTimer = setTimeout(() => { paintTimer = 0; paint() }, 30) };

  // ---- writes: one at a time per doc, every failure shown
  const fail = e => { const m = e?.message || e?.code || String(e); toast(t('Gagal menyimpan: ', 'Could not save: ') + m); const d = $('.dlg-status', root); if (d) d.textContent = m; return false };
  function write(path, data, options) {
    const next = (queues.get(path) || Promise.resolve()).then(() => db.doc(path).set(data, options)).then(() => true, fail);
    queues.set(path, next); return next;
  }
  // changes {code:{p|hide|img}}; grouped into one merge write per price bucket.
  async function writePrices(changes, progress) {
    const groups = new Map();
    for (const [c, o] of Object.entries(changes)) { const b = bucket(c); if (!groups.has(b)) groups.set(b, {}); groups.get(b)[c] = o }
    const done = {}; let n = 0, ok = true;
    for (const [b, group] of groups) {
      progress?.(++n, groups.size);
      if (!await write('prices/' + b, group, { merge: true })) { ok = false; break }
      for (const [c, o] of Object.entries(group)) {
        const next = { ...S.over[c] };
        for (const [k, v] of Object.entries(o)) if (v?.__delete__) delete next[k]; else next[k] = v;
        S.over[c] = done[c] = next;
      }
    }
    applyPrices(done); dispatchEvent(new Event('prices')); soon();
    return ok;
  }

  // ---- subscriptions
  function watch(name, cb) {
    unsubs.push(db.collection(name).onSnapshot(snap => { cb(snap.docs.filter(d => d.exists !== false)); S.ready[name] = true; soon() },
      e => { S.errors.push(`${name}: ${e?.message || e}`); toast(t('Gagal memuat data: ', 'Could not load data: ') + (e?.message || e)); soon() }));
  }
  function readPrivate(docs) {
    const stock = Object.create(null), chunkOf = new Map(), inv = new Map(); let asof = '', hasStock = false, stockLive = false, settings = { prio: [...BR], mode: 'priority' };
    for (const d of docs) {
      const x = d.data() || {}, m = /^stock([0-5])$/.exec(d.id);
      if (m) {
        let hit = parsed.get(d.id);
        if (!hit || hit.v !== x.v) { try { hit = { v: x.v, map: JSON.parse(x.v) }; parsed.set(d.id, hit) } catch { S.errors.push(`private/${d.id}: ${t('data rusak', 'unreadable data')}`); continue } }
        for (const [c, v] of Object.entries(hit.map)) { stock[c] = v; chunkOf.set(c, +m[1]) }
        hasStock = true; stockLive ||= x.live === true; if (x.asof > asof) asof = x.asof;
      } else if (d.id === 'settings') settings = cleanSettings(x);
      else if (d.id.startsWith('inv_') && Array.isArray(x.invoices)) inv.set(d.id.slice(4), x);
    }
    const first = !S.ready.private;
    Object.assign(S, { stock, chunkOf, stockAsof: asof, stockLive, settings, inv });
    if (hasStock) applyStock(totals(stock), asof);
    if (first) { refilter(S.f); refilter(S.k) }
  }
  const cleanSettings = x => { const p = Array.isArray(x.prio) ? [...new Set(x.prio.filter(b => BR.includes(b)))] : []; return { prio: [...p, ...BR.filter(b => !p.includes(b))], mode: x.mode === 'whole' ? 'whole' : 'priority' } };
  const branchQty = (c, b) => sum(Object.values(S.stock[c]?.w?.[b] || {}), Number);
  const totals = stock => { const m = {}; for (const c in stock) { let n = 0; for (const wh of Object.values(stock[c].w || {})) for (const q of Object.values(wh)) n += +q || 0; if (n > 0) m[c] = n } return m };
  const statusOf = id => { const s = S.ostate.get(id)?.status; return s && Object.hasOwn(STATUS, s) ? s : 'wait' };
  const orderList = () => [...S.orders.values()].sort((a, b) => b.at.localeCompare(a.at));
  const statusBadge = id => badge(stName(statusOf(id)), 's-' + statusOf(id));
  // null until the seller has entered it; pick-up orders have none
  const shipOf = o => o.delivery === 'pickup' ? 0 : Number.isSafeInteger(S.ostate.get(o.id)?.ship) && S.ostate.get(o.id).ship >= 0 ? S.ostate.get(o.id).ship : null;
  const paidOf = o => SOLD.includes(statusOf(o.id)) ? Number(S.ostate.get(o.id)?.paid ?? o.total) || 0 : 0;
  const orderRow = (o, prefix, title = o.name || '-', current) => `<li><button type="button" data-act="open" data-arg="${o.id}" id="${prefix}-${o.id}"${current === undefined ? '' : ` aria-current="${current}"`}><span><b>${esc(title)}</b><small>${title === o.id ? '' : o.id + ' · '}${when(o.at)}</small></span><span class="end"><b>${rp(o.total)}</b>${statusBadge(o.id)}</span></button></li>`;

  // ---- item filtering
  const flagged = (i, f) => !!S.stock[i.c]?.f?.includes(f);
  const stateTest = { noprice: i => !(i.price > 0), changed: i => typeof S.over[i.c]?.p === 'number', hidden: i => i.hide, nophoto: i => !photo(i)?.own, cost: i => flagged(i, 'cost'), gap: i => flagged(i, 'gap'), multi: i => flagged(i, 'multi'), off: i => flagged(i, 'off') };
  function refilter(f) {
    const words = f.q.toUpperCase().split(/\s+/).filter(Boolean), test = stateTest[f.state];
    f.list = D.items.filter(i => (!f.cat || i.cat === f.cat) && (!f.brand || i.brand === f.brand) && (!f.model || i.fits.some(x => D.models[x[0]].key === f.model)) && (!test || test(i)) && words.every(w => i.hay.includes(w)));
    f.page = Math.min(f.page, Math.max(0, Math.ceil(f.list.length / PAGE) - 1));
  }
  const pageKeys = f => f.list.slice(f.page * PAGE, (f.page + 1) * PAGE).map(i => i.c);
  const pager = (f, name) => { const pages = Math.max(1, Math.ceil(f.list.length / PAGE));
    return `<div class="pager"><span>${num(f.list.length)} ${t('barang', 'items')}</span><div class="row">${btn('page', t('Sebelumnya', 'Previous'), { arg: name + ':-1', off: !f.page, id: name + '-prev' })}<span>${f.page + 1} / ${pages}</span>${btn('page', t('Berikutnya', 'Next'), { arg: name + ':1', off: f.page >= pages - 1, id: name + '-next' })}</div></div>` };
  const brands = [...new Set(D.items.map(i => i.brand))].filter(Boolean).sort();
  const carModels = countModels(D.items).map((n, k) => ({ ...D.models[k], n })).filter(m => m.n).sort((a, b) => a.key.localeCompare(b.key));
  const modelOpts = v => `<option value="">${t('Semua mobil', 'All cars')}</option>` + [...new Set(carModels.map(m => m.make))].map(k => `<optgroup label="${esc(k)}">${carModels.filter(m => m.make === k).map(m => `<option value="${esc(m.key)}"${m.key === v ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</optgroup>`).join('');
  const filterBar = (name, withState) => `<div class="filters">
    ${field(name + '-q', t('Cari barang', 'Search items'), `<input id="${name}-q" type="search" data-filter="${name}:q" value="${esc(S[name].q)}" placeholder="${t('Kode, nama, OEM, mobil', 'Code, name, OEM, car')}" autocomplete="off">`, 'grow')}
    ${field(name + '-cat', t('Kategori', 'Category'), `<select id="${name}-cat" data-filter="${name}:cat">${opts([['', t('Semua kategori', 'All categories')], ...CATS.map(c => [c[0], catName(c[0])])], S[name].cat)}</select>`)}
    ${field(name + '-brand', t('Merek', 'Brand'), `<select id="${name}-brand" data-filter="${name}:brand">${opts([['', t('Semua merek', 'All brands')], ...brands.map(b => [b, b])], S[name].brand)}</select>`)}
    ${field(name + '-model', t('Mobil', 'Car'), `<select id="${name}-model" data-filter="${name}:model">${modelOpts(S[name].model)}</select>`)}
    ${withState ? field(name + '-state', t('Keadaan', 'State'), `<select id="${name}-state" data-filter="${name}:state">${opts(STATES.map(s => [s[0], t(s[1], s[2])]), S[name].state)}</select>`) : ''}</div>`;

  // ---- priority control (settings and per order)
  const prioHTML = (scope, prio, mode, locked) => `<div class="prio"><span class="label">${t('Urutan prioritas cabang', 'Branch priority')}</span><ol class="chips">${prio.map((b, n) => `<li><span><i>${n + 1}</i>${bName(b)}</span>
    ${btn('move', ICON.up, { cls: 'icon', arg: `${scope}:${b}:-1`, off: locked || !n, id: `${scope}-up-${b}`, aria: t('Naikkan ', 'Move up ') + bName(b) })}
    ${btn('move', ICON.down, { cls: 'icon', arg: `${scope}:${b}:1`, off: locked || n === prio.length - 1, id: `${scope}-dn-${b}`, aria: t('Turunkan ', 'Move down ') + bName(b) })}</li>`).join('')}</ol>
    <fieldset class="modes"><legend>${t('Cara membagi', 'How to split')}</legend>${[['priority', t('Habiskan cabang pertama dulu', 'Use up the first branch first')], ['whole', t('Satu cabang per baris bila bisa', 'One branch per line when possible')]]
      .map(([v, l]) => `<label for="${scope}-${v}"><input type="radio" name="${scope}-mode" id="${scope}-${v}" data-mode="${scope}" value="${v}"${mode === v ? ' checked' : ''}${locked ? ' disabled' : ''}>${l}</label>`).join('')}</fieldset></div>`;

  // ==== overview
  function paintHome(el) {
    const list = orderList(), month = day(new Date()).slice(0, 7);
    const sales = sum(list.filter(o => SOLD.includes(statusOf(o.id)) && day(S.ostate.get(o.id)?.paidAt || o.at).startsWith(month)), paidOf);
    const figures = [[t('Menunggu pembayaran', 'Awaiting payment'), num(list.filter(o => statusOf(o.id) === 'wait').length), 'orders:wait'],
      [t('Lunas, belum di-invoice', 'Paid, not yet invoiced'), num(list.filter(o => statusOf(o.id) === 'paid').length), 'orders:paid'],
      [t('Penjualan bulan ini', 'Sales this month'), rp(sales), 'orders:sales'],
      [t('Barang perlu harga', 'Items needing a price'), num(D.items.filter(i => !i.hide && !(i.price > 0)).length), 'products:noprice']];
    const per = BR.map(b => { let units = 0, items = 0; for (const c in S.stock) { const n = branchQty(c, b); if (n > 0) { units += n; items++ } } return { b, units, items } });
    const flags = Object.keys(FLAGS).map(f => [f, D.items.filter(i => flagged(i, f)).length]).filter(x => x[1]);
    setHTML(el, `<div class="figures">${figures.map(([l, v, go], n) => `<button type="button" class="card figure" id="fig${n}" data-act="go" data-arg="${go}"><span>${l}</span><b>${v}</b></button>`).join('')}</div>
      <div class="two">${card(t('Stok per cabang', 'Stock per branch'), S.stockAsof ? `${bars(per.map(x => ({ label: bName(x.b), value: x.units, text: `${num(x.units)} ${t('unit', 'units')}, ${num(x.items)} ${t('barang', 'items')}` })))}<p class="muted">${t('Per tanggal', 'As of')} ${esc(S.stockAsof)}</p>` : empty(t('Belum ada data stok. Unggah laporan stok di tab Stok cabang.', 'No stock data yet. Upload a stock report in the Branch stock tab.')), 'j-stock')}
      ${card(t('Perlu dicek', 'To check'), flags.length ? `<ul class="links">${flags.map(([f, n]) => `<li><button type="button" data-act="go" data-arg="products:${f}" id="flag-${f}"><span>${tr2(FLAGS[f])}</span>${badge(num(n), 'yellow')}</button></li>`).join('')}</ul>` : empty(t('Tidak ada harga yang perlu dicek.', 'No prices need checking.')), 'j-check')}</div>
      ${card(t('Pesanan terbaru', 'Latest orders'), list.length ? `<ul class="links">${list.slice(0, 5).map(o => orderRow(o, 'last')).join('')}</ul>` : empty(t('Belum ada pesanan. Pesanan dari toko akan muncul di sini.', 'No orders yet. Orders from the shop appear here.')), 'j-last')}`);
  }

  // ==== brands and cars: one row each, press to see its products
  function groups(kind) {
    const g = new Map(), add = (key, i) => { const x = g.get(key) || g.set(key, { items: 0, stock: 0, price: 0, photo: 0 }).get(key); x.items++; x.stock += i.stock; x.price += !(i.price > 0); x.photo += !photo(i)?.own };
    for (const i of D.items) if (kind === 'brand') add(i.brand || '-', i); else for (const m of new Set(i.fits.map(f => D.models[f[0]].key))) add(m, i);
    return [...g].map(([key, x]) => ({ key, ...x })).sort((a, b) => b.items - a.items);
  }
  const shellGroups = kind => el => { const n = kind === 'brand' ? 'b' : 'v';
    el.innerHTML = `<section class="card"><div class="filters">${field(n + '-q', kind === 'brand' ? t('Cari merek', 'Search brands') : t('Cari mobil', 'Search cars'), `<input id="${n}-q" type="search" data-filter="${n}:q" value="${esc(S[n].q)}" autocomplete="off">`, 'grow')}</div><div data-part="rows"></div></section>` };
  const paintGroups = kind => el => { const q = S[kind === 'brand' ? 'b' : 'v'].q.toUpperCase(), all = groups(kind), list = all.filter(x => x.key.replace('|', ' ').toUpperCase().includes(q));
    const name = k => kind === 'brand' ? `${logo(k) ? `<img src="${logo(k)}" alt="" loading="lazy">` : '<i></i>'}<b>${esc(k)}</b>` : `<b>${esc(k.replace('|', ' '))}</b>`;
    setHTML($('[data-part=rows]', el), `<p class="muted">${num(list.length)} ${kind === 'brand' ? t('merek', 'brands') : t('model mobil', 'car models')}</p><div class="scroll"><table class="tbl groups"><thead><tr><th>${kind === 'brand' ? t('Merek', 'Brand') : t('Mobil', 'Car')}</th><th class="n">${t('Barang', 'Items')}</th><th class="n">${t('Stok', 'Stock')}</th><th class="n">${t('Tanpa harga', 'No price')}</th><th class="n">${t('Tanpa foto asli', 'No real photo')}</th></tr></thead><tbody>${list.map(x => `<tr><td><button type="button" data-act="group" data-arg="${kind}:${esc(x.key)}">${name(x.key)}</button></td><td class="n">${num(x.items)}</td><td class="n">${num(x.stock)}</td><td class="n">${num(x.price)}</td><td class="n">${num(x.photo)}</td></tr>`).join('')}</tbody></table></div>`) };

  // ==== orders
  function shellOrders(el) {
    el.innerHTML = master(`${field('o-q', t('Cari pesanan', 'Search orders'), `<input id="o-q" type="search" data-filter="o:q" value="${esc(S.o.q)}" placeholder="${t('Nomor, nama, telepon, kota', 'Number, name, phone, city')}">`, 'grow')}
      ${field('o-status', t('Status', 'Status'), `<select id="o-status" data-filter="o:status">${opts([['', t('Semua status', 'All statuses')], ['sales', t('Penjualan (lunas ke atas)', 'Sales (paid and later)')], ...Object.keys(STATUS).map(k => [k, stName(k)])], S.o.status)}</select>`, 'grow')}`);
  }
  function paintOrders(el) {
    const words = S.o.q.toLowerCase().split(/\s+/).filter(Boolean), all = orderList();
    const list = all.filter(o => (!S.o.status || (S.o.status === 'sales' ? SOLD.includes(statusOf(o.id)) : statusOf(o.id) === S.o.status)) && words.every(w => `${o.id} ${o.name} ${o.phone} ${o.city}`.toLowerCase().includes(w)));
    setHTML($('[data-part=list]', el), list.map(o => orderRow(o, 'ord', o.name || '-', o.id === S.o.sel)).join('')
      || `<li>${empty(all.length ? t('Tidak ada pesanan yang cocok.', 'No matching orders.') : t('Belum ada pesanan.', 'No orders yet.'))}</li>`);
    const o = S.orders.get(S.o.sel);
    $('.orders', el).classList.toggle('open', !!o);
    setHTML($('[data-part=detail]', el), o ? detailHTML(o) : card('', empty(t('Pilih pesanan untuk melihat rincian.', 'Select an order to see its details.'))));
  }
  // stock left after what other active invoices already took
  function freeStock(order) {
    const free = Object.create(null);
    for (const { c } of order.items) if (S.stock[c]) free[c] = structuredClone(S.stock[c]);
    for (const [id, saved] of S.inv) {
      if (id === order.id || !ALLOCATED.includes(statusOf(id))) continue;
      // synced stock counts an invoice once the ERP has it; an uploaded report counts all up to its date
      if (S.stockLive ? S.ostate.get(id)?.erp === true : day(saved.at) <= S.stockAsof) continue;
      for (const v of saved.invoices) for (const l of v.lines) for (const [g, n] of l.wh || []) { const w = free[l.c]?.w?.[v.branch]; if (w && g in w) w[g] = Math.max(0, w[g] - n) }
    }
    return free;
  }
  // a faktur pajak can only come from a PPN company, so those branches go first unless the seller chose an order
  const prioOf = o => S.o.prio || (o.tax ? S.settings.prio.toSorted((a, b) => BRANCHES[b].ppn - BRANCHES[a].ppn) : S.settings.prio);
  const fakturAlert = (o, invoices) => { const bad = o.tax ? invoices.filter(v => !BRANCHES[v.branch].ppn).map(v => bName(v.branch)).join(', ') : '';
    return bad ? `<p class="alert">${t(`Bagian dari ${bad} tidak bisa dibuatkan faktur pajak (bukan PKP)`, `The part from ${bad} cannot get a faktur pajak (not a PPN company)`)}</p>` : '' };
  const plan = o => { const prio = prioOf(o), mode = S.o.mode || S.settings.mode; return { prio, mode, ...splitOrder(o.items, freeStock(o), prio, mode) } };
  const invoiceCard = v => { const b = BRANCHES[v.branch];
    return `<article class="invoice"><header><b>${esc(b.name)}</b>${badge(bName(v.branch))}</header><ul>${v.lines.map(l => `<li><div><b>${esc(nameOf(l.c))}</b><small>${esc(l.c)} · ${num(l.q)} ${esc(unitOf(l.c))} × ${rp(l.p)}</small><small class="pick">${l.wh.map(([g, n]) => `<span>${esc(g)} ×${num(n)}</span>`).join('')}</small></div><b>${rp(l.q * l.p)}</b></li>`).join('')}</ul>
      <dl>${b.ppn ? `<dt>DPP</dt><dd>${rp(v.dpp)}</dd><dt>PPN 11%</dt><dd>${rp(v.ppn)}</dd>` : ''}<dt><b>Total</b>${b.ppn ? ` <small>${t('termasuk PPN 11%', 'includes 11% PPN')}</small>` : ''}</dt><dd><b>${rp(v.total)}</b></dd></dl></article>` };

  function payAlerts(rec, ship) {
    return [rec.test && t('Pembayaran uji (sandbox). Jangan kirim barang.', 'Test payment (sandbox). Do not send the goods.'),
      rec.extraPaid && `${t('Ada pembayaran tambahan, kembalikan dananya', 'There is an extra payment, refund it')}: ${rp(rec.extraPaid.amount)} (${esc(rec.extraPaid.id)}).`,
      rec.refund && `${t('Midtrans melaporkan pengembalian dana', 'Midtrans reports a refund')}: ${esc(rec.refund)}.`,
      typeof rec.shipPaid === 'number' && rec.shipPaid !== (ship ?? 0) && `${t('Ongkir yang dibayar berbeda dari ongkir sekarang. Dibayar', 'The shipping paid differs from the current cost. Paid')} ${rp(rec.shipPaid)}.`,
    ].filter(Boolean).map(text => `<p class="alert">${text}</p>`).join('');
  }
  function detailHTML(o) {
    const st = statusOf(o.id), rec = S.ostate.get(o.id) || {}, saved = S.inv.get(o.id), busy = !!S.o.busy, ready = S.ready.private && S.ready.ostate;
    const ship = shipOf(o), due = o.total + (ship || 0);
    const lines = o.items.map(x => {
      const i = D.by.get(x.c), marks = !i ? [t('Barang tidak dikenal', 'Unknown item')] : [i.hide && t('Disembunyikan', 'Hidden'), x.p !== i.price && t('Harga berbeda', 'Price differs')].filter(Boolean);
      return `<tr class="${marks.length ? 'mark' : ''}">${td(t('Barang', 'Item'), itemCell(i, x.c, marks.map(m => badge(m, 'yellow')).join('')), 'wide')}${td(t('Jumlah', 'Qty'), `${num(x.q)} ${esc(i?.unit || '')}`)}${td(t('Harga pesanan', 'Order price'), rp(x.p))}${td(t('Harga toko kini', 'Shop price now'), i ? rp(i.price) : '-')}${td(t('Subtotal', 'Subtotal'), rp(x.q * x.p))}</tr>` }).join('');
    const changed = SOLD.includes(st) && typeof rec.paid === 'number' && rec.paid !== o.total;
    const head = card('', `<div class="dhead">${btn('close', t('Kembali', 'Back'), { cls: 'back', id: 'o-back' })}<div><h3>${o.id}</h3><small>${when(o.at)}</small></div>${statusBadge(o.id)}</div>
      ${o.dup ? `<p class="alert">${t('Nomor pesanan ini dipakai lebih dari satu kali. Hubungi pelanggan sebelum memproses.', 'This order number is used more than once. Contact the customer before processing.')}</p>` : ''}
      <dl class="who"><dt>${t('Pelanggan', 'Customer')}</dt><dd><button type="button" class="linklike" data-act="customer" data-arg="${esc(o.uid)}" id="o-customer">${esc(o.name || '-')}</button></dd><dt>${t('Telepon', 'Phone')}</dt><dd>${esc(o.phone || '-')}</dd><dt>${t('Alamat', 'Address')}</dt><dd>${esc([o.address, o.city].filter(Boolean).join(', ') || '-')}</dd>
      <dt>${t('Pengiriman', 'Delivery')}</dt><dd>${o.delivery === 'pickup' ? t('Ambil sendiri', 'Pick up') : t('Dikirim', 'Shipped')}</dd>${o.note ? `<dt>${t('Catatan', 'Note')}</dt><dd>${esc(o.note)}</dd>` : ''}<dt>Faktur pajak</dt><dd>${o.tax ? `${t('Ya', 'Yes')} · NPWP ${esc(o.tax.npwp)} · ${esc(o.tax.name)} · ${esc(o.tax.address)}` : t('Tidak, atas nama CASH', 'No, made out to CASH')}</dd>${rec.resi ? `<dt>${t('Nomor resi', 'Tracking number')}</dt><dd>${esc(rec.resi)}</dd>` : ''}${rec.via === 'midtrans' ? `<dt>${t('Dibayar lewat', 'Paid through')}</dt><dd>Midtrans ${esc(rec.payType || '')} · ${when(rec.paidAt)}</dd>` : ''}</dl>
      ${table('', [t('Barang', 'Item'), t('Jumlah', 'Qty'), t('Harga pesanan', 'Order price'), t('Harga toko kini', 'Shop price now'), 'Subtotal'], lines)}
      <p class="total"><span>${t('Total pesanan', 'Order total')}</span><b>${rp(o.total)}</b></p>
      ${o.delivery === 'ship' && ship !== null ? `<p class="total"><span>${t('Ongkos kirim', 'Shipping')}</span><b>${rp(ship)}</b></p><p class="total"><span>${t('Total dengan ongkir', 'Total with shipping')}</span><b>${rp(due)}</b></p>` : ''}
      ${payAlerts(rec, ship)}
      ${changed ? `<p class="alert">${t('Pesanan berubah setelah dibayar. Dibayar', 'The order changed after payment. Paid')} ${rp(rec.paid)}.</p>` : ''}`);

    const shipForm = st === 'wait' && o.delivery === 'ship' ? card(t('Ongkos kirim', 'Shipping'), `<div class="row end-row">${field('o-shipfee', t('Ongkos kirim (Rp)', 'Shipping cost (Rp)'), `<input id="o-shipfee" data-shipfee inputmode="numeric" maxlength="15" value="${esc(S.o.ship ?? (ship === null ? '' : num(ship)))}">`, 'grow')}${btn('saveship', S.o.busy === 'saveship' ? t('Menyimpan...', 'Saving...') : t('Simpan', 'Save'), { off: busy || !ready, id: 'o-shipsave' })}</div>`) : '';

    let action = '';
    if (st === 'wait' || (st === 'paid' && changed)) action = card(t('Pembayaran', 'Payment'), S.o.ask === 'paid'
      ? confirmRow(`${t('Sudah menerima pembayaran sebesar', 'Have you received payment of')} <b>${rp(due)}</b>?`, 'paid', 'unask', t('Ya, sudah lunas', 'Yes, it is paid'), { busy })
      : `<p class="muted">${t('Toko ini prabayar. Invoice baru bisa dibuat setelah pembayaran diterima.', 'This shop is prepaid. Invoices can be created only after payment is received.')}</p>${btn('ask', t('Tandai lunas', 'Mark as paid'), { cls: 'primary', arg: 'paid', off: busy || !ready, id: 'o-paid' })}`);

    let invoicing = '';
    if (st === 'wait' || st === 'paid') {
      const p = plan(o), short = p.short.length;
      invoicing = card(t('Pembagian invoice', 'Invoice split'), `${prioHTML('order', p.prio, p.mode, busy)}
        ${short ? `<div class="alert" role="alert"><b>${t('Stok tidak cukup, invoice belum bisa dibuat.', 'Not enough stock, invoices cannot be created yet.')}</b><ul>${p.short.map(s => `<li>${esc(s.c)} ${esc(nameOf(s.c))}: ${t('kurang', 'short by')} ${num(s.q)} ${esc(unitOf(s.c))}</li>`).join('')}</ul></div>` : ''}
        ${fakturAlert(o, p.invoices)}<div class="invoices">${p.invoices.map(invoiceCard).join('')}</div>
        ${st === 'paid' ? btn('invoice', S.o.busy === 'invoice' ? t('Menyimpan...', 'Saving...') : t('Buat invoice', 'Create invoices'), { cls: 'primary', off: busy || !!short || changed || o.dup || rec.test || !ready, id: 'o-invoice' }) : `<p class="muted">${t('Pratinjau. Tandai lunas untuk membuat invoice.', 'Preview. Mark as paid to create invoices.')}</p>`}`);
    } else if (saved) {
      const qty = sum(saved.invoices, v => sum(v.lines, l => l.q)), value = sum(saved.invoices, v => v.total);
      invoicing = card(t('Invoice', 'Invoices'), `${qty !== sum(o.items, x => x.q) || value !== o.total ? `<p class="alert">${t('Pesanan pelanggan sekarang berbeda dari invoice yang tersimpan.', 'The customer order now differs from the saved invoices.')}</p>` : ''}
        ${fakturAlert(o, saved.invoices)}<div class="invoices">${saved.invoices.map(invoiceCard).join('')}</div>${st === 'cancelled' ? '' : `<div class="row">${btn('erp', t('Salin untuk ERP', 'Copy for ERP'), { cls: 'primary', id: 'o-erp' })}${S.downloads ? btn('csv', t('Unduh CSV', 'Download CSV'), { id: 'o-csv' }) : ''}${btn('picklist', t('Salin daftar ambil', 'Copy pick list'), { id: 'o-pick' })}</div>
        ${S.o.manual ? field('o-manual', t('Salin manual dari kotak ini', 'Copy manually from this box'), `<textarea id="o-manual" readonly rows="8">${esc(S.o.manual)}</textarea>`) : ''}
        <p class="muted">${S.stockLive ? t('Impor hasil ekspor ini ke ERP. Sampai ada di ERP, barangnya tetap dikurangi dari stok toko.', 'Import this export into the ERP. Until the ERP has it, these items stay deducted from the shop stock.') : t('ERP belum terhubung langsung: hasil ekspor inilah yang diimpor.', 'The ERP is not connected live yet: this export is what gets imported.')}</p>
        ${!S.stockLive || !ALLOCATED.includes(st) ? '' : rec.erp ? badge(t('Sudah masuk ERP', 'In the ERP'), 's-paid') : btn('inerp', t('Sudah masuk ERP', 'It is in the ERP'), { off: busy || !ready, id: 'o-inerp' })}`}`);
    }

    let next = '';
    if (st === 'invoiced') next = `<div class="row end-row">${field('o-resi', t('Nomor resi (boleh kosong)', 'Tracking number (optional)'), `<input id="o-resi" data-resi maxlength="60" value="${esc(S.o.resi)}">`, 'grow')}${btn('ship', S.o.busy === 'ship' ? t('Menyimpan...', 'Saving...') : t('Tandai dikirim', 'Mark as shipped'), { cls: 'primary', off: busy, id: 'o-ship' })}</div>`;
    if (st === 'shipped') next = btn('done', S.o.busy === 'done' ? t('Menyimpan...', 'Saving...') : t('Tandai selesai', 'Mark as completed'), { cls: 'primary', off: busy, id: 'o-done' });
    const cancel = st === 'done' || st === 'cancelled' ? '' : S.o.ask === 'cancel'
      ? confirmRow(t('Batalkan pesanan ini?', 'Cancel this order?') + (SOLD.includes(st) ? ' ' + t('Pembayaran sudah diterima, pengembalian dana diurus terpisah.', 'Payment was received; handle the refund separately.') : ''), 'cancel', 'unask', t('Ya, batalkan', 'Yes, cancel it'), { busy, danger: true })
      : btn('ask', t('Batalkan pesanan', 'Cancel order'), { cls: 'text-red', arg: 'cancel', off: busy || !ready, id: 'o-cancel' });
    const toErp = S.erp && saved && ALLOCATED.includes(st) && !rec.test && !o.dup ? erpCard.html(o, saved, rec) : '';
    return head + shipForm + action + invoicing + toErp + (next || cancel ? card('', next + cancel, 'actions') : '');
  }
  function openOrder(id) {
    if (S.o.sel !== id) Object.assign(S.o, { sel: id, prio: null, mode: '', ask: '', resi: '', ship: null, manual: '' });
    show('orders'); toDetail();
  }
  const toDetail = () => { if (matchMedia('(max-width:999px)').matches) $('[data-part=detail]', root)?.scrollIntoView() };
  async function orderAction(key, fn) {
    if (S.o.busy) return;
    S.o.busy = key; paint();
    try { if (await fn()) S.o.ask = '' } finally { S.o.busy = ''; paint() }
  }
  const setStatus = async (id, status, extra) => {
    const rec = { status, at: new Date().toISOString(), ...extra };
    if (!await write('ostate/' + id, rec, { merge: true })) return false;
    S.ostate.set(id, { ...S.ostate.get(id), ...rec }); toast(stName(status)); return true;
  };
  async function saveShip() {
    const id = S.o.sel, ship = parsePrice($('#o-shipfee', root).value);
    if (ship === null) return toast(t('Ongkos kirim tidak valid', 'Invalid shipping cost'));
    await orderAction('saveship', async () => {
      if (!await write('ostate/' + id, { ship }, { merge: true })) return false;
      S.ostate.set(id, { ...S.ostate.get(id), ship }); if (S.o.sel === id) S.o.ship = null; toast(t('Tersimpan', 'Saved')); return true;
    });
  }
  const markInErp = id => orderAction('inerp', async () => {
    if (!await write('ostate/' + id, { erp: true }, { merge: true })) return false;
    S.ostate.set(id, { ...S.ostate.get(id), erp: true }); toast(t('Tersimpan', 'Saved')); return true;
  });
  async function createInvoices(o) {
    const p = plan(o);
    if (statusOf(o.id) !== 'paid' || p.short.length || S.ostate.get(o.id)?.test) return false;
    const rec = { prio: p.prio, mode: p.mode, invoices: p.invoices, short: [], at: new Date().toISOString() };
    if (!await write('private/inv_' + o.id, rec)) return false;
    S.inv.set(o.id, rec);
    return setStatus(o.id, 'invoiced');
  }

  // ---- exports of a saved split: one line per warehouse
  const exportLines = v => v.lines.flatMap(l => l.wh.map(([warehouse, qty]) => ({ item_code: l.c, name: nameOf(l.c), qty, unit: unitOf(l.c), price: l.p, warehouse })));
  const erpJSON = (o, saved) => JSON.stringify({ source: 'WEBSITE', channel: 'Website orders', order_no: o.id, order_date: day(o.at), customer: { name: o.name, phone: o.phone, address: o.address, city: o.city }, tax: o.tax ?? null, delivery: o.delivery, notes: o.note,
    documents: saved.invoices.map(v => ({ type: 'SI', branch: v.branch, ref: `${o.id}/${v.branch}`, price_includes_ppn: BRANCHES[v.branch].ppn, lines: exportLines(v), total: v.total })) }, null, 2);
  function csv(o, saved) {
    const head = ['order_no', 'order_date', 'branch', 'ref', 'item_code', 'name', 'qty', 'unit', 'price', 'warehouse', 'line_total', 'customer', 'phone', 'address', 'city', 'delivery', 'notes', 'npwp', 'tax_name', 'tax_address'];
    return toCSV(head, saved.invoices.flatMap(v => exportLines(v).map(l => [o.id, day(o.at), v.branch, `${o.id}/${v.branch}`, l.item_code, l.name, l.qty, l.unit, l.price, l.warehouse, l.qty * l.price, o.name, o.phone, o.address, o.city, o.delivery, o.note, o.tax?.npwp, o.tax?.name, o.tax?.address])), ['npwp']);
  }
  async function download(filename, data) { try { await S.downloads.save({ filename, data }) } catch (e) { toast(t('Gagal mengunduh: ', 'Download failed: ') + e.message) } }
  const pickList = (o, saved) => [`*${t('Daftar ambil', 'Pick list')} ${o.id}*`, ...saved.invoices.flatMap(v => {
    const by = Map.groupBy(exportLines(v), l => l.warehouse);
    return [`\n*${bName(v.branch)}*`, ...[...by].flatMap(([g, list]) => [`_${g}_`, ...list.map(l => `- ${num(l.qty)} ${l.unit} ${l.item_code} ${l.name}`)])];
  })].join('\n');
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); S.o.manual = ''; toast(t('Tersalin', 'Copied')) }
    catch (e) { S.o.manual = text; toast(t('Tidak bisa menyalin: ', 'Could not copy: ') + e.message) }
    paint();
  }

  // ==== customers: profiles, plus buyers without one (from their latest order)
  function people() {
    const by = Map.groupBy(orderList(), o => o.uid);
    return [...new Set([...S.customers.keys(), ...by.keys()])].map(id => {
      const orders = by.get(id) || [], last = orders[0];
      const c = S.customers.get(id) || { ...Object.fromEntries(Object.keys(PROFILE_TEXT).map(k => [k, ''])), id, profile: false, gender: '', type: '', birth: '', maps: '', promo: false, at: '', name: last.name, phone: last.phone, address: last.address, city: last.city };
      return { ...c, age: ageOf(c.birth), orders, last, spent: sum(orders, paidOf), seen: [last?.at || '', c.at].sort()[1] };
    });
  }
  const labelOf = (map, k) => map[k] ? tr2(map[k]) : '';
  const custBadges = c => (c.profile ? '' : badge(t('Belum ada profil', 'No profile'))) + (c.promo ? badge(t('Boleh promo', 'Promo OK'), 's-paid') : '');
  function filtered(all) {
    const f = S.c, words = f.q.toLowerCase().split(/\s+/).filter(Boolean), is = (want, v) => !want || (want === '-' ? !v : v === want);
    return all.filter(c => is(f.type, c.type) && is(f.gender, c.gender) && is(f.province, c.province) && words.every(w => `${c.name} ${c.phone} ${c.email} ${c.city} ${c.company}`.toLowerCase().includes(w)))
      .sort((a, b) => (f.sort === 'spent' && b.spent - a.spent) || b.seen.localeCompare(a.seen));
  }
  function shellCustomers(el) {
    const select = (key, label, list) => field('c-' + key, label, `<select id="c-${key}" data-filter="c:${key}">${opts(list, S.c[key])}</select>`, 'grow');
    const choices = (map, all) => [['', all], ...Object.keys(map).map(k => [k, tr2(map[k])]), ['-', t('Tidak diisi', 'Not given')]];
    el.innerHTML = master(`${field('c-q', t('Cari pelanggan', 'Search customers'), `<input id="c-q" type="search" data-filter="c:q" value="${esc(S.c.q)}" placeholder="${t('Nama, telepon, email, kota, perusahaan', 'Name, phone, email, city, company')}">`, 'grow')}
      ${select('type', t('Jenis pelanggan', 'Customer type'), choices(TYPES, t('Semua jenis', 'All types')))}${select('gender', t('Jenis kelamin', 'Gender'), choices(GENDERS, t('Semua', 'All')))}
      <div class="field grow" data-part="province"></div>${select('sort', t('Urutkan', 'Sort by'), [['new', t('Terbaru', 'Newest')], ['spent', t('Belanja terbanyak', 'Most spent')]])}
      <div data-part="export"></div>`, `<div data-part="summary"></div><p class="muted privacy">${t('Data pelanggan adalah data pribadi: pakai hanya untuk pesanan, dan untuk promosi hanya bila bertanda Boleh promo.', 'Customer data is personal data: use it only for orders, and for promotions only when marked Promo OK.')}</p>`);
  }
  function summaryHTML(all) {
    const tally = (groups, test) => bars(groups.map(([k, label]) => ({ label, value: all.filter(c => test(c, k)).length })));
    const ages = [...AGES.filter(a => a[0] || all.some(c => c.age !== null && c.age <= a[1])).map(a => [a, a[2]]), [null, t('Tidak diisi', 'Not given')]];
    const cities = new Map();
    for (const c of all) if (c.city) { const k = c.city.trim().toLowerCase(), x = cities.get(k) || { label: c.city.trim(), value: 0 }; x.value++; cities.set(k, x) }
    const group = (title, body) => `<div><h4>${title}</h4>${body}</div>`;
    return card('', `<div class="summary">${group(t('Kelompok umur', 'Age group'), tally(ages, (c, a) => a ? c.age !== null && c.age >= a[0] && c.age <= a[1] : c.age === null))}
      ${group(t('Jenis kelamin', 'Gender'), tally([...Object.keys(GENDERS).map(k => [k, tr2(GENDERS[k])]), ['', t('Tidak diisi', 'Not given')]], (c, k) => c.gender === k))}
      ${group(t('5 kota teratas', 'Top 5 cities'), cities.size ? bars([...cities.values()].sort((a, b) => b.value - a.value).slice(0, 5)) : `<p class="muted">${t('Belum ada data.', 'No data yet.')}</p>`)}</div>`);
  }
  function customerHTML(c) {
    const rows = [[t('Nama', 'Name'), c.name], ['WhatsApp', c.phone], ['Email', c.email], [t('Jenis kelamin', 'Gender'), labelOf(GENDERS, c.gender)],
      [t('Tanggal lahir', 'Date of birth'), c.birth && `${c.birth} (${c.age} ${t('tahun', 'years')})`], [t('Jenis pelanggan', 'Customer type'), labelOf(TYPES, c.type)], [t('Perusahaan', 'Company'), c.company], ['NPWP', c.npwp], [t('Nama sesuai NPWP', 'Name on the NPWP'), c.taxName], [t('Alamat sesuai NPWP', 'Address on the NPWP'), c.taxAddress],
      [t('Alamat', 'Address'), c.address], [t('Kecamatan', 'District'), c.district], [t('Kota/Kabupaten', 'City/Regency'), c.city], [t('Provinsi', 'Province'), c.province], [t('Kode pos', 'Postal code'), c.postal]].map(([l, v]) => [l, esc(v || '-')]);
    rows.push([t('Lokasi peta', 'Map location'), c.maps ? `<a href="${esc(c.maps)}" target="_blank" rel="noopener noreferrer">${t('Buka peta', 'Open map')}</a>` : '-'],
      [t('Jumlah pesanan', 'Orders'), num(c.orders.length)], [t('Total dibayar', 'Paid total'), rp(c.spent)], [t('Pesanan terakhir', 'Last order'), c.last ? when(c.last.at) : '-']);
    return card('', `<div class="dhead">${btn('close', t('Kembali', 'Back'), { cls: 'back', id: 'c-back' })}<div><h3>${esc(c.name || '-')}</h3></div><div class="tags">${custBadges(c)}</div></div>
      <dl class="who">${rows.map(([l, v]) => `<dt>${l}</dt><dd>${v}</dd>`).join('')}</dl>`)
      + card(t('Pesanan', 'Orders'), c.orders.length ? `<ul class="links">${c.orders.map(o => orderRow(o, 'co', o.id)).join('')}</ul>` : empty(t('Belum ada pesanan.', 'No orders yet.')));
  }
  function paintCustomers(el) {
    if (!S.ready.customers && !S.errors.length) return void setHTML($('[data-part=list]', el), `<li>${empty(t('Memuat...', 'Loading...'))}</li>`);
    const all = people(), list = filtered(all), sel = all.find(c => c.id === S.c.sel);
    setHTML($('[data-part=summary]', el), summaryHTML(all));
    const provinces = [...new Set(all.map(c => c.province).filter(Boolean))].sort();
    setHTML($('[data-part=province]', el), `<label for="c-province">${t('Provinsi', 'Province')}</label><select id="c-province" data-filter="c:province">${opts([['', t('Semua provinsi', 'All provinces')], ...provinces.map(p => [p, p]), ['-', t('Tidak diisi', 'Not given')]], S.c.province)}</select>`);
    setHTML($('[data-part=export]', el), S.downloads ? btn('custcsv', t('Unduh CSV', 'Download CSV'), { id: 'c-csv', off: !list.length }) : '');
    setHTML($('[data-part=list]', el), list.map(c => `<li><button type="button" data-act="customer" data-arg="${esc(c.id)}" id="cus-${esc(c.id)}" aria-current="${c.id === S.c.sel}"><span><b>${esc(c.name || '-')}</b><small>${esc([c.phone, c.city].filter(Boolean).join(' · '))}</small>${custBadges(c)}</span><span class="end"><b>${rp(c.spent)}</b><small>${num(c.orders.length)} ${t('pesanan', 'orders')}</small></span></button></li>`).join('')
      || `<li>${empty(all.length ? t('Tidak ada pelanggan yang cocok.', 'No matching customers.') : t('Belum ada pelanggan.', 'No customers yet.'))}</li>`);
    $('.orders', el).classList.toggle('open', !!sel);
    el.classList.toggle('reading', !!sel);
    setHTML($('[data-part=detail]', el), sel ? customerHTML(sel) : card('', empty(t('Pilih pelanggan untuk melihat rincian.', 'Select a customer to see details.'))));
  }
  function openCustomer(id) { S.c.sel = id; show('customers'); toDetail() }
  function customerCSV() {
    const head = ['name', 'phone', 'email', 'gender', 'birth', 'age', 'type', 'company', 'npwp', 'tax_name', 'tax_address', 'address', 'district', 'city', 'province', 'postal', 'maps', 'promo', 'consent_at', 'orders', 'paid_total', 'last_order', 'has_profile'];
    return toCSV(head, filtered(people()).map(c => [c.name, c.phone, c.email, c.gender, c.birth, c.age ?? '', c.type, c.company, c.npwp, c.taxName, c.taxAddress, c.address, c.district, c.city, c.province, c.postal, c.maps, c.promo ? 'yes' : 'no', c.consentAt || '', c.orders.length, c.spent, day(c.last?.at), c.profile ? 'yes' : 'no']), ['phone', 'npwp', 'postal']);
  }

  // ==== products and prices
  function shellProducts(el) {
    el.innerHTML = `<div class="card">${filterBar('f', true)}<div class="bulk" data-part="bulk"></div><div data-part="confirm"></div>
      <div data-part="upload"></div>${table('products', [`<input type="checkbox" id="pick-page" data-pickpage aria-label="${t('Pilih semua di halaman ini', 'Select all on this page')}"><label for="pick-page" class="pick-all">${t('Pilih semua di halaman ini', 'Select all on this page')}</label>`, t('Barang', 'Item'), t('Satuan', 'Unit'), t('Stok', 'Stock'), t('Harga Shopee', 'Shopee price'), t('Saran', 'Suggested'), t('Harga jual', 'Selling price'), t('Tampil', 'Shown'), t('Aksi', 'Actions')])}
      <div data-part="none"></div><div data-part="pager"></div></div>`;
    paintBulk(el);
  }
  function paintBulk(el = panel) {
    const part = $('[data-part=bulk]', el); if (!part) return;
    const off = !!S.bulkBusy;
    setHTML(part, `${field('b-scope', t('Ubah massal untuk', 'Bulk change for'), `<select id="b-scope" data-scope>${opts([['picked', `${t('Barang dicentang', 'Ticked items')} (${num(S.picked.size)})`], ['all', `${t('Semua hasil saring', 'All filtered items')} (${num(S.f.list.length)})`]], S.scope)}</select>`)}
      <div class="row">${btn('bulk', t('Pakai harga saran', 'Use suggested price'), { arg: 'suggest', off, id: 'b-suggest' })}</div>
      <div class="row end-row">${field('b-pct', t('Naik/turun (%)', 'Change by (%)'), `<input id="b-pct" inputmode="decimal" size="5" placeholder="5 / -5">`, 'short')}${btn('bulk', t('Terapkan', 'Apply'), { arg: 'pct', off, id: 'b-pctgo' })}</div>
      <div class="row end-row">${field('b-round', t('Bulatkan ke atas', 'Round up to'), `<select id="b-round">${opts([[100, '100'], [500, '500'], [1000, '1,000']], 100)}</select>`, 'short')}${btn('bulk', t('Bulatkan', 'Round'), { arg: 'round', off, id: 'b-roundgo' })}</div>
      <div class="row">${btn('bulk', t('Sembunyikan', 'Hide'), { arg: 'hide', off })}${btn('bulk', t('Tampilkan', 'Show'), { arg: 'show', off })}${btn('bulk', t('Kembali ke harga Shopee', 'Reset to Shopee price'), { arg: 'reset', off, id: 'b-reset' })}</div>`);
  }
  function productCells(c) {
    const i = D.by.get(c), flags = (S.stock[c]?.f || []).filter(f => FLAGS[f]), s = S.stock[c]?.s;
    return `${td(t('Pilih', 'Select'), `<input type="checkbox" id="pick-${c}" data-pick="${c}" aria-label="${t('Pilih', 'Select')} ${c}"${S.picked.has(c) ? ' checked' : ''}>`, 'pickc')}
      ${td(t('Barang', 'Item'), itemCell(i, c, flags.map(f => badge(tr2(FLAG_SHORT[f]), 'yellow')).join('')), 'wide')}
      ${td(t('Satuan', 'Unit'), esc(i.unit))}${td(t('Stok', 'Stock'), num(i.stock))}
      ${td(t('Harga Shopee', 'Shopee price'), i.base ? `${rp(i.base)}<small>${esc(SHOPS[i.shop]?.[0] || '')}</small>` : '-')}
      ${td(t('Saran', 'Suggested'), s > 0 ? rp(s) : '-')}
      ${td(t('Harga jual', 'Selling price'), `<label for="price-${c}" class="vh">${t('Harga jual', 'Selling price')} ${c}</label><input id="price-${c}" class="price" data-price="${c}" inputmode="numeric" autocomplete="off" value="${i.price ? num(i.price) : ''}" placeholder="${t('Tanya harga', 'Ask price')}"${S.saving.has(c) ? ' readonly aria-busy="true"' : ''}>`)}
      ${td(t('Tampil', 'Shown'), `<button type="button" role="switch" class="switch" id="show-${c}" data-act="toggle" data-arg="${c}" aria-checked="${!i.hide}" aria-label="${t('Tampilkan', 'Show')} ${c}"${S.saving.has(c) ? ' disabled' : ''}><i></i></button>`)}
      ${td(t('Aksi', 'Actions'), `<div class="row">${btn('reset', t('Harga Shopee', 'Shopee price'), { cls: 'small', arg: c, id: 'reset-' + c, off: typeof S.over[c]?.p !== 'number' || S.saving.has(c), aria: t('Kembali ke harga Shopee', 'Reset to Shopee price') + ' ' + c })}${btn('photo', t('Foto', 'Photo'), { cls: 'small', arg: c, id: 'photo-' + c })}</div>`, 'acts')}`;
  }
  function paintProducts(el) {
    const keys = pageKeys(S.f);
    patchRows($('.products tbody', el), keys, productCells);
    const all = $('#pick-page', el); all.checked = !!keys.length && keys.every(c => S.picked.has(c));
    setHTML($('[data-part=none]', el), keys.length ? '' : empty(S.ready.private ? t('Tidak ada barang yang cocok.', 'No matching items.') : t('Memuat...', 'Loading...')));
    setHTML($('[data-part=pager]', el), pager(S.f, 'f'));
    setHTML($('[data-part=upload]', el), S.assets ? `<div class="field upload"><label for="multi">${t('Unggah banyak foto (nama berkas = kode barang, mis. BL0001234.jpg)', 'Upload many photos (file name = item code, e.g. BL0001234.jpg)')}</label><input type="file" id="multi" accept="image/*" multiple data-multi></div>` : '');
    paintBulk(el);
  }
  async function commitPrice(input) {
    const c = input.dataset.price, i = D.by.get(c);
    if (S.saving.has(c)) return;
    const restore = () => { input.value = input.defaultValue = i.price ? num(i.price) : '' };
    if (input.value === input.defaultValue) return restore(); // not edited: never write a stale value back
    const v = parsePrice(input.value);
    if (v === null) { if (input.value.trim()) toast(t('Harga tidak valid', 'Invalid price')); return restore() }
    if (v === i.price) return restore();
    await savePrice(c, { p: v }, input);
    restore();
  }
  async function savePrice(c, change, input) {
    S.saving.add(c); if (input) input.readOnly = true; paint();
    const ok = await writePrices({ [c]: change });
    S.saving.delete(c); if (input) input.readOnly = false;
    if (ok) toast(t('Tersimpan', 'Saved') + ' ' + c);
    paint();
  }
  function prepareBulk(op) {
    const items = S.scope === 'all' ? S.f.list : [...S.picked].map(c => D.by.get(c));
    const pct = Number(($('#b-pct', root)?.value || '').replace(',', '.')), step = +$('#b-round', root)?.value;
    if (op === 'pct' && !(pct > -100 && pct !== 0 && pct <= 1000)) return toast(t('Isi persen, mis. 5 atau -5', 'Enter a percentage, e.g. 5 or -5'));
    const price = { suggest: i => S.stock[i.c]?.s > 0 ? Math.round(S.stock[i.c].s) : null, pct: i => i.price > 0 ? Math.round(i.price * (1 + pct / 100)) : null, round: i => i.price > 0 ? Math.ceil(i.price / step) * step : null }[op];
    const changes = {}, sample = [];
    for (const i of items) {
      let change = null, before = i.price ? rp(i.price) : t('Tanya harga', 'Ask price'), after = '';
      if (price) { const p = price(i); if (p !== null && p !== i.price) { change = { p }; after = rp(p) } }
      else if (op === 'reset') { if (typeof S.over[i.c]?.p === 'number') { change = { p: DEL }; after = i.base ? rp(i.base) : t('Tanya harga', 'Ask price') } }
      else if (i.hide !== (op === 'hide')) { change = { hide: op === 'hide' }; before = i.hide ? t('Disembunyikan', 'Hidden') : t('Tampil', 'Shown'); after = i.hide ? t('Tampil', 'Shown') : t('Disembunyikan', 'Hidden') }
      if (!change) continue;
      changes[i.c] = change;
      if (sample.length < 3) sample.push(`<li><code>${i.c}</code> ${esc(i.title)}: ${before} → <b>${after}</b></li>`);
    }
    const n = Object.keys(changes).length;
    S.pending = n ? { changes, n, sample: sample.join('') } : null;
    if (!n) toast(items.length ? t('Tidak ada yang perlu diubah', 'Nothing to change') : t('Centang barang dulu', 'Tick some items first'));
    paintConfirm();
  }
  function paintConfirm(progress) {
    const part = $('[data-part=confirm]', panel), p = S.pending; if (!part) return;
    setHTML(part, p ? confirmRow(`<b>${t('Ubah', 'Change')} ${num(p.n)} ${t('barang?', 'items?')}</b><ul>${p.sample}</ul>${progress ? `<p role="status">${progress}</p>` : ''}`, 'bulkyes', 'bulkno', t('Ya, simpan', 'Yes, save'), { busy: !!S.bulkBusy }) : '');
  }
  async function applyBulk() {
    if (!S.pending || S.bulkBusy) return;
    const { changes, n } = S.pending; S.bulkBusy = '1'; paintConfirm(); paintBulk();
    const ok = await writePrices(changes, (a, b) => paintConfirm(`${t('Menyimpan', 'Saving')} ${a}/${b}`));
    S.bulkBusy = '';
    if (ok) { S.pending = null; S.picked.clear(); toast(`${num(n)} ${t('barang tersimpan', 'items saved')}`) }
    paintConfirm(); paint();
  }

  // ==== branch stock
  function shellStock(el) {
    el.innerHTML = `<div class="card"><div class="stockhead"><div><h3>${t('Stok cabang', 'Branch stock')}</h3><p class="muted" data-part="asof"></p></div>
      ${field('stockfile', t('Perbarui stok (laporan stok ERP .tsv, .csv, .txt)', 'Update stock (ERP stock report .tsv, .csv, .txt)'), `<input type="file" id="stockfile" accept=".tsv,.csv,.txt,text/plain,text/csv" data-stockfile>`)}</div><div data-part="import"></div></div>
      <div class="card">${filterBar('k', false)}${table('stock', [t('Barang', 'Item'), ...BR.map(bName), 'Total', t('Gudang', 'Warehouses')])}<div data-part="none"></div><div data-part="pager"></div></div>`;
    paintImport(el);
  }
  function stockCells(c) {
    const i = D.by.get(c), open = S.k.open.has(c), w = S.stock[c]?.w || {};
    return `${td(t('Barang', 'Item'), itemCell(i, c, open ? `<ul class="wh">${BR.flatMap(b => Object.entries(w[b] || {}).map(([g, n]) => `<li>${bName(b)} · ${esc(g)}: <b>${num(n)}</b></li>`)).join('') || `<li>${t('Tidak ada stok', 'No stock')}</li>`}</ul>` : ''), 'wide')}
      ${BR.map(b => td(bName(b), num(branchQty(c, b)))).join('')}${td('Total', `<b>${num(sum(BR, b => branchQty(c, b)))}</b> ${esc(i.unit)}`)}
      ${td(t('Gudang', 'Warehouses'), `<button type="button" class="btn small" id="wh-${c}" data-act="wh" data-arg="${c}" aria-expanded="${open}" aria-label="${t('Rincian gudang', 'Warehouse detail')} ${c}">${open ? t('Tutup', 'Close') : t('Rincian', 'Details')}</button>`)}`;
  }
  function paintStock(el) {
    const keys = pageKeys(S.k);
    setHTML($('[data-part=asof]', el), S.stockAsof ? `${t('Stok per tanggal', 'Stock as of')} ${esc(S.stockAsof)}` : t('Belum ada data stok cabang.', 'No branch stock data yet.'));
    patchRows($('.stock tbody', el), keys, stockCells);
    setHTML($('[data-part=none]', el), keys.length ? '' : empty(t('Tidak ada barang yang cocok.', 'No matching items.')));
    setHTML($('[data-part=pager]', el), pager(S.k, 'k'));
    $('#stockfile', el).disabled = !S.ready.private || S.errors.some(e => e.startsWith('private')) || !!S.imp?.busy;
  }
  function paintImport(el = panel) {
    const part = $('[data-part=import]', el), m = S.imp; if (!part) return;
    if (!m) return setHTML(part, '');
    if (m.error) return setHTML(part, `<p class="alert" role="alert">${esc(m.error)}</p>`);
    const next = BR.map(b => sum([...m.w.values()], w => sum(Object.values(w[b] || {}), Number)));
    const now = BR.map(b => sum(Object.keys(S.stock), c => branchQty(c, b)));
    const zeroed = Object.keys(S.stock).filter(c => sum(BR, b => branchQty(c, b)) > 0 && !Object.keys(m.w.get(c) || {}).length).length;
    setHTML(part, `<div class="preview"><h4>${t('Pratinjau', 'Preview')}: ${esc(m.file)}</h4><dl class="who"><dt>${t('Baris dibaca', 'Rows read')}</dt><dd>${num(m.rows)}</dd><dt>${t('Barang cocok', 'Items matched')}</dt><dd>${num(m.w.size)}</dd><dt>${t('Tidak ada di katalog', 'Not in the catalogue')}</dt><dd>${num(m.unknown)}</dd>${m.bad ? `<dt>${t('Baris dilewati', 'Rows skipped')}</dt><dd>${num(m.bad)}</dd>` : ''}</dl>
      ${table('compare', [t('Cabang', 'Branch'), t('Unit sekarang', 'Units now'), t('Unit baru', 'New units')], BR.map((b, n) => `<tr>${td(t('Cabang', 'Branch'), bName(b))}${td(t('Unit sekarang', 'Units now'), num(now[n]))}${td(t('Unit baru', 'New units'), `<b>${num(next[n])}</b>`)}</tr>`).join(''))}
      ${zeroed ? `<p class="alert">${num(zeroed)} ${t('barang yang sekarang punya stok akan menjadi 0 karena tidak ada di berkas. Pastikan berkas berisi laporan lengkap.', 'items that have stock now will become 0 because they are not in the file. Make sure the file is the full report.')}</p>` : ''}
      ${field('stockdate', t('Tanggal stok', 'Stock date'), `<input type="date" id="stockdate" data-stockdate value="${esc(m.date)}">`, 'short')}
      <p class="muted">${t('Masukkan dulu invoice website sampai tanggal ini ke ERP. Laporan stok dianggap sudah menghitungnya.', 'Enter website invoices up to this date in the ERP first. The stock report is taken to include them.')}</p>
      ${confirmRow(t('Ganti stok cabang dengan data ini?', 'Replace branch stock with this data?') + (m.progress ? ` <span role="status">${m.progress}</span>` : ''), 'impyes', 'impno', t('Ya, perbarui stok', 'Yes, update stock'), { busy: m.busy })}</div>`);
  }
  async function loadReport(file) {
    try { const r = readStockReport(await file.text()); if (!r.w.size) throw new Error(t('Tidak ada barang yang cocok di berkas ini.', 'No matching items in this file.')); S.imp = { ...r, file: file.name, date: day(new Date()), busy: false, progress: '' } }
    catch (e) { S.imp = { error: e.message } }
    paintImport();
  }
  async function applyImport() {
    const m = S.imp; if (!m || m.busy) return;
    if (!m.date) return toast(t('Isi tanggal stok', 'Enter the stock date'));
    m.busy = true;
    const chunks = Array.from({ length: STOCK_DOCS }, () => ({})), size = Array(STOCK_DOCS).fill(0), stock = Object.create(null), fresh = [];
    const place = (c, n) => { chunks[n][c] = stock[c]; size[n]++ };
    for (const c of new Set([...Object.keys(S.stock), ...m.w.keys()])) {
      const { s, f } = S.stock[c] || {};
      stock[c] = { w: m.w.get(c) || {}, ...(s !== undefined && { s }), ...(f && { f }) };
      S.chunkOf.has(c) ? place(c, S.chunkOf.get(c)) : fresh.push(c);
    }
    for (const c of fresh.sort()) place(c, size.indexOf(Math.min(...size)));
    const total = totals(stock), live = Array.from({ length: LIVE_DOCS }, () => ({}));
    Object.keys(total).sort().forEach((c, n) => live[n % LIVE_DOCS][c] = total[c]);
    const writes = [...chunks.map((v, n) => ['private/stock' + n, v]), ...live.map((v, n) => ['live/stock' + n, v])];
    for (const [n, [path, v]] of writes.entries()) {
      m.progress = `${t('Menyimpan', 'Saving')} ${n + 1}/${writes.length}`; paintImport();
      if (!await write(path, { v: JSON.stringify(v), asof: m.date })) { m.busy = false; m.progress = t('Belum selesai. Coba lagi.', 'Not finished. Try again.'); return paintImport() }
    }
    Object.assign(S, { stock, stockAsof: m.date, imp: null });
    applyStock(total, m.date); dispatchEvent(new Event('prices'));
    const input = $('#stockfile', root); if (input) input.value = '';
    toast(t('Stok diperbarui', 'Stock updated')); paintImport(); paint();
  }

  // ==== settings
  const midtransRow = () => `<li><div><b>Midtrans</b><small>${S.payment ? t('Pelanggan membayar online lewat halaman Midtrans.', 'Customers pay online on the Midtrans page.') : t('Isi MIDTRANS_SERVER_KEY di server untuk mengaktifkan.', 'Set MIDTRANS_SERVER_KEY on the server to turn it on.')}</small></div>${S.payment === 'live' ? badge(t('Aktif', 'On'), 's-paid') : badge(S.payment ? t('Mode uji', 'Test mode') : t('Belum diatur', 'Not set up yet'), 'yellow')}</li>`;
  function paintSettings(el) {
    const d = S.draft || S.settings;
    const later = (label, text) => `<li><div><b>${label}</b><small>${text}</small></div>${badge(t('Belum diatur', 'Not set up yet'), 'yellow')}</li>`;
    setHTML(el, `${card(t('Pembagian invoice bawaan', 'Default invoice split'), `${prioHTML('set', d.prio, d.mode, S.setBusy)}<div class="row">${btn('saveset', S.setBusy ? t('Menyimpan...', 'Saving...') : t('Simpan', 'Save'), { cls: 'primary', off: !S.draft || S.setBusy || !S.ready.private, id: 'set-save' })}${S.draft && !S.setBusy ? btn('resetset', t('Batal', 'Cancel'), { id: 'set-undo' }) : ''}</div>`, 'j-split')}
      ${card(t('Pembayaran', 'Payment'), `<ul class="rows"><li><div><b>${t('Hanya prabayar', 'Prepaid only')}</b><small>${t('Selalu aktif dan terkunci. Invoice dibuat setelah lunas.', 'Always on and locked. Invoices are created after payment.')}</small></div>${badge(t('Aktif, terkunci', 'On, locked'), 's-paid')}</li>${S.payment === undefined ? later(t('Metode pembayaran', 'Payment methods'), t('Akan diatur nanti.', 'To be set up later.')) : midtransRow()}</ul>`, 'j-pay')}
      ${card(t('Pengiriman', 'Shipping'), `<ul class="rows">${later(t('Kurir', 'Couriers'), t('Akan diatur nanti.', 'To be set up later.'))}</ul>`, 'j-ship')}`);
  }
  async function saveSettings() {
    if (!S.draft || S.setBusy) return;
    const next = S.draft; S.setBusy = true; paint();
    if (await write('private/settings', next)) { S.settings = next; S.draft = null; toast(t('Tersimpan', 'Saved')) }
    S.setBusy = false; paint();
  }

  // ==== photo dialog: square canvas, whiten background, erase a rectangle, save as WebP
  let ph = null; // {c, canvas, ctx, box, history, queue, busy}
  const dlg = () => $('dialog', root);
  function openPhoto(c, queue = [], file) {
    const i = D.by.get(c), now = photo(i);
    const q = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent([i.brand, i.name, i.oem].filter(Boolean).join(' '))}`;
    dlg().innerHTML = `<div class="dhead"><div><h3 id="ph-title">${t('Foto barang', 'Item photo')}</h3><small>${c} · ${esc(i.name)}${queue.length ? ` · ${queue.length} ${t('berkas menunggu', 'files waiting')}` : ''}</small></div>${btn('phclose', t('Tutup', 'Close'), { id: 'ph-close' })}</div>
      <a class="btn" target="_blank" rel="noopener" href="${esc(q)}">${t('Cari foto part number', 'Search photo by part number')}</a>
      ${S.assets ? `<p class="muted">${t('Pakai hanya foto yang Anda ambil sendiri atau boleh Anda gunakan.', 'Use only photos you took or are allowed to use.')}</p>
      <div class="drop">${field('ph-file', t('Pilih, tempel, atau seret foto ke sini', 'Choose, paste or drop a photo here'), '<input type="file" id="ph-file" accept="image/*" data-phfile>')}</div>
      <div class="stage" hidden><canvas role="img" aria-label="${t('Pratinjau foto. Seret kotak pada logo toko Anda untuk menghapusnya.', 'Photo preview. Drag a box over your shop logo to erase it.')}"></canvas><i class="sel" hidden></i></div>
      <div class="tools" hidden><p class="muted">${t('Seret kotak di atas logo atau watermark toko Anda sendiri untuk menghapusnya.', 'Drag a box over your own shop logo or watermark to erase it.')}</p>
      <div class="row end-row">${field('ph-tol', t('Toleransi latar', 'Background tolerance'), '<input type="range" id="ph-tol" min="5" max="90" value="30">', 'grow')}${btn('phwhite', t('Putihkan latar', 'Whiten background'), { id: 'ph-white' })}${btn('phundo', t('Urungkan', 'Undo'), { id: 'ph-undo', off: true })}</div></div>` : (now ? photoTag(now, 'current') : '')}
      <p class="dlg-status" role="status"></p>
      <div class="row">${S.assets ? btn('phsave', t('Simpan foto', 'Save photo'), { cls: 'primary', id: 'ph-save', off: true }) : ''}${queue.length ? btn('phskip', t('Lewati', 'Skip'), { id: 'ph-skip' }) : ''}${i.img && S.assets ? btn('phremove', t('Hapus foto unggahan', 'Remove uploaded photo'), { cls: 'text-red', id: 'ph-remove' }) : ''}</div>`;
    ph = { c, queue, history: [], busy: false };
    if (!dlg().open) dlg().showModal();
    if (file) loadPhoto(file);
  }
  const nextPhoto = () => { const [f, ...rest] = ph?.queue || []; if (f) openPhoto(f.name.match(CODE)[0].toUpperCase(), rest, f); else dlg().close() };
  async function loadPhoto(file) {
    const me = ph, canvas = $('canvas', dlg()); if (!me || !canvas) return;
    let bmp; try { bmp = await createImageBitmap(file) } catch { return void ($('.dlg-status', dlg()).textContent = t('Berkas ini bukan gambar yang bisa dibaca.', 'This file is not a readable image.')) }
    if (me !== ph) return;
    const long = Math.max(bmp.width, bmp.height), side = Math.min(1000, long), k = side / long, w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }), box = [Math.floor((side - w) / 2), Math.floor((side - h) / 2), w, h];
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, side, side); ctx.drawImage(bmp, box[0], box[1], w, h);
    Object.assign(me, { canvas, ctx, box, history: [] });
    for (const s of ['.stage', '.tools']) $(s, dlg()).hidden = false;
    $('#ph-save', dlg()).disabled = false; $('#ph-undo', dlg()).disabled = true; $('.dlg-status', dlg()).textContent = '';
  }
  function remember() { ph.history.push(ph.ctx.getImageData(0, 0, ph.canvas.width, ph.canvas.height)); if (ph.history.length > 12) ph.history.shift(); $('#ph-undo', dlg()).disabled = false }
  function whiten(tol) { // flood fill from the edges of the picture area
    remember();
    const [x, y, w, h] = ph.box, img = ph.ctx.getImageData(x, y, w, h), a = img.data, seen = new Uint8Array(w * h), stack = [], edge = [];
    for (let n = 0; n < w; n++) edge.push(n, (h - 1) * w + n);
    for (let n = 1; n < h - 1; n++) edge.push(n * w, n * w + w - 1);
    const ref = [0, 1, 2].map(k => edge.map(p => a[p * 4 + k]).sort((m, n) => m - n)[edge.length >> 1]);
    const push = p => { if (seen[p]) return; seen[p] = 1; const o = p * 4; if (a[o + 3] < 20 || ref.every((r, k) => Math.abs(a[o + k] - r) <= tol)) stack.push(p) };
    edge.forEach(push);
    while (stack.length) { const p = stack.pop(), o = p * 4, px = p % w; a[o] = a[o + 1] = a[o + 2] = a[o + 3] = 255;
      if (px) push(p - 1); if (px < w - 1) push(p + 1); if (p >= w) push(p - w); if (p < w * (h - 1)) push(p + w) }
    ph.ctx.putImageData(img, x, y);
  }
  function erase(x, y, w, h) { // fill with the average colour of the pixels on the rectangle's border
    remember();
    const { data } = ph.ctx.getImageData(x, y, w, h), c = [0, 0, 0]; let n = 0;
    const add = (px, py) => { const o = (py * w + px) * 4; for (let k = 0; k < 3; k++) c[k] += data[o + k]; n++ };
    for (let px = 0; px < w; px++) { add(px, 0); add(px, h - 1) }
    for (let py = 0; py < h; py++) { add(0, py); add(w - 1, py) }
    ph.ctx.save(); ph.ctx.fillStyle = `rgb(${c.map(v => Math.round(v / n))})`;
    ph.ctx.fillRect(x, y, w, h); ph.ctx.filter = 'blur(3px)'; ph.ctx.fillRect(x, y, w, h); ph.ctx.restore();
  }
  async function savePhoto(remove) {
    if (!ph || ph.busy) return;
    const me = ph, save = $('#ph-save', dlg()), status = $('.dlg-status', dlg());
    me.busy = true; save.disabled = true; status.textContent = t('Menyimpan...', 'Saving...');
    try {
      let img = DEL;
      if (!remove) {
        const blob = await new Promise(r => me.canvas.toBlob(r, 'image/webp', .85));
        const res = await S.assets.upload(blob);
        if (!/^[\w-]+$/.test(res?.id || '')) throw new Error(t('Unggahan tidak mengembalikan id', 'Upload returned no id'));
        img = res.id;
      }
      if (await writePrices({ [me.c]: { img } })) { toast(t('Foto tersimpan', 'Photo saved')); if (ph === me) return nextPhoto() }
    } catch (e) { fail(e) }
    me.busy = false; if (ph === me) save.disabled = !me.canvas;
  }
  function dragErase(e) {
    const canvas = e.target.closest?.('.stage canvas'); if (!canvas || !ph?.ctx) return;
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    const r = canvas.getBoundingClientRect(), sel = $('.sel', dlg());
    const at = ev => [Math.max(0, Math.min(r.width, ev.clientX - r.left)), Math.max(0, Math.min(r.height, ev.clientY - r.top))];
    const [x0, y0] = at(e); let x1 = x0, y1 = y0;
    const move = ev => { [x1, y1] = at(ev); sel.hidden = false; Object.assign(sel.style, { left: Math.min(x0, x1) + 'px', top: Math.min(y0, y1) + 'px', width: Math.abs(x1 - x0) + 'px', height: Math.abs(y1 - y0) + 'px' }) };
    const end = ev => { canvas.removeEventListener('pointermove', move); sel.hidden = true; if (ev.type === 'pointercancel') return;
      const k = canvas.width / r.width, x = Math.floor(Math.min(x0, x1) * k), y = Math.floor(Math.min(y0, y1) * k), w = Math.floor(Math.abs(x1 - x0) * k), h = Math.floor(Math.abs(y1 - y0) * k);
      if (w > 3 && h > 3) erase(x, y, w, h) };
    canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', end, { once: true }); canvas.addEventListener('pointercancel', end, { once: true });
  }

  // ==== frame and events
  root.innerHTML = `<header><h2>${t('Dasbor Penjual', 'Seller dashboard')}</h2><nav aria-label="${t('Menu penjual', 'Seller menu')}">${TABS.map(([k, id, en]) => `<button type="button" data-act="tab" data-arg="${k}" id="tab-${k}">${t(id, en)}</button>`).join('')}</nav></header>
    <div class="errors"></div><nav class="jump" aria-label="${t('Lompat ke bagian', 'Jump to section')}" hidden></nav><div class="panel"></div><dialog aria-labelledby="ph-title"></dialog>`;
  const panel = $('.panel', root), jump = $('.jump', root), bar = jumpBar(jump);
  const sync = syncView({ btn, card, table, td, badge, empty, confirmRow, field, opts, when, setHTML, soon, active: () => !dead && S.tab === 'sync' });
  const erpCard = erpSend({ btn, card, badge, confirmRow, field, opts, soon, sent: (id, erpDocs) => S.ostate.set(id, { ...S.ostate.get(id), erpDocs }) });
  const SHELL = { orders: shellOrders, customers: shellCustomers, products: shellProducts, brands: shellGroups('brand'), cars: shellGroups('model'), stock: shellStock };
  const PAINT = { home: paintHome, orders: paintOrders, customers: paintCustomers, products: paintProducts, brands: paintGroups('brand'), cars: paintGroups('model'), stock: paintStock, sync: sync.paint, settings: paintSettings };
  function paint() {
    if (dead) return;
    setHTML($('.errors', root), S.errors.length ? `<p class="alert" role="alert">${S.errors.map(esc).join('<br>')}</p>` : '');
    if (!['private', 'ostate', 'orders', 'prices'].every(k => S.ready[k]) && !S.errors.length) return void setHTML(panel, card('', empty(t('Memuat...', 'Loading...'))));
    if (panel.dataset.tab !== S.tab) {
      panel.dataset.tab = S.tab; panel._h = null; panel.classList.remove('reading'); panel.innerHTML = '';
      if (S.tab === 'products') refilter(S.f);
      if (S.tab === 'stock') refilter(S.k);
      SHELL[S.tab]?.(panel);
    }
    PAINT[S.tab](panel);
    jump.hidden = !JUMP[S.tab];
    setHTML(jump, (JUMP[S.tab] || []).map(([sel, id, en]) => `<button type="button" data-jump="${esc('.panel ' + sel)}">${t(id, en)}</button>`).join('') + `<button type="button" aria-label="${t('Ke atas', 'Back to top')}">${ICON.up}</button>`); bar.mark();
  }
  function show(tab) { S.tab = tab; S.pending = null; for (const b of $$('header nav button', root)) b.setAttribute('aria-current', b.dataset.arg === tab); paint() }
  const NOFILTER = { q: '', cat: '', brand: '', model: '', state: '', page: 0 };
  function reset() { // every filter, search and tick on every tab, then the overview; unsaved settings and a running import stay
    clearTimeout(searchTimer); Object.assign(S.f, NOFILTER); Object.assign(S.k, NOFILTER); S.k.open.clear(); S.b.q = S.v.q = '';
    Object.assign(S.o, { status: '', q: '', sel: '' }); Object.assign(S.c, { q: '', type: '', gender: '', province: '', sort: 'new', sel: '' });
    S.picked.clear(); S.scope = 'picked'; panel.dataset.tab = ''; show('home');
  }
  function repage(name) { if (S[name].list) refilter(S[name]); if (name === 'f') { S.pending = null; paintConfirm() } paint() }

  const ACT = {
    tab: show,
    go: arg => { const [tab, v] = arg.split(':'); if (tab === 'orders') Object.assign(S.o, { status: v, q: '', sel: '' }); else Object.assign(S.f, NOFILTER, { state: v }); panel.dataset.tab = ''; show(tab) },
    group: arg => { const n = arg.indexOf(':'); Object.assign(S.f, NOFILTER, { [arg.slice(0, n)]: arg.slice(n + 1) }); panel.dataset.tab = ''; show('products') },
    open: openOrder,
    close: () => { (S.tab === 'customers' ? S.c : S.o).sel = ''; paint() },
    customer: openCustomer,
    custcsv: () => download(`customers-${day(new Date())}.csv`, customerCSV()),
    ask: a => { S.o.ask = a; paint() },
    unask: () => { S.o.ask = ''; paint() },
    paid: () => { const o = S.orders.get(S.o.sel); orderAction('paid', () => setStatus(o.id, 'paid', { paidAt: new Date().toISOString(), paid: o.total, shipPaid: shipOf(o) ?? 0 })) },
    saveship: saveShip,
    invoice: () => { const o = S.orders.get(S.o.sel); orderAction('invoice', () => createInvoices(o)) },
    ship: () => { const id = S.o.sel; orderAction('ship', () => setStatus(id, 'shipped', { resi: S.o.resi.trim() })) },
    done: () => { const id = S.o.sel; orderAction('done', () => setStatus(id, 'done')) },
    cancel: () => { const id = S.o.sel; orderAction('cancel', () => setStatus(id, 'cancelled')) },
    inerp: () => markInErp(S.o.sel),
    ...sync.act,
    ...erpCard.act,
    erp: () => copy(erpJSON(S.orders.get(S.o.sel), S.inv.get(S.o.sel))),
    picklist: () => copy(pickList(S.orders.get(S.o.sel), S.inv.get(S.o.sel))),
    csv: () => download(S.o.sel + '.csv', csv(S.orders.get(S.o.sel), S.inv.get(S.o.sel))),
    move: arg => {
      const [scope, b, dir] = arg.split(':'), base = scope === 'set' ? (S.draft || S.settings).prio : prioOf(S.orders.get(S.o.sel)), prio = [...base], n = prio.indexOf(b), m = n + +dir;
      if (m < 0 || m >= prio.length) return;
      [prio[n], prio[m]] = [prio[m], prio[n]];
      if (scope === 'set') S.draft = { mode: S.settings.mode, ...S.draft, prio }; else S.o.prio = prio;
      paint();
    },
    saveset: saveSettings,
    resetset: () => { S.draft = null; paint() },
    page: arg => { const [name, d] = arg.split(':'); S[name].page += +d; paint() },
    toggle: c => savePrice(c, { hide: !D.by.get(c).hide }),
    reset: c => savePrice(c, { p: DEL }),
    wh: c => { S.k.open.delete(c) || S.k.open.add(c); paint() },
    bulk: prepareBulk,
    bulkyes: applyBulk,
    bulkno: () => { S.pending = null; paintConfirm() },
    impyes: applyImport,
    impno: () => { S.imp = null; const f = $('#stockfile', root); if (f) f.value = ''; paintImport() },
    photo: c => openPhoto(c),
    phclose: () => dlg().close(),
    phwhite: () => ph?.ctx && whiten(+$('#ph-tol', dlg()).value),
    phundo: () => { const img = ph?.history.pop(); if (img) ph.ctx.putImageData(img, 0, 0); $('#ph-undo', dlg()).disabled = !ph?.history.length },
    phsave: () => savePhoto(false),
    phremove: () => savePhoto(true),
    phskip: nextPhoto,
  };
  const on = (type, fn, extra) => root.addEventListener(type, fn, { signal: abort.signal, ...extra });
  on('click', e => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) ACT[b.dataset.act](b.dataset.arg) });
  on('input', e => {
    const el = e.target, d = el.dataset;
    if (d.filter?.endsWith(':q')) { const name = d.filter[0]; clearTimeout(searchTimer); searchTimer = setTimeout(() => { S[name].q = el.value; S[name].page = 0; repage(name) }, 120) }
    else if ('resi' in d) S.o.resi = el.value;
    else if ('shipfee' in d) S.o.ship = el.value;
    else if ('stockdate' in d && S.imp) S.imp.date = el.value;
  });
  on('change', e => {
    const el = e.target, d = el.dataset;
    if (d.filter && !d.filter.endsWith(':q')) { const [name, key] = d.filter.split(':'); S[name][key] = el.value; S[name].page = 0; repage(name) }
    else if (d.mode) { if (d.mode === 'set') S.draft = { prio: S.settings.prio, ...S.draft, mode: el.value }; else S.o.mode = el.value; paint() }
    else if (d.pick) { el.checked ? S.picked.add(d.pick) : S.picked.delete(d.pick); S.pending = null; paintConfirm(); paint() }
    else if ('pickpage' in d) { for (const c of pageKeys(S.f)) el.checked ? S.picked.add(c) : S.picked.delete(c); S.pending = null; paintConfirm(); paint() }
    else if ('slot' in d) sync.setSlot(d.slot, el.value);
    else if ('erpcus' in d) erpCard.choose(el.value);
    else if ('scope' in d) { S.scope = el.value; S.pending = null; paintConfirm() }
    else if ('stockfile' in d) { if (el.files[0]) loadReport(el.files[0]) }
    else if ('phfile' in d) { if (el.files[0]) loadPhoto(el.files[0]) }
    else if ('multi' in d) {
      const files = [...el.files], ok = files.filter(f => D.by.has(f.name.match(CODE)?.[0].toUpperCase())); el.value = '';
      if (ok.length < files.length) toast(`${files.length - ok.length} ${t('berkas tidak cocok dengan kode barang', 'files do not match an item code')}`);
      if (ok.length) { ph = { queue: ok }; nextPhoto() }
    }
  });
  on('keydown', e => {
    const d = e.target.dataset; if (!d?.price) return;
    if (e.key === 'Enter') { e.preventDefault(); commitPrice(e.target) }
    else if (e.key === 'Escape') { const i = D.by.get(d.price); e.target.value = i.price ? num(i.price) : '' }
  });
  on('focusout', e => { if (e.target.dataset?.price && e.target.isConnected) commitPrice(e.target) });
  on('pointerdown', dragErase);
  on('paste', e => { const f = [...e.clipboardData?.files || []].find(f => f.type.startsWith('image/')); if (f && dlg().open) { e.preventDefault(); loadPhoto(f) } });
  on('dragover', e => { if (dlg().open) e.preventDefault() });
  on('drop', e => { if (!dlg().open) return; e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) loadPhoto(f) });
  dlg().addEventListener('close', () => ph = null, { signal: abort.signal });

  watch('private', readPrivate);
  watch('prices', docs => { for (const d of docs) { const x = d.data() || {}; Object.assign(S.over, x); applyPrices(x) } });
  watch('orders', docs => { S.orders = readOrders(docs) });
  watch('customers', docs => { S.customers = readCustomers(docs) });
  watch('ostate', docs => { S.ostate = new Map(docs.map(d => [d.id, d.data() || {}])) });
  watch('catalog', () => loadItems().then(fresh => { if (!fresh || dead) return; // the sync changed items or prices
    applyPrices(S.over); if (S.chunkOf.size) applyStock(totals(S.stock)); refilter(S.f); refilter(S.k); soon() }, e => console.warn(e)));
  for (const k of ['assets', 'downloads']) Promise.resolve(P[k]).then(v => { if (v && !dead) { S[k] = v; soon() } });
  Promise.resolve(erp).then(v => { if (!dead) { S.erp = v; soon() } });
  Promise.resolve(payment).then(v => { if (!dead) { S.payment = v; soon() } });
  show(location.hash === '#sync' ? 'sync' : 'home');

  return { reset, destroy() {
    dead = true; bar.destroy(); clearTimeout(paintTimer); clearTimeout(searchTimer); abort.abort();
    for (const u of unsubs) u?.();
    if (dlg()?.open) dlg().close();
    root.innerHTML = ''; root.classList.remove('seller');
  } };
}
