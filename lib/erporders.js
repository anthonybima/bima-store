// Website orders -> ERP sales invoices, and the ERP customer each is made out to. Seller only.
import { callErp } from './erp.js';
import { HttpError, json, readJson } from './http.js';
import { jakartaDate, SyncError } from './outside.js';
import { invalid } from './profile.js';

const SENDABLE = ['invoiced', 'shipped', 'done'];

/** NPWP digits; the 16-digit form of an old number only adds a leading 0. */
export const npwpKey = (value) => String(value ?? '').replace(/\D/g, '').replace(/^0(?=\d{15}$)/, '');
const nameKey = (value) => String(value ?? '').toUpperCase()
  .replace(/^\s*(?:(?:PT|CV|UD|TOKO|TK|PD)(?![A-Z0-9])[\s.,]*)+/, '').replace(/[^A-Z0-9]/g, '');
const newest = (a, b) => String(b.last_order ?? '').localeCompare(String(a.last_order ?? ''));
const brief = ({ id, code, name }) => ({ id, code, name });

/** The ERP customer for an order: by NPWP when a faktur is asked, else the CASH customer of the branch. */
function findCustomer(rows, { tax }, branch) {
  const active = rows.filter((c) => c.active !== 0);
  if (!tax) {
    const rank = (c) => (c.branch === branch ? 0 : c.branch ? 2 : 1);
    const [customer] = active.filter((c) => String(c.name).trim().toUpperCase() === 'CASH')
      .sort((a, b) => rank(a) - rank(b) || newest(a, b));
    return { kind: 'cash', customer, similar: [] };
  }
  const npwp = npwpKey(tax.npwp);
  const [customer] = active.filter((c) => npwpKey(c.npwp) === npwp).sort(newest);
  if (customer) return { kind: 'npwp', customer, similar: [] };
  const name = nameKey(tax.name);
  return { kind: 'new', similar: name ? active.filter((c) => nameKey(c.name) === name).sort(newest).slice(0, 5) : [] };
}

const newCustomer = ({ tax, city, phone }) => (tax
  ? {
    name: tax.name.toUpperCase(), npwp: tax.npwp, tax_name: tax.name, tax_address: tax.address, address: tax.address,
    city, phone, tax_status: 'reguler', channel: 'offline', term_days: 0, active: 1,
  }
  : { name: 'CASH', tax_status: 'gunggung', channel: 'cash', active: 1 });

function invoiceBody(order, state, invoice, customer) {
  // Warehouse codes in the ERP carry the branch; "-" stands for none.
  const lines = invoice.lines.flatMap((l) => l.wh.map(([warehouse, qty]) =>
    ({ item_code: l.c, qty, price: l.p, ...(warehouse !== '-' && { warehouse: `${invoice.branch}-${warehouse}` }) })));
  const shipping = state.shipPaid > 0 ? ` · Ongkir dibayar Rp ${state.shipPaid.toLocaleString('id-ID')} (di luar invoice)` : '';
  return {
    type: 'SI', date: jakartaDate(), branch: invoice.branch, warehouse: lines[0]?.warehouse, partner_id: customer.id, term_days: 0,
    ext_ref: `${order.id}/${invoice.branch}`, ref_customer: `${order.name} ${order.phone}`,
    notes: `Website ${order.id}${shipping}${order.tax ? ' · Faktur pajak' : ''}`, lines,
  };
}

