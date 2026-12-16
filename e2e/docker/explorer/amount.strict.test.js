const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const assert = require('node:assert/strict');
const source = readFileSync(`${__dirname}/app.js`, 'utf8');
const context = {document: {querySelector: () => ({})}};
runInNewContext(source.slice(0, source.indexOf('function fields(')), context);

const max = ((1n << 256n) - 1n).toString();
function expectedParts(raw, decimal) {
  // Reference uses decimal string placement, independently of renderer BigInt division.
  const digits = raw.replace(/^0+(?=\d)/, '');
  if (decimal === 0) return [digits, ''];
  const padded = digits.padStart(decimal + 1, '0');
  return [padded.slice(0, -decimal), padded.slice(-decimal)];
}
for (let decimal = 0; decimal <= 36; decimal++) {
  runInNewContext(`metadata.set('utest', {decimal:'${decimal}', symbol:'TEST'})`, context);
  for (const raw of ['0', '1', '100', '1000000000000000001', max]) {
    const html = context.amount(raw, 'utest');
    const [integer, fraction] = expectedParts(raw, decimal);
    assert.ok(html.includes(`<span class="integer">${integer}</span>`), `integer raw=${raw} decimal=${decimal}: ${html}`);
    if (fraction) assert.ok(html.includes(`<span class="fraction">${fraction}</span>`), `fraction raw=${raw} decimal=${decimal}: ${html}`);
    else assert.ok(!html.includes('class="fraction"'), `unexpected fraction raw=${raw} decimal=${decimal}`);
    assert.ok(html.includes(`data-raw="${raw}"`), `raw=${raw} decimal=${decimal}`);
  }
}
for (const raw of ['-1', '+1', 'abc', '', ' 1', '0x10', '١']) {
  assert.ok(context.amount(raw, 'utest').includes('Invalid integer:'), `raw=${JSON.stringify(raw)}`);
}
assert.ok(context.amount(max, 'utest').includes('max uint256'));
const hostile = `<img src=x onerror="alert('x')">&`;
runInNewContext(`metadata.set('uhostile', {decimal:'0', symbol:${JSON.stringify(hostile)}})`, context);
const symbolHTML = context.amount('1', 'uhostile');
assert.ok(symbolHTML.includes('&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;'), symbolHTML);
assert.ok(!symbolHTML.includes('<img'), symbolHTML);
const denomHTML = context.amount('1', hostile);
assert.ok(denomHTML.includes('data-denom="&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;"'), denomHTML);
assert.ok(!denomHTML.includes('<img'), denomHTML);
runInNewContext(`metadata.set('uleading', {decimal:'2', symbol:'LEAD'})`, context);
const leadingHTML = context.amount('0001', 'uleading');
assert.ok(leadingHTML.includes('data-raw="0001"'), leadingHTML);
assert.ok(leadingHTML.includes('<div class="raw">0 001</div>'), leadingHTML);
assert.ok(leadingHTML.includes('<span class="integer">0</span>.<span class="fraction">01</span>'), leadingHTML);
assert.ok(!leadingHTML.includes('<span class="integer">00</span>'), leadingHTML);
console.log('PASS exact amount rendering for exponents 0..36');
