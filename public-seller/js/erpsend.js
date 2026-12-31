// Order detail card "Kirim ke ERP": which ERP customer the saved invoices go to, then posting them.
import { api } from './remote.js';
import { BRANCHES } from './split.js';
import { t, rp, esc } from './core.js';

const failure = e => e.data?.error === 'erp' ? `ERP: ${e.data.message}`
  : e.data?.error === 'erp_unreachable' ? t('ERP tidak menjawab. Aman dicoba lagi, invoice tidak akan dobel.', 'The ERP did not answer. It is safe to try again, no invoice is made twice.')
    : `${t('Gagal', 'Failed')}: ${e.message}`;

export function erpSend({ btn, card, badge, confirmRow, field, opts, soon, sent }) {
  let now = {}; // state of the order now open

  async function load(own) {
    own.loading = true;
    try { own.preview = await api.post('/api/erp/customer', { order: own.id }) } catch (e) { own.error = failure(e) }
    own.loading = false; soon();
  }
  async function send() {
    const own = now;
    if (own.busy) return;
    Object.assign(own, { busy: true, ask: false, error: '' }); soon();
    try { sent(own.id, (await api.post('/api/erp/send', { order: own.id, ...(own.choice && { customer: Number(own.choice) }) })).docs) }
    catch (e) { own.error = failure(e) }
    own.busy = false; soon();
  }

  const who = c => `${c.code} ${c.name}`;
  function customerLine(o, { kind, customer }) {
    if (customer) return `Customer ERP: ${esc(who(customer))}${kind === 'npwp' ? ` (${t('cocok NPWP', 'NPWP matches')})` : ''}`;
    return `${t('Customer baru', 'New customer')}: ${esc(kind === 'cash' ? 'CASH' : o.tax?.name.toUpperCase() ?? '')}`;
  }

  function html(o, saved, rec) {
    const docs = rec.erpDocs ?? [], complete = saved.invoices.every(v => docs.some(d => d.branch === v.branch));
    if (!docs.length && rec.erp) return ''; // entered by hand
    if (now.id !== o.id) now = { id: o.id, choice: '' };
    const { preview, error, loading, busy, ask, choice } = now;
    if (!complete && !docs.length && !preview && !loading && !error) load(now);

    const list = docs.length ? `<ul>${docs.map(d => `<li><b>${esc(d.no)}</b> ${badge(esc(BRANCHES[d.branch]?.short ?? d.branch))} ${rp(d.total)} · ${esc([d.customer.code, d.customer.name].filter(Boolean).join(' '))}${d.diff ? `<p class="alert">${t('Total di ERP berbeda dari invoice website. Periksa di ERP.', 'The ERP total differs from the website invoice. Check it in the ERP.')}</p>` : ''}${d.status ? `<p class="alert">${t('Belum diposting di ERP, status', 'Not posted in the ERP, status')}: ${esc(d.status)}</p>` : ''}</li>`).join('')}</ul>` : '';
    if (complete) return card(t('Kirim ke ERP', 'Send to the ERP'), list);

    const similar = preview?.similar ?? [];
    const choose = !docs.length && similar.length ? field('o-erpcus', 'Customer', `<select id="o-erpcus" data-erpcus>${opts([['', t('Customer baru', 'New customer')], ...similar.map(c => [c.id, [who(c), c.city, c.npwp && `NPWP ${c.npwp}`].filter(Boolean).join(' · ')])], choice)}</select>`, 'grow') : '';
    const action = !docs.length && !preview
      ? (error ? btn('erpretry', t('Coba lagi', 'Try again'), { id: 'o-erpretry' }) : `<p class="muted">${t('Memeriksa customer...', 'Checking the customer...')}</p>`)
      : ask ? confirmRow(t('Ini membuat invoice penjualan yang langsung diposting di ERP', 'This creates sales invoices that are posted in the ERP at once'), 'erpyes', 'erpno', t('Ya, kirim', 'Yes, send'))
        : btn('erpask', busy ? t('Mengirim...', 'Sending...') : error ? t('Coba lagi', 'Try again') : t('Kirim ke ERP', 'Send to the ERP'), { cls: 'primary', off: busy, id: 'o-erpsend' });
    return card(t('Kirim ke ERP', 'Send to the ERP'), `${list}${!docs.length && preview ? `<p>${customerLine(o, preview)}</p>${choose}` : ''}${error ? `<p class="alert" role="alert">${esc(error)}</p>` : ''}${action}`);
  }

  return {
    html,
    choose: value => { now.choice = value },
    act: {
      erpask: () => { now.ask = true; soon() },
      erpno: () => { now.ask = false; soon() },
      erpyes: send,
      erpretry: () => { now.error = ''; soon() },
    },
  };
}