export function erpOrders({ config, docs, signal }) {
  async function erp(path, body) {
    let answer;
    try {
      answer = await callErp(config, path, { body, signal });
    } catch (error) {
      if (!(error instanceof SyncError)) throw error;
    }
    const { status, data } = answer ?? {};
    if (status >= 400 && status < 500) throw new HttpError(409, 'erp', { message: String(data?.error ?? `HTTP ${status}`).slice(0, 300) });
    if (status !== 200 || !data) throw new HttpError(502, 'erp_unreachable');
    return data;
  }
  const rowsOf = async (path) => {
    const { rows } = await erp(path);
    if (!Array.isArray(rows)) throw new HttpError(502, 'erp_unreachable');
    return rows;
  };
  const customers = () => rowsOf('/api/m/customers?limit=100000');

  function orderOf(id) {
    const found = docs.list('orders').filter(({ data }) => Object.hasOwn(data.o ?? {}, id)).map(({ data }) => data.o[id]);
    if (found.length !== 1) throw found.length ? new HttpError(409, 'duplicate') : new HttpError(404, 'not_found');
    return found[0];
  }
  const invoicesOf = (id) => docs.get(`private/inv_${id}`)?.invoices ?? [];

  // Finding and creating a customer is one step at a time, so two orders never create the same one.
  let queue = Promise.resolve();
  const customerFor = (order, branch, choice) => {
    const step = queue.then(async () => {
      const { customer, similar } = findCustomer(await customers(), order, branch);
      if (choice != null) {
        const picked = [customer, ...similar].find((c) => c && c.id === choice);
        if (!picked) throw invalid('customer');
        return brief(picked);
      }
      return brief(customer ?? await erp('/api/m/customers', newCustomer(order)));
    });
    queue = step.catch(() => {});
    return step;
  };

  /** One sales invoice per saved branch invoice. Progress is kept, and the ERP is searched before every create. */
  async function send(id, choice) {
    const order = orderOf(id);
    const state = docs.get(`ostate/${id}`);
    const invoices = invoicesOf(id);
    if (!SENDABLE.includes(state?.status) || state.test || !invoices.length) throw new HttpError(409, 'status');
    const done = [...(state.erpDocs ?? [])];
    const keep = (invoice, { id: docId, no, total, status }, customer) => {
      done.push({
        branch: invoice.branch, id: docId, no, total, customer, ...(Math.abs(total - invoice.total) > 1 && { diff: true }),
        ...(status && !['posted', 'closed'].includes(status) && { status }), // waiting for approval, or voided
      });
      docs.set(`ostate/${id}`, { ...docs.get(`ostate/${id}`), erpDocs: done });
    };

    const missing = [];
    let known;
    for (const invoice of invoices.filter((v) => !done.some((d) => d.branch === v.branch))) {
      const ref = `${id}/${invoice.branch}`;
      const old = (await rowsOf(`/api/docs?type=SI&q=${encodeURIComponent(ref)}&limit=20`)).find((d) => d.ext_ref === ref);
      if (!old) {
        missing.push(invoice);
        continue;
      }
      known ??= await customers();
      keep(invoice, old, brief(known.find((c) => c.id === old.partner_id) ?? { id: old.partner_id, name: old.partner_name }));
    }
    if (!missing.length) return done;
    if (state.erp === true) throw new HttpError(409, 'in_erp'); // entered by hand: another invoice would double it

    // A faktur order stays with one customer; CASH is chosen per branch.
    const partner = order.tax && (done[0]?.customer ?? await customerFor(order, '', choice));
    for (const invoice of missing) {
      const customer = partner || await customerFor(order, invoice.branch);
      keep(invoice, await erp('/api/docs', invoiceBody(order, state, invoice, customer)), customer);
    }
    return done;
  }

  const sending = new Map();
  const once = (id, run) => {
    if (!sending.has(id)) sending.set(id, run().finally(() => sending.delete(id)));
    return sending.get(id);
  };

  const post = (name, handler) => ['POST', `/api/erp/${name}`, async ({ req, res }) => json(res, 200, await handler(await readJson(req)))];

  const routes = [
    post('customer', async ({ order: id }) => {
      const order = orderOf(id);
      const { kind, customer, similar } = findCustomer(await customers(), order, invoicesOf(id)[0]?.branch);
      return {
        kind,
        ...(customer && { customer: brief(customer) }),
        similar: similar.map(({ id: cid, code, name, city, npwp }) => ({ id: cid, code, name, city, npwp })),
      };
    }),
    post('send', async ({ order: id, customer }) => ({ docs: await once(id, () => send(id, customer)) })),
  ];

  return { routes, idle: () => Promise.allSettled(sending.values()) };
}
