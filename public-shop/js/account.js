// Customer account. Guests are remembered by a device cookie after their first order or save; Google or WhatsApp sign-in is optional.
import { $, esc, store, t, toast } from './core.js';
import { api } from './api.js';
export const PROVINCES = ['Aceh', 'Sumatera Utara', 'Sumatera Barat', 'Riau', 'Kepulauan Riau', 'Jambi', 'Sumatera Selatan', 'Kepulauan Bangka Belitung', 'Bengkulu', 'Lampung', 'DKI Jakarta', 'Banten', 'Jawa Barat', 'Jawa Tengah', 'DI Yogyakarta', 'Jawa Timur', 'Bali', 'Nusa Tenggara Barat', 'Nusa Tenggara Timur', 'Kalimantan Barat', 'Kalimantan Tengah', 'Kalimantan Selatan', 'Kalimantan Timur', 'Kalimantan Utara', 'Sulawesi Utara', 'Gorontalo', 'Sulawesi Tengah', 'Sulawesi Barat', 'Sulawesi Selatan', 'Sulawesi Tenggara', 'Maluku', 'Maluku Utara', 'Papua', 'Papua Barat', 'Papua Barat Daya', 'Papua Selatan', 'Papua Tengah', 'Papua Pegunungan'];
const CONTACT = ['name', 'phone', 'email', 'address', 'district', 'city', 'province', 'postal', 'maps', 'type', 'company']; // kept on this device too, so checkout is filled in
const TAX = ['npwp', 'taxName', 'taxAddress']; // like npwp, not kept on the device
const FIELDS = [...CONTACT, ...TAX, 'gender', 'birth'];
export const me = { type: 'personal', delivery: 'ship', ...store.get('buyer', {}) };
export const keep = () => store.set('buyer', Object.fromEntries([...CONTACT, 'delivery', 'note'].map(k => [k, me[k] || ''])));
export const adopt = d => { for (const k of [...FIELDS, 'promo', 'consentAt']) if (d[k] !== undefined) me[k] = d[k]; keep() }; // the saved profile wins over the device copy
export const age = b => { const d = new Date(b + 'T00:00'), n = new Date(); return isNaN(d) ? 0 : n.getFullYear() - d.getFullYear() - (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) };

