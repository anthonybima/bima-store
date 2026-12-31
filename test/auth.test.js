import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { one, startApp } from './helpers.js';

let env;
before(async () => { env = await startApp(); });
after(() => env.close());

async function googleSignIn(c, sub, { forge = false, claims = {}, state } = {}) {
  const start = await c.get('/auth/google');
  const query = new URL(start.headers.get('location')).searchParams;
  assert.equal(query.get('code_challenge_method'), 'S256');
  assert.equal(query.get('scope'), 'openid email profile');
  Object.assign(env.google, {
    forge,
    challenge: query.get('code_challenge'),
    claims: {
      iss: 'https://accounts.google.com', aud: 'client', exp: Date.now() / 1000 + 60, nonce: query.get('nonce'),
      sub, name: 'Gina', email: `${sub}@example.com`, email_verified: true, ...claims,
    },
  });
  const done = await c.get(`/auth/google/callback?code=abc&state=${state ?? query.get('state')}`);
  assert.equal(done.headers.get('location'), '/#account');
  return (await c.get('/api/me')).body;
}

describe('Google sign-in', () => {
  test('keeps the guest account, prefills it and rotates the session', async () => {
    const c = env.client();
    await c.call('POST', '/api/orders', one());
    const guest = (await c.get('/api/me')).body;
    const sid = c.jar.get('sid');
    const me = await googleSignIn(c, 'g1');
    assert.equal(me.uid, guest.uid);
    assert.deepEqual(me.signedIn, ['google']);
    assert.equal(me.profile.email, 'g1@example.com');
    assert.equal(me.profile.name, 'Budi');
    assert.notEqual(c.jar.get('sid'), sid);
  });

  test('a known identity absorbs the guest; another Google account does not', async () => {
    const first = env.client();
    const account = await googleSignIn(first, 'g2');
    const c = env.client();
    await c.call('POST', '/api/orders', one());
    const merged = await googleSignIn(c, 'g2');
    assert.equal(merged.uid, account.uid);
    assert.equal(merged.orders.length, 1);
    assert.equal(merged.profile.name, 'Gina');
    assert.equal(merged.profile.city, 'Surabaya');

    const switched = await googleSignIn(c, 'g3');
    assert.notEqual(switched.uid, account.uid);
    assert.equal(switched.orders.length, 0);
    assert.equal((await first.get('/api/me')).body.orders.length, 1);
  });

  test('rejects a bad nonce, signature, audience, expiry or state', async () => {
    const attempts = [
      { claims: { nonce: 'other' } }, { forge: true }, { claims: { aud: 'x' } }, { claims: { iss: 'x' } },
      { claims: { exp: 1 } }, { state: 'forged' },
    ];
    for (const attempt of attempts) {
      const me = await googleSignIn(env.client(), 'g4', attempt);
      assert.equal(me.uid, null, JSON.stringify(attempt));
    }
  });

  test('ignores an unverified email', async () => {
    const me = await googleSignIn(env.client(), 'g5', { claims: { email_verified: false } });
    assert.equal(me.profile.email, undefined);
  });
});

describe('WhatsApp sign-in', () => {
  const start = (c, phone) => c.call('POST', '/auth/whatsapp/start', { phone });
  const verify = (c, phone, code) => c.call('POST', '/auth/whatsapp/verify', { phone, code });
  const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
  const skipResendGap = () => env.app.db.q('UPDATE otps SET created_at = created_at - 61000').run();
  let number = 0;
  let phone;
  beforeEach(() => { phone = `62811000000${++number}`; });

  test('signs in once with the sent code', async () => {
    const c = env.client();
    assert.equal((await start(c, phone)).status, 200);
    const message = env.whatsapp.sent.at(-1);
    assert.deepEqual([message.to, message.url, message.auth], [phone, '/v23.0/123/messages', 'Bearer wa-token']);
    assert.equal(message.template.language.code, 'id');
    const code = env.whatsapp.lastCode();
    assert.equal((await verify(c, phone, wrong(code))).body.error, 'code');
    assert.equal((await verify(c, phone, code)).status, 200);
    const me = (await c.get('/api/me')).body;
    assert.deepEqual([me.signedIn, me.profile.phone], [['whatsapp'], phone]);
    assert.equal((await verify(env.client(), phone, code)).status, 400);
  });

  test('typing a phone number reveals nothing', async () => {
    const c = env.client();
    await c.call('POST', '/api/orders', { ...one(), phone });
    const stranger = env.client();
    await stranger.call('PUT', '/api/me', { name: 'X', phone, consent: true });
    assert.equal((await stranger.get('/api/me')).body.orders.length, 0);
  });

  test('refuses expired codes and too many tries', async () => {
    const c = env.client();
    await start(c, phone);
    env.app.db.q('UPDATE otps SET expires_at = 1').run();
    assert.equal((await verify(c, phone, env.whatsapp.lastCode())).status, 400);
    skipResendGap();
    await start(c, phone);
    const code = env.whatsapp.lastCode();
    for (let i = 0; i < 5; i++) await verify(c, phone, wrong(code));
    assert.equal((await verify(c, phone, code)).status, 400);
  });

  test('limits resends and sends per day', async () => {
    const c = env.client();
    assert.equal((await start(c, phone)).status, 200);
    assert.equal((await start(c, phone)).status, 429);
    for (let i = 0; i < 4; i++) {
      skipResendGap();
      assert.equal((await start(c, phone)).status, 200);
    }
    skipResendGap();
    assert.equal((await start(env.client(), phone)).status, 429);
  });

  test('limits sends per address', async () => {
    const c = env.client();
    for (let i = 0; i < 10; i++) assert.equal((await start(c, `6281200000${10 + i}`)).status, 200);
    assert.equal((await start(c, '628120000099')).status, 429);
  });
});

test('sign-in is off when not configured', async () => {
  const off = await startApp({ GOOGLE_CLIENT_ID: '', WA_TOKEN: '', SELLER_PASSWORD_HASH: '' });
  try {
    const c = off.client();
    assert.deepEqual((await c.get('/api/config')).body, { google: false, whatsapp: false, payment: false });
    assert.equal((await c.get('/auth/google')).status, 404);
    assert.equal((await c.call('POST', '/auth/whatsapp/start', { phone: '08123456789' })).status, 404);
    const login = await off.client(off.seller).call('POST', '/api/login', { user: 'admin', password: '' });
    assert.equal(login.status, 401);
  } finally {
    await off.close();
  }
});
