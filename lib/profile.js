import { HttpError, isObject } from './http.js';

export const invalid = (field) => new HttpError(400, 'invalid', { field });

/** Trimmed string within the length limits, else a 400 naming the field. */
export function text(value, field, max, min = 0) {
  const trimmed = typeof value === 'string' ? value.trim() : value == null ? '' : null;
  if (trimmed === null || trimmed.length < min || trimmed.length > max) throw invalid(field);
  return trimmed;
}

/** Indonesian numbers as 62xxxxxxxxxx. */
export function phone(value) {
  const digits = typeof value === 'string'
    ? value.replace(/[\s().-]/g, '').replace(/^\+62/, '62').replace(/^08/, '628')
    : '';
  if (!/^62\d{7,13}$/.test(digits)) throw invalid('phone');
  return digits;
}

function isAdultBirth(value) {
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime())) return false;
  if (!date.toISOString().startsWith(value) || date.getUTCFullYear() < 1900) return false;
  date.setUTCFullYear(date.getUTCFullYear() + 18);
  return date.getTime() <= Date.now();
}

/** Optional field: empty clears it, anything else must pass the test. */
const optional = (field, max, test) => (value) => {
  const result = text(value, field, max);
  if (result && !test(result)) throw invalid(field);
  return result;
};
const oneOf = (field, values) => optional(field, 20, (v) => values.includes(v));
const plain = (field, max) => (value) => text(value, field, max);

/** NPWP as typed, without its dots, dashes and spaces. */
export const plainNpwp = (value) => (typeof value === 'string' ? value.replace(/[.\-\s]/g, '') : value);

const FIELDS = {
  name: (v) => text(v, 'name', 80, 1),
  phone,
  email: optional('email', 120, (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)),
  gender: oneOf('gender', ['m', 'f']),
  birth: optional('birth', 10, isAdultBirth),
  type: oneOf('type', ['personal', 'workshop', 'shop', 'company']),
  company: plain('company', 120),
  npwp: (v) => optional('npwp', 30, (s) => /^\d{15,16}$/.test(s))(plainNpwp(v)),
  taxName: plain('taxName', 120),
  taxAddress: plain('taxAddress', 300),
  address: plain('address', 300),
  district: plain('district', 80),
  city: plain('city', 80),
  province: plain('province', 80),
  postal: optional('postal', 5, (v) => /^\d{5}$/.test(v)),
  maps: optional('maps', 500, (v) => v.startsWith('https://')),
  promo: (v) => {
    if (typeof v !== 'boolean') throw invalid('promo');
    return v;
  },
};

/** Validated copy of the known fields; unknown keys are dropped. */
export function cleanProfile(input) {
  if (!isObject(input)) throw invalid('profile');
  return Object.fromEntries(
    Object.entries(FIELDS)
      .filter(([key]) => Object.hasOwn(input, key))
      .map(([key, check]) => [key, check(input[key])]),
  );
}

export function mergeProfile(current, changes) {
  const now = new Date().toISOString();
  const merged = { ...current, ...changes, consentAt: current?.consentAt ?? now, at: now };
  if (merged.type === 'personal') merged.company = '';
  return merged;
}
