import './remote.js'; // must come first: core.js reads window.claude while loading
import { $, lang, setLang, t, loadCatalog, toast } from './core.js';
import { mountSeller } from './seller.js';
import { api, db } from './remote.js';
const root = $('#app'); let view;
async function draw() { const info = api.get('/api/payment').catch(() => ({})); view?.destroy(); root.textContent = ''; $('#lang').textContent = lang === 'id' ? 'EN' : 'ID'; $('#out').textContent = t('Keluar', 'Sign out'); view = await mountSeller(root, { db, uid: 'seller', payment: info.then(r => r.payment), erp: info.then(r => r.erp) }) }
$('#lang').onclick = () => { setLang(lang === 'id' ? 'en' : 'id'); draw() };
$('#home').onclick = () => { view?.reset?.(); scrollTo(0, 0) };
$('#out').onclick = async e => { e.target.disabled = true; try { await api.post('/api/logout', {}); location.replace('/login.html') } catch { e.target.disabled = false; toast(t('Gagal keluar. Coba lagi.', 'Could not sign out. Try again.')) } };
loadCatalog().then(draw).catch(e => { console.error(e); root.innerHTML = '<p class="msg">Dasbor gagal dimuat. Muat ulang halaman.</p>' });
