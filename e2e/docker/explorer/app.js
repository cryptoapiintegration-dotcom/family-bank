const app = document.querySelector('#app');
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const link = (kind, value, title = value) => `<a href="#/${kind}/${encodeURIComponent(value)}">${esc(title)}</a>`;
const tokenPath = '/firmachain/firmachain/token/tokenData';
let metadata = new Map([['ufct', {decimal:'18', symbol:'FCT'}]]), tokens = [], trim = false, generation = 0;
let bech32Prefix = '';

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
];
const KECCAK_RHO = [1n,3n,6n,10n,15n,21n,28n,36n,45n,55n,2n,14n,27n,41n,56n,8n,25n,43n,62n,18n,39n,61n,20n,44n];
const KECCAK_PILN = [10,7,11,17,18,3,5,16,8,21,24,4,15,23,19,13,12,2,20,14,22,9,6,1];
const U64_MASK = 0xffffffffffffffffn;

function rotl64(x, n) { return ((x << n) | (x >> (64n - n))) & U64_MASK; }
function keccakF1600(st) {
  const bc = new BigUint64Array(5);
  for (let r = 0; r < 24; r++) {
    for (let i = 0; i < 5; i++) bc[i] = st[i] ^ st[i+5] ^ st[i+10] ^ st[i+15] ^ st[i+20];
    for (let i = 0; i < 5; i++) {
      const t = bc[(i+4)%5] ^ rotl64(bc[(i+1)%5], 1n);
      for (let j = 0; j < 25; j += 5) st[j+i] ^= t;
    }
    let t = st[1];
    for (let i = 0; i < 24; i++) { const j = KECCAK_PILN[i]; bc[0] = st[j]; st[j] = rotl64(t, KECCAK_RHO[i]); t = bc[0]; }
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i++) bc[i] = st[j+i];
      for (let i = 0; i < 5; i++) st[j+i] ^= (~bc[(i+1)%5] & U64_MASK) & bc[(i+2)%5];
    }
    st[0] ^= KECCAK_RC[r];
  }
}
function keccak256Bytes(input) {
  const bytes = typeof input === 'string' ? Array.from(input, ch => ch.charCodeAt(0) & 0xff) : input;
  const rate = 136, st = new BigUint64Array(25);
  let off = 0;
  while (bytes.length - off >= rate) {
    for (let i = 0; i < 17; i++) {
      let lane = 0n;
      for (let b = 0; b < 8; b++) lane |= BigInt(bytes[off + i*8 + b]) << BigInt(8*b);
      st[i] ^= lane;
    }
    keccakF1600(st); off += rate;
  }
  const block = new Uint8Array(rate);
  for (let i = 0; i < bytes.length - off; i++) block[i] = bytes[off + i];
  block[bytes.length - off] = 0x01; block[rate - 1] |= 0x80;
  for (let i = 0; i < 17; i++) {
    let lane = 0n;
    for (let b = 0; b < 8; b++) lane |= BigInt(block[i*8 + b]) << BigInt(8*b);
    st[i] ^= lane;
  }
  keccakF1600(st);
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) for (let b = 0; b < 8; b++) out[i*8 + b] = Number((st[i] >> BigInt(8*b)) & 0xffn);
  return out;
}
function encodeEip55(bytes20) {
  if (!bytes20 || bytes20.length !== 20) return '';
  let lower = '';
  for (let i = 0; i < 20; i++) lower += (bytes20[i] & 0xff).toString(16).padStart(2, '0');
  const digest = keccak256Bytes(lower);
  let out = '0x';
  for (let i = 0; i < 40; i++) {
    const ch = lower.charAt(i);
    if (ch >= 'a' && ch <= 'f') {
      const nib = i % 2 === 0 ? (digest[i >> 1] >>> 4) : (digest[i >> 1] & 0x0f);
      out += nib >= 8 ? ch.toUpperCase() : ch;
    } else out += ch;
  }
  return out;
}
function decodeEip55(addr) {
  const s = String(addr || '');
  if (s.length !== 42 || s.slice(0, 2) !== '0x') return null;
  const hex = s.slice(2);
  if (!/^[0-9a-fA-F]{40}$/.test(hex)) return null;
  const bytes = new Uint8Array(20);
  for (let i = 0; i < 20; i++) bytes[i] = parseInt(hex.slice(i*2, i*2 + 2), 16);
  return encodeEip55(bytes) === s ? bytes : null;
}
function bech32Polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let b = 0; b < 5; b++) if ((top >>> b) & 1) chk ^= BECH32_GEN[b];
  }
  return chk;
}
function bech32HrpExpand(hrp) {
  const out = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >>> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}
