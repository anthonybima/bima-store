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

## Live sync
Every 5 minutes, or with *Sinkronkan sekarang* in the seller tab *Sinkronisasi*. `public-shop/data/catalog.json` stays as
built; only new or changed rows are kept in the database and served at `/api/items`.
- **ERP** (`ERP_TOKEN`): items and branch stock are only read. A much smaller answer is held until accepted.
  Website orders stay deducted from the stock until their invoices are found in the ERP (order number in the reference
  or notes of a posted sales invoice of each branch), or the seller presses *Sudah masuk ERP*.
- **Faktur pajak and *Kirim ke ERP*** (also `ERP_TOKEN`): the checkout can ask for a tax invoice (NPWP, name, address).
  After the branch invoices are saved, the order detail posts them as ERP sales invoices: a faktur order goes to the
  customer with that NPWP (else a new one, or a similar name the seller picks), any other order to *CASH*. The ERP is
  searched by reference (`order/branch`) before anything is created, so trying again is safe. Shipping is only noted.
  The token's ERP user needs the right to create customers and sales invoices.
- **Shopee** (`SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`): connect each shop and choose which store it is. Prices are the
  normal price of the listing whose SKU names one item code; a price set by the seller always wins. A drop of more than
  40% or a rise of more than 100% waits for the seller.

## Front-end contract
- Writes (also DELETE and logout) send `Content-Type: application/json`; upload sends the image type.
- Errors are `{error, field?, items?}`.
- Only `/login.html`, `/login.css`, `/login.js` are public on the seller site.
- Inline event handlers are blocked by the CSP. Restart after editing inline scripts.

Online payment (optional): set `MIDTRANS_SERVER_KEY` (sandbox unless `MIDTRANS_PRODUCTION=1`). The seller enters
the shipping cost before a delivery order can be paid.

Data lives in `DATA_DIR/store.sqlite`; back up the whole volume.
`seed/` is private: git ignores it. The repository holds only `seed.enc` (AES-256-GCM), opened with `SEED_KEY` on the first start.
