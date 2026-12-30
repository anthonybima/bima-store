import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openSealed, seal } from '../lib/sealed.js';

test('sealed seed opens with its key only', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'seal-')), 'seed.enc');
  const box = seal({ stock0: { v: 'KD48' } }, 'a'.repeat(64));
  assert.ok(!box.includes('KD48'));
  writeFileSync(file, box);
  assert.deepEqual(openSealed(file, 'a'.repeat(64)), { stock0: { v: 'KD48' } });
  assert.throws(() => openSealed(file, 'b'.repeat(64)));
  assert.throws(() => openSealed(file, 'short'));
});
