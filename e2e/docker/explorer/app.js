const app = document.querySelector('#app');
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const link = (kind, value, title = value) => `<a href="#/${kind}/${encodeURIComponent(value)}">${esc(title)}</a>`;
const tokenPath = '/firmachain/firmachain/token/tokenData';
let metadata = new Map([['ufct', {decimal:'18', symbol:'FCT'}]]), tokens = [], trim = false, generation = 0;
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
  const [ts, ms] = await Promise.all([all(tokenPath, 'tokenData'), all('/cosmos/bank/v1beta1/denoms_metadata', 'metadatas')]);
  tokens = ts;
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
function readable(v, context = {}) {
  if (Array.isArray(v)) return v.map(x=>readable(x,context)).join('');
  if (v && typeof v === 'object') {
    if (v.denom && typeof v.amount === 'string') return amount(v.amount,v.denom);
    const denom = v.tokenID || (v.symbol ? 'u'+v.symbol.toLowerCase() : context.tokenID);
    return fields(Object.fromEntries(Object.entries(v).filter(([k])=>k!=='@type').map(([k,x])=>[k, (k==='amount'||k==='totalSupply') && typeof x==='string' && denom ? amount(x,denom) : readable(x,{tokenID:denom})])));
  }
  if (typeof v==='string' && /^firma1[a-z0-9]+$/.test(v)) return link('address',v);
  return esc(v);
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
      html = `<div class="kicker">TRANSACTION</div><h1>${String(t.code)==='0'?'Confirmed':'Failed'}</h1><article>${fields({Hash:esc(t.txhash),Height:link('block',t.height),Code:esc(t.code),Gas:esc(t.gas_used)+' / '+esc(t.gas_wanted),Memo:esc(tx.body.memo)})}<h3>Fee</h3>${readable(tx.auth_info.fee.amount)}</article>${tx.body.messages.map(m=>`<article><h2>${esc(m['@type'].split('.').pop())}</h2>${readable(m)}</article>`).join('')}${rawJSON(data)}`;
    } else if (kind==='address') {
      const page=parseInt(parts[2]||'1',10);
      const [balances,sent,received] = await Promise.all([all('/cosmos/bank/v1beta1/balances/'+encodeURIComponent(id),'balances'),searchTx("message.sender='"+id+"'",page),searchTx("transfer.recipient='"+id+"'",page)]);
      html=`<div class="kicker">ACCOUNT</div><h1>Address balances</h1><p class="mono">${esc(id)}</p><article>${balances.map(c=>amount(c.amount,c.denom)).join('')||'<p>No balances.</p>'}</article><article><h2>Sent / messages · page ${page}</h2>${txRows(sent.tx_responses||[])}</article><article><h2>Received · page ${page}</h2>${txRows(received.tx_responses||[])}</article>${pager('address/'+encodeURIComponent(id),page,(sent.tx_responses||[]).length===15||(received.tx_responses||[]).length===15)}`;
    } else if (kind==='tokens') {
      const supplies = await all('/cosmos/bank/v1beta1/supply','supply');
      html=`<div class="kicker">ASSET REGISTRY</div><h1>Tokens, without rounding.</h1>${tokens.map(t=>`<article><h2>${link('token',t.tokenID,t.symbol)} <small> / ${esc(t.name)}</small></h2>${fields({Denom:link('token',t.tokenID),Decimal:esc(t.decimal),Owner:link('address',t.owner),URI:esc(t.tokenURI)})}${amount(supplies.find(s=>s.denom===t.tokenID)?.amount||'0',t.tokenID)}</article>`).join('')}`;
    } else if (kind==='token') {
      const t = tokens.find(x=>x.tokenID===id);
      const supply = await api('/cosmos/bank/v1beta1/supply/by_denom?denom='+encodeURIComponent(id));
      const page=parseInt(parts[2]||'1',10);
      let activity='';
      if(t) { const tx=await searchTx("message.TokenID='"+id+"'",page); activity=`<article><h2>Token activity · mint / burn / creation</h2><p>Indexed token messages; open a transaction to inspect every digit.</p>${txRows(tx.tx_responses||[])}${pager('token/'+encodeURIComponent(id),page,(tx.tx_responses||[]).length===15)}</article>`; }
      html=`<div class="kicker">TOKEN / ${esc(id)}</div><h1>${esc(t?.symbol||id)} <small>${esc(t?.name||'')}</small></h1><article class="hero"><h2>Total supply</h2>${amount(supply.amount.amount,id)}${t?fields({Decimal:esc(t.decimal),Owner:link('address',t.owner),URI:esc(t.tokenURI),Mintable:esc(t.mintable),Burnable:esc(t.burnable)}):''}</article>${activity}`;
    } else if(kind==='validators') {
      const vals=await all('/cosmos/staking/v1beta1/validators','validators');
      html=`<div class="kicker">CONSENSUS</div><h1>Validators</h1>${vals.map(v=>`<article><h2>${esc(v.description.moniker)}</h2>${fields({Operator:esc(v.operator_address),Status:esc(v.status),Jailed:esc(v.jailed)})}${amount(v.tokens,'ufct')}</article>`).join('')}`;
    } else throw new Error('Unknown page');
    if(current===generation) app.innerHTML=html;
  } catch(e) { if(current===generation) app.innerHTML=`<h1>Unable to load data</h1><div class="error">${esc(e.message)}</div><p>Check demo.sh status and retry. No estimated values are displayed.</p>`; }
}
document.querySelector('#search').addEventListener('submit',e=>{e.preventDefault();const v=e.target.querySelector('input').value.trim();location.hash='/'+(/^\d+$/.test(v)?'block':/^[a-fA-F0-9]{64}$/.test(v)?'tx':/^firma1/.test(v)?'address':'token')+'/'+encodeURIComponent(v);});
document.querySelector('#trim').addEventListener('change',e=>{trim=e.target.checked;render();});
window.addEventListener('hashchange',()=>{app.innerHTML='<p>Reading chain…</p>';render();});
setInterval(()=>{if(!location.hash||location.hash==='#/') render();},6000);
render();
