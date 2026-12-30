import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODELS, parse, years } from '../tools/cars.mjs';

const read = (text) => parse(text).map(([m, a, b, note]) => [MODELS[m].slice(0, 2).join(' '), a, b, note]);

test('car lists come from the ERP text', () => {
  assert.deepEqual(read('Tyt Avanza 1.3 2004-2011/Dhs Xenia/CRV 2015-on'), [
    ['Toyota Avanza', 2004, 2011, '1.3'], ['Daihatsu Xenia', 0, 0, ''], ['Honda CR-V', 2015, 9999, '']]);
  assert.deepEqual(read('Hon Accord 84-85/Civic 76'), [['Honda Accord', 1984, 1985, ''], ['Honda Civic', 1976, 1976, '']]);
  assert.deepEqual(read('Mit L-300/PS-100'), [['Mitsubishi L-300', 0, 0, ''], ['Mitsubishi Colt Diesel PS-100', 0, 0, '']]);
  assert.deepEqual(read('Szk Karimun Estilo/Hon Estilo').map((f) => f[0]), ['Suzuki Karimun Estilo', 'Honda Civic Estilo']);
  assert.deepEqual(read('UNIVERSAL'), []);
});

test('engine and chassis codes are not years', () => {
  assert.deepEqual(years('NKR-71', true).ranges, []);
  assert.deepEqual(years('FE-74-75P').ranges, []);
  assert.deepEqual(years('1.3 1.5').ranges, []);
});
