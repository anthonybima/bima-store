import { DAY } from './db.js';
import { randomToken, sha256 } from './http.js';

const KINDS = {
  customer: { cookie: 'sid', ttl: 365 * DAY, sameSite: 'Lax' },
  seller: { cookie: 'seller', ttl: DAY / 2, sameSite: 'Strict' },
};

export function sessionStore({ q }, cookies) {
  const hashOf = (req, kind) => {
    const token = cookies.get(req, KINDS[kind].cookie);
    return token && sha256(token);
  };
  const remove = (req, kind) => {
    const hash = hashOf(req, kind);
    if (hash) q('DELETE FROM sessions WHERE token_hash = ?').run(hash);
  };

  return {
    /** uid of the request's live session, or null. */
    uid(req, kind) {
      const hash = hashOf(req, kind);
      if (!hash) return null;
      return q('SELECT uid FROM sessions WHERE token_hash = ? AND kind = ? AND expires_at > ?')
        .get(hash, kind, Date.now())?.uid ?? null;
    },
    /** Replaces the request's session; returns a function that sets the cookie (call after commit). */
    create(req, kind, uid) {
      const { cookie, ttl, sameSite } = KINDS[kind];
      const token = randomToken();
      const now = Date.now();
      remove(req, kind);
      q('INSERT INTO sessions VALUES(?, ?, ?, ?, ?)').run(sha256(token), kind, uid, now, now + ttl);
      return (res) => cookies.set(res, cookie, token, { maxAge: ttl / 1000, sameSite });
    },
    end(req, res, kind) {
      remove(req, kind);
      cookies.clear(res, KINDS[kind].cookie);
    },
  };
}
