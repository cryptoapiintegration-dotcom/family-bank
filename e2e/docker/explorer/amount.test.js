// Test the real renderer without a browser or chain.
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const assert = require('node:assert/strict');
const source = readFileSync(`${__dirname}/app.js`, 'utf8');
const context = {document: {querySelector: () => ({})}};
runInNewContext(source.slice(0, source.indexOf('function fields(')), context);
assert.ok(context.amount('1000000000000000000', 'ufct').includes('data-decimal="18"'));
for (const bits of [64n, 128n]) {
  for (const delta of [-1n, 0n, 1n]) {
    const value = (1n << bits) + delta;
    const html = context.amount(value.toString(), 'ufct');
    assert.equal(html.includes('beyond uint64'), value >= (1n << 64n));
    assert.equal(html.includes('beyond uint128'), value >= (1n << 128n));
  }
}
assert.ok(context.amount(((1n << 256n) - 1n).toString(), 'ufct').includes('max uint256'));
console.log('PASS amount badges at uint64/uint128 boundaries');
