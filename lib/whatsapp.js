import { randomInt, timingSafeEqual } from 'node:crypto';
import { DAY } from './db.js';
import { HttpError, json, randomToken, rateLimiter, readJson, sha256 } from './http.js';
import { phone as parsePhone } from './profile.js';

const CODE_TTL = 5 * 60_000;
const RESEND_GAP = 60_000;
const PER_DAY = 5;
const MAX_TRIES = 5;

export function whatsappSignIn(config, { q }, customers) {
  const perIp = rateLimiter(10, 3_600_000);

  async function deliver(to, code) {
    const parameters = [{ type: 'text', text: code }];
    const response = await fetch(`${config.apiUrl}/${config.version}/${config.phoneId}/messages`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: config.template,
          language: { code: config.lang },
          components: [
            { type: 'body', parameters },
            { type: 'button', sub_type: 'url', index: '0', parameters },
          ],
        },
      }),
    }).catch(() => null);
    if (!response?.ok) throw new HttpError(502, 'send_failed');
  }

  async function start({ req, res, ip }) {
    const phone = parsePhone((await readJson(req)).phone);
    const key = sha256(phone);
    const now = Date.now();
    const sent = q('SELECT count(*) AS n, max(created_at) AS last FROM otps WHERE phone_hash = ? AND created_at > ?')
      .get(key, now - DAY);
    if (sent.last > now - RESEND_GAP || sent.n >= PER_DAY || !perIp.hit(ip)) throw new HttpError(429, 'wait');
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const salt = randomToken(16);
    // Recorded before sending, so parallel requests see the limit; older codes die.
    q('UPDATE otps SET expires_at = 0 WHERE phone_hash = ?').run(key);
    q('INSERT INTO otps VALUES(?, ?, ?, ?, 0, ?)').run(key, sha256(salt + code), salt, now + CODE_TTL, now);
    await deliver(phone, code);
    json(res, 200, { ok: true });
  }

  async function verify({ req, res }) {
    const body = await readJson(req);
    const phone = parsePhone(body.phone);
    const otp = q('SELECT rowid, code_hash, salt, tries FROM otps WHERE phone_hash = ? AND expires_at > ?')
      .get(sha256(phone), Date.now());
    const refused = new HttpError(400, 'code');
    if (!otp || otp.tries >= MAX_TRIES) throw refused;
    q('UPDATE otps SET tries = tries + 1 WHERE rowid = ?').run(otp.rowid);
    if (!timingSafeEqual(Buffer.from(sha256(otp.salt + String(body.code))), Buffer.from(otp.code_hash))) throw refused;
    q('UPDATE otps SET expires_at = 0 WHERE rowid = ?').run(otp.rowid);
    customers.signIn(req, 'whatsapp', phone, { phone })(res);
    json(res, 200, { ok: true });
  }

  return { start, verify, sweep: perIp.sweep };
}
