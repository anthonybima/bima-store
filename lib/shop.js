import { googleSignIn } from './google.js';
import { HttpError, cachedJson, json, rateLimiter, readJson } from './http.js';
import { midtransPayments, paymentMode } from './midtrans.js';
import { orderService } from './orders.js';
import { cleanProfile, invalid } from './profile.js';
import { whatsappSignIn } from './whatsapp.js';

/** Shop routes: [method, path, handler]. */
export function shopRoutes({ config, db, docs, cookies, sessions, inventory, customers }) {
  const orders = orderService(db, docs, inventory, customers);
  const google = config.google && googleSignIn(config.google, db, cookies, customers);
  const whatsapp = config.whatsapp && whatsappSignIn(config.whatsapp, db, customers);
  const payments = config.midtrans && midtransPayments(config.midtrans, { db, docs, inventory, customers });
  // Orders are fewer: unpaid ones hold stock for a day.
  const limiters = { orders: rateLimiter(config.dev ? 60 : 10, 3_600_000), profile: rateLimiter(30, 600_000), auth: rateLimiter(30, 600_000), pay: rateLimiter(20, 3_600_000), check: rateLimiter(60, 3_600_000) };
  const limited = (name, handler) => (ctx) => {
    if (!limiters[name].hit(ctx.ip)) throw new HttpError(429, 'wait');
    return handler(ctx);
  };

  const me = ({ req, res }) => {
    const uid = customers.current(req);
    json(res, 200, {
      uid,
      signedIn: uid ? customers.providers(uid) : [],
      profile: uid ? customers.profile(uid) : null,
      orders: uid ? orders.history(uid) : [],
    });
  };

  const saveMe = async ({ req, res }) => {
    const body = await readJson(req);
    const changes = cleanProfile(body);
    const { profile, commit } = db.tx(() => {
      const known = customers.current(req);
      const consented = known && customers.profile(known)?.consentAt;
      if (!consented && body.consent !== true) throw invalid('consent');
      const customer = customers.ensure(req);
      return { profile: customers.saveProfile(customer.uid, changes), commit: customer.commit };
    });
    commit(res);
    json(res, 200, { profile });
  };

  const logout = ({ req, res }) => {
    sessions.end(req, res, 'customer');
    json(res, 200, { ok: true });
  };

  const deleteMe = (ctx) => {
    const uid = customers.current(ctx.req);
    if (uid) db.tx(() => customers.remove(uid));
    logout(ctx);
  };

  const placeOrder = async ({ req, res }) => {
    const { order, commit } = orders.place(req, await readJson(req));
    commit(res);
    json(res, 200, order);
  };

  const routes = [
    ['GET', '/api/config', ({ res }) => json(res, 200, { google: !!google, whatsapp: !!whatsapp, payment: paymentMode(config.midtrans) })],
    ['GET', '/api/prices', ({ req, res }) => cachedJson(req, res, inventory.pricesResponse())],
    ['GET', '/api/stock', ({ req, res }) => cachedJson(req, res, inventory.stockResponse())],
    ['GET', '/api/me', me],
    ['PUT', '/api/me', limited('profile', saveMe)],
    ['DELETE', '/api/me', limited('profile', deleteMe)],
    ['POST', '/api/orders', limited('orders', placeOrder)],
    ['POST', '/api/logout', logout],
    ...(payments ? [
      ['POST', /^\/api\/orders\/([\w-]{1,80})\/pay$/, limited('pay', payments.pay)],
      ['POST', /^\/api\/orders\/([\w-]{1,80})\/check$/, limited('check', payments.check)],
      ['POST', '/api/midtrans/notify', payments.notify, { external: true }],
    ] : []),
    ...(google ? [
      ['GET', '/auth/google', limited('auth', google.start)],
      ['GET', '/auth/google/callback', limited('auth', google.callback)],
    ] : []),
    ...(whatsapp ? [
      ['POST', '/auth/whatsapp/start', limited('auth', whatsapp.start)],
      ['POST', '/auth/whatsapp/verify', limited('auth', whatsapp.verify)],
    ] : []),
  ];

  const sweep = () => {
    Object.values(limiters).forEach((limiter) => limiter.sweep());
    whatsapp?.sweep();
  };

  return { routes, sweep };
}
