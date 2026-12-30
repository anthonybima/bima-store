import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';

// AES-256-GCM: 12-byte iv, 16-byte tag, then the encrypted gzip of the JSON. The key is 64 hex characters.
const IV = 12;
const TAG = 16;
const keyOf = (hex) => {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('SEED_KEY must be 64 hex characters');
  return Buffer.from(hex, 'hex');
};

export function seal(data, hex) {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', keyOf(hex), iv);
  const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify(data), { level: 9 })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function openSealed(file, hex) {
  const box = readFileSync(file);
  const decipher = createDecipheriv('aes-256-gcm', keyOf(hex), box.subarray(0, IV));
  decipher.setAuthTag(box.subarray(IV, IV + TAG));
  return JSON.parse(gunzipSync(Buffer.concat([decipher.update(box.subarray(IV + TAG)), decipher.final()])));
}
