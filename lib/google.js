import { createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import { randomToken, redirect, sha256 } from './http.js';

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const STATE_TTL_S = 600;
const TIMEOUT_MS = 10_000;
const DONE = '/#account';

const equal = (a, b) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));
const decode = (part) => JSON.parse(Buffer.from(part, 'base64url'));

/** Google's signing keys, cached as long as Cache-Control allows. */
function keySet(url) {
  let keys = [];
  let expires = 0;
  return async (kid) => {
    if (Date.now() >= expires || !keys.some((k) => k.kid === kid)) {
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error('jwks unavailable');
      const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') || '')?.[1] || 0);
      keys = (await response.json()).keys;
      expires = Date.now() + maxAge * 1000;
    }
    return keys.find((k) => k.kid === kid && k.kty === 'RSA');
  };
}

export function googleSignIn(config, { q }, cookies, customers) {
  const keyFor = keySet(config.jwksUrl);
  const redirectUri = (origin) => `${origin}/auth/google/callback`;

  /** Verified ID token claims, or an error. */
  async function verifyIdToken(token, nonce) {
    const [head, payload, signature] = token.split('.');
    const { alg, kid } = decode(head);
    const jwk = alg === 'RS256' && (await keyFor(kid));
    const signed = jwk && verify('RSA-SHA256', Buffer.from(`${head}.${payload}`),
      createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'));
    if (!signed) throw new Error('bad signature');
    const claims = decode(payload);
    const audience = [claims.aud].flat();
    const ok = ISSUERS.includes(claims.iss)
      && audience.includes(config.clientId)
      && (audience.length === 1 || claims.azp === config.clientId)
      && claims.exp * 1000 > Date.now()
      && claims.nonce === nonce
      && typeof claims.sub === 'string' && claims.sub;
    if (!ok) throw new Error('bad claims');
    return claims;
  }

  function start({ req, res, origin }) {
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    q('INSERT INTO oauth VALUES(?, ?, ?, ?, ?)')
      .run(sha256(state), nonce, verifier, customers.current(req), Date.now() + STATE_TTL_S * 1000);
    cookies.set(res, 'oauth', state, { maxAge: STATE_TTL_S });
    const query = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: redirectUri(origin),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: sha256(verifier, 'base64url'),
      code_challenge_method: 'S256',
    });
    redirect(res, `${config.authUrl}?${query}`);
  }

  /** Always ends at the account page; a failed check leaves the visitor as they were. */
  async function callback({ req, res, url, origin }) {
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code');
    const cookie = cookies.get(req, 'oauth') || '';
    cookies.clear(res, 'oauth');
    if (!code || !state || !equal(state, cookie)) return redirect(res, DONE);
    const pending = q('DELETE FROM oauth WHERE state_hash = ? AND expires_at > ? RETURNING nonce, verifier, uid')
      .get(sha256(state), Date.now());
    if (!pending) return redirect(res, DONE);
    try {
      const response = await fetch(config.tokenUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: redirectUri(origin),
          code_verifier: pending.verifier,
        }),
      });
      if (!response.ok) throw new Error('token exchange failed');
      const claims = await verifyIdToken((await response.json()).id_token, pending.nonce);
      const verified = {
        name: typeof claims.name === 'string' ? claims.name.trim().slice(0, 80) : '',
        email: claims.email_verified === true ? claims.email : '',
      };
      customers.signIn(req, 'google', claims.sub, verified, pending.uid)(res);
    } catch (error) {
      console.error(`google sign-in failed: ${error.name}`);
    }
    redirect(res, DONE);
  }

  return { start, callback };
}
