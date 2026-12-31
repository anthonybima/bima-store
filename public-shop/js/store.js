import { me as buyer, keep, adopt, contactFields, field, shipTo, contact, taxFields, taxValues, pgAccount, type as typed, submitAccount, wipe, forget, waStep } from './account.js';
import { api } from './api.js';
import { $, $$, esc, store, lang, setLang, t, num, rp, WA, CATS, catName, logo, STATUS, D, loadCatalog, loadItems, applyPrices, applyStock, photo, photoTag, cart, toast, fitYears, noteText, fitTypes, countModels, jumpTo, jumpBar } from './core.js';

const PAGE = 24, STEPS = 28;
const F = { q: '', cat: '', brands: new Set(), make: '', model: '', year: '', type: '', stated: false, lo: 0, hi: 100, priced: false, sort: 'rel', ...store.get('f', {}) }; F.brands = new Set(F.brands); F.q = '';
let view = [], shown = 0, fav = new Set(store.get('fav', [])), car = null, fbq = '', pickMake = '', pickQ = '', skipped = false, max = 1e7;
const session = { config: {}, me: { orders: [] } };
const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;
const ico = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const wa = m => `https://wa.me/${WA}?text=${encodeURIComponent(m)}`;
const pic = i => { const p = photo(i), l = logo(i.brand);
  return (p ? photoTag(p) : l ? `<img class="lg" src="${l}" alt="" loading="lazy">` : `<span class="nm">${esc(i.brand)}</span>`) + (p && !p.own ? `<small>${t('Ilustrasi', 'Illustration')}</small>` : '') };
const ask = (i, cls = 'buy') => `<a class="${cls}" target="_blank" rel="noopener" href="${wa(`Halo Bima Bearindo Jaya, saya ingin menanyakan:\n• ${i.title} ${i.name} (${i.c})\nchat from website`)}">${ico('chat')}${i.price > 0 ? t('Tanya stok', 'Ask stock') : t('Tanya harga', 'Ask price')}</a>`;
const buy = i => i.price > 0 ? (i.stock > 0 ? `<button type="button" class="buy${cart.q[i.c] ? ' in' : ''}" data-buy="${i.c}" aria-label="${t('Tambah ke keranjang', 'Add to cart')}, ${rp(i.price)}">${ico('basket')}${rp(i.price)}</button>` : `<b>${rp(i.price)}</b>${ask(i)}`) : ask(i);
const heart = i => `<button type="button" class="hb" data-fav="${i.c}" aria-pressed="${fav.has(i.c)}" aria-label="${t('Favorit', 'Favourite')}">${ico('heart')}</button>`;
const card = i => `<article class="x-card" data-c="${i.c}"><div class="ph">${pic(i)}</div>${heart(i)}<div class="ct">${i.stock > 0 && i.stock <= 2 ? `<span class="x-badge">${t('Sisa', 'Only')} ${i.stock}${lang === 'en' ? ' left' : ''}</span>` : ''}<h3><button type="button" data-open="${i.c}">${esc(i.title)}</button></h3><p class="pn">${esc(i.name)}</p>${carLine(i)}<div class="pp">${i.price > 0 && i.base > i.price ? `<del>${rp(i.base)}</del>` : ''}${buy(i)}</div></div></article>`;

// ---------- cars
const model = () => D.models.find(m => m.key === F.model);
const inYear = (f, y) => f[1] && f[1] <= y && y <= f[2];
/** The item's fits that match the chosen vehicle; `skip` leaves one choice out. */
function carFits(i, skip) { const m = F.model && D.models.findIndex(x => x.key === F.model), y = skip !== 'year' && +F.year, ty = skip !== 'type' && F.type;
  return i.fits.filter(f => (F.model ? f[0] === m : !F.make || D.models[f[0]].make === F.make) && (!y || (!f[1] && !F.stated) || inYear(f, y)) && (!ty || fitTypes(f[3]).includes(ty))) }
const hasCar = () => F.make || F.model || F.year;
const exact = i => +F.year && carFits(i).some(f => f[1]) ? 1 : 0;
const fitName = f => { const m = D.models[f[0]]; return `${m.make} ${m.name.startsWith(m.make + ' ') ? m.name.slice(m.make.length + 1) : m.name}` };
function carLine(i) { // one line of cars on a card
  if (hasCar()) { const L = carFits(i), f = L.find(f => f[1]) || L[0]; if (!f) return ''; const y = fitYears(f);
    return `<p class="ap">${esc([D.models[f[0]].name, noteText(f[3])].filter(Boolean).join(' · '))}${y ? ` · <b>${y}</b>` : F.year ? ` · ${t('tahun tidak disebut', 'year not stated')}` : ''}</p>` }
  const n = [...new Set(i.fits.map(f => D.models[f[0]].name))]; return n.length ? `<p class="ap">${esc(n.slice(0, 3).join(', '))}${n.length > 3 ? ` +${n.length - 3}` : ''}</p>` : '' }
