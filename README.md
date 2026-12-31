# Bima Bearing Group shop server

One Node 22 process (no dependencies) serving two sites, picked by the Host header:
`public-shop/` + shop API, and `public-seller/` + seller API.

    DEV=1 node server.js      # shop http://localhost:3000, seller http://localhost:3001
    node server.js hash       # password hash for SELLER_PASSWORD_HASH
    npm run sync              # copy shared front-end files shop -> seller
    npm test

Deploy: copy `.env.example` to `.env`, put the stock seed JSON in `seed/` (first start only),
have the reverse proxy on the external `proxy` network send both hostnames to port 3000, then
`docker compose up -d --build`. The proxy must pass `Host` and set `X-Forwarded-For`.
Serve HTTPS: the cookies are `Secure` outside `DEV=1`.

## Front-end contract
- Writes (also DELETE and logout) send `Content-Type: application/json`; upload sends the image type.
- Errors are `{error, field?, items?}`.
- Only `/login.html`, `/login.css`, `/login.js` are public on the seller site.
- Inline event handlers are blocked by the CSP. Restart after editing inline scripts.

Online payment (optional): set `MIDTRANS_SERVER_KEY` (sandbox unless `MIDTRANS_PRODUCTION=1`). The seller enters
the shipping cost before a delivery order can be paid.

Data lives in `DATA_DIR/store.sqlite`; back up the whole volume.
`seed/` is private: git ignores it. The repository holds only `seed.enc` (AES-256-GCM), opened with `SEED_KEY` on the first start.