const lab = (id, l, inner, cls = '') => `<label class="${cls}" for="b-${id}"><span>${l}</span>${inner}</label>`;
export const field = (id, l, extra = '', cls = '', value = me[id] || '') => lab(id, l, `<input id="b-${id}" name="${id}" value="${esc(value)}" ${extra}>`, cls);
const pick = (id, l, opts, extra = '', cls = '') => lab(id, l, `<select id="b-${id}" name="${id}" ${extra}>${opts.map(([v, x]) => `<option value="${esc(v)}"${(me[id] || '') === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`, cls);
export const contactFields = ship => field('name', t('Nama lengkap', 'Full name'), 'required maxlength="80" autocomplete="name"') + field('phone', t('Nomor WhatsApp', 'WhatsApp number'), 'required maxlength="20" inputmode="tel" pattern="[0-9+ \\-]{8,20}" autocomplete="tel"') + (ship ? addressFields() : '');
const addressFields = () => field('address', t('Alamat lengkap (jalan, nomor, RT/RW)', 'Street address'), 'required maxlength="240" autocomplete="street-address"', 'f') + field('district', t('Kecamatan', 'District'), 'required maxlength="60"') + field('city', t('Kota / kabupaten', 'City / regency'), 'required maxlength="60" autocomplete="address-level2"') + pick('province', t('Provinsi', 'Province'), [['', t('Pilih provinsi', 'Choose a province')], ...PROVINCES.map(p => [p, p])], 'required') + field('postal', t('Kode pos', 'Postal code'), 'required inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="postal-code"');
export const shipTo = () => ({ address: [me.address, me.district && 'Kec. ' + me.district, me.postal].filter(Boolean).join(', '), city: [me.city, me.province].filter(Boolean).join(', ') });

/** What a tax invoice request starts from: the saved tax data, else the buyer's own. */
export const taxValues = () => { const s = shipTo(); return { npwp: me.npwp || '', taxName: me.taxName || (me.company || me.name || '').slice(0, 120), taxAddress: me.taxAddress || [s.address, s.city].filter(Boolean).join(', ').slice(0, 300) } };
export const taxFields = (required, v = me) => { const o = required ? '' : t(' (boleh kosong)', ' (optional)'), r = required ? 'required ' : '';
  return field('npwp', t('NPWP (15 atau 16 angka)', 'NPWP (15 or 16 digits)') + o, `${r}inputmode="numeric" pattern="([0-9][.\\- ]*){15,16}" maxlength="30" autocomplete="off"`, 'f', v.npwp || '')
    + field('taxName', t('Nama sesuai NPWP', 'Name on the NPWP') + o, `${r}maxlength="120" autocomplete="off"`, 'f', v.taxName || '')
    + field('taxAddress', t('Alamat sesuai NPWP', 'Address on the NPWP') + o, `${r}maxlength="300" autocomplete="off"`, 'f', v.taxAddress || '') };

const signIn = ({ config: c, me: m }) => { const on = m.signedIn || [], names = { google: 'Google', whatsapp: 'WhatsApp' };
  if (on.length) return `<div class="box si"><h2>${t('Sudah masuk dengan', 'Signed in with')} ${on.map(x => names[x]).join(' + ')}</h2><p class="mut">${t('Data dan pesanan Anda ikut di semua perangkat.', 'Your details and orders follow you on every device.')}</p><div class="act"><button type="button" class="x-btn alt" data-out>${t('Keluar', 'Sign out')}</button></div></div>`;
  if (!c.google && !c.whatsapp) return '';
  return `<div class="box si"><h2>${t('Masuk (boleh dilewati)', 'Sign in (optional)')}</h2><p class="mut">${t('Belanja tidak perlu masuk. Masuk supaya data dan pesanan ikut di perangkat lain.', 'You can order without signing in. Sign in to see your details and orders on other devices.')}</p>${c.google ? `<div class="act"><a class="x-btn alt" href="/auth/google">${t('Masuk dengan Google', 'Sign in with Google')}</a></div>` : ''}
  ${c.whatsapp ? `<form id="wa1"><label class="sr" for="wap">${t('Nomor WhatsApp', 'WhatsApp number')}</label><input id="wap" inputmode="tel" autocomplete="tel" required pattern="[0-9+ \\-]{8,20}" placeholder="08…" value="${esc(me.phone || '')}"><button class="x-btn alt">${t('Kirim kode WhatsApp', 'Send WhatsApp code')}</button></form><form id="wa2" hidden><label class="sr" for="wac">${t('Kode 6 angka', '6-digit code')}</label><input id="wac" inputmode="numeric" autocomplete="one-time-code" required pattern="[0-9]{6}" maxlength="6" placeholder="${t('Kode 6 angka', '6-digit code')}"><button class="x-btn">${t('Masuk', 'Sign in')}</button></form>` : ''}</div>` };
let waPhone = '';
export async function waStep(form) { // returns true once signed in
  const b = $('button', form); if (b.disabled) return false; b.disabled = true;
  try { if (form.id === 'wa1') { waPhone = $('#wap').value; await api.post('/auth/whatsapp/start', { phone: waPhone }); $('#wa2').hidden = false; $('#wac').focus(); toast(t('Kode dikirim ke WhatsApp Anda', 'Code sent to your WhatsApp')); setTimeout(() => b.disabled = false, 60000); return false }
    await api.post('/auth/whatsapp/verify', { phone: waPhone, code: $('#wac').value }); return true }
  catch (e) { b.disabled = false; toast(e.status === 429 ? t('Terlalu sering. Coba lagi nanti.', 'Too many tries. Try again later.') : form.id === 'wa1' ? t('Kode belum terkirim. Periksa nomornya.', 'Code not sent. Check the number.') : t('Kode salah atau kedaluwarsa', 'Wrong or expired code')); return false } }

export function pgAccount(session) {
  const known = !!session.me.profile;
  const max = new Date(); max.setFullYear(max.getFullYear() - 18); const biz = me.type && me.type !== 'personal';
  return `<h1>${t('Akun saya', 'My account')}</h1>${signIn(session)}<form class="co box" id="acc">
  <h2 class="f">${t('Data pelanggan', 'Customer details')}</h2>${contactFields(false)}${field('email', t('Email (boleh kosong)', 'Email (optional)'), 'type="email" maxlength="120" autocomplete="email"')}
  ${pick('type', t('Jenis pelanggan', 'Customer type'), [['personal', t('Pribadi', 'Personal')], ['workshop', t('Bengkel', 'Workshop')], ['shop', t('Toko sparepart', 'Parts shop')], ['company', t('Perusahaan', 'Company')]])}
  ${biz ? field('company', t('Nama usaha', 'Business name'), 'required maxlength="100" autocomplete="organization"') : ''}
  ${pick('gender', t('Jenis kelamin (boleh kosong)', 'Gender (optional)'), [['', t('Tidak diisi', 'Not given')], ['m', t('Laki-laki', 'Male')], ['f', t('Perempuan', 'Female')]])}
  ${field('birth', `${t('Tanggal lahir (boleh kosong, 18+)', 'Date of birth (optional, 18+)')}<em id="age">${me.birth && age(me.birth) ? ` · ${age(me.birth)} ${t('tahun', 'years')}` : ''}</em>`, `type="date" min="1920-01-01" max="${max.toLocaleDateString('en-CA')}"`)}
  <h2 class="f">${t('Faktur pajak', 'Tax invoice')}</h2>${taxFields(false)}
  <h2 class="f">${t('Lokasi', 'Location')}</h2>${addressFields()}${field('maps', t('Tautan Google Maps (boleh kosong)', 'Google Maps link (optional)'), 'type="url" pattern="https://.*" maxlength="300" placeholder="https://maps.app.goo.gl/…"', 'f')}
  <label class="ck f"><input type="checkbox" id="b-ok" required${me.consentAt ? ' checked' : ''}><span>${t('Saya setuju data ini disimpan dan dipakai Bima Bearing Group untuk pesanan, faktur, dan pengiriman.', 'I agree that Bima Bearing Group stores and uses this data for orders, invoices and delivery.')}</span></label>
  <label class="ck f"><input type="checkbox" id="b-promo"${me.promo ? ' checked' : ''}><span>${t('Boleh kirim info promo lewat WhatsApp atau email.', 'You may send me offers by WhatsApp or email.')}</span></label>
  <div class="act f"><button class="x-btn" id="accs">${t('Simpan data', 'Save details')}</button>${known ? `<button type="button" class="x-btn alt" data-wipe>${t('Hapus data saya', 'Delete my data')}</button>` : ''}</div>
  <p class="mut f">${t('Hanya Anda dan penjual yang bisa melihat data ini. Perangkat ini mengingat Anda untuk pesanan berikutnya.', 'Only you and the seller can see this data. This device remembers you for your next order.')}</p></form>`;
}
export const type = e => { const { name, value } = e.target; if (![...FIELDS, 'note'].includes(name)) return; me[name] = value; keep();
  if (e.target.form.id === 'co') { const v = taxValues(); for (const k of ['taxName', 'taxAddress']) { const el = $('#b-' + k); if (el && !me[k] && k !== name) el.value = v[k] } } // the fallbacks follow the buyer's details
  if (name === 'birth') $('#age').textContent = value && age(value) > 0 ? ` · ${age(value)} ${t('tahun', 'years')}` : '' };

export const profileOf = (keys = FIELDS) => Object.fromEntries(keys.map(k => [k, me[k] || '']));
export const contact = () => profileOf(CONTACT);
export const forget = () => { for (const k of [...FIELDS, 'promo', 'consentAt', 'note']) delete me[k]; me.type = 'personal'; keep() };
export async function submitAccount(btn) { // resolves to the saved profile or null
  if (btn.disabled) return null; btn.disabled = true; btn.textContent = t('Menyimpan…', 'Saving…'); if (me.type === 'personal') me.company = '';
  try { const r = await api.put('/api/me', { ...profileOf(), promo: $('#b-promo').checked, consent: $('#b-ok').checked }); toast(t('Data tersimpan', 'Details saved')); return r }
  catch (e) { btn.disabled = false; btn.textContent = t('Simpan data', 'Save details'); toast(t('Belum tersimpan. Periksa isian lalu coba lagi.', 'Not saved. Check the fields and try again.')); return null } }
export async function wipe(btn) {
  if (!btn.dataset.sure) { btn.dataset.sure = 1; btn.textContent = t('Yakin hapus? Tekan sekali lagi', 'Sure? Press again to delete'); return false }
  btn.disabled = true; try { await api.del('/api/me') } catch { btn.disabled = false; toast(t('Gagal menghapus. Coba lagi.', 'Could not delete. Try again.')); return false }
  forget(); toast(t('Data Anda dihapus', 'Your data was deleted')); return true }
