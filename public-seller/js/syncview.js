// Seller tab "Sinkronisasi": state of the ERP and Shopee sync, held prices and the last price changes.
import { api } from './remote.js';
import { D, SHOPS, t, num, rp, esc, toast } from './core.js';

const SLOTS = ['bima', 'auto', 'garasi', 'heavy']; // same order as SHOPS
const STALE_MS = 5000, OLD_MS = 3 * 86_400_000;

export function syncView({ btn, card, table, td, badge, empty, confirmRow, field, opts, when, setHTML, soon, active }) {
  let data = null, read = 0, loading = false, busy = false, leaving = '', timer = 0;

  const load = async () => {
    if (loading) return;
    loading = true;
    try { data = await api.get('/api/sync') } catch (e) { console.warn('sync', e) }
    loading = false; read = Date.now(); soon();
  };
  const send = async (path, body = {}) => {
    if (busy) return;
    busy = true; soon();
    try { data = await api.post('/api/sync/' + path, body); read = Date.now(); leaving = '' }
    catch (e) { toast(t('Gagal: ', 'Failed: ') + e.message) }
    busy = false; soon();
  };

  const facts = list => `<dl class="who">${list.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  const note = (text, cls = 'muted') => `<p class="${cls}">${text}</p>`;
  const failed = code => note(`${t('Gagal terakhir', 'Last failure')}: ${esc(code)}. ${t('Data sebelumnya tetap dipakai.', 'The earlier data stays in use.')}`, 'alert');
  const nameOf = c => `<code>${esc(c)}</code> ${esc(D.by.get(c)?.title || '')}`;
  const shopName = n => esc(SHOPS[n]?.[0] || '');

  function erpCard(e) {
    if (!e.on) return note(t('Belum diatur: isi ERP_TOKEN di server.', 'Not set up: put ERP_TOKEN on the server.'));
    const states = { ok: t('Tersambung', 'Connected'), held: t('Ditahan', 'Held'), error: t('Gagal', 'Failing') }, h = e.held;
    return facts([[t('Keadaan', 'State'), badge(e.running ? t('Sedang sinkron', 'Syncing') : states[e.status] || t('Belum berjalan', 'Not run yet'), e.status === 'ok' ? 's-paid' : 'yellow')],
      [t('Sinkron terakhir', 'Last sync'), e.at ? when(e.at) : '-'], [t('Barang', 'Items'), e.items === undefined ? '-' : num(e.items)], [t('Barang baru', 'New items'), e.added === undefined ? '-' : num(e.added)], [t('Unit', 'Units'), e.units === undefined ? '-' : num(e.units)], [t('Data ERP sampai', 'ERP data up to'), e.newest ? esc(e.newest) : '-']])
      + (e.newest && Date.now() - Date.parse(e.newest) > OLD_MS ? note(t('Invoice penjualan terakhir di ERP sudah lama. Stok di toko hanya sebaru data ERP: perbarui ERP dari ABM.', 'The last sales invoice in the ERP is old. Shop stock is only as fresh as the ERP: update the ERP from ABM.'), 'alert') : '')
      + (e.error ? failed(e.error) : '')
      + (e.status === 'held' && h ? `<div class="alert" role="alert">${t('Jawaban ERP jauh lebih kecil, jadi tidak dipakai', 'The ERP answer is much smaller, so it was not used')}: ${num(h.items)} ${t('barang', 'items')} / ${num(h.units)} unit (${t('sebelumnya', 'before')} ${num(h.wasItems)} / ${num(h.wasUnits)}).<div class="row">${btn('syncterima', t('Terima', 'Accept'), { cls: 'danger', off: busy, id: 'sync-terima' })}</div></div>` : '');
  }

  function shopeeCard(s) {
    if (!s.on) return note(`${t('Belum diatur. Isi di server', 'Not set up. Put on the server')}: ${esc(s.missing.join(', '))}.`);
    const shops = s.shops.map(x => `<li><div><b>${esc(x.name)}</b><small>ID ${x.id} · ${t('Sinkron terakhir', 'Last sync')}: ${x.synced ? when(x.synced) : '-'}${x.error ? ` · ${esc(x.error)}` : ''}</small></div>
      <div class="row">${x.status === 'ok' ? '' : badge(t('Perlu dihubungkan ulang', 'Reconnect needed'), 'yellow')}
      ${field('slot-' + x.id, t('Toko', 'Store'), `<select id="slot-${x.id}" data-slot="${x.id}">${opts([['', t('Pilih toko', 'Choose a store')], ...SLOTS.map((v, n) => [v, SHOPS[n][0]])], x.slot)}</select>`)}
      ${btn('syncleave', t('Putuskan', 'Disconnect'), { cls: 'text-red', arg: x.id, off: busy, id: 'leave-' + x.id })}</div>
      ${leaving === String(x.id) ? confirmRow(t('Putuskan toko ini? Token dan daftar produknya dihapus.', 'Disconnect this store? Its tokens and listings are removed.'), 'syncdrop', 'synckeep', t('Ya, putuskan', 'Yes, disconnect'), { busy, danger: true }) : ''}</li>`).join('');
    return (s.shops.length ? `<ul class="rows">${shops}</ul>` : empty(t('Belum ada toko yang terhubung.', 'No store connected yet.')))
      + (s.running ? note(t('Sedang membaca produk Shopee...', 'Reading the Shopee listings...')) : '')
      + (s.error ? failed(s.error) : '')
      + `<a class="btn primary" href="/auth/shopee/start">${t('Hubungkan toko', 'Connect a store')}</a>`;
  }

  const priceRows = (list, last) => list.map(x => `<tr>${td(t('Barang', 'Item'), nameOf(x.code), 'wide')}${td(t('Toko', 'Store'), shopName(x.shop))}${td(t('Harga lama', 'Old price'), x.old ? rp(x.old) : '-')}${td(t('Harga baru', 'New price'), `<b>${rp(x.new)}</b>`)}${last(x)}</tr>`).join('');
  const priceTable = (list, lastHead, last) => table('', [t('Barang', 'Item'), t('Toko', 'Store'), t('Harga lama', 'Old price'), t('Harga baru', 'New price'), lastHead], priceRows(list, last));

  function paint(el) {
    timer ||= setInterval(() => { if (active()) load(); else { clearInterval(timer); timer = 0 } }, STALE_MS);
    if (Date.now() - read > STALE_MS) load();
    if (!data) return setHTML(el, card('', empty(t('Memuat...', 'Loading...'))));
    const { erp, shopee, held, changes } = data;
    setHTML(el, `<div class="row end-row">${btn('syncrun', busy ? t('Menyinkronkan...', 'Syncing...') : t('Sinkronkan sekarang', 'Sync now'), { cls: 'primary', off: busy || !(erp.on || shopee.on), id: 'sync-run' })}</div>
      ${card('ERP', erpCard(erp), 'j-erp')}${card('Shopee', shopeeCard(shopee), 'j-shopee')}
      ${card(t('Harga ditahan', 'Held prices'), held.length ? note(t('Perubahan lebih dari 40% turun atau 100% naik menunggu keputusan Anda.', 'A change of more than 40% down or 100% up waits for you.')) + priceTable(held, t('Aksi', 'Action'), x => td(t('Aksi', 'Action'), `<div class="row">${btn('syncyes', t('Terima', 'Accept'), { cls: 'small', arg: x.code, off: busy, id: 'yes-' + x.code })}${btn('syncno', t('Tolak', 'Reject'), { cls: 'small text-red', arg: x.code, off: busy, id: 'no-' + x.code })}</div>`)) : empty(t('Tidak ada harga yang ditahan.', 'No held prices.')), 'j-held')}
      ${card(t('Perubahan harga terakhir', 'Latest price changes'), changes.length ? priceTable(changes, t('Waktu', 'Time'), x => td(t('Waktu', 'Time'), when(x.at))) : empty(t('Belum ada perubahan.', 'No changes yet.')), 'j-changes')}`);
  }

  return {
    paint,
    setSlot: (shop, slot) => send('slot', { shop, slot }),
    act: {
      syncrun: () => send('run'),
      syncterima: () => send('accept', { erp: true }),
      syncyes: code => send('accept', { code }),
      syncno: code => send('reject', { code }),
      syncleave: id => { leaving = id; soon() },
      synckeep: () => { leaving = ''; soon() },
      syncdrop: () => send('disconnect', { shop: leaving }),
    },
  };
}
