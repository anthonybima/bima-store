// Gives the dashboard the document-store calls it expects, backed by our own server.
import { api as base } from './api.js';
const guard = f => async (...a) => { try { return await f(...a) } catch (e) { if (e.status === 401) location.replace('/login.html'); throw e } };
export const api = Object.fromEntries(Object.entries(base).map(([k, f]) => [k, guard(f)]));
const url = p => '/api/docs/' + p.split('/').map(encodeURIComponent).join('/');
const snap = r => ({ id: r.id, exists: r.data != null, data: () => r.data ?? undefined, version: r.version });
const all = name => api.get('/api/docs?collection=' + encodeURIComponent(name)).then(L => ({ docs: L.map(snap) }));
const subs = new Map(); let since = 0, timer; // collection -> listeners
const pull = async name => { const s = await all(name); for (const l of subs.get(name) || []) l.cb(s) };
async function tick() {
  try { const c = await api.get('/api/changes?since=' + since); since = c.version; await Promise.all(c.collections.filter(n => subs.has(n)).map(pull)) } catch (e) { console.warn('changes', e) }
  timer = setTimeout(tick, document.hidden ? 30000 : 4000) }
async function wrote(name) { if (subs.has(name)) await pull(name).catch(() => { }) }
export const db = {
  doc: path => { const name = path.split('/')[0]; return {
    get: async () => { const id = path.split('/').pop(); try { return snap({ ...await api.get(url(path)), id }) } catch (e) { if (e.status === 404) return snap({ id }); throw e } },
    set: async (data, o) => { await api.put(url(path), { data, merge: !!o?.merge }); wrote(name) },
    update: async data => { await api.put(url(path), { data, merge: true }); wrote(name) },
    delete: async () => { await api.del(url(path)); wrote(name) } } },
  collection: name => ({ get: () => all(name), onSnapshot: (cb, err) => { const l = { cb }; if (!subs.has(name)) subs.set(name, new Set()); subs.get(name).add(l); all(name).then(cb, err); if (!timer) timer = setTimeout(tick, 4000); return () => { const S = subs.get(name); S?.delete(l); if (!S?.size) subs.delete(name) } } }) };
const assets = { upload: guard(async blob => { const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob }); const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(d.error || 'HTTP ' + r.status), { status: r.status }); return { id: d.id, url: '/_blob/' + d.id } }) };
const downloads = { save: async ({ filename, data }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000) } };
window.claude = { use: async n => ({ db, assets, downloads })[n] ?? null };