function carList(i) { // every car of an item, by make; press one to shop for that car
  if (!i.fits.length) return i.app ? `<h3 class="fh">${t('Cocok untuk', 'Fits')}</h3><p>${esc(i.app)}</p>` : '';
  const seen = new Set(), rows = i.fits.filter(f => { const k = f[0] + '|' + f[1] + '|' + f[2] + '|' + f[3]; return !seen.has(k) && seen.add(k) }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const li = f => `<li><button type="button" data-model="${esc(D.models[f[0]].key)}"><b>${esc(fitName(f))}</b><span>${esc(noteText(f[3]))}</span><em>${fitYears(f) || '–'}</em></button></li>`;
  return `<h3 class="fh">${t('Cocok untuk', 'Fits')} (${rows.length})</h3><ul class="fits">${rows.slice(0, 8).map(li).join('')}</ul>${rows.length > 8 ? `<details><summary>${t(`Lihat ${rows.length - 8} mobil lagi`, `${rows.length - 8} more cars`)}</summary><ul class="fits">${rows.slice(8).map(li).join('')}</ul></details>` : ''}<p class="mut">${t('Tahun hanya ditulis bila ada di data kami (– berarti tidak disebut). Cocokkan nomor part sebelum memesan.', 'Years appear only when our data states them (– means not stated). Match the part number before ordering.')}</p>` }
const shown0 = () => D.items.filter(i => !i.hide);
function setCar(o, keepCat) { // choose or change the vehicle: {make, model, year, type}
  Object.assign(F, { type: '', year: '', stated: false }, o); if (F.model) { F.make = F.model.split('|')[0]; pickMake = F.make } if (!keepCat) F.cat = ''; skipped = !F.model && skipped; stage(); pills(); refresh() }
function yearList() { // every year, with the number of items that state it
  const now = new Date().getFullYear(), n = {}; let first = 1970;
  for (const i of shown0()) { const Y = new Set(); for (const f of carFits(i, 'year')) if (f[1]) for (let y = f[1]; y <= Math.min(f[2], now); y++) Y.add(y); for (const y of Y) { n[y] = (n[y] || 0) + 1; first = Math.min(first, y) } }
  return Array.from({ length: now - first + 1 }, (_, k) => [now - k, n[now - k] || 0]) }
function typeList() { if (!F.model) return []; const c = {}; for (const i of shown0()) for (const x of new Set(carFits(i, 'type').flatMap(f => fitTypes(f[3])))) c[x] = (c[x] || 0) + 1; return Object.entries(c).filter(x => x[1] > 1 || x[0] === F.type).sort((a, b) => b[1] - a[1]).slice(0, 30) }
const opt = (v, l, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;
const yearSel = id => `<select id="${id}" data-veh="year" aria-label="${t('Tahun', 'Year')}">${opt('', t('Semua tahun', 'All years'))}${yearList().map(([y, n]) => opt(y, n ? `${y} (${num(n)})` : y, +F.year === y)).join('')}</select>`;
const typeSel = id => { const L = typeList(); return L.length ? `<select id="${id}" data-veh="type" aria-label="${t('Tipe atau mesin', 'Type or engine')}">${opt('', t('Semua tipe', 'All types'))}${L.map(([x, n]) => opt(x, `${noteText(x)} (${n})`, F.type === x)).join('')}</select>` : '' };
function vehicle() { // filter column
  if (!D.models.length) return; const n = countModels(shown0()), by = {}; D.models.forEach((m, k) => by[m.make] = (by[m.make] || 0) + n[k]);
  const makes = Object.keys(by).filter(m => by[m]).sort((a, b) => by[b] - by[a]), mods = D.models.map((m, k) => [m, n[k]]).filter(([m, c]) => c && m.make === F.make).sort((a, b) => a[0].name.localeCompare(b[0].name));
  $('#veh').innerHTML = `<select id="v-make" data-veh="make" aria-label="${t('Merek mobil', 'Car make')}">${opt('', t('Semua kendaraan', 'All vehicles'))}${makes.map(m => opt(m, m, F.make === m)).join('')}</select>
  <select id="v-model" data-veh="model" aria-label="Model"${F.make ? '' : ' disabled'}>${opt('', F.make ? t('Semua model', 'All models') : t('Pilih merek mobil dulu', 'Choose a make first'))}${mods.map(([m, c]) => opt(m.key, `${m.name} (${num(c)})`, F.model === m.key)).join('')}</select>${yearSel('v-year')}${typeSel('v-type')}
  ${F.year ? `<label class="ck"><span>${t('Hanya yang menyebut tahun', 'Only items that state a year')}</span><input type="checkbox" id="v-stated"${F.stated ? ' checked' : ''}></label>` : ''}` }
// step 1 choose the car, step 2 choose the part on the 3D car
const folded = () => $('.carband').classList.contains('fold');
function stage() {
  const ready = D.items.length > 0, m = model(), parts = ready && (m || skipped || !D.models.length); $('.carband').classList.toggle('parts', !!parts);
  $('#steps').innerHTML = [[t('Pilih mobil', 'Choose the car'), !parts], [t('Pilih bagian', 'Choose the part'), parts]].map(([l, on], k) => `<li${on ? ' aria-current="step"' : ''}><i>${k + 1}</i>${l}</li>`).join('');
  $('#ch').textContent = m ? `${m.make} ${m.name.replace(m.make + ' ', '')}` : parts ? t('Klik bagian mobil, temukan suku cadangnya', 'Click a part of the car to find its spares') : t('Mobil apa yang Anda pakai?', 'Which car do you drive?');
  $('#cara').innerHTML = `${folded() ? '' : (m ? yearSel('c-year') + typeSel('c-type') : '') + (parts && D.models.length ? `<button type="button" class="ghost" data-repick>${ico('car')}${m ? t('Ganti mobil', 'Change car') : t('Pilih mobil', 'Choose a car')}</button>` : ready && D.models.length ? `<button type="button" class="ghost" data-skip>${t('Lewati, semua mobil', 'Skip, all cars')}</button>` : '')}<button type="button" class="ghost" data-fold aria-expanded="${!folded()}">${folded() ? t('Tampilkan', 'Show') : t('Sembunyikan', 'Hide')}</button>`;
  $('#pick').innerHTML = parts || folded() ? '' : ready ? picker() : `<div class="mods">${'<div class="sk"></div>'.repeat(20)}</div>`; if (parts && !folded()) { loadCar(); car?.resize() } }
function modelBars(make, q) { const n = countModels(shown0()), Q = q.toUpperCase(), L = D.models.map((m, k) => [m, n[k]]).filter(([m, c]) => c && (Q ? `${m.make} ${m.name}`.toUpperCase().replace(/-/g, '').includes(Q.replace(/-/g, '')) : m.make === make)).sort((a, b) => b[1] - a[1]), top = L[0]?.[1] || 1;
  return L.length ? L.map(([m, c]) => `<button type="button" data-model="${esc(m.key)}"><b>${esc(m.name)}${Q ? ` <small>${esc(m.make)}</small>` : ''}</b><span>${num(c)}</span><i style="width:${Math.max(3, c / top * 100)}%"></i></button>`).join('') : `<p class="mut">${t('Model tidak ditemukan', 'No model found')}</p>` }
function makeList() { const n = countModels(shown0()), c = {}; D.models.forEach((m, k) => c[m.make] = (c[m.make] || 0) + n[k]); return Object.entries(c).filter(x => x[1]).sort((a, b) => b[1] - a[1]).map(x => x[0]) }
function picker() { const M = makeList(); if (!M.includes(pickMake)) pickMake = M.includes(F.make) ? F.make : M[0];
  return `<div class="pkh"><div class="mks" role="group" aria-label="${t('Merek mobil', 'Car make')}">${M.map(m => `<button type="button" data-pm="${esc(m)}" aria-pressed="${!pickQ && m === pickMake}">${esc(m)}</button>`).join('')}</div><input id="pq" class="fq" type="search" autocomplete="off" value="${esc(pickQ)}" placeholder="${t('Cari model, mis. Avanza', 'Search a model, e.g. Avanza')}" aria-label="${t('Cari model mobil', 'Search car models')}"></div><div class="mods" id="mods">${modelBars(pickMake, pickQ)}</div>` }
function pgCars() { return `<h1>${t('Suku cadang menurut mobil', 'Parts by car')}</h1>${makeList().map(m => `<h2>${esc(m)}</h2><div class="mods">${modelBars(m, '')}</div>`).join('')}` }

// ---------- filters
const toP = x => x <= 0 ? 0 : x >= 100 ? Infinity : Math.round(Math.exp(Math.log(1e3) + (Math.log(max) - Math.log(1e3)) * x / 100) / 1e3) * 1e3;
const pos = p => p <= 1e3 ? 0 : Math.min(99.9, (Math.log(p) - Math.log(1e3)) / (Math.log(max) - Math.log(1e3)) * 100);
function pass(skip) { // items that pass every filter except `skip`
  const w = F.q.toUpperCase().split(/\s+/).filter(Boolean) , cars = skip !== 'car' && hasCar(), lo = toP(F.lo), hi = toP(F.hi), pf = skip !== 'price' && (F.lo > 0 || F.hi < 100);
  return D.items.filter(i => !i.hide && (skip === 'cat' || !F.cat || i.cat === F.cat) && (skip === 'brand' || !F.brands.size || F.brands.has(i.brand)) && (!cars || carFits(i).length > 0) && (!F.priced || i.price > 0) && (!pf || (i.price >= lo && i.price <= hi && i.price > 0)) && w.every(x => i.hay.includes(x)));
}
const SORT = { rel: (a, b) => exact(b) - exact(a) || (b.stock > 0) - (a.stock > 0) || (b.price > 0) - (a.price > 0) || !!photo(b)?.own - !!photo(a)?.own, lo: (a, b) => (a.price || 1e12) - (b.price || 1e12), hi: (a, b) => b.price - a.price, st: (a, b) => b.stock - a.stock };
// default order mixes brands and part types so the first screen shows the range
function mix(a) { if (F.q || F.model || F.year || F.sort !== 'rel') return a; const g = new Map(); for (const i of a) { const k = i.price > 0 && i.stock > 0 && i.ill ? i.ill : '~'; g.has(k) ? g.get(k).push(i) : g.set(k, [i]) }
  const rest = g.get('~') || []; g.delete('~'); const L = [...g.values()].sort((x, y) => y.length - x.length), out = []; for (let n = 0; out.length < 240 && L.some(x => x[n]); n++) for (const x of L) if (x[n]) out.push(x[n]); const s = new Set(out); return [...out, ...a.filter(i => !s.has(i))] }
const stated0 = n => n ? t(`${num(n)} menyebut tahun ${F.year}, tampil lebih dulu`, `${num(n)} state ${F.year}, shown first`) : t(`tahun ${F.year} tidak disebut di data, tanyakan dulu`, `no item states ${F.year}, please ask first`);
function refresh(keep) {
  view = mix(pass().sort(SORT[F.sort])); const n = keep ? Math.max(PAGE, shown) : PAGE;
  $('#cnt').textContent = `${num(view.length)} ${t('barang', 'items')}` + (hasCar() ? ` · ${[model()?.name || F.make, F.year, F.type && noteText(F.type)].filter(Boolean).join(' ')}` : '') + (F.cat ? ` · ${catName(F.cat)}` : '') + (F.year && !F.stated ? ` · ${stated0(view.filter(exact).length)}` : '') + (F.brands.size ? ` · ${[...F.brands].slice(0, 3).join(', ')}` : '');
  $('#grid').innerHTML = view.length ? view.slice(0, n).map(card).join('') : `<div class="x-none"><h2>${t('Tidak ada barang yang cocok', 'No items match')}</h2><p class="mut">${t('Coba nomor part yang lebih pendek, atau hapus filter.', 'Try a shorter part number, or clear the filters.')}</p><button type="button" class="x-btn" data-clear>${t('Hapus filter', 'Clear filters')}</button></div>`;
  shown = Math.min(n, view.length); side(); vehicle(); pills(); etalase(); more0();
  store.set('f', { ...F, q: '', brands: [...F.brands] });
}
function more0() { const b = $('#moreb'); b.hidden = shown >= view.length; b.textContent = t(`Tampilkan ${PAGE} lagi`, `Show ${PAGE} more`) }
function more() { $('#grid').insertAdjacentHTML('beforeend', view.slice(shown, shown += PAGE).map(card).join('')); shown = Math.min(shown, view.length); more0() }
function side() {
  const pr = pass('price').filter(i => i.price > 0).map(i => i.price).sort((a, b) => a - b), h = Array(STEPS).fill(0);
  for (const p of pr) h[Math.min(STEPS - 1, pos(p) / 100 * STEPS | 0)]++; const top = Math.max(1, ...h);
  $('#hist').innerHTML = h.map((n, k) => `<i class="${(k + 1) / STEPS * 100 > F.lo && k / STEPS * 100 < F.hi ? 'in' : ''}" style="height:${n / top * 100}%"></i>`).join('');
  $('#med').textContent = pr.length ? `${t('Harga tengah', 'Median price')} ${rp(pr[pr.length >> 1])}` : t('Belum ada harga', 'No prices yet'); range();
  const c = {}; for (const i of pass('brand')) c[i.brand] = (c[i.brand] || 0) + 1;
  const L = Object.entries(c).filter(b => b[0] !== '-').sort((a, b) => F.brands.has(b[0]) - F.brands.has(a[0]) || !!logo(b[0]) - !!logo(a[0]) || b[1] - a[1]);
  $('#brands').innerHTML = L.filter(([b]) => b.toUpperCase().includes(fbq.toUpperCase())).slice(0, 200).map(([b, n]) => `<label class="ck">${logo(b) ? `<img src="${logo(b)}" alt="">` : `<span class="bl">${esc(b.slice(0, 4))}</span>`}<span>${esc(b)} <small>${num(n)}</small></span><input type="checkbox" value="${esc(b)}"${F.brands.has(b) ? ' checked' : ''}></label>`).join('') || `<p class="mut">${t('Merek tidak ada pada pilihan ini', 'No such brand in this selection')}</p>`;
}
function range() { $('#lo').value = F.lo; $('#hi').value = F.hi; const f = $('#fill'); f.style.insetInlineStart = F.lo + '%'; f.style.insetInlineEnd = 100 - F.hi + '%'; $('#lov').textContent = F.lo ? rp(toP(F.lo)) : 'Rp 0'; $('#hiv').textContent = F.hi < 100 ? rp(toP(F.hi)) : t('Tanpa batas', 'No limit') }
function setCat(k, fromCar) { F.cat = F.cat === k && !fromCar ? '' : k; refresh(); car?.focus(F.cat || null); if (fromCar && F.cat) toResults() }
const toResults = () => setTimeout(() => jumpTo($('.bar')), 60);
function catCounts() { const c = {}; for (const i of pass('cat')) c[i.cat] = (c[i.cat] || 0) + 1; return c }
function pills() { const c = catCounts(); car?.setCounts(c); $('#cats').innerHTML = [['', 'Semua kategori', 'All categories'], ...CATS].map(([k, a, b]) => `<button type="button" data-cat="${k}" aria-pressed="${F.cat === k}"${k && !c[k] && D.items.length ? ' class="zero"' : ''}>${t(a, b)}${k && D.items.length ? ` <small>${num(c[k] || 0)}</small>` : ''}</button>`).join('') }

// ---------- 3D car, loaded after the shop is usable
async function loadCar() {
  const el = $('#car'); if (folded() || !$('.carband').classList.contains('parts') || car || el.dataset.busy) return; el.dataset.busy = 1;
  try { const { mountCar } = await import('./car3d.js'); el.textContent = ''; const counts = catCounts();
    car = await mountCar(el, { onPick: k => setCat(k, true), labels: Object.fromEntries(CATS.map(c => [c[0], t(c[1], c[2])])), counts, reduced }); car.setCounts(catCounts()); if (F.cat) car.focus(F.cat) }
  catch (e) { console.warn('car', e); el.innerHTML = `<p class="wait">${t('Model 3D tidak bisa dibuka di perangkat ini. Pakai tombol kategori di atas.', 'The 3D model cannot run on this device. Use the category buttons above.')}</p>` }
  delete el.dataset.busy;
}

// ---------- item
function open(c) { const i = D.by.get(c); if (!i) return; const n = Math.max(1, cart.q[c] || 1), row = (a, b) => b ? `<dt>${a}</dt><dd>${esc(b)}</dd>` : '';
  const alt = i.oem && i.oem.length > 4 ? D.items.filter(x => x !== i && !x.hide && x.oem === i.oem && x.type === i.type).slice(0, 8) : [];
  $('#dlg').innerHTML = `<button type="button" class="dx" data-x aria-label="${t('Tutup', 'Close')}">${ico('x')}</button><div class="dt"><div><div class="ph">${pic(i)}</div>${photo(i)?.own ? `<p class="mut" style="margin-top:8px">${t('Foto dapat menampilkan ukuran lain. Ikuti nama dan kode barang.', 'The photo may show another size. Go by the item name and code.')}</p>` : `<p class="mut" style="margin-top:8px">${t('Foto asli barang ini belum dipasang. Cocokkan nomor part-nya.', 'The real photo of this item is not up yet. Match the part number.')}</p>`}</div><div>
  <h2 id="dt">${esc(i.title)}</h2><p class="mut" style="font-size:16px;margin:6px 0 12px">${esc(i.name)}</p>${i.price > 0 ? `<p class="big">${rp(i.price)} <span class="mut">/ ${esc(i.unit)}</span></p>` : `<p class="big">${t('Tanya harga', 'Ask for the price')}</p>`}
  <dl>${row(t('Merek', 'Brand'), i.brand)}${row(t('Kode lain', 'Other part no.'), i.oem)}${row(t('Satuan', 'Unit'), i.unit)}${row(t('Stok', 'Stock'), i.stock > 0 ? `${num(i.stock)} ${i.unit}` : t('Tanyakan ke penjual', 'Ask the seller'))}${row(t('Kode barang', 'Item code'), i.c)}</dl>
  <div class="act">${i.price > 0 && i.stock > 0 ? `<span class="qty"><button type="button" data-q="-1" aria-label="−1">−</button><input id="dq" inputmode="numeric" value="${n}" aria-label="${t('Jumlah', 'Quantity')}"><button type="button" data-q="1" aria-label="+1">+</button></span><button type="button" class="x-btn" data-put="${c}">${cart.q[c] ? t('Perbarui keranjang', 'Update cart') : t('Masuk keranjang', 'Add to cart')}</button>` : ask(i, 'x-btn')}<button type="button" class="x-btn alt" data-car="${i.cat}">${ico('car')}${t('Lihat di mobil', 'Show on the car')}</button></div>
  ${carList(i)}
  ${alt.length ? `<h3 style="margin:20px 0 6px;font-size:16px">${t('Nomor part sama, merek lain', 'Same part number, other brands')}</h3><div class="alts">${alt.map(x => `<button type="button" data-open="${x.c}"><b>${esc(x.brand)}</b>${x.price > 0 ? rp(x.price) : t('Tanya harga', 'Ask price')}</button>`).join('')}</div>` : ''}</div></div>`;
  if (!$('#dlg').open) $('#dlg').showModal(); $('#dlg').scrollTop = 0 }

// ---------- pages
const line = (i, q, r) => `<div class="ln" data-c="${i.c}"><div class="ph">${pic(i)}</div><div><h3>${esc(i.title)}</h3><p class="mut">${esc(i.name)} · ${i.c}</p><p class="mut">${rp(i.price)} / ${esc(i.unit)}</p></div><div class="r">${r}</div></div>`;
const empty = (h, p) => `<div class="x-none"><h2>${h}</h2><p class="mut">${p}</p><a class="x-btn" href="#shop">${t('Lihat barang', 'Browse items')}</a></div>`;
const total = L => L.reduce((a, l) => a + l.q * l.i.price, 0);
function pgCart() { const L = cart.lines();
  if (!L.length) return `<h1>${t('Keranjang', 'Cart')}</h1>` + empty(t('Keranjang masih kosong', 'Your cart is empty'), t('Barang yang Anda pilih muncul di sini.', 'Items you add appear here.'));
  const T = total(L), ship = buyer.delivery !== 'pickup';
  return `<h1>${t('Keranjang', 'Cart')}</h1><div class="x-two"><div class="page"><div class="box">${L.map(({ i, q }) => line(i, q, `<b>${rp(q * i.price)}</b><span class="qty"><button type="button" data-cq="-1" aria-label="−1">−</button><input value="${q}" inputmode="numeric" data-ci id="ci-${i.c}" aria-label="${t('Jumlah', 'Quantity')} ${esc(i.name)}"><button type="button" data-cq="1" aria-label="+1">+</button></span>`)).join('')}</div>
  <div class="box"><h2 style="margin-bottom:12px">${t('Data penerima', 'Recipient')}</h2><form class="co" id="co"><div class="f seg">${dlv()}</div>${contactFields(ship)}<label class="ck f"><input type="checkbox" id="b-faktur"${buyer.faktur ? ' checked' : ''}><span>${t('Minta faktur pajak', 'Request a tax invoice (faktur pajak)')}</span></label>${buyer.faktur ? taxFields(true, taxValues()) : ''}<p class="mut f">${t('Tanpa faktur pajak, invoice dibuat atas nama CASH.', 'Without a faktur pajak, the invoice is made out to CASH.')}</p>${field('note', t('Catatan (boleh kosong)', 'Note (optional)'), 'maxlength="240"', 'f')}</form></div></div>
  <div class="box"><h2>${t('Ringkasan', 'Summary')}</h2><div class="tot"><span>${t('Barang', 'Items')} (${num(L.reduce((a, l) => a + l.q, 0))})</span><span>${rp(T)}</span></div><div class="tot"><span>${t('Ongkos kirim', 'Shipping')}</span><span class="mut">${ship ? t('dikonfirmasi penjual', 'confirmed by the seller') : t('ambil di toko', 'pick up in store')}</span></div><div class="tot g"><span>Total</span><span>${rp(T)}</span></div>
  <p class="note" style="margin:12px 0">${!session.config.payment ? t('Bayar di muka. Barang diproses setelah pembayaran diterima. Penjual mengirim cara bayar lewat WhatsApp.', 'Prepaid. We process the order once payment arrives. The seller sends payment details on WhatsApp.') : ship ? t('Bayar di muka. Bayar online setelah penjual mengonfirmasi ongkos kirim.', 'Prepaid. Pay online after the seller confirms the shipping cost.') : t('Bayar di muka. Anda langsung membayar online setelah memesan.', 'Prepaid. You pay online right after ordering.')}</p><button class="x-btn x-wide" style="margin:0" form="co" id="place">${t('Buat pesanan', 'Place order')}</button><p class="mut" style="margin-top:10px">${t('Dengan memesan, Anda setuju data ini dipakai untuk memproses pesanan dan pengiriman.', 'By ordering, you agree that this data is used to process and deliver your order.')}</p></div></div>` }
const dlv = () => [['ship', 'Kirim', 'Deliver'], ['pickup', 'Ambil di toko', 'Pick up']].map(([k, a, b]) => `<button type="button" data-dl="${k}" aria-pressed="${(buyer.delivery || 'ship') === k}">${t(a, b)}</button>`).join('');
function pgOrders() { const L = session.me.orders;
  return `<h1>${t('Pesanan saya', 'My orders')}</h1>` + (L.length ? L.map(o => { const st = STATUS[o.status] || STATUS.wait; const due = session.config.payment && (o.status || 'wait') === 'wait', sum = (+o.total || 0) + (due && o.ship || 0); return `<div class="box"><div class="bh"><h2>${esc(o.id)}</h2><span class="st">${t(...st)}</span></div><p class="mut">${new Date(o.at).toLocaleString(lang === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short' })}${o.resi ? ` · Resi ${esc(o.resi)}` : ''}</p>${o.tax ? `<p class="mut">Faktur pajak: ${esc(o.tax.name)}, NPWP …${esc(o.tax.npwp.slice(-4))}</p>` : ''}${(o.items || []).map(x => { const i = D.by.get(x.c); return `<div class="tot"><span>${x.q | 0} × ${esc(i ? i.title + ' ' + i.name : x.c)}</span><span>${rp(x.q * x.p)}</span></div>` }).join('')}${due ? shipLines(o) : ''}<div class="tot g"><span>Total</span><span>${rp(sum)}</span></div>${(o.status || 'wait') === 'wait' ? `<div class="act">${due && o.payable ? payButton(o) : ''}<a class="x-btn${due ? ' alt' : ''}" target="_blank" rel="noopener" href="${wa(waText(o))}">${ico('chat')}${t('Kirim ke WhatsApp penjual', 'Send to the seller on WhatsApp')}</a></div>` : ''}</div>` }).join('') : empty(t('Belum ada pesanan', 'No orders yet'), t('Pesanan Anda dan statusnya muncul di sini.', 'Your orders and their status appear here.'))) }
function shipLines(o) {
  const goods = `<div class="tot"><span>${t('Barang', 'Items')}</span><span>${rp(+o.total || 0)}</span></div>`;
  return o.delivery !== 'ship' ? goods : `${goods}<div class="tot"><span>${t('Ongkos kirim', 'Shipping')}</span>${o.ship == null ? `<span class="mut">${t('menunggu ongkir dari penjual', "waiting for the seller's shipping cost")}</span>` : `<span>${rp(o.ship)}</span>`}</div>` }
const payButton = o => `<button type="button" class="x-btn" data-pay="${esc(o.id)}"${paying ? ' disabled' : ''}>${paying === o.id ? t('Membuka pembayaran…', 'Opening payment…') : t('Bayar sekarang', 'Pay now')}</button>${session.config.payment === 'sandbox' ? `<span class="mut">${t('MODE UJI', 'TEST MODE')}</span>` : ''}`;
function pgFav() { const L = [...fav].map(c => D.by.get(c)).filter(i => i && !i.hide); return `<h1>${t('Favorit', 'Favourites')}</h1>` + (L.length ? `<div class="grid">${L.map(card).join('')}</div>` : empty(t('Belum ada favorit', 'No favourites yet'), t('Tekan ikon hati pada barang untuk menyimpannya.', 'Press the heart on an item to save it.'))) }
const waText = o => `Halo Bima Bearindo Jaya, pesanan website ${o.id}:\n${o.items.map(x => { const i = D.by.get(x.c); return `• ${x.q} ${i?.unit || ''} ${i?.name || ''} (${x.c}) @ ${rp(x.p)}` }).join('\n')}\nTotal ${rp(o.total)}\n${o.name}, ${o.phone}\n${o.delivery === 'pickup' ? 'Ambil di toko' : o.address + ', ' + o.city}${o.note ? '\nCatatan: ' + o.note : ''}\nchat from website`;

// money step: never optimistic. The server sets the price and checks the stock; one key per cart makes a retry safe.
let orderKey = '', keyFor = '';
async function place(btn) {
  const L = cart.lines(); if (btn.disabled || !L.length) return; btn.disabled = true; btn.textContent = t('Menyimpan…', 'Saving…');
  const pickup = buyer.delivery === 'pickup', body = { name: buyer.name, phone: buyer.phone, ...(pickup ? { address: '', city: '' } : shipTo()), delivery: pickup ? 'pickup' : 'ship', note: buyer.note || '', items: L.map(l => ({ c: l.i.c, q: l.q })), total: total(L), profile: contact() };
  if (buyer.faktur) { const v = taxValues(); body.tax = { npwp: v.npwp, name: v.taxName, address: v.taxAddress } }
  const sig = JSON.stringify(body); if (sig !== keyFor) { keyFor = sig; orderKey = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('') }
  try { const o = await api.post('/api/orders', body, { 'Idempotency-Key': orderKey }); keyFor = ''; if (!session.me.orders.some(x => x.id === o.id)) session.me.orders.unshift(o); buyer.note = ''; keep(); cart.clear(); location.hash = '#orders';
    if (session.config.payment && pickup) return void pay(o.id);
    toast(session.config.payment ? t('Pesanan terkirim. Penjual mengonfirmasi ongkir dulu, lalu Anda bisa membayar.', 'Order sent. The seller confirms the shipping cost first, then you can pay.') : t('Pesanan terkirim. Menunggu pembayaran.', 'Order sent. Awaiting payment.')); loadMe() }
  catch (e) {
    const x = e.data || {}; if (x.error === 'stock' || x.error === 'price_changed') { await live(); for (const i of x.items || []) { const it = D.by.get(i.c); if (it) it.stock = i.available; if (cart.q[i.c] > i.available) cart.set(i.c, i.available) } route() }
    else { btn.disabled = false; btn.textContent = t('Buat pesanan', 'Place order') }
    toast(x.error === 'stock' ? t('Stok berubah. Jumlah sudah disesuaikan, periksa lagi.', 'Stock changed. Quantities were adjusted, please check.') : x.error === 'price_changed' ? t('Harga berubah. Periksa total lalu pesan lagi.', 'A price changed. Check the total and order again.') : e.status === 429 ? t('Terlalu sering. Coba lagi sebentar.', 'Too many tries. Wait a moment.') : t('Belum terkirim. Periksa isian dan koneksi, lalu coba lagi.', 'Not sent. Check the fields and your connection, then try again.')) }
}

// The server decides the amount; this only opens its payment page.
let paying = '';
async function pay(id) {
  if (paying) return; paying = id; route();
  try { location.assign((await api.post(`/api/orders/${id}/pay`, {})).url) }
  catch (e) {
    paying = ''; const x = e.data?.error;
    toast(x === 'stock' ? t('Stok barang pesanan ini sudah tidak cukup. Hubungi penjual.', 'There is no longer enough stock for this order. Contact the seller.') : x === 'shipping' ? t('Ongkos kirim berubah atau belum diisi. Periksa lagi.', 'The shipping cost changed or is not set yet. Please check.') : x === 'status' ? t('Status pesanan sudah berubah.', 'The order status has changed.') : e.status === 429 ? t('Terlalu sering. Coba lagi nanti.', 'Too many tries. Try again later.') : t('Pembayaran belum bisa dibuka. Coba lagi.', 'Payment could not be opened. Try again.'));
    loadMe() }
}
addEventListener('pageshow', e => { if (e.persisted && paying) { paying = ''; loadMe() } }); // back from the payment page

// ---------- routing and text
// ---------- brand showcase
const GENERIC = new Set(['TAIWAN', 'TWN', 'ORIGINAL', 'GEN', 'JAPAN', 'JPN', 'JPNART', 'OEM', 'CHINA', 'KOREA', '-']); // origin labels in the ERP, not makers
const generic = b => GENERIC.has(b) || /^TWN\b/.test(b);
let bq = '';
const brandCount = () => { const c = {}; for (const i of D.items) if (!i.hide && i.brand !== '-') c[i.brand] = (c[i.brand] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]) };
const tile = ([b, n]) => `<button type="button" class="bt" data-brand="${esc(b)}" aria-pressed="${F.brands.has(b)}">${logo(b) ? `<img src="${logo(b)}" alt="${esc(b)}" loading="lazy">` : `<b>${esc(b)}</b>`}<span>${esc(b)} · ${num(n)}</span></button>`;
function etalase() { $('#etl').innerHTML = brandCount().filter(b => logo(b[0])).slice(0, 36).map(tile).join('') }
function pgBrands() { const all = brandCount(), q = bq.toUpperCase(), L = all.filter(b => b[0].includes(q)), A = L.filter(b => logo(b[0])), B = L.filter(b => !logo(b[0]) && !generic(b[0])).sort((a, b) => a[0].localeCompare(b[0])), C = L.filter(b => !logo(b[0]) && generic(b[0]));
  const text = (h, X) => X.length ? `<h2>${h}</h2><div class="btx">${X.map(([b, n]) => `<button type="button" data-brand="${esc(b)}">${esc(b)} <span>${num(n)}</span></button>`).join('')}</div>` : '';
  return `<h1>${t('Etalase merek', 'Brand showcase')}</h1><label class="sr" for="bq">${t('Cari merek', 'Search brands')}</label><input id="bq" class="bqi" type="search" value="${esc(bq)}" placeholder="${t('Cari merek', 'Search brands')}" autocomplete="off"><div id="blist">${L.length ? (A.length ? `<div class="btg">${A.map(tile).join('')}</div>` : '') + text(t('Merek lain', 'Other brands'), B) + text(t('Tanpa merek pabrikan, menurut asal', 'By origin, no maker name'), C) : `<p class="mut">${t('Merek tidak ditemukan', 'No brand found')}</p>`}</div>` }
const NOCAR = { make: '', model: '', year: '', type: '', stated: false };
function pickBrand(b) { const on = F.brands.has(b) && F.brands.size === 1; Object.assign(F, { q: '', cat: '', ...NOCAR, lo: 0, hi: 100 }); skipped = false; stage(); F.brands = new Set(on ? [] : [b]); $('#q').value = ''; car?.focus(null); texts(); refresh(); if (location.hash === '#brands') location.hash = '#shop'; if (!on) toResults() }
function resetAll() { Object.assign(F, { q: '', cat: '', ...NOCAR, lo: 0, hi: 100, priced: false, sort: 'rel' }); F.brands.clear(); skipped = false; fbq = pickQ = pickMake = $('#q').value = $('#fbq').value = ''; texts(); refresh(); car?.focus(null) }

const PAGES = { cart: pgCart, orders: pgOrders, favorites: pgFav, account: () => pgAccount(session), brands: pgBrands, cars: pgCars };
function route() {
  const h = location.hash.slice(1), k = PAGES[h] ? h : 'shop';
  $('#v-shop').hidden = k !== 'shop'; $('#v-page').hidden = !PAGES[k];
  if (PAGES[k]) $('#v-page').innerHTML = `<div class="page">${PAGES[k]()}</div>`;
  $$('.x-links a').forEach(a => a.hash === '#' + k ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); if (k === 'shop') car?.resize();
}
function redraw(all) { // after live data: leave a page alone while someone types in it. `all`: the item list changed
  if (!$('#v-shop').hidden && (all === true || scrollY < 200)) refresh(true); else if (!$('#v-shop').hidden) $$('#grid .x-card').forEach(e => { const i = D.by.get(e.dataset.c), b = $('.pp', e); if (i && b) b.innerHTML = buy(i) });
  if (PAGES[location.hash.slice(1)] && !$('#v-page').contains(document.activeElement)) route(); badge() }
function badge() { const n = cart.lines().reduce((a, l) => a + l.q, 0), e = $('#cn'); e.hidden = !n; e.textContent = n > 99 ? '99+' : n }
function texts() {
  document.documentElement.lang = lang; $$('[data-t]').forEach(e => { const [a, b] = e.dataset.t.split('|'); e.textContent = t(a, b) });
  $('#lang').textContent = lang === 'id' ? 'EN' : 'ID'; $('#lang').setAttribute('aria-label', lang === 'id' ? 'English' : 'Bahasa Indonesia'); $('#q').placeholder = t('Cari nomor part, nama, atau kendaraan', 'Search part number, name or vehicle'); $('#q').setAttribute('aria-label', $('#q').placeholder);
  $('#pr').textContent = $('#br').textContent = 'Reset'; $('#fb').textContent = 'Filter'; $('#lo').setAttribute('aria-label', t('Harga terendah', 'Lowest price')); $('#hi').setAttribute('aria-label', t('Harga tertinggi', 'Highest price'));
  $('#jump').setAttribute('aria-label', t('Lompat ke bagian', 'Jump to section')); $('#jump .up').setAttribute('aria-label', t('Ke atas', 'Back to top'));
  $('#fbq').placeholder = t('Cari merek', 'Search brands');
  $('#sort').innerHTML = [['rel', 'Pilihan', 'Featured'], ['lo', 'Harga terendah', 'Lowest price'], ['hi', 'Harga tertinggi', 'Highest price'], ['st', 'Stok terbanyak', 'Most stock']].map(([k, a, b]) => `<option value="${k}"${F.sort === k ? ' selected' : ''}>${t(a, b)}</option>`).join('');
  $('#op').checked = F.priced; $('#dl').innerHTML = dlv(); stage(); pills() }

// ---------- events
addEventListener('hashchange', () => { route(); scrollTo(0, 0) }); addEventListener('cart', badge); addEventListener('prices', redraw);
document.addEventListener('click', e => {
  const b = e.target.closest('button,a'); if (!b) { const h = e.target.closest('.x-card .ph'); if (h) return open(h.parentNode.dataset.c); if (e.target === $('#dlg')) $('#dlg').close(); return } const d = b.dataset;
  if (d.buy) { cart.add(d.buy); b.classList.add('in'); toast(`${t('Masuk keranjang', 'Added to cart')} · ${cart.q[d.buy]} ${D.by.get(d.buy).unit}`) }
  else if (d.pay) pay(d.pay);
  else if (d.fav) { fav.has(d.fav) ? fav.delete(d.fav) : fav.add(d.fav); store.set('fav', [...fav]); b.setAttribute('aria-pressed', fav.has(d.fav)) }
  else if (d.open) open(d.open); else if ('x' in d) $('#dlg').close();
  else if (d.q) $('#dq').value = Math.max(1, (parseInt($('#dq').value) || 1) + +d.q);
  else if (d.put) { const i = D.by.get(d.put), n = parseInt($('#dq').value) || 1; cart.set(d.put, n); $('#dlg').close(); toast(n > i.stock ? t(`Stok hanya ${i.stock} ${i.unit}`, `Only ${i.stock} ${i.unit} in stock`) : t('Keranjang diperbarui', 'Cart updated')); redraw() }
  else if (d.car) { $('#dlg').close(); location.hash = '#shop'; fold(false); if (!F.model) skipped = true; stage(); F.cat = d.car; refresh(); car?.focus(F.cat); jumpTo($('.carband')) }
  else if (d.model) { $('#dlg').open && $('#dlg').close(); setCar({ model: d.model }); if (PAGES[location.hash.slice(1)]) location.hash = '#shop'; car?.focus(null); fold(false); stage(); setTimeout(() => jumpTo($('.carband')), 60) }
  else if (d.pm) { pickMake = d.pm; pickQ = ''; $('#pick').innerHTML = picker(); $(`[data-pm="${CSS.escape(d.pm)}"]`)?.focus() }
  else if ('repick' in d) { skipped = false; setCar({ ...NOCAR }); car?.focus(null) } else if ('skip' in d) { skipped = true; stage() }
  else if ('fold' in d) { fold(!folded()); stage(); $('[data-fold]').focus() }
  else if ('cat' in d && b.closest('#cats')) setCat(d.cat); else if (d.cq) { const c = b.closest('.ln').dataset.c; cart.set(c, (cart.q[c] || 0) + +d.cq); route() }
  else if (d.brand) pickBrand(d.brand); else if ('wipe' in d) wipe(b).then(ok => ok && loadMe()); else if ('out' in d) { b.disabled = true; api.post('/api/logout', {}).then(() => { forget(); loadMe() }, () => b.disabled = false) }
  else if (d.dl) { buyer.delivery = d.dl; keep(); $('#dl').innerHTML = dlv(); if (location.hash === '#cart') route() }
  else if ('clear' in d) resetAll();
  else if (b.matches('.brand') && !(e.ctrlKey || e.metaKey || e.shiftKey)) { clearTimeout(tq); resetAll(); scrollTo(0, 0) }
});
document.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'co') place($('#place')); if (e.target.id === 'acc') submitAccount($('#accs')).then(ok => ok && loadMe()); if (/^wa[12]$/.test(e.target.id)) waStep(e.target).then(ok => ok && loadMe()); if (e.target.id === 'sf') { clearTimeout(tq); find() } });
document.addEventListener('input', e => { if (/^(co|acc)$/.test(e.target.form?.id)) typed(e); if (e.target.id === 'pq') { pickQ = e.target.value.trim(); $('#mods').innerHTML = modelBars(pickMake, pickQ); $$('.mks button').forEach(b => b.setAttribute('aria-pressed', !pickQ && b.dataset.pm === pickMake)) } if (e.target.id === 'fbq') { fbq = e.target.value.trim(); side() } if (e.target.id === 'bq') { bq = e.target.value.trim(); const h = document.createElement('div'); h.innerHTML = pgBrands(); $('#blist').replaceWith($('#blist', h)) } });
document.addEventListener('change', e => { const v = e.target.dataset.veh; if (v) { const id = e.target.id, x = e.target.value; setCar(v === 'make' ? { ...NOCAR, make: x } : v === 'model' ? { model: x } : { year: F.year, type: F.type, stated: F.stated, [v]: x }, true); $('#' + id)?.focus() } if (e.target.id === 'v-stated') { F.stated = e.target.checked; refresh() } if (e.target.id === 'b-type') route(); if (e.target.id === 'b-faktur') { buyer.faktur = e.target.checked; route(); $('#b-faktur').focus() } if ('ci' in e.target.dataset) { cart.set(e.target.closest('.ln').dataset.c, parseInt(e.target.value) || 0); route() } });
let tq; const find = () => { F.q = $('#q').value.trim(); if (!PAGES[location.hash.slice(1)]) refresh(); else { location.hash = '#shop'; refresh() } };
$('#q').oninput = () => { clearTimeout(tq); tq = setTimeout(find, 140) };
$('#brands').onchange = e => { e.target.checked ? F.brands.add(e.target.value) : F.brands.delete(e.target.value); refresh() };
$('#lo').oninput = $('#hi').oninput = e => { let a = +$('#lo').value, b = +$('#hi').value; if (a > b - 4) e.target.id === 'lo' ? a = b - 4 : b = a + 4; F.lo = Math.max(0, a); F.hi = Math.min(100, b); range(); clearTimeout(tq); tq = setTimeout(refresh, 120) };
$('#pr').onclick = () => { F.lo = 0; F.hi = 100; refresh() }; $('#br').onclick = () => { F.brands.clear(); refresh() }; $('#vr').onclick = () => { skipped = false; setCar({ ...NOCAR }, true) };
$('#sort').onchange = e => { F.sort = e.target.value; refresh() }; $('#op').onchange = e => { F.priced = e.target.checked; refresh() };
$('#fb').onclick = () => $('#side').classList.toggle('open'); $('#moreb').onclick = more;
function fold(off) { $('.carband').classList.toggle('fold', off); store.set('caroff', off) }
$('#lang').onclick = () => { setLang(lang === 'id' ? 'en' : 'id'); texts(); refresh(true); route(); if (car?.destroy) { car.destroy(); car = null; loadCar() } };

