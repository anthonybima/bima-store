// JSON calls to our own server. Rejects with {status, data}.
async function call(method, url, body, headers) {
  const r = await fetch(url, { method, credentials: 'same-origin', headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(data.error || 'HTTP ' + r.status), { status: r.status, data }); return data }
export const api = { get: u => call('GET', u), post: (u, b, h) => call('POST', u, b, h), put: (u, b) => call('PUT', u, b), del: u => call('DELETE', u, {}) };