function convertBits(data, fromBits, toBits, pad) {
  let acc = 0, bits = 0;
  const ret = [], maxv = (1 << toBits) - 1;
  for (const v of data) {
    if (v < 0 || (v >>> fromBits) !== 0) return null;
    acc = (acc << fromBits) | v; bits += fromBits;
    while (bits >= toBits) { bits -= toBits; ret.push((acc >>> bits) & maxv); }
  }
  if (pad) { if (bits > 0) ret.push((acc << (toBits - bits)) & maxv); }
  else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) return null;
  return ret;
}
function bech32Decode(str) {
  const s = String(str || '').trim();
  if (s.length < 8 || s.length > 90) return null;
  const low = s.toLowerCase(), up = s.toUpperCase();
  if (s !== low && s !== up) return null;
  const pos = low.lastIndexOf('1');
  if (pos < 1 || pos + 7 > low.length) return null;
  const hrp = low.slice(0, pos), data = [];
  for (let i = pos + 1; i < low.length; i++) {
    const idx = BECH32_CHARSET.indexOf(low.charAt(i));
    if (idx === -1) return null;
    data.push(idx);
  }
  if (bech32Polymod(bech32HrpExpand(hrp).concat(data)) !== 1) return null;
  const bytes = convertBits(data.slice(0, -6), 5, 8, false);
  return bytes ? {hrp, bytes: new Uint8Array(bytes)} : null;
}
function bech32Encode(hrp, bytes) {
  const words = convertBits(Array.from(bytes), 8, 5, true);
  if (!words) return '';
  const values = bech32HrpExpand(hrp).concat(words, [0,0,0,0,0,0]);
  const mod = bech32Polymod(values) ^ 1;
  let out = hrp + '1';
  for (const w of words) out += BECH32_CHARSET[w];
  for (let p = 0; p < 6; p++) out += BECH32_CHARSET[(mod >>> (5*(5-p))) & 31];
  return out;
}
function bech32ToEip55(addr) {
  const dec = bech32Decode(addr);
  return dec && dec.bytes.length === 20 ? encodeEip55(dec.bytes) : '';
}
function eip55ToBech32(eip55, prefix) {
  const bytes = decodeEip55(eip55);
  return bytes && prefix ? bech32Encode(prefix, bytes) : '';
}

