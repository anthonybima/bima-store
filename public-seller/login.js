const $ = i => document.getElementById(i);
$('f').onsubmit = async e => { e.preventDefault(); $('b').disabled = true; $('m').textContent = '';
  try { const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: $('u').value, password: $('p').value }) });
    if (r.ok) return location.replace('/'); $('m').textContent = r.status === 429 ? 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.' : 'Nama pengguna atau kata sandi salah.' } catch { $('m').textContent = 'Tidak tersambung. Coba lagi.' }
  $('b').disabled = false; $('p').value = '' };
