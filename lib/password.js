import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const options = (N, r, p) => ({ N, r, p, maxmem: 256 * N * r });

export async function hashPassword(password, N = 32768, r = 8, p = 1) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 64, options(N, r, p));
  return ['scrypt', N, r, p, salt.toString('base64'), key.toString('base64')].join(':');
}

export async function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, hash] = stored.split(/[$:]/);
  if (scheme !== 'scrypt' || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await derive(password, Buffer.from(salt, 'base64'), expected.length, options(+N, +r, +p));
  return timingSafeEqual(key, expected);
}

/** Reads one line from stdin; nothing is echoed. */
export function readSecret(prompt) {
  const { stdin, stderr } = process;
  if (stdin.isTTY) stderr.write(prompt);
  // With no output stream, readline puts a TTY in raw mode and prints nothing.
  const lines = createInterface({ input: stdin, terminal: !!stdin.isTTY });
  return new Promise((resolve) => {
    lines.once('line', (line) => {
      resolve(line);
      lines.close();
      if (stdin.isTTY) stderr.write('\n');
    });
    lines.once('close', () => resolve(''));
    lines.once('SIGINT', () => process.exit(130));
  });
}