jumpBar($('#jump'), k => { if (k === '.carband' && folded()) { fold(false); stage() } if (k === '#side') $('#side').classList.add('open') });

// ---------- start
const returned = location.search.includes('pay=return');
if (returned) history.replaceState(null, '', '/#orders');
$('#balls').innerHTML = Array.from({ length: 8 }, (_, k) => `<circle cx="${20 + 12.3 * Math.cos(k * Math.PI / 4)}" cy="${20 + 12.3 * Math.sin(k * Math.PI / 4)}" r="2.2"/>`).join('');
$('.carband').classList.toggle('fold', store.get('caroff', false)); delete F.mk; texts(); $('#grid').innerHTML = '<div class="sk"></div>'.repeat(8);
loadCatalog().then(() => { max = Math.max(1e6, D.items.map(i => i.price).sort((a, b) => a - b)[D.items.length * .998 | 0]); badge(); if (F.model && !model()) Object.assign(F, NOCAR); stage(); refresh(); route(); (window.requestIdleCallback || setTimeout)(loadCar); connect() })
  .catch(e => { console.error(e); $('#grid').innerHTML = `<div class="x-none"><h2>${t('Katalog gagal dimuat', 'The catalogue did not load')}</h2><p class="mut">${t('Periksa koneksi, lalu muat ulang halaman.', 'Check your connection, then reload the page.')}</p></div>` });
async function loadMe() { try { session.me = await api.get('/api/me'); if (session.me.profile) adopt(session.me.profile) } catch (e) { console.warn('me', e) } if (PAGES[location.hash.slice(1)]) route() }
async function afterPayment() { // ask the server to look the payment up, in case Midtrans' notice is late
  await loadMe(); await Promise.allSettled(session.me.orders.filter(o => o.payable).map(o => api.post(`/api/orders/${o.id}/check`, {}))); await loadMe() }
async function live() { // synced items, seller prices and free stock
  const [fresh, p, s] = await Promise.all([loadItems().catch(() => false), api.get('/api/prices'), api.get('/api/stock')]); for (const i of D.items) { i.price = i.base; i.hide = false; i.img = '' } applyPrices(p); applyStock(s.v, s.asof); redraw(fresh) }
async function connect() {
  api.get('/api/config').then(c => { session.config = c; if (location.hash === '#account' || (c.payment && PAGES[location.hash.slice(1)] && !$('#v-page').contains(document.activeElement))) route() }, () => { }); returned ? afterPayment() : loadMe();
  const tick = () => live().catch(e => console.warn('live', e)); await tick(); setInterval(() => document.hidden || tick(), 60000) }
