// Copies the files both sites share from the shop into the seller site. Run: npm run sync (the Docker build does it).
import { cpSync } from 'node:fs';
for (const f of ['js/core.js', 'js/api.js', 'img', 'data', 'vendor/dm-sans-latin-wght-normal.woff2']) cpSync(new URL('../public-shop/' + f, import.meta.url), new URL('../public-seller/' + f, import.meta.url), { recursive: true });
