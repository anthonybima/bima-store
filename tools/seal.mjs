// Encrypts the private files in seed/ into seed.enc. Run: SEED_KEY=<64 hex> node tools/seal.mjs
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { seal } from '../lib/sealed.js';
const at = (path) => new URL('../' + path, import.meta.url);
const data = Object.fromEntries(readdirSync(at('seed/')).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(readFileSync(at('seed/' + f), 'utf8'))]));
writeFileSync(at('seed.enc'), seal(data, process.env.SEED_KEY));
console.log('sealed', Object.keys(data).join(', '));
