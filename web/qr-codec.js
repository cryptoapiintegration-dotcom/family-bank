'use strict';

// Local offline QR encoder/decoder (ISO/IEC 18004, ECC M, Byte mode UTF-8),
// pure-JS SHA-256, BIP-173 Bech32, Family IBAN (ISO 13616 / mod-97) and
// unified Payment URL Scheme parser/builder. 0 external dependencies / 0 CDN.
(function (global) {
  const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  const PENDING_PAY_STORAGE_KEY = 'family_bank_pending_pay_url';

  const CURRENCIES = {
    RUB: { code: 'RUB', denom: 'urub', tag: 'RUB0', decimals: 2, symbol: '₽', name: 'Семейный рубль' },
    USD: { code: 'USD', denom: 'uusd', tag: 'USD0', decimals: 2, symbol: '$', name: 'Доллар США' },
    EUR: { code: 'EUR', denom: 'ueur', tag: 'EUR0', decimals: 2, symbol: '€', name: 'Евро' },
    BONUS: { code: 'BONUS', denom: 'ubonus', tag: 'BONU', decimals: 0, symbol: '★', name: 'Детские бонусы' }
  };

  /* ---------- Pure-JS SHA-256, BIP-173 Bech32, Family IBAN & Payment URL Scheme ---------- */

  function sha256Bytes(inputStr) {
    const K = new Uint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);
    const msg = new TextEncoder().encode(String(inputStr || ''));
    const bitLen = msg.length * 8;
    const padLen = (msg.length + 9 + 63) & ~63;
    const buf = new Uint8Array(padLen);
    buf.set(msg);
    buf[msg.length] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const W = new Uint32Array(64);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i += 1) W[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i += 1) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i += 1) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    [h0, h1, h2, h3, h4, h5, h6, h7].forEach(function (v, idx) {
      odv.setUint32(idx * 4, v, false);
    });
    return out;
  }

  function bech32Polymod(values) {
    let chk = 1;
    for (let i = 0; i < values.length; i += 1) {
      const top = chk >>> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ values[i];
      for (let b = 0; b < 5; b += 1) {
        if ((top >>> b) & 1) chk ^= BECH32_GEN[b];
      }
    }
    return chk;
  }

  function bech32HrpExpand(hrp) {
    const out = [];
    for (let i = 0; i < hrp.length; i += 1) out.push(hrp.charCodeAt(i) >>> 5);
    out.push(0);
    for (let i = 0; i < hrp.length; i += 1) out.push(hrp.charCodeAt(i) & 31);
    return out;
  }

  function convertBits(data, fromBits, toBits, pad) {
    let acc = 0;
    let bits = 0;
    const ret = [];
    const maxv = (1 << toBits) - 1;
    for (let i = 0; i < data.length; i += 1) {
      const value = data[i];
      if (value < 0 || value >>> fromBits !== 0) return null;
      acc = (acc << fromBits) | value;
      bits += fromBits;
      while (bits >= toBits) {
        bits -= toBits;
        ret.push((acc >>> bits) & maxv);
      }
    }
    if (pad) {
      if (bits > 0) ret.push((acc << (toBits - bits)) & maxv);
    } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
      return null;
    }
    return ret;
  }

  function bech32Encode(hrp, bytes20) {
    const words = convertBits(bytes20, 8, 5, true);
    const values = bech32HrpExpand(hrp).concat(words).concat([0, 0, 0, 0, 0, 0]);
    const mod = bech32Polymod(values) ^ 1;
    let out = hrp + '1';
    for (let i = 0; i < words.length; i += 1) out += BECH32_CHARSET[words[i]];
    for (let p = 0; p < 6; p += 1) out += BECH32_CHARSET[(mod >>> (5 * (5 - p))) & 31];
    return out;
  }

  const DEFAULT_ADDRESS_PREFIX = 'fbank';
  const ADDRESS_PREFIX_RE = /^[a-z][a-z0-9]{1,15}$/;
  let activeAddressPrefix = DEFAULT_ADDRESS_PREFIX;

  function getAddressPrefix() {
    return activeAddressPrefix;
  }

  function setAddressPrefix(prefix) {
    const p = String(prefix || '');
    if (ADDRESS_PREFIX_RE.test(p)) {
      activeAddressPrefix = p;
      return true;
    }
    return false;
  }

  function resolvePrefix(prefixOpt) {
    const p = String(prefixOpt || '');
    return ADDRESS_PREFIX_RE.test(p) ? p : activeAddressPrefix;
  }

  function isValidBech32Address(addr, prefixOpt) {
    const hrp = resolvePrefix(prefixOpt);
    const s = String(addr || '');
    if (s.length !== hrp.length + 39 || s !== s.toLowerCase() || s.indexOf(hrp + '1') !== 0) return false;
    const data = [];
    for (let i = hrp.length + 1; i < s.length; i += 1) {
      const idx = BECH32_CHARSET.indexOf(s.charAt(i));
      if (idx === -1) return false;
      data.push(idx);
    }
    if (bech32Polymod(bech32HrpExpand(hrp).concat(data)) !== 1) return false;
    const raw = convertBits(data.slice(0, -6), 5, 8, false);
    return Boolean(raw && raw.length === 20);
  }

  function isValidFirmaBech32(addr, prefixOpt) {
    return isValidBech32Address(addr, prefixOpt);
  }

  function makeBech32Address(seedStr, prefixOpt) {
    const hrp = resolvePrefix(prefixOpt);
    const digest = sha256Bytes('family-bank-addr:' + String(seedStr || 'family'));
    return bech32Encode(hrp, digest.slice(0, 20));
  }

  /* ---------- Pure-JS Legacy Keccak-256 & EIP-55 <-> Bech32 (0 external deps) ---------- */

  const KECCAK_RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
  ];
  const KECCAK_RHO = [
    1n, 3n, 6n, 10n, 15n, 21n, 28n, 36n, 45n, 55n, 2n, 14n,
    27n, 41n, 56n, 8n, 25n, 43n, 62n, 18n, 39n, 61n, 20n, 44n
  ];
  const KECCAK_PILN = [
    10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
    15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1
  ];
  const U64_MASK = 0xffffffffffffffffn;

  function rotl64(x, n) {
    return ((x << n) | (x >> (64n - n))) & U64_MASK;
  }

  function keccakF1600(st) {
    const bc = new BigUint64Array(5);
    for (let r = 0; r < 24; r += 1) {
      for (let i = 0; i < 5; i += 1) {
        bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
      }
      for (let i = 0; i < 5; i += 1) {
        const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1n);
        for (let j = 0; j < 25; j += 5) st[j + i] ^= t;
      }
      let t = st[1];
      for (let i = 0; i < 24; i += 1) {
        const j = KECCAK_PILN[i];
        bc[0] = st[j];
        st[j] = rotl64(t, KECCAK_RHO[i]);
        t = bc[0];
      }
      for (let j = 0; j < 25; j += 5) {
        for (let i = 0; i < 5; i += 1) bc[i] = st[j + i];
        for (let i = 0; i < 5; i += 1) {
          st[j + i] ^= (~bc[(i + 1) % 5] & U64_MASK) & bc[(i + 2) % 5];
        }
      }
      st[0] ^= KECCAK_RC[r];
    }
  }

  function keccak256Bytes(input) {
    const bytes = typeof input === 'string'
      ? Array.from(input, (ch) => ch.charCodeAt(0) & 0xff)
      : input;
    const rate = 136;
    const st = new BigUint64Array(25);
    let offset = 0;
    while (bytes.length - offset >= rate) {
      for (let i = 0; i < rate / 8; i += 1) {
        let lane = 0n;
        for (let b = 0; b < 8; b += 1) {
          lane |= BigInt(bytes[offset + i * 8 + b]) << BigInt(8 * b);
        }
        st[i] ^= lane;
      }
      keccakF1600(st);
      offset += rate;
    }
    const block = new Uint8Array(rate);
    const rem = bytes.length - offset;
    for (let i = 0; i < rem; i += 1) block[i] = bytes[offset + i];
    block[rem] = 0x01;
    block[rate - 1] |= 0x80;
    for (let i = 0; i < rate / 8; i += 1) {
      let lane = 0n;
      for (let b = 0; b < 8; b += 1) {
        lane |= BigInt(block[i * 8 + b]) << BigInt(8 * b);
      }
      st[i] ^= lane;
    }
    keccakF1600(st);
    const out = new Uint8Array(32);
    for (let i = 0; i < 4; i += 1) {
      let lane = st[i];
      for (let b = 0; b < 8; b += 1) {
        out[i * 8 + b] = Number((lane >> BigInt(8 * b)) & 0xffn);
      }
    }
    return out;
  }

  function encodeEip55(bytes20) {
    if (!bytes20 || bytes20.length !== 20) return '';
    let lower = '';
    for (let i = 0; i < 20; i += 1) {
      lower += (bytes20[i] & 0xff).toString(16).padStart(2, '0');
    }
    const digest = keccak256Bytes(lower);
    let out = '0x';
    for (let i = 0; i < 40; i += 1) {
      const ch = lower.charAt(i);
      if (ch >= 'a' && ch <= 'f') {
        const nibble = i % 2 === 0 ? (digest[i >> 1] >>> 4) : (digest[i >> 1] & 0x0f);
        out += nibble >= 8 ? ch.toUpperCase() : ch;
      } else {
        out += ch;
      }
    }
    return out;
  }

  function decodeEip55(addr) {
    const s = String(addr || '');
    if (s.length !== 42 || s.slice(0, 2) !== '0x') return null;
    const hexPart = s.slice(2);
    if (!/^[0-9a-fA-F]{40}$/.test(hexPart)) return null;
    const bytes = new Uint8Array(20);
    for (let i = 0; i < 20; i += 1) {
      bytes[i] = parseInt(hexPart.slice(i * 2, i * 2 + 2), 16);
    }
    if (encodeEip55(bytes) !== s) return null;
    return bytes;
  }

  function isValidEip55Address(addr) {
    return decodeEip55(addr) !== null;
  }

  function bech32Decode(str) {
    const s = String(str || '').trim();
    if (s.length < 8 || s.length > 90) return null;
    const lower = s.toLowerCase();
    const upper = s.toUpperCase();
    if (s !== lower && s !== upper) return null;
    const pos = lower.lastIndexOf('1');
    if (pos < 1 || pos + 7 > lower.length) return null;
    const hrp = lower.slice(0, pos);
    const data = [];
    for (let i = pos + 1; i < lower.length; i += 1) {
      const idx = BECH32_CHARSET.indexOf(lower.charAt(i));
      if (idx === -1) return null;
      data.push(idx);
    }
    if (bech32Polymod(bech32HrpExpand(hrp).concat(data)) !== 1) return null;
    const bytes = convertBits(data.slice(0, -6), 5, 8, false);
    if (!bytes) return null;
    return { hrp: hrp, bytes: new Uint8Array(bytes) };
  }

  function bech32ToEip55(bech32Addr) {
    const dec = bech32Decode(bech32Addr);
    if (!dec || dec.bytes.length !== 20) return '';
    return encodeEip55(dec.bytes);
  }

  function eip55ToBech32(eip55Addr, prefixOpt) {
    const hrp = resolvePrefix(prefixOpt);
    const bytes = decodeEip55(eip55Addr);
    if (!bytes) return '';
    return bech32Encode(hrp, Array.from(bytes));
  }

  function normalizeCurrency(raw) {
    const u = String(raw || '').trim().toUpperCase();
    if (!u) return null;
    if (u === 'UFCT' || u === 'FCT') {
      return { error: 'invalid_currency', message: 'Технический газовый токен ufct запрещён для переводов.' };
    }
    if (u === 'RUB' || u === 'URUB') return CURRENCIES.RUB;
    if (u === 'USD' || u === 'UUSD') return CURRENCIES.USD;
    if (u === 'EUR' || u === 'UEUR') return CURRENCIES.EUR;
    if (u === 'BONUS' || u === 'UBONUS') return CURRENCIES.BONUS;
    return { error: 'invalid_currency', message: 'Неподдерживаемая валюта «' + raw + '» (доступны RUB, USD, EUR, BONUS).' };
  }

  function currencyFromIbanTag(tag) {
    const keys = Object.keys(CURRENCIES);
    for (let i = 0; i < keys.length; i += 1) {
      if (CURRENCIES[keys[i]].tag === tag) return CURRENCIES[keys[i]];
    }
    return null;
  }

  function ibanMod97(rearranged) {
    let rem = 0;
    for (let i = 0; i < rearranged.length; i += 1) {
      const code = rearranged.charCodeAt(i);
      if (code >= 48 && code <= 57) {
        rem = (rem * 10 + (code - 48)) % 97;
      } else if (code >= 65 && code <= 90) {
        rem = (rem * 100 + (code - 55)) % 97;
      } else {
        return -1;
      }
    }
    return rem;
  }

  function deriveFamilyIban(walletAddr, currencyCodeOrDenom) {
    const cur = normalizeCurrency(currencyCodeOrDenom) || CURRENCIES.RUB;
    const validCur = cur.error ? CURRENCIES.RUB : cur;
    const digest = sha256Bytes(
      'family-bank-iban-v1:' + String(walletAddr || '').trim().toLowerCase() + ':' + validCur.denom
    );
    let num = 0n;
    for (let i = 0; i < 16; i += 1) {
      num = (num << 8n) | BigInt(digest[i]);
    }
    const d12 = String(num % 1000000000000n).padStart(12, '0');
    const bban = 'FMBK' + validCur.tag + d12;
    const rem = ibanMod97(bban + 'FB00');
    const kk = String(98 - rem).padStart(2, '0');
    return 'FB' + kk + bban;
  }

  function formatIbanGroups(iban) {
    return String(iban || '')
      .replace(/[\s-]+/g, '')
      .toUpperCase()
      .replace(/(.{4})(?=.)/g, '$1 ');
  }

  function validateFamilyIban(raw) {
    const clean = String(raw || '').replace(/[\s-]+/g, '').toUpperCase();
    if (!/^FB[0-9]{2}FMBK[A-Z][A-Z0-9]{3}[0-9]{12}$/.test(clean)) return null;
    const kk = Number(clean.slice(2, 4));
    if (kk < 2 || kk > 98) return null;
    if (ibanMod97(clean.slice(4) + clean.slice(0, 4)) !== 1) return null;
    return { iban: clean, tag: clean.slice(8, 12) };
  }

  function validateAmountForCurrency(rawStr, curMeta) {
    const a = String(rawStr === null || rawStr === undefined ? '' : rawStr).trim();
    if (!a) return { ok: true, empty: true, amountStr: '', amountBase: null, amountNum: null };
    if (curMeta.decimals === 0) {
      if (!/^[1-9]\d*$/.test(a)) {
        return {
          ok: false,
          code: 'invalid_amount_precision',
          error: 'Для бонусов (BONUS ★) укажите целое положительное число без дробной части.'
        };
      }
      const base = BigInt(a);
      if (base > 1000000000n) {
        return { ok: false, code: 'invalid_amount', error: 'Сумма превышает допустимый предел.' };
      }
      return { ok: true, empty: false, amountStr: a, amountBase: base, amountNum: Number(a) };
    }
    if (!/^\d+(\.\d+)?$/.test(a)) {
      return {
        ok: false,
        code: 'invalid_amount',
        error: 'Введите положительную сумму через точку (например, 250 или 250.50).'
      };
    }
    const parts = a.split('.');
    if (parts[1] && parts[1].length > curMeta.decimals) {
      return {
        ok: false,
        code: 'invalid_amount_precision',
        error: 'Слишком много знаков после точки (максимум ' + curMeta.decimals + ' для ' + curMeta.code + ').'
      };
    }
    const whole = BigInt(parts[0]);
    const frac = BigInt((parts[1] || '').padEnd(curMeta.decimals, '0'));
    const base = whole * 100n + frac;
    if (base <= 0n) {
      return { ok: false, code: 'invalid_amount', error: 'Сумма перевода должна быть больше нуля.' };
    }
    if (base > 100000000000n) {
      return { ok: false, code: 'invalid_amount', error: 'Сумма превышает допустимый предел.' };
    }
    return { ok: true, empty: false, amountStr: a, amountBase: base, amountNum: Number(base) / 100 };
  }

  function validateMemoText(rawMemo) {
    const s = String(rawMemo === null || rawMemo === undefined ? '' : rawMemo);
    if (/[\x00-\x1F]/.test(s)) {
      return { ok: false, code: 'invalid_memo', error: 'Подпись платежа содержит недопустимые управляющие символы.' };
    }
    const trimmed = s.trim();
    const utf8Len = new TextEncoder().encode(trimmed).length;
    if (trimmed.length > 140 || utf8Len > 256) {
      return {
        ok: false,
        code: 'invalid_memo',
        error: 'Подпись платежа не должна превышать 140 символов и 256 байт UTF-8.'
      };
    }
    return { ok: true, memo: trimmed, utf8Len: utf8Len };
  }

  function getCanonicalOrigin() {
    if (
      typeof window !== 'undefined' &&
      window.location &&
      window.location.origin &&
      window.location.origin !== 'null' &&
      /^https?:\/\//i.test(window.location.origin)
    ) {
      return window.location.origin.replace(/\/+$/, '');
    }
    return 'http://192.168.1.50:8080';
  }

  function buildPaymentQuery(recipientVal, currencyCode, amountStr, memoStr) {
    const pairs = ['v=1', 'to=' + encodeURIComponent(recipientVal)];
    if (currencyCode) pairs.push('currency=' + encodeURIComponent(currencyCode));
    if (amountStr) pairs.push('amount=' + encodeURIComponent(amountStr));
    if (memoStr) pairs.push('memo=' + encodeURIComponent(memoStr));
    return pairs.join('&');
  }

  function buildPaymentUrls(recipientVal, currencyCode, amountStr, memoStr, prefixOpt) {
    const hrp = resolvePrefix(prefixOpt);
    const cur = normalizeCurrency(currencyCode);
    if (!cur || cur.error) return { ok: false, error: cur ? cur.message : 'Выберите валюту.' };
    const amtCheck = validateAmountForCurrency(amountStr, cur);
    if (!amtCheck.ok) return { ok: false, error: amtCheck.error };
    const memoCheck = validateMemoText(memoStr);
    if (!memoCheck.ok) return { ok: false, error: memoCheck.error };
    const rawRecipient = String(recipientVal || '').trim();
    let cleanTo;
    if (rawRecipient.toLowerCase().indexOf(hrp + '1') === 0) {
      cleanTo = rawRecipient;
    } else if (/^0[xX]/.test(rawRecipient)) {
      if (!isValidEip55Address(rawRecipient)) {
        return { ok: false, error: 'Некорректный 0x-адрес (требуется строгий формат EIP-55).' };
      }
      cleanTo = rawRecipient;
    } else {
      cleanTo = rawRecipient.replace(/[\s-]+/g, '').toUpperCase();
    }
    const query = buildPaymentQuery(cleanTo, cur.code, amtCheck.amountStr, memoCheck.memo);
    return {
      ok: true,
      webUrl: getCanonicalOrigin() + '/pay?' + query,
      hashUrl: '#pay?' + query,
      customUri: 'familybank://pay?' + query,
      currencyMeta: cur,
      amountCheck: amtCheck,
      memo: memoCheck.memo
    };
  }

  function parsePaymentUrl(rawInput, prefixOpt) {
    const hrp = resolvePrefix(prefixOpt);
    const s = String(rawInput || '').trim();
    if (!s) return { ok: false, code: 'empty_url', error: 'Платёжная ссылка пуста.' };

    let queryStr = null;
    if (/^familybank:\/\//i.test(s)) {
      const rest = s.replace(/^familybank:\/\/+/i, '');
      const qPos = rest.indexOf('?');
      const pathPart = (qPos === -1 ? rest : rest.slice(0, qPos)).replace(/\/+$/, '');
      if (pathPart.toLowerCase() !== 'pay') {
        return { ok: false, code: 'invalid_path', error: 'Некорректный URI: ожидается familybank://pay?v=1&to=...' };
      }
      queryStr = qPos === -1 ? '' : rest.slice(qPos + 1);
    } else if (/^https?:\/\//i.test(s)) {
      let u;
      try {
        u = new URL(s);
      } catch (_) {
        return { ok: false, code: 'invalid_url', error: 'Некорректный формат URL платёжной ссылки.' };
      }
      const h = (u.hash || '').replace(/^#\/?/, '');
      if (h.toLowerCase().indexOf('pay?') === 0 || h.toLowerCase() === 'pay') {
        const qPos = h.indexOf('?');
        queryStr = qPos === -1 ? '' : h.slice(qPos + 1);
      } else if (/\/pay\/?$/i.test(u.pathname)) {
        queryStr = u.search.replace(/^\?/, '');
      } else {
        return { ok: false, code: 'invalid_path', error: 'Ссылка не содержит платёжного маршрута /pay или #pay.' };
      }
    } else if (/^(#\/?pay|\/pay)(\?|$)/i.test(s)) {
      const qPos = s.indexOf('?');
      queryStr = qPos === -1 ? '' : s.slice(qPos + 1);
    } else {
      return {
        ok: false,
        code: 'invalid_scheme',
        error: 'Нераспознанная платёжная ссылка: ожидается http(s)://<host>/pay?..., #pay?... или familybank://pay?...'
      };
    }

    const hashInQuery = queryStr.indexOf('#');
    if (hashInQuery !== -1) queryStr = queryStr.slice(0, hashInQuery);

    const seen = Object.create(null);
    const params = Object.create(null);
    if (queryStr.length > 0) {
      const pairs = queryStr.split('&');
      for (let i = 0; i < pairs.length; i += 1) {
        if (!pairs[i]) continue;
        const eq = pairs[i].indexOf('=');
        const rawK = eq === -1 ? pairs[i] : pairs[i].slice(0, eq);
        const rawV = eq === -1 ? '' : pairs[i].slice(eq + 1);
        let k;
        let v;
        try {
          k = decodeURIComponent(rawK.replace(/\+/g, '%20')).trim();
          v = decodeURIComponent(rawV.replace(/\+/g, '%20'));
        } catch (_) {
          return { ok: false, code: 'invalid_encoding', error: 'Повреждённое URL-кодирование параметров ссылки.' };
        }
        if (seen[k]) {
          return {
            ok: false,
            code: 'duplicate_param',
            error: 'В платёжной ссылке обнаружен дублирующийся параметр «' + k + '» (защита от подмены параметров).'
          };
        }
        seen[k] = true;
        params[k] = v;
      }
    }

    const ver = params.v === undefined || params.v === '' ? '1' : String(params.v).trim();
    if (ver !== '1') {
      return {
        ok: false,
        code: 'unsupported_version',
        error: 'Неподдерживаемая версия платёжной схемы v=' + ver + ' (поддерживается только v=1).'
      };
    }

    const rawTo = String(params.to || '').trim();
    if (!rawTo) {
      return { ok: false, code: 'missing_recipient', error: 'В платёжной ссылке отсутствует обязательный параметр получателя to.' };
    }

    let recipientKind = '';
    let normalizedTo = '';
    let ibanMeta = null;
    if (rawTo.toLowerCase().indexOf(hrp + '1') === 0) {
      if (!isValidBech32Address(rawTo, hrp)) {
        return {
          ok: false,
          code: 'invalid_recipient',
          error: 'Некорректный адрес кошелька ' + hrp + '1... (ошибка контрольной суммы Bech32 или длины ' + (hrp.length + 39) + ' символов).'
        };
      }
      recipientKind = 'address';
      normalizedTo = rawTo;
    } else if (/^0[xX]/.test(rawTo)) {
      if (!isValidEip55Address(rawTo)) {
        return {
          ok: false,
          code: 'invalid_recipient',
          error: 'Некорректный 0x-адрес получателя (требуется строгий формат EIP-55: 0x + 40 hex-символов с верной контрольной суммой регистра).'
        };
      }
      recipientKind = 'hex';
      normalizedTo = rawTo;
    } else {
      ibanMeta = validateFamilyIban(rawTo);
      if (!ibanMeta) {
        return {
          ok: false,
          code: 'invalid_recipient',
          error: 'Некорректный получатель: ожидается 0x-адрес (EIP-55), Bech32-адрес ' + hrp + '1... или валидный семейный IBAN (FBkk FMBK CCCC ...).'
        };
      }
      recipientKind = 'iban';
      normalizedTo = ibanMeta.iban;
    }

    const ibanCur = ibanMeta ? currencyFromIbanTag(ibanMeta.tag) : null;
    if (ibanMeta && !ibanCur) {
      return { ok: false, code: 'invalid_currency', error: 'Неподдерживаемый код валюты «' + ibanMeta.tag + '» в семейном IBAN.' };
    }

    let curMeta = null;
    if (params.currency !== undefined && String(params.currency).trim() !== '') {
      const parsedCur = normalizeCurrency(params.currency);
      if (parsedCur.error) return { ok: false, code: parsedCur.error, error: parsedCur.message };
      if (ibanCur && parsedCur.code !== ibanCur.code) {
        return {
          ok: false,
          code: 'currency_mismatch',
          error: 'Валюта в ссылке (' + parsedCur.code + ') не совпадает с валютой семейного IBAN (' + ibanCur.code + ').'
        };
      }
      curMeta = parsedCur;
    } else {
      curMeta = ibanCur || CURRENCIES.RUB;
    }

    const amtCheck = validateAmountForCurrency(params.amount === undefined ? '' : String(params.amount), curMeta);
    if (!amtCheck.ok) return { ok: false, code: amtCheck.code, error: amtCheck.error };

    const memoCheck = validateMemoText(params.memo === undefined ? '' : params.memo);
    if (!memoCheck.ok) return { ok: false, code: memoCheck.code, error: memoCheck.error };

    return {
      ok: true,
      version: '1',
      recipientKind: recipientKind,
      to: normalizedTo,
      currency: curMeta.code,
      decimals: curMeta.decimals,
      currencyMeta: curMeta,
      amountStr: amtCheck.amountStr,
      amountBase: amtCheck.amountBase,
      amountNum: amtCheck.amountNum,
      memo: memoCheck.memo
    };
  }

  /* ---------- Pure-JS Offline ISO/IEC 18004 QR Encoder & Decoder (0 CDN) ---------- */

  const QR_EC_PER_BLOCK = {
    1: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    0: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    3: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    2: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  };

  const QR_NUM_BLOCKS = {
    1: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    0: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    3: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    2: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  };

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initQrGalois() {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
      GF_EXP[i] = x;
      GF_EXP[i + 255] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    GF_EXP[510] = GF_EXP[255];
    GF_EXP[511] = GF_EXP[256];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function gfDiv(a, b) {
    return a === 0 ? 0 : GF_EXP[GF_LOG[a] + 255 - GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i += 1) {
      const next = new Uint8Array(poly.length + 1);
      const root = GF_EXP[i];
      for (let j = 0; j < poly.length; j += 1) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i += 1) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j += 1) {
        rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
      }
      rem[ecLen - 1] = gfMul(gen[ecLen], factor);
    }
    return rem;
  }

  function polyEval(poly, x) {
    let y = poly[0];
    for (let i = 1; i < poly.length; i += 1) y = gfMul(y, x) ^ poly[i];
    return y;
  }

  function rsDecode(codewords, ecLen) {
    const msg = Uint8Array.from(codewords);
    const n = msg.length;
    const syndromes = new Uint8Array(ecLen);
    let hasError = false;
    for (let i = 0; i < ecLen; i += 1) {
      const s = polyEval(msg, GF_EXP[i]);
      syndromes[i] = s;
      if (s !== 0) hasError = true;
    }
    if (!hasError) return msg.slice(0, n - ecLen);

    let C = new Uint8Array([1]);
    let B = new Uint8Array([1]);
    let L = 0;
    let m = 1;
    let b = 1;
    for (let r = 0; r < ecLen; r += 1) {
      let d = syndromes[r];
      for (let i = 1; i <= L; i += 1) {
        if (i < C.length) d ^= gfMul(C[i], syndromes[r - i]);
      }
      if (d === 0) {
        m += 1;
      } else {
        const T = Uint8Array.from(C);
        const factor = gfDiv(d, b);
        const neededLen = Math.max(C.length, B.length + m);
        if (C.length < neededLen) {
          const nextC = new Uint8Array(neededLen);
          nextC.set(C);
          C = nextC;
        }
        for (let i = 0; i < B.length; i += 1) C[i + m] ^= gfMul(factor, B[i]);
        if (2 * L <= r) {
          L = r + 1 - L;
          B = T;
          b = d;
          m = 1;
        } else {
          m += 1;
        }
      }
    }
    if (L > Math.floor(ecLen / 2)) return null;

    const errIdx = [];
    for (let idx = 0; idx < n; idx += 1) {
      const power = n - 1 - idx;
      const xInv = GF_EXP[(255 - (power % 255)) % 255];
      let sum = 0;
      let xPow = 1;
      for (let j = 0; j < C.length; j += 1) {
        sum ^= gfMul(C[j], xPow);
        xPow = gfMul(xPow, xInv);
      }
      if (sum === 0) errIdx.push(idx);
    }
    if (errIdx.length !== L) return null;

    const omega = new Uint8Array(ecLen);
    for (let i = 0; i < ecLen; i += 1) {
      for (let j = 0; j < C.length && i + j < ecLen; j += 1) {
        omega[i + j] ^= gfMul(syndromes[i], C[j]);
      }
    }

    for (let k = 0; k < errIdx.length; k += 1) {
      const idx = errIdx[k];
      const power = n - 1 - idx;
      const z = GF_EXP[(255 - (power % 255)) % 255];
      let num = 0;
      let zPow = 1;
      for (let j = 0; j < ecLen; j += 1) {
        num ^= gfMul(omega[j], zPow);
        zPow = gfMul(zPow, z);
      }
      let den = 0;
      zPow = z;
      const z2 = gfMul(z, z);
      for (let j = 1; j < C.length; j += 2) {
        den ^= gfMul(C[j], zPow);
        zPow = gfMul(zPow, z2);
      }
      if (den === 0) return null;
      msg[idx] ^= gfDiv(num, den);
    }
    for (let i = 0; i < ecLen; i += 1) {
      if (polyEval(msg, GF_EXP[i]) !== 0) return null;
    }
    return msg.slice(0, n - ecLen);
  }

  function getQrAlignmentCoords(ver) {
    if (ver === 1) return [];
    const numAlign = Math.floor(ver / 7) + 2;
    const step = Math.floor((ver * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
    const result = [6];
    for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) {
      result.splice(1, 0, pos);
    }
    return result;
  }

  function buildQrFunctionTemplate(ver) {
    const size = ver * 4 + 17;
    const modules = new Uint8Array(size * size);
    const isFunc = new Uint8Array(size * size);
    function setFunc(x, y, dark) {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      modules[y * size + x] = dark ? 1 : 0;
      isFunc[y * size + x] = 1;
    }
    function drawFinder(cx, cy) {
      for (let dy = -4; dy <= 4; dy += 1) {
        for (let dx = -4; dx <= 4; dx += 1) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          const xx = cx + dx;
          const yy = cy + dy;
          if (xx >= 0 && xx < size && yy >= 0 && yy < size) {
            setFunc(xx, yy, dist !== 2 && dist !== 4);
          }
        }
      }
    }
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    for (let i = 0; i < size; i += 1) {
      if (!isFunc[6 * size + i]) setFunc(i, 6, i % 2 === 0);
      if (!isFunc[i * size + 6]) setFunc(6, i, i % 2 === 0);
    }
    const align = getQrAlignmentCoords(ver);
    for (let i = 0; i < align.length; i += 1) {
      for (let j = 0; j < align.length; j += 1) {
        if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) {
          continue;
        }
        const cx = align[i];
        const cy = align[j];
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    }
    setFunc(8, 4 * ver + 9, true);
    for (let i = 0; i <= 5; i += 1) setFunc(8, i, false);
    setFunc(8, 7, false);
    setFunc(8, 8, false);
    setFunc(7, 8, false);
    for (let i = 9; i < 15; i += 1) setFunc(14 - i, 8, false);
    for (let i = 0; i < 8; i += 1) setFunc(size - 1 - i, 8, false);
    for (let i = 8; i < 15; i += 1) setFunc(8, size - 15 + i, false);

    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
      const bits = (ver << 12) | rem;
      for (let i = 0; i < 18; i += 1) {
        const bit = ((bits >> i) & 1) !== 0;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }
    let freeModules = 0;
    for (let i = 0; i < size * size; i += 1) {
      if (!isFunc[i]) freeModules += 1;
    }
    return { size: size, modules: modules, isFunc: isFunc, totalCodewords: Math.floor(freeModules / 8) };
  }

  function drawQrFormatBits(modules, size, eclBits, mask) {
    const data = (eclBits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    function setBit(x, y, bit) { modules[y * size + x] = bit ? 1 : 0; }
    for (let i = 0; i <= 5; i += 1) setBit(8, i, (bits >> i) & 1);
    setBit(8, 7, (bits >> 6) & 1);
    setBit(8, 8, (bits >> 7) & 1);
    setBit(7, 8, (bits >> 8) & 1);
    for (let i = 9; i < 15; i += 1) setBit(14 - i, 8, (bits >> i) & 1);
    for (let i = 0; i < 8; i += 1) setBit(size - 1 - i, 8, (bits >> i) & 1);
    for (let i = 8; i < 15; i += 1) setBit(8, size - 15 + i, (bits >> i) & 1);
    setBit(8, size - 8, 1);
  }

  function qrMaskBit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function getQrZigzagCoords(size, isFunc) {
    const coords = [];
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert += 1) {
        for (let j = 0; j < 2; j += 1) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!isFunc[y * size + x]) coords.push([x, y]);
        }
      }
    }
    return coords;
  }

  function qrPenaltyScore(modules, size) {
    let score = 0;
    for (let y = 0; y < size; y += 1) {
      let runColor = modules[y * size];
      let runLen = 1;
      for (let x = 1; x < size; x += 1) {
        const c = modules[y * size + x];
        if (c === runColor) {
          runLen += 1;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = c;
          runLen = 1;
        }
      }
    }
    for (let x = 0; x < size; x += 1) {
      let runColor = modules[x];
      let runLen = 1;
      for (let y = 1; y < size; y += 1) {
        const c = modules[y * size + x];
        if (c === runColor) {
          runLen += 1;
          if (runLen === 5) score += 3;
          else if (runLen > 5) score += 1;
        } else {
          runColor = c;
          runLen = 1;
        }
      }
    }
    for (let y = 0; y < size - 1; y += 1) {
      for (let x = 0; x < size - 1; x += 1) {
        const c = modules[y * size + x];
        if (
          c === modules[y * size + x + 1] &&
          c === modules[(y + 1) * size + x] &&
          c === modules[(y + 1) * size + x + 1]
        ) {
          score += 3;
        }
      }
    }
    return score;
  }

  function encodeQrMatrix(text) {
    const eclBits = 0; // ECC Level M
    const utf8 = new TextEncoder().encode(String(text || ''));
    let chosenVer = 0;
    let tpl = null;
    let dataCapBytes = 0;
    for (let v = 1; v <= 40; v += 1) {
      const t = buildQrFunctionTemplate(v);
      const numBlocks = QR_NUM_BLOCKS[eclBits][v];
      const ecPerBlock = QR_EC_PER_BLOCK[eclBits][v];
      const dataBytes = t.totalCodewords - numBlocks * ecPerBlock;
      const countBits = v <= 9 ? 8 : 16;
      if (4 + countBits + utf8.length * 8 <= dataBytes * 8) {
        chosenVer = v;
        tpl = t;
        dataCapBytes = dataBytes;
        break;
      }
    }
    if (!chosenVer) throw new Error('Слишком длинная ссылка для кодирования в QR');

    const countBits = chosenVer <= 9 ? 8 : 16;
    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
    }
    pushBits(4, 4); // Byte mode
    pushBits(utf8.length, countBits);
    for (let i = 0; i < utf8.length; i += 1) pushBits(utf8[i], 8);
    pushBits(0, Math.min(4, dataCapBytes * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataWords = new Uint8Array(dataCapBytes);
    for (let i = 0; i < bits.length / 8; i += 1) {
      let b = 0;
      for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i * 8 + j];
      dataWords[i] = b;
    }
    let padToggle = 0;
    for (let i = bits.length / 8; i < dataCapBytes; i += 1) {
      dataWords[i] = padToggle === 0 ? 0xec : 0x11;
      padToggle ^= 1;
    }

    const numBlocks = QR_NUM_BLOCKS[eclBits][chosenVer];
    const ecPerBlock = QR_EC_PER_BLOCK[eclBits][chosenVer];
    const numShortBlocks = numBlocks - (tpl.totalCodewords % numBlocks);
    const shortDataLen = Math.floor(dataCapBytes / numBlocks);
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < numBlocks; i += 1) {
      const dLen = shortDataLen + (i < numShortBlocks ? 0 : 1);
      const block = dataWords.slice(offset, offset + dLen);
      offset += dLen;
      dataBlocks.push(block);
      ecBlocks.push(rsEncode(block, ecPerBlock));
    }

    const interleaved = new Uint8Array(tpl.totalCodewords);
    let outIdx = 0;
    const maxDataLen = shortDataLen + (numShortBlocks < numBlocks ? 1 : 0);
    for (let col = 0; col < maxDataLen; col += 1) {
      for (let b = 0; b < numBlocks; b += 1) {
        if (col < dataBlocks[b].length) interleaved[outIdx++] = dataBlocks[b][col];
      }
    }
    for (let col = 0; col < ecPerBlock; col += 1) {
      for (let b = 0; b < numBlocks; b += 1) interleaved[outIdx++] = ecBlocks[b][col];
    }

    const coords = getQrZigzagCoords(tpl.size, tpl.isFunc);
    const baseModules = Uint8Array.from(tpl.modules);
    for (let i = 0; i < coords.length; i += 1) {
      const byteIdx = i >> 3;
      const bit = byteIdx < interleaved.length ? (interleaved[byteIdx] >>> (7 - (i & 7))) & 1 : 0;
      baseModules[coords[i][1] * tpl.size + coords[i][0]] = bit;
    }

    let bestScore = Infinity;
    let bestModules = null;
    for (let m = 0; m < 8; m += 1) {
      const cand = Uint8Array.from(baseModules);
      for (let y = 0; y < tpl.size; y += 1) {
        for (let x = 0; x < tpl.size; x += 1) {
          if (!tpl.isFunc[y * tpl.size + x] && qrMaskBit(m, x, y)) cand[y * tpl.size + x] ^= 1;
        }
      }
      drawQrFormatBits(cand, tpl.size, eclBits, m);
      const sc = qrPenaltyScore(cand, tpl.size);
      if (sc < bestScore) {
        bestScore = sc;
        bestModules = cand;
      }
    }
    return { version: chosenVer, size: tpl.size, modules: bestModules };
  }

  function renderQrSvgHtml(payloadText) {
    const qr = encodeQrMatrix(payloadText);
    const quiet = 4; // ISO/IEC 18004 minimum quiet zone >= 4 modules
    const viewSize = qr.size + quiet * 2;
    let pathD = '';
    for (let y = 0; y < qr.size; y += 1) {
      for (let x = 0; x < qr.size; x += 1) {
        if (qr.modules[y * qr.size + x]) {
          pathD += 'M' + (x + quiet) + ',' + (y + quiet) + 'h1v1h-1z';
        }
      }
    }
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
      viewSize +
      ' ' +
      viewSize +
      '" role="img" aria-label="Платёжный QR-код Семейного банка" data-qr-version="' +
      qr.version +
      '" data-quiet-zone="4">' +
      '<rect width="100%" height="100%" fill="#ffffff"/>' +
      '<path d="' +
      pathD +
      '" fill="#0f172a"/>' +
      '</svg>'
    );
  }

  const QR_FORMAT_TABLE = [];
  (function initQrFormatTable() {
    for (let ecl = 0; ecl < 4; ecl += 1) {
      for (let m = 0; m < 8; m += 1) {
        const data = (ecl << 3) | m;
        let rem = data;
        for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
        QR_FORMAT_TABLE.push({ bits: ((data << 10) | rem) ^ 0x5412, ecl: ecl, mask: m });
      }
    }
  })();

  function popcount15(v) {
    let c = 0;
    let cur = v;
    while (cur) {
      c += cur & 1;
      cur >>>= 1;
    }
    return c;
  }

  function decodeQrFormatInfo(f1, f2) {
    let best = null;
    let bestDist = 4;
    for (let i = 0; i < QR_FORMAT_TABLE.length; i += 1) {
      const entry = QR_FORMAT_TABLE[i];
      const d1 = popcount15(f1 ^ entry.bits);
      if (d1 < bestDist) { bestDist = d1; best = entry; }
      const d2 = popcount15(f2 ^ entry.bits);
      if (d2 < bestDist) { bestDist = d2; best = entry; }
    }
    return best;
  }

  const QR_ALPHANUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

  function parseQrBitStream(dataBytes, ver) {
    let bitPos = 0;
    const totalBits = dataBytes.length * 8;
    function readBits(n) {
      if (bitPos + n > totalBits) return -1;
      let val = 0;
      for (let i = 0; i < n; i += 1) {
        val = (val << 1) | ((dataBytes[(bitPos + i) >> 3] >>> (7 - ((bitPos + i) & 7))) & 1);
      }
      bitPos += n;
      return val;
    }
    const outBytes = [];
    let outStr = '';
    function flushBytes() {
      if (outBytes.length > 0) {
        outStr += new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(outBytes));
        outBytes.length = 0;
      }
    }
    while (bitPos + 4 <= totalBits) {
      const mode = readBits(4);
      if (mode === 0) break;
      if (mode === 7) {
        const b1 = readBits(8);
        if ((b1 & 0x80) !== 0) readBits(8);
        if ((b1 & 0xc0) === 0xc0) readBits(8);
        continue;
      }
      if (mode === 4) {
        const count = readBits(ver <= 9 ? 8 : 16);
        if (count < 0 || bitPos + count * 8 > totalBits) return null;
        for (let i = 0; i < count; i += 1) outBytes.push(readBits(8));
      } else if (mode === 2) {
        flushBytes();
        const count = readBits(ver <= 9 ? 9 : ver <= 26 ? 11 : 13);
        if (count < 0) return null;
        let rem = count;
        while (rem >= 2) {
          const v = readBits(11);
          if (v < 0 || v >= 2025) return null;
          outStr += QR_ALPHANUM.charAt(Math.floor(v / 45)) + QR_ALPHANUM.charAt(v % 45);
          rem -= 2;
        }
        if (rem === 1) {
          const v = readBits(6);
          if (v < 0 || v >= 45) return null;
          outStr += QR_ALPHANUM.charAt(v);
        }
      } else if (mode === 1) {
        flushBytes();
        const count = readBits(ver <= 9 ? 10 : ver <= 26 ? 12 : 14);
        if (count < 0) return null;
        let rem = count;
        while (rem >= 3) {
          const v = readBits(10);
          if (v < 0 || v >= 1000) return null;
          outStr += String(v).padStart(3, '0');
          rem -= 3;
        }
        if (rem === 2) {
          const v = readBits(7);
          if (v < 0 || v >= 100) return null;
          outStr += String(v).padStart(2, '0');
        } else if (rem === 1) {
          const v = readBits(4);
          if (v < 0 || v >= 10) return null;
          outStr += String(v);
        }
      } else {
        return null;
      }
    }
    flushBytes();
    return outStr;
  }

  function decodeQrGrid(grid, size) {
    const ver = (size - 17) / 4;
    if (ver < 1 || ver > 40 || Math.floor(ver) !== ver) return null;
    function getBit(x, y) { return grid[y * size + x] ? 1 : 0; }
    let f1 = 0;
    for (let i = 0; i <= 5; i += 1) f1 |= getBit(8, i) << i;
    f1 |= getBit(8, 7) << 6;
    f1 |= getBit(8, 8) << 7;
    f1 |= getBit(7, 8) << 8;
    for (let i = 9; i < 15; i += 1) f1 |= getBit(14 - i, 8) << i;
    let f2 = 0;
    for (let i = 0; i < 8; i += 1) f2 |= getBit(size - 1 - i, 8) << i;
    for (let i = 8; i < 15; i += 1) f2 |= getBit(8, size - 15 + i) << i;

    const fmt = decodeQrFormatInfo(f1, f2);
    if (!fmt) return null;

    const tpl = buildQrFunctionTemplate(ver);
    const unmasked = Uint8Array.from(grid);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!tpl.isFunc[y * size + x] && qrMaskBit(fmt.mask, x, y)) unmasked[y * size + x] ^= 1;
      }
    }

    const coords = getQrZigzagCoords(size, tpl.isFunc);
    const rawWords = new Uint8Array(tpl.totalCodewords);
    for (let i = 0; i < tpl.totalCodewords * 8; i += 1) {
      if (unmasked[coords[i][1] * size + coords[i][0]]) {
        rawWords[i >> 3] |= 1 << (7 - (i & 7));
      }
    }

    const numBlocks = QR_NUM_BLOCKS[fmt.ecl][ver];
    const ecPerBlock = QR_EC_PER_BLOCK[fmt.ecl][ver];
    const dataCapBytes = tpl.totalCodewords - numBlocks * ecPerBlock;
    const numShortBlocks = numBlocks - (tpl.totalCodewords % numBlocks);
    const shortDataLen = Math.floor(dataCapBytes / numBlocks);
    const maxDataLen = shortDataLen + (numShortBlocks < numBlocks ? 1 : 0);

    const blockDatas = [];
    for (let b = 0; b < numBlocks; b += 1) {
      blockDatas.push(new Uint8Array(shortDataLen + (b < numShortBlocks ? 0 : 1) + ecPerBlock));
    }
    let inIdx = 0;
    for (let col = 0; col < maxDataLen; col += 1) {
      for (let b = 0; b < numBlocks; b += 1) {
        const dLen = shortDataLen + (b < numShortBlocks ? 0 : 1);
        if (col < dLen) blockDatas[b][col] = rawWords[inIdx++];
      }
    }
    for (let col = 0; col < ecPerBlock; col += 1) {
      for (let b = 0; b < numBlocks; b += 1) {
        const dLen = shortDataLen + (b < numShortBlocks ? 0 : 1);
        blockDatas[b][dLen + col] = rawWords[inIdx++];
      }
    }

    const decodedData = new Uint8Array(dataCapBytes);
    let outPos = 0;
    for (let b = 0; b < numBlocks; b += 1) {
      const corr = rsDecode(blockDatas[b], ecPerBlock);
      if (!corr) return null;
      decodedData.set(corr, outPos);
      outPos += corr.length;
    }
    return parseQrBitStream(decodedData, ver);
  }

  function binarizeQrImage(rgba, width, height) {
    const gray = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < width * height; i += 1, p += 4) {
      gray[i] = rgba[p + 3] < 128 ? 255 : (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    const BLOCK = 16;
    const bw = Math.max(1, Math.ceil(width / BLOCK));
    const bh = Math.max(1, Math.ceil(height / BLOCK));
    const means = new Uint8Array(bw * bh);
    for (let by = 0; by < bh; by += 1) {
      const y0 = by * BLOCK;
      const y1 = Math.min(height, y0 + BLOCK);
      for (let bx = 0; bx < bw; bx += 1) {
        const x0 = bx * BLOCK;
        const x1 = Math.min(width, x0 + BLOCK);
        let sum = 0;
        let min = 255;
        let max = 0;
        let cnt = 0;
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const v = gray[y * width + x];
            sum += v;
            if (v < min) min = v;
            if (v > max) max = v;
            cnt += 1;
          }
        }
        means[by * bw + bx] = max - min <= 24 ? (min > 127 ? 250 : Math.max(0, min >> 1)) : Math.floor(sum / cnt);
      }
    }
    const bin = new Uint8Array(width * height);
    for (let by = 0; by < bh; by += 1) {
      for (let bx = 0; bx < bw; bx += 1) {
        let sumT = 0;
        let cntT = 0;
        for (let dy = -2; dy <= 2; dy += 1) {
          const ny = Math.min(bh - 1, Math.max(0, by + dy));
          for (let dx = -2; dx <= 2; dx += 1) {
            const nx = Math.min(bw - 1, Math.max(0, bx + dx));
            sumT += means[ny * bw + nx];
            cntT += 1;
          }
        }
        const thresh = Math.floor(sumT / cntT) - 3;
        const y0 = by * BLOCK;
        const y1 = Math.min(height, y0 + BLOCK);
        const x0 = bx * BLOCK;
        const x1 = Math.min(width, x0 + BLOCK);
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            bin[y * width + x] = gray[y * width + x] <= thresh ? 1 : 0;
          }
        }
      }
    }
    return bin;
  }

  function checkRatio11311(counts) {
    let total = 0;
    for (let i = 0; i < 5; i += 1) {
      if (counts[i] === 0) return false;
      total += counts[i];
    }
    if (total < 7) return false;
    const m = total / 7;
    const maxVar = m * 0.6;
    return (
      Math.abs(m - counts[0]) < maxVar &&
      Math.abs(m - counts[1]) < maxVar &&
      Math.abs(3 * m - counts[2]) < 3 * maxVar &&
      Math.abs(m - counts[3]) < maxVar &&
      Math.abs(m - counts[4]) < maxVar
    );
  }

  function crossCheckQrVertical(bin, width, height, startY, centerX, maxCount, origTotal) {
    const c = [0, 0, 0, 0, 0];
    let y = startY;
    while (y >= 0 && bin[y * width + centerX]) { c[2] += 1; y -= 1; }
    if (y < 0) return null;
    while (y >= 0 && !bin[y * width + centerX] && c[1] <= maxCount) { c[1] += 1; y -= 1; }
    if (y < 0 || c[1] > maxCount) return null;
    while (y >= 0 && bin[y * width + centerX] && c[0] <= maxCount) { c[0] += 1; y -= 1; }
    if (c[0] > maxCount) return null;
    y = startY + 1;
    while (y < height && bin[y * width + centerX]) { c[2] += 1; y += 1; }
    if (y >= height) return null;
    while (y < height && !bin[y * width + centerX] && c[3] <= maxCount) { c[3] += 1; y += 1; }
    if (y >= height || c[3] > maxCount) return null;
    while (y < height && bin[y * width + centerX] && c[4] <= maxCount) { c[4] += 1; y += 1; }
    if (c[4] > maxCount) return null;
    const total = c[0] + c[1] + c[2] + c[3] + c[4];
    if (5 * Math.abs(total - origTotal) >= 2 * origTotal || !checkRatio11311(c)) return null;
    return { centerY: y - c[4] - c[3] - c[2] / 2, total: total };
  }

  function crossCheckQrHorizontal(bin, width, centerY, startX, maxCount, origTotal) {
    const c = [0, 0, 0, 0, 0];
    let x = startX;
    while (x >= 0 && bin[centerY * width + x]) { c[2] += 1; x -= 1; }
    if (x < 0) return null;
    while (x >= 0 && !bin[centerY * width + x] && c[1] <= maxCount) { c[1] += 1; x -= 1; }
    if (x < 0 || c[1] > maxCount) return null;
    while (x >= 0 && bin[centerY * width + x] && c[0] <= maxCount) { c[0] += 1; x -= 1; }
    if (c[0] > maxCount) return null;
    x = startX + 1;
    while (x < width && bin[centerY * width + x]) { c[2] += 1; x += 1; }
    if (x >= width) return null;
    while (x < width && !bin[centerY * width + x] && c[3] <= maxCount) { c[3] += 1; x += 1; }
    if (x >= width || c[3] > maxCount) return null;
    while (x < width && bin[centerY * width + x] && c[4] <= maxCount) { c[4] += 1; x += 1; }
    if (c[4] > maxCount) return null;
    const total = c[0] + c[1] + c[2] + c[3] + c[4];
    if (5 * Math.abs(total - origTotal) >= origTotal || !checkRatio11311(c)) return null;
    return { centerX: x - c[4] - c[3] - c[2] / 2, total: total };
  }

  function solveHomography(srcPts, dstPts) {
    const A = [];
    const B = [];
    for (let i = 0; i < 4; i += 1) {
      const u = srcPts[i][0];
      const v = srcPts[i][1];
      const x = dstPts[i][0];
      const y = dstPts[i][1];
      A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
      B.push(x);
      A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
      B.push(y);
    }
    for (let col = 0; col < 8; col += 1) {
      let pivot = col;
      for (let row = col + 1; row < 8; row += 1) {
        if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
      }
      if (Math.abs(A[pivot][col]) < 1e-11) return null;
      const tmpA = A[col]; A[col] = A[pivot]; A[pivot] = tmpA;
      const tmpB = B[col]; B[col] = B[pivot]; B[pivot] = tmpB;
      const div = A[col][col];
      for (let j = col; j < 8; j += 1) A[col][j] /= div;
      B[col] /= div;
      for (let row = 0; row < 8; row += 1) {
        if (row === col) continue;
        const f = A[row][col];
        for (let j = col; j < 8; j += 1) A[row][j] -= f * A[col][j];
        B[row] -= f * B[col];
      }
    }
    return B;
  }

  function findQrBottomRightAlignment(bin, width, height, estX, estY, modSize) {
    const radius = Math.max(4, Math.round(modSize * 4.5));
    const minX = Math.max(2, Math.round(estX - radius));
    const maxX = Math.min(width - 3, Math.round(estX + radius));
    const minY = Math.max(2, Math.round(estY - radius));
    const maxY = Math.min(height - 3, Math.round(estY + radius));
    const maxRun = Math.ceil(modSize * 2.4);
    let best = null;
    let bestScore = Infinity;
    for (let y = minY; y <= maxY; y += 1) {
      const c = [0, 0, 0];
      let st = 0;
      for (let x = minX; x <= maxX; x += 1) {
        if (bin[y * width + x]) {
          if (st === 1) {
            c[1] += 1;
          } else if (st === 2) {
            if (c[0] > 0 && c[1] > 0 && c[2] > 0 && c[0] <= maxRun && c[1] <= maxRun && c[2] <= maxRun) {
              const m = (c[0] + c[1] + c[2]) / 3;
              if (Math.abs(c[0] - m) < m * 0.75 && Math.abs(c[1] - m) < m * 0.75 && Math.abs(c[2] - m) < m * 0.75) {
                const cx = Math.round(x - c[2] - c[1] / 2);
                let vy = y;
                let vc1 = 0;
                let vc0 = 0;
                let vc2 = 0;
                while (vy >= 0 && bin[vy * width + cx] && vc1 <= maxRun) { vc1 += 1; vy -= 1; }
                while (vy >= 0 && !bin[vy * width + cx] && vc0 <= maxRun) { vc0 += 1; vy -= 1; }
                vy = y + 1;
                while (vy < height && bin[vy * width + cx] && vc1 <= maxRun * 2) { vc1 += 1; vy += 1; }
                while (vy < height && !bin[vy * width + cx] && vc2 <= maxRun) { vc2 += 1; vy += 1; }
                const vm = (vc0 + vc1 + vc2) / 3;
                if (vc0 > 0 && vc2 > 0 && Math.abs(vc0 - vm) < vm * 0.8 && Math.abs(vc1 - vm) < vm * 0.8 && Math.abs(vc2 - vm) < vm * 0.8) {
                  const cy = vy - vc2 - vc1 / 2;
                  const dist = Math.hypot(cx - estX, cy - estY) + Math.abs(m - modSize) * 3;
                  if (dist < bestScore) {
                    bestScore = dist;
                    best = { x: cx, y: cy };
                  }
                }
              }
            }
            c[0] = c[2]; c[1] = 1; c[2] = 0; st = 1;
          } else {
            c[0] = 0; c[1] = 1; c[2] = 0; st = 1;
          }
        } else if (st === 1) {
          st = 2; c[2] = 1;
        } else if (st === 0) {
          c[0] += 1;
        } else {
          c[2] += 1;
        }
      }
    }
    return best;
  }

  function decodeQrFromImageData(rgba, width, height) {
    const bin = binarizeQrImage(rgba, width, height);
    const clusters = [];
    function registerCenter(row, endX, counts) {
      const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
      const cx0 = Math.round(endX - counts[4] - counts[3] - counts[2] / 2);
      if (cx0 < 0 || cx0 >= width) return;
      const vRes = crossCheckQrVertical(bin, width, height, row, cx0, counts[2] * 2, total);
      if (!vRes) return;
      const cy = vRes.centerY;
      const hRes = crossCheckQrHorizontal(bin, width, Math.round(cy), cx0, counts[2] * 2, total);
      if (!hRes) return;
      const cx = hRes.centerX;
      const mod = (total + vRes.total + hRes.total) / 21;
      for (let i = 0; i < clusters.length; i += 1) {
        const cl = clusters[i];
        if (Math.hypot(cl.x - cx, cl.y - cy) <= Math.max(cl.mod, mod) * 2.5 && Math.abs(cl.mod - mod) <= Math.max(cl.mod, mod) * 0.6) {
          const n = cl.count + 1;
          cl.x = (cl.x * cl.count + cx) / n;
          cl.y = (cl.y * cl.count + cy) / n;
          cl.mod = (cl.mod * cl.count + mod) / n;
          cl.count = n;
          return;
        }
      }
      clusters.push({ x: cx, y: cy, mod: mod, count: 1 });
    }

    for (let y = 0; y < height; y += 1) {
      const counts = [0, 0, 0, 0, 0];
      let st = 0;
      for (let x = 0; x < width; x += 1) {
        if (bin[y * width + x]) {
          if ((st & 1) === 1) st += 1;
          counts[st] += 1;
        } else if ((st & 1) === 1) {
          counts[st] += 1;
        } else if (st === 4) {
          if (checkRatio11311(counts)) registerCenter(y, x, counts);
          counts[0] = counts[2]; counts[1] = counts[3]; counts[2] = counts[4]; counts[3] = 1; counts[4] = 0;
          st = 3;
        } else {
          st += 1;
          counts[st] += 1;
        }
      }
      if (st === 4 && checkRatio11311(counts)) registerCenter(y, width, counts);
    }

    if (clusters.length < 3) return null;
    clusters.sort(function (a, b) { return b.count - a.count; });
    const top = clusters.slice(0, 14);
    const triples = [];
    for (let i = 0; i < top.length; i += 1) {
      for (let j = i + 1; j < top.length; j += 1) {
        for (let k = j + 1; k < top.length; k += 1) {
          const pts = [top[i], top[j], top[k]];
          const minM = Math.min(pts[0].mod, pts[1].mod, pts[2].mod);
          const maxM = Math.max(pts[0].mod, pts[1].mod, pts[2].mod);
          if (maxM > minM * 1.65) continue;
          const d01 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          const d12 = Math.hypot(pts[1].x - pts[2].x, pts[1].y - pts[2].y);
          const d02 = Math.hypot(pts[0].x - pts[2].x, pts[0].y - pts[2].y);
          let tl; let pA; let pB; let s1; let s2; let hyp;
          if (d12 >= d01 && d12 >= d02) { tl = pts[0]; pA = pts[1]; pB = pts[2]; s1 = d01; s2 = d02; hyp = d12; }
          else if (d02 >= d01 && d02 >= d12) { tl = pts[1]; pA = pts[0]; pB = pts[2]; s1 = d01; s2 = d12; hyp = d02; }
          else { tl = pts[2]; pA = pts[0]; pB = pts[1]; s1 = d02; s2 = d12; hyp = d01; }
          if (s1 < minM * 10 || s2 < minM * 10) continue;
          if (Math.abs(s1 - s2) > Math.max(s1, s2) * 0.28) continue;
          const expHyp = Math.hypot(s1, s2);
          if (Math.abs(hyp - expHyp) > expHyp * 0.25) continue;
          const cross = (pA.x - tl.x) * (pB.y - tl.y) - (pA.y - tl.y) * (pB.x - tl.x);
          triples.push({
            tl: tl,
            tr: cross > 0 ? pA : pB,
            bl: cross > 0 ? pB : pA,
            mod: (pts[0].mod + pts[1].mod + pts[2].mod) / 3,
            score: pts[0].count + pts[1].count + pts[2].count - Math.abs(s1 - s2) * 0.1
          });
        }
      }
    }
    triples.sort(function (a, b) { return b.score - a.score; });

    const sampleOffsets = [[0.5, 0.5], [0.35, 0.35], [0.65, 0.35], [0.35, 0.65], [0.65, 0.65]];
    for (let ti = 0; ti < Math.min(6, triples.length); ti += 1) {
      const t = triples[ti];
      const ux = t.tr.x - t.tl.x;
      const uy = t.tr.y - t.tl.y;
      const vx = t.bl.x - t.tl.x;
      const vy = t.bl.y - t.tl.y;
      const estDim = Math.round((Math.hypot(ux, uy) + Math.hypot(vx, vy)) / (2 * t.mod) + 7);
      const baseVer = Math.max(1, Math.min(40, Math.round((estDim - 17) / 4)));
      const candVers = [baseVer, baseVer - 1, baseVer + 1, baseVer - 2, baseVer + 2];

      for (let vi = 0; vi < candVers.length; vi += 1) {
        const ver = candVers[vi];
        if (ver < 1 || ver > 40) continue;
        const dim = ver * 4 + 17;
        const span = dim - 7;
        const estApX = t.tl.x + ((span - 3) / span) * (ux + vx);
        const estApY = t.tl.y + ((span - 3) / span) * (uy + vy);
        const transforms = [];
        if (ver >= 2) {
          const ap = findQrBottomRightAlignment(bin, width, height, estApX, estApY, t.mod);
          if (ap) {
            const h = solveHomography(
              [[3.5, 3.5], [dim - 3.5, 3.5], [3.5, dim - 3.5], [dim - 6.5, dim - 6.5]],
              [[t.tl.x, t.tl.y], [t.tr.x, t.tr.y], [t.bl.x, t.bl.y], [ap.x, ap.y]]
            );
            if (h) transforms.push(h);
          }
        }
        const hAff = solveHomography(
          [[3.5, 3.5], [dim - 3.5, 3.5], [3.5, dim - 3.5], [dim - 3.5, dim - 3.5]],
          [[t.tl.x, t.tl.y], [t.tr.x, t.tr.y], [t.bl.x, t.bl.y], [t.tr.x + vx, t.tr.y + vy]]
        );
        if (hAff) transforms.push(hAff);

        for (let hi = 0; hi < transforms.length; hi += 1) {
          const H = transforms[hi];
          const grid = new Uint8Array(dim * dim);
          for (let r = 0; r < dim; r += 1) {
            for (let c = 0; c < dim; c += 1) {
              let votes = 0;
              for (let si = 0; si < sampleOffsets.length; si += 1) {
                const u = c + sampleOffsets[si][0];
                const v = r + sampleOffsets[si][1];
                const den = H[6] * u + H[7] * v + 1;
                const px = Math.round((H[0] * u + H[1] * v + H[2]) / den);
                const py = Math.round((H[3] * u + H[4] * v + H[5]) / den);
                if (px >= 0 && px < width && py >= 0 && py < height && bin[py * width + px]) votes += 1;
              }
              grid[r * dim + c] = votes >= 3 ? 1 : 0;
            }
          }
          const decoded = decodeQrGrid(grid, dim);
          if (decoded !== null) return decoded;
        }
      }
    }
    return null;
  }


  async function decodeQrFromCanvas(canvas) {
    if (!canvas) return null;
    if (typeof global !== 'undefined' && typeof global.BarcodeDetector === 'function') {
      try {
        const detector = new global.BarcodeDetector({ formats: ['qr_code'] });
        const found = await detector.detect(canvas);
        if (found && found.length > 0 && found[0].rawValue) {
          return String(found[0].rawValue);
        }
      } catch (_) {
        // Fallback to pure-JS decoder below
      }
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return decodeQrFromImageData(imgData.data, canvas.width, canvas.height);
  }

  global.FamilyBankQR = {
    CURRENCIES,
    PENDING_PAY_STORAGE_KEY,
    DEFAULT_ADDRESS_PREFIX,
    getAddressPrefix,
    setAddressPrefix,
    sha256Bytes,
    keccak256Bytes,
    encodeEip55,
    decodeEip55,
    isValidEip55Address,
    bech32Decode,
    bech32Encode,
    bech32ToEip55,
    eip55ToBech32,
    isValidBech32Address,
    isValidFirmaBech32,
    makeBech32Address,
    normalizeCurrency,
    currencyFromIbanTag,
    deriveFamilyIban,
    formatIbanGroups,
    validateFamilyIban,
    validateAmountForCurrency,
    validateMemoText,
    getCanonicalOrigin,
    buildPaymentUrls,
    parsePaymentUrl,
    encodeQrMatrix,
    renderQrSvgHtml,
    decodeQrFromImageData,
    decodeQrFromCanvas
  };
})(typeof window !== 'undefined' ? window : globalThis);
