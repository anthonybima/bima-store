import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { syncConfig } from './sync.js';

const root = fileURLToPath(new URL('..', import.meta.url));

export function loadConfig(env) {
  const dev = env.DEV === '1';
  // Endpoint overrides exist for tests only.
  const endpoint = (name, url) => (dev && env[name]) || url;
  const dir = (value, fallback) => path.resolve(value || path.join(root, fallback));
  const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        authUrl: endpoint('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
        tokenUrl: endpoint('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
        jwksUrl: endpoint('GOOGLE_JWKS_URL', 'https://www.googleapis.com/oauth2/v3/certs'),
      }
    : null;
  const whatsapp = env.WA_PHONE_ID && env.WA_TOKEN && env.WA_TEMPLATE
    ? {
        phoneId: env.WA_PHONE_ID,
        token: env.WA_TOKEN,
        template: env.WA_TEMPLATE,
        lang: env.WA_LANG || 'id',
        apiUrl: endpoint('WA_API_URL', 'https://graph.facebook.com'),
        version: env.WA_GRAPH_VERSION || 'v23.0',
      }
    : null;
  const production = env.MIDTRANS_PRODUCTION === '1';
  const midtrans = env.MIDTRANS_SERVER_KEY
    ? {
        serverKey: env.MIDTRANS_SERVER_KEY,
        production,
        snapUrl: endpoint('MIDTRANS_SNAP_URL', production ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com'),
        apiUrl: endpoint('MIDTRANS_API_URL', production ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com'),
      }
    : null;
  return {
    dev,
    google,
    whatsapp,
    midtrans,
    ...syncConfig(env, endpoint),
    trustProxy: env.TRUST_PROXY === '1',
    port: Number(env.PORT ?? 3000),
    hosts: {
      shop: (env.SHOP_HOST || 'shop.bimabearing.cloud').toLowerCase(),
      seller: (env.SELLER_HOST || 'seller.bimabearing.cloud').toLowerCase(),
    },
    dirs: { shop: dir(env.SHOP_DIR, 'public-shop'), seller: dir(env.SELLER_DIR, 'public-seller') },
    dataDir: dir(env.DATA_DIR, 'data'),
    seedDir: dir(env.SEED_DIR, 'seed'),
    seedKey: env.SEED_KEY || '',
    sellerUser: env.SELLER_USER || '',
    sellerHash: env.SELLER_PASSWORD_HASH || '',
    sellerPassword: env.SELLER_PASSWORD || '',
  };
}
