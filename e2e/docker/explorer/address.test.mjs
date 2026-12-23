// Unit tests for EIP-55 <-> Bech32 codec in e2e/docker/explorer/app.js
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(__dirname, 'app.js'), 'utf8');
const context = { document: { querySelector: () => ({}) } };
runInNewContext(source.slice(0, source.indexOf('function fields(')), context);

const vectors = [
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
  '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  '0x0000000000000000000000000000000000000000',
  '0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF',
];

for (const v of vectors) {
  const bytes = context.decodeEip55(v);
  assert.ok(bytes && bytes.length === 20, `decodeEip55 failed for ${v}`);
  assert.equal(context.encodeEip55(bytes), v);
  for (const hrp of ['fbank', 'home', 'firma']) {
    const b32 = context.eip55ToBech32(v, hrp);
    assert.ok(b32.startsWith(`${hrp}1`), `expected ${hrp}1 prefix: ${b32}`);
    assert.equal(context.bech32ToEip55(b32), v);
  }
}

assert.equal(context.decodeEip55('0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed'), null);
assert.equal(context.decodeEip55('0X5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'), null);
assert.equal(context.decodeEip55('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe'), null);
assert.equal(context.bech32ToEip55(context.bech32Encode('fbank', new Uint8Array(32).fill(7))), '');
console.log('PASS explorer EIP-55 <-> Bech32 codec tests');