async function api(path) {
  const r = await fetch('/api' + path, {signal:AbortSignal.timeout(15000)});
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.json();
}
async function all(path, field) {
  let result = [], key = '';
  do { const data = await api(path + (path.includes('?') ? '&' : '?') + 'pagination.limit=100&pagination.key=' + encodeURIComponent(key)); result.push(...(data[field] || [])); key = data.pagination?.next_key; } while (key);
  return result;
}
async function loadMetadata() {
  const [ts, ms, b32] = await Promise.all([
    all(tokenPath, 'tokenData').catch(() => []),
    all('/cosmos/bank/v1beta1/denoms_metadata', 'metadatas').catch(() => []),
    bech32Prefix ? Promise.resolve({bech32_prefix: bech32Prefix}) : api('/cosmos/auth/v1beta1/bech32').catch(() => null)
  ]);
  tokens = ts;
  if (b32 && b32.bech32_prefix) bech32Prefix = b32.bech32_prefix;
  if (!bech32Prefix) {
    for (const t of ts) {
      const dec = bech32Decode(t.owner);
      if (dec && dec.hrp) { bech32Prefix = dec.hrp; break; }
    }
  }
  metadata = new Map([['ufct', {decimal:'18',symbol:'FCT'}]]);
  for (const t of ts) metadata.set(t.tokenID, t);
  for (const m of ms) { const unit = m.denom_units.find(u => u.denom === m.display); if (unit) metadata.set(m.base, {decimal:String(unit.exponent),symbol:m.symbol || m.display}); }
}
function amount(raw, denom) {
  raw = String(raw);
  if (!/^\d+$/.test(raw)) return `<span class="warning">Invalid integer: ${esc(raw)}</span>`;
  const value = BigInt(raw), meta = metadata.get(denom);
  const badges = [value >= (1n<<64n) ? 'beyond uint64' : '', value >= (1n<<128n) ? 'beyond uint128' : '', value === (1n<<256n)-1n ? 'max uint256' : ''].filter(Boolean).map(b => `<span class="badge">${b}</span>`).join('');
  let formatted = '<div class="warning">raw only · unknown denom metadata</div>', dec = '';
  if (meta) {
    dec = String(meta.decimal);
    // Decimal exponents are small indices; amounts never pass through floating point.
    if (!/^\d+$/.test(dec) || BigInt(dec) > 255n) throw new Error('Unsupported decimal exponent');
    const scale = 10n ** BigInt(dec), integer = (value / scale).toString();
    const fullFraction = BigInt(dec) ? (value % scale).toString().padStart(parseInt(dec, 10), '0') : '';
    const fraction = trim ? fullFraction.replace(/0+$/, '') : fullFraction;
    const valid = BigInt(integer)*scale + BigInt(fullFraction || '0') === value;
    formatted = `<div class="formatted"><span class="integer">${integer}</span>${fraction ? '.<span class="fraction">'+fraction+'</span>' : ''} <span class="unit">${esc(meta.symbol || denom)}</span></div><div class="digits">${integer.length + fullFraction.length} digits = ${integer.length} int + ${fullFraction.length} frac · <span class="${valid?'ok':'warning'}">${valid?'✓':'✗'} BigInt invariant</span>${trim ? ' · trailing zeros hidden' : ''}</div>`;
  }
  return `<div class="amount" data-raw="${raw}" data-denom="${esc(denom)}" data-decimal="${dec}"><div class="unit">BASE UNITS · ${link('token',denom)}</div><div class="raw">${raw.replace(/\B(?=(\d{3})+(?!\d))/g,' ')}</div>${formatted}${badges}</div>`;
}
function fields(o) { return `<dl>${Object.entries(o).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`; }
function rawJSON(v) { return `<details><summary>Raw JSON</summary><pre>${esc(JSON.stringify(v,null,2))}</pre></details>`; }
function addrLink(v) {
  const s = String(v || '');
  if (/^0x[0-9a-fA-F]{40}$/.test(s) && decodeEip55(s)) {
    const b32 = bech32Prefix ? eip55ToBech32(s, bech32Prefix) : '';
    return `<span class="addr-pair"><span class="mono">${link('address', s, s)}</span>${b32 ? ` <span class="addr-alt mono">(${link('address', b32, b32)})</span>` : ''}</span>`;
  }
  const dec = bech32Decode(s);
  if (dec && dec.bytes.length === 20) {
    if (!bech32Prefix && !dec.hrp.includes('valoper') && !dec.hrp.includes('valcons')) bech32Prefix = dec.hrp;
    const hex = encodeEip55(dec.bytes);
    return `<span class="addr-pair"><span class="mono">${link('address', s, hex)}</span> <span class="addr-alt mono">(${link('address', s, s)})</span></span>`;
  }
  return link('address', s);
}
function is20ByteAccountBech32(s) {
  if (typeof s !== 'string' || s.length < 38 || s.length > 65 || s !== s.toLowerCase()) return false;
  const dec = bech32Decode(s);
  return Boolean(dec && dec.bytes.length === 20 && !dec.hrp.includes('valoper') && !dec.hrp.includes('valcons'));
}
function readable(v, context = {}) {
  if (Array.isArray(v)) return v.map(x=>readable(x,context)).join('');
  if (v && typeof v === 'object') {
    if (v.denom && typeof v.amount === 'string') return amount(v.amount,v.denom);
    const denom = v.tokenID || (v.symbol ? 'u'+v.symbol.toLowerCase() : context.tokenID);
    return fields(Object.fromEntries(Object.entries(v).filter(([k])=>k!=='@type').map(([k,x])=>[k, (k==='amount'||k==='totalSupply') && typeof x==='string' && denom ? amount(x,denom) : readable(x,{tokenID:denom})])));
  }
  if (typeof v==='string' && (is20ByteAccountBech32(v) || (/^0x[0-9a-fA-F]{40}$/.test(v) && decodeEip55(v)))) return addrLink(v);
  return esc(v);
}
function renderEvents(events) {
  if (!Array.isArray(events) || !events.length) return '';
  const items = events.map(ev => {
    const attrs = (ev.attributes || []).map(a => {
      const val = is20ByteAccountBech32(a.value) || (/^0x[0-9a-fA-F]{40}$/.test(String(a.value || '')) && decodeEip55(a.value))
        ? addrLink(a.value)
        : `<span class="mono">${esc(a.value)}</span>`;
      return `<dt>${esc(a.key)}</dt><dd>${val}</dd>`;
    }).join('');
    return `<div class="event-card"><div class="kicker">${esc(ev.type)}</div><dl>${attrs}</dl></div>`;
  }).join('');
  return `<article><h2>Events (${events.length})</h2><div class="events">${items}</div></article>`;
}
function txRows(txs) { return txs.length ? txs.map(t=>`<div class="row"><div>${link('tx',t.txhash)}<div class="digits">${esc(t.tx?.body?.messages?.map(m=>m['@type'].split('.').pop()).join(' · ') || '')}</div></div><span>${link('block',t.height)} · ${String(t.code)==='0'?'✓ success':'failed '+esc(t.code)}</span></div>`).join('') : '<p>No transactions found.</p>'; }
async function searchTx(query,page=1) { return api('/cosmos/tx/v1beta1/txs?query='+encodeURIComponent(query)+'&order_by=ORDER_BY_DESC&limit=15&page='+page); }
function pager(route,page,hasMore) { return `<div class="pager">${page>1?link(route,String(page-1),'← Previous'):''}${hasMore?link(route,String(page+1),'Next →'):''}</div>`; }
async function render() {
  const current = ++generation, parts = location.hash.slice(2).split('/').map(decodeURIComponent), [kind,id] = parts;
  try {
    await loadMetadata();
    let html = '';
    if (!kind) {
      const [latest,vals,recent] = await Promise.all([api('/cosmos/base/tendermint/v1beta1/blocks/latest'),api('/cosmos/base/tendermint/v1beta1/validatorsets/latest'),searchTx('tx.height>0')]);
      const h = latest.block.header;
      const heights = Array.from({length:8},(_,i)=>BigInt(h.height)-BigInt(i)).filter(x=>x>0n);
      const blocks = await Promise.all(heights.map(x=>api('/cosmos/base/tendermint/v1beta1/blocks/'+x)));
      html = `<div class="kicker">LIVE NETWORK / REFRESHES EVERY 6 SECONDS</div><h1>Every digit. Every block.</h1><div class="grid"><article><div class="kicker">CHAIN</div><div class="stat">${esc(h.chain_id)}</div></article><article><div class="kicker">HEIGHT</div><div class="stat">${link('block',h.height)}</div></article><article><div class="kicker">VALIDATORS</div><div class="stat">${esc(vals.total)}</div></article><article><div class="kicker">LATEST BLOCK TIME</div>${esc(h.time)}</article></div><article><h2>Latest blocks</h2>${blocks.map(b=>`<div class="row">${link('block',b.block.header.height)}<span>${esc(b.block.header.time)}</span><span>${b.block.data.txs?.length||0} tx</span></div>`).join('')}</article><article><h2>Latest transactions</h2>${txRows(recent.tx_responses||[])}</article>`;
    } else if (kind==='block') {
      const [b,tx] = await Promise.all([api('/cosmos/base/tendermint/v1beta1/blocks/'+encodeURIComponent(id)),searchTx('tx.height='+id,parseInt(parts[2]||'1',10))]);
      const page = parseInt(parts[2]||'1',10);
      html = `<h1>Block ${esc(id)}</h1><article>${fields({Hash:esc(b.block_id.hash),Time:esc(b.block.header.time),Proposer:esc(b.block.header.proposer_address)})}</article><article><h2>Transactions</h2>${txRows(tx.tx_responses||[])}${pager('block/'+encodeURIComponent(id),page,(tx.tx_responses||[]).length===15)}</article>`;
    } else if (kind==='tx') {
      const data = await api('/cosmos/tx/v1beta1/txs/'+encodeURIComponent(id)), t=data.tx_response, tx=data.tx;
      html = `<div class="kicker">TRANSACTION</div><h1>${String(t.code)==='0'?'Confirmed':'Failed'}</h1><article>${fields({Hash:esc(t.txhash),Height:link('block',t.height),Code:esc(t.code),Gas:esc(t.gas_used)+' / '+esc(t.gas_wanted),Memo:esc(tx.body.memo)})}<h3>Fee</h3>${readable(tx.auth_info.fee.amount)}</article>${tx.body.messages.map(m=>`<article><h2>${esc(m['@type'].split('.').pop())}</h2>${readable(m)}</article>`).join('')}${renderEvents(t.events)}${rawJSON(data)}`;
    } else if (kind==='address') {
      const page=parseInt(parts[2]||'1',10);
      let queryAddr = id, eip55Addr = '';
      if (/^0[xX]/.test(id)) {
        const bytes = decodeEip55(id);
        if (!bytes) throw new Error('Invalid EIP-55 0x address: expected lowercase 0x prefix, 40 hex chars, and valid EIP-55 checksum.');
        if (!bech32Prefix) {
          const recent = await searchTx('tx.height>0', 1).catch(() => null);
          const firstMsg = recent?.tx_responses?.[0]?.tx?.body?.messages?.[0];
          const sample = firstMsg?.from_address || firstMsg?.sender || firstMsg?.owner || '';
          const dec = bech32Decode(sample);
          if (dec && dec.hrp) bech32Prefix = dec.hrp;
        }
        const hrp = bech32Prefix || 'firma';
        queryAddr = bech32Encode(hrp, bytes);
        eip55Addr = id;
      } else {
        eip55Addr = bech32ToEip55(id);
      }
      const [balances,sent,received] = await Promise.all([all('/cosmos/bank/v1beta1/balances/'+encodeURIComponent(queryAddr),'balances'),searchTx("message.sender='"+queryAddr+"'",page),searchTx("transfer.recipient='"+queryAddr+"'",page)]);
      const addrHeader = eip55Addr
        ? `<article>${fields({'0x (EIP-55)':`<span class="mono" data-addr-hex="${esc(eip55Addr)}">${esc(eip55Addr)}</span>`,'Bech32':`<span class="mono" data-addr-bech32="${esc(queryAddr)}">${esc(queryAddr)}</span>`})}</article>`
        : `<p class="mono">${esc(queryAddr)}</p>`;
      html=`<div class="kicker">ACCOUNT</div><h1>Address balances</h1>${addrHeader}<article>${balances.map(c=>amount(c.amount,c.denom)).join('')||'<p>No balances.</p>'}</article><article><h2>Sent / messages · page ${page}</h2>${txRows(sent.tx_responses||[])}</article><article><h2>Received · page ${page}</h2>${txRows(received.tx_responses||[])}</article>${pager('address/'+encodeURIComponent(id),page,(sent.tx_responses||[]).length===15||(received.tx_responses||[]).length===15)}`;
    } else if (kind==='tokens') {
      const supplies = await all('/cosmos/bank/v1beta1/supply','supply');
      html=`<div class="kicker">ASSET REGISTRY</div><h1>Tokens, without rounding.</h1>${tokens.map(t=>`<article><h2>${link('token',t.tokenID,t.symbol)} <small> / ${esc(t.name)}</small></h2>${fields({Denom:link('token',t.tokenID),Decimal:esc(t.decimal),Owner:addrLink(t.owner),URI:esc(t.tokenURI)})}${amount(supplies.find(s=>s.denom===t.tokenID)?.amount||'0',t.tokenID)}</article>`).join('')}`;
    } else if (kind==='token') {
      const t = tokens.find(x=>x.tokenID===id);
      const supply = await api('/cosmos/bank/v1beta1/supply/by_denom?denom='+encodeURIComponent(id));
      const page=parseInt(parts[2]||'1',10);
      let activity='';
      if(t) { const tx=await searchTx("message.TokenID='"+id+"'",page); activity=`<article><h2>Token activity · mint / burn / creation</h2><p>Indexed token messages; open a transaction to inspect every digit.</p>${txRows(tx.tx_responses||[])}${pager('token/'+encodeURIComponent(id),page,(tx.tx_responses||[]).length===15)}</article>`; }
      html=`<div class="kicker">TOKEN / ${esc(id)}</div><h1>${esc(t?.symbol||id)} <small>${esc(t?.name||'')}</small></h1><article class="hero"><h2>Total supply</h2>${amount(supply.amount.amount,id)}${t?fields({Decimal:esc(t.decimal),Owner:addrLink(t.owner),URI:esc(t.tokenURI),Mintable:esc(t.mintable),Burnable:esc(t.burnable)}):''}</article>${activity}`;
    } else if(kind==='validators') {
      const vals=await all('/cosmos/staking/v1beta1/validators','validators');
      html=`<div class="kicker">CONSENSUS</div><h1>Validators</h1>${vals.map(v=>`<article><h2>${esc(v.description.moniker)}</h2>${fields({Operator:esc(v.operator_address),Status:esc(v.status),Jailed:esc(v.jailed)})}${amount(v.tokens,'ufct')}</article>`).join('')}`;
    } else throw new Error('Unknown page');
    if(current===generation) app.innerHTML=html;
  } catch(e) { if(current===generation) app.innerHTML=`<h1>Unable to load data</h1><div class="error">${esc(e.message)}</div><p>Check demo.sh status and retry. No estimated values are displayed.</p>`; }
}
document.querySelector('#search').addEventListener('submit',e=>{
  e.preventDefault();
  const v=e.target.querySelector('input').value.trim();
  const isAddr = /^0[xX][0-9a-fA-F]{40}$/.test(v) || is20ByteAccountBech32(v) || /^[a-z][a-z0-9]{1,15}1[a-z0-9]{38}$/.test(v);
  location.hash='/'+(/^\d+$/.test(v)?'block':/^[a-fA-F0-9]{64}$/.test(v)?'tx':isAddr?'address':'token')+'/'+encodeURIComponent(v);
});
document.querySelector('#trim').addEventListener('change',e=>{trim=e.target.checked;render();});
window.addEventListener('hashchange',()=>{app.innerHTML='<p>Reading chain…</p>';render();});
setInterval(()=>{if(!location.hash||location.hash==='#/') render();},6000);
render();
