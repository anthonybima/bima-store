import { randomToken } from './http.js';
import { mergeProfile } from './profile.js';

export function customerStore({ q, tx }, docs, sessions) {
  const profilePath = (uid) => `customers/${uid}`;
  const ordersPath = (uid) => `orders/${uid}`;

  const create = () => {
    const uid = randomToken(16);
    q('INSERT INTO customers VALUES(?, ?)').run(uid, Date.now());
    return uid;
  };

  /** uid of the signed-in or guest customer behind the request, or null. */
  const current = (req) => sessions.uid(req, 'customer');

  /** Existing customer, or a new guest whose cookie `commit` sets. */
  const ensure = (req) => {
    const uid = current(req);
    if (uid) return { uid, commit: () => {} };
    const guest = create();
    return { uid: guest, commit: sessions.create(req, 'customer', guest) };
  };

  const resume = (req, uid) => sessions.create(req, 'customer', uid);

  const providers = (uid) =>
    q('SELECT provider FROM identities WHERE uid = ? ORDER BY provider').all(uid).map((r) => r.provider);

  const profile = (uid) => docs.get(profilePath(uid));
  const orders = (uid) => Object.values(docs.get(ordersPath(uid))?.o || {});
  const addOrders = (uid, added) => docs.set(ordersPath(uid), { o: { ...docs.get(ordersPath(uid))?.o, ...added } });

  const saveProfile = (uid, changes) => {
    const merged = mergeProfile(profile(uid), changes);
    docs.set(profilePath(uid), merged);
    return merged;
  };

  /** Fills only the blank fields of a profile. Consent is not implied. */
  const fillBlanks = (uid, values) => {
    const saved = profile(uid) || {};
    const added = Object.entries(values).filter(([key, value]) => value && (saved[key] ?? '') === '');
    if (added.length) docs.set(profilePath(uid), { ...saved, ...Object.fromEntries(added), at: new Date().toISOString() });
  };

  /** Removes the account; order documents stay as business records. */
  const remove = (uid) => {
    docs.delete(profilePath(uid));
    q("DELETE FROM sessions WHERE kind = 'customer' AND uid = ?").run(uid);
    q('DELETE FROM customers WHERE uid = ?').run(uid); // cascades to identities
  };

  const absorbGuest = (guest, target) => {
    const moved = docs.get(ordersPath(guest));
    if (moved) {
      addOrders(target, moved.o);
      docs.delete(ordersPath(guest));
    }
    fillBlanks(target, profile(guest) || {});
    remove(guest);
  };

  /**
   * Attaches a verified identity and rotates the session. Returns the cookie setter.
   * `previous` is the customer who started the sign-in, for flows that leave the site.
   */
  const signIn = (req, provider, subject, verified, previous = null) =>
    tx(() => {
      let from = current(req) ?? previous;
      if (from && !q('SELECT 1 FROM customers WHERE uid = ?').get(from)) from = null;
      const linked = from ? providers(from) : [];
      let uid = q('SELECT uid FROM identities WHERE provider = ? AND subject = ?').get(provider, subject)?.uid;
      if (uid) {
        // Only an anonymous guest is merged; a signed-in account is just left.
        if (from && from !== uid && !linked.length) absorbGuest(from, uid);
      } else {
        uid = from && !linked.includes(provider) ? from : create();
        q('INSERT INTO identities VALUES(?, ?, ?)').run(provider, subject, uid);
      }
      fillBlanks(uid, verified);
      return sessions.create(req, 'customer', uid);
    });

  return { current, ensure, resume, providers, profile, orders, addOrders, saveProfile, remove, signIn };
}
