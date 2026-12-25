import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { b64, encodeList, formatCode, pad, padmeLength, parseCode, unb64, unpad } from '../src/bytes.js';
import { importMaster, open, seal } from '../src/seal.js';
import { sealedLength } from '../src/index.js';

const bytes = fc.uint8Array({ maxLength: 600 });

test('seal then open gives the text back, only with the same key and context', async () => {
  const [k1, k2] = await Promise.all([1, 2].map((n) => importMaster(new Uint8Array(32).fill(n))));
  await fc.assert(fc.asyncProperty(bytes, fc.array(fc.string(), { minLength: 1, maxLength: 4 }), async (plain, context) => {
    const box = await seal(k1, context, plain);
    assert.deepEqual(await open(k1, context, box), plain);
    await assert.rejects(open(k2, context, box));
    await assert.rejects(open(k1, [...context, ''], box));
    assert.notEqual(await seal(k1, context, plain), box);
  }), { numRuns: 200 });
});

test('every byte of a box is authenticated', async () => {
  const k = await importMaster(new Uint8Array(32));
  const box = await seal(k, ['t'], new Uint8Array(20).fill(7));
  const raw = unb64(box.slice(6));
  for (let i = 0; i < raw.length; i++) {
    const bad = raw.slice();
    bad[i] ^= 1;
    await assert.rejects(open(k, ['t'], `gabe1.${b64(bad)}`), `byte ${i}`);
  }
});

test('lists encode without ambiguity', () => {
  fc.assert(fc.property(fc.array(fc.string()), fc.array(fc.string()), (a, b) => {
    const wellFormed = (l) => l.map((s) => new TextDecoder().decode(new TextEncoder().encode(s)));
    assert.equal(b64(encodeList(a)) === b64(encodeList(b)), JSON.stringify(wellFormed(a)) === JSON.stringify(wellFormed(b)));
  }));
  assert.notDeepEqual(encodeList(['ab', 'c']), encodeList(['a', 'bc']));
});

test('padding is reversible and costs at most 12% (above the minimum)', () => {
  fc.assert(fc.property(bytes, (x) => assert.deepEqual(unpad(pad(x)), x)));
  for (let n = 256; n < 200000; n += 37) assert.ok(padmeLength(n) >= n && padmeLength(n) <= n * 1.12, String(n));
  assert.throws(() => unpad(new Uint8Array(4)));
});

test('codes survive retyping', () => {
  fc.assert(fc.property(fc.uint8Array({ minLength: 20, maxLength: 20 }), (x) => {
    assert.deepEqual(parseCode(formatCode(x)), x);
    assert.deepEqual(parseCode(formatCode(x).toLowerCase().replaceAll('0', 'o').replaceAll('1', 'l')), x);
  }));
  assert.equal(parseCode('U'.repeat(32)), null);
});

test('sealedLength is what a field takes', async () => {
  const k = await importMaster(new Uint8Array(32));
  for (const n of [0, 1, 63, 64, 100, 5000]) assert.equal((await seal(k, ['f'], pad(new Uint8Array(n), 64))).length, sealedLength(n), String(n));
});
