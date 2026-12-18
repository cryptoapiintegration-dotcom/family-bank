(function () {
  'use strict';

  const BASE_NOW_ISO = '2026-12-16T12:00:00Z';
  const BASE_NOW_MS = Date.parse(BASE_NOW_ISO);
  const DAY_MS = 86400 * 1000;
  const YEAR_SEC = 365 * 86400;
  const BONUS_RATE_RUB = 5; // 1 бонус = 5 ₽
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

  function isValidFirmaBech32(addr) {
    const s = String(addr || '');
    if (s.length !== 44 || s !== s.toLowerCase() || s.indexOf('firma1') !== 0) return false;
    const data = [];
    for (let i = 6; i < s.length; i += 1) {
      const idx = BECH32_CHARSET.indexOf(s.charAt(i));
      if (idx === -1) return false;
      data.push(idx);
    }
    if (bech32Polymod(bech32HrpExpand('firma').concat(data)) !== 1) return false;
    const raw = convertBits(data.slice(0, -6), 5, 8, false);
    return Boolean(raw && raw.length === 20);
  }

  function makeBech32Address(seedStr) {
    const digest = sha256Bytes('family-bank-addr:' + String(seedStr || 'family'));
    return bech32Encode('firma', digest.slice(0, 20));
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

  function buildPaymentUrls(recipientVal, currencyCode, amountStr, memoStr) {
    const cur = normalizeCurrency(currencyCode);
    if (!cur || cur.error) return { ok: false, error: cur ? cur.message : 'Выберите валюту.' };
    const amtCheck = validateAmountForCurrency(amountStr, cur);
    if (!amtCheck.ok) return { ok: false, error: amtCheck.error };
    const memoCheck = validateMemoText(memoStr);
    if (!memoCheck.ok) return { ok: false, error: memoCheck.error };
    const cleanTo = recipientVal.toLowerCase().indexOf('firma1') === 0
      ? recipientVal.trim()
      : recipientVal.replace(/[\s-]+/g, '').toUpperCase();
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

  function parsePaymentUrl(rawInput) {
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
    if (rawTo.toLowerCase().indexOf('firma1') === 0) {
      if (!isValidFirmaBech32(rawTo)) {
        return {
          ok: false,
          code: 'invalid_recipient',
          error: 'Некорректный адрес кошелька FirmaChain firma1... (ошибка контрольной суммы Bech32 или длины 44 символа).'
        };
      }
      recipientKind = 'address';
      normalizedTo = rawTo;
    } else {
      ibanMeta = validateFamilyIban(rawTo);
      if (!ibanMeta) {
        return {
          ok: false,
          code: 'invalid_recipient',
          error: 'Некорректный семейный IBAN (проверьте формат FBkk FMBK CCCC ... и контрольные цифры mod-97).'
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

  function savePendingPayUrl(rawUrl) {
    state.pendingPayUrl = String(rawUrl || '');
    try {
      if (state.pendingPayUrl) {
        window.sessionStorage.setItem(PENDING_PAY_STORAGE_KEY, state.pendingPayUrl);
      } else {
        window.sessionStorage.removeItem(PENDING_PAY_STORAGE_KEY);
      }
    } catch (_) {}
  }

  function readPendingPayUrl() {
    if (state.pendingPayUrl) return state.pendingPayUrl;
    try {
      return window.sessionStorage.getItem(PENDING_PAY_STORAGE_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function clearPendingPayUrl() {
    state.pendingPayUrl = '';
    try {
      window.sessionStorage.removeItem(PENDING_PAY_STORAGE_KEY);
    } catch (_) {}
  }

  const CATEGORIES = {
    groceries: { id: 'groceries', name: 'Продукты и супермаркеты', color: '#059669' },
    home: { id: 'home', name: 'Дом, ЖКХ и интернет', color: '#2563eb' },
    education: { id: 'education', name: 'Образование и кружки', color: '#7c3aed' },
    transport: { id: 'transport', name: 'Транспорт и поездки', color: '#0284c7' },
    leisure: { id: 'leisure', name: 'Развлечения и хобби', color: '#ea580c' },
    health: { id: 'health', name: 'Здоровье и спорт', color: '#dc2626' },
    gifts: { id: 'gifts', name: 'Подарки и книги', color: '#db2777' },
    savings: { id: 'savings', name: 'Копилка и проценты', color: '#0d9488' },
    transfer: { id: 'transfer', name: 'Семейный перевод', color: '#4f46e5' },
    bonus: { id: 'bonus', name: 'Конвертация бонусов', color: '#d97706' },
    task_reward: { id: 'task_reward', name: 'Награда за задание', color: '#059669' },
    income: { id: 'income', name: 'Доходы и поступления', color: '#16a34a' },
    mint: { id: 'mint', name: 'Эмиссия Центробанка', color: '#b45309' }
  };

  const REWARD_DENOMS = {
    ubonus: { denom: 'ubonus', code: 'BONUS', symbol: '★', decimals: 0, label: 'Бонусы ★ (BONUS)' },
    urub: { denom: 'urub', code: 'RUB', symbol: '₽', decimals: 2, label: 'Рубли ₽ (RUB)' },
    uusd: { denom: 'uusd', code: 'USD', symbol: '$', decimals: 2, label: 'Доллары $ (USD)' },
    ueur: { denom: 'ueur', code: 'EUR', symbol: '€', decimals: 2, label: 'Евро € (EUR)' }
  };

  const RECURRENCE_META = {
    one_time: { id: 'one_time', label: 'Разовое', fullLabel: 'Разовое задание' },
    daily: { id: 'daily', label: 'Ежедневное', fullLabel: 'Ежедневное (+1 день)' },
    weekly: { id: 'weekly', label: 'Еженедельное', fullLabel: 'Еженедельное (+7 дней)' },
    repeatable: { id: 'repeatable', label: 'Многоразовое', fullLabel: 'Многоразовое (по мере выполнения)' }
  };

  const TASK_TEMPLATES = [
    {
      title: 'Помыть посуду',
      desc: 'Помыть посуду после семейного ужина, загрузить ПММ и протереть стол',
      denom: 'urub',
      amount: '150',
      recurrence: 'one_time'
    },
    {
      title: 'Сделать уроки без напоминаний',
      desc: 'Выполнить все домашние задания и заранее собрать школьный рюкзак на завтра',
      denom: 'ubonus',
      amount: '50',
      recurrence: 'daily'
    },
    {
      title: 'Навести порядок в комнате',
      desc: 'Разобрать рабочий стол, разложить книги и игрушки по местам',
      denom: 'uusd',
      amount: '5.00',
      recurrence: 'weekly'
    },
    {
      title: 'Прочитать главу книги и пересказать',
      desc: 'Спокойное вечернее чтение (минимум 20 страниц) и короткий рассказ о прочитанном',
      denom: 'ueur',
      amount: '3.50',
      recurrence: 'repeatable'
    }
  ];

  const EXPENSE_CATEGORY_IDS = [
    'groceries',
    'home',
    'education',
    'transport',
    'leisure',
    'health',
    'gifts'
  ];

  function shortenAddress(addr) {
    const a = String(addr || '');
    if (a.length <= 18) return a;
    return a.slice(0, 11) + '…' + a.slice(-6);
  }

  function createInitialState() {
    return {
      isAuthenticated: false,
      activeScreen: 'dashboard',
      activeMemberId: 'alexey',
      lastAdminId: 'alexey',
      lastParentId: 'maria',
      lastChildId: 'timur',

      // Auth & LAN environment simulation (Phase 2)
      auth: {
        tab: 'login', // 'login' | 'kid-pin' | 'invite' | 'setup'
        serverInitialized: true,
        googleOAuthEnabled: false, // false = LAN offline / no GOOGLE_CLIENT_ID in .env
        selectedKidId: 'timur',
        kidSubmode: 'pin', // 'pin' | 'kid-invite'
        pinBuffer: '',
        pinFailedAttempts: 0,
        prefilledInviteCode: 'FAM-2026-BABUSHKA',
        inviteAuthMethod: 'password', // 'password' | 'google'
        errorMessage: '',
        infoMessage: ''
      },

      familyBankTitle: 'Семейный банк Смирновых',
      treasuryAddress: makeBech32Address('treasury-multisig-family-core'),

      // Central Bank / family-core reserves (Phase 2)
      treasuryReserves: {
        totalMintedRub: 390100,
        interestReserveRub: 18500,
        redemptionReserveRub: 12000,
        bonusEmissionPool: 1480
      },

      treasuryLog: [
        {
          id: 'cb-1',
          txHash: '0x77A1...D408',
          blockHeight: 1412,
          dateLabel: '5 дек 2026, 09:30',
          kind: 'mint',
          title: 'Эмиссия бюджета декабря (MsgMint → Алексей)',
          amountLabel: '+145 000 ₽ (14 500 000 urub)'
        },
        {
          id: 'cb-2',
          txHash: '0x77A9...E110',
          blockHeight: 1413,
          dateLabel: '5 дек 2026, 09:35',
          kind: 'distribute',
          title: 'Распределение «себе → семье» (Мария, Тимур, София)',
          amountLabel: '65 000 ₽ (3 получателя)'
        },
        {
          id: 'cb-3',
          txHash: '0x74C0...19B2',
          blockHeight: 1390,
          dateLabel: '1 дек 2026, 10:00',
          kind: 'reserve',
          title: 'Пополнение процентного резерва копилок (FundInterestReserve)',
          amountLabel: '+5 000 ₽'
        }
      ],

      simulatedDays: 0,
      simulatedDowntimeDays: 0,
      blockHeight: 1482,

      txFilters: {
        memberId: 'all',
        denom: 'all',
        categoryId: 'all',
        type: 'all',
        search: ''
      },
      accountView: {
        memberId: 'alexey',
        denom: 'urub',
        backScreen: 'dashboard'
      },
      modalContext: null,
      editingCommentTxId: null,
      editingCategoryTxId: null,

      reportPeriod: 'month',
      reportSlice: 'own',
      reportRelativeTarget: 'all_relatives',

      kidsSelectedChildId: 'timur',
      convertBonusAmount: 100,
      convertDestination: 'wallet',

      tasksParentFilter: 'all', // 'review' | 'all' | 'available' | 'done'
      tasksChildModeFilter: 'mine', // 'mine' | 'available' | 'done'
      tasksSelectedChildFilter: 'all', // 'all' | 'any' | <childId>
      tasksError: null,

      selectedPiggyId: 'piggy-timur',

      pendingPayUrl: '',
      qrReceive: {
        targetMemberId: null,
        currency: 'RUB',
        amount: '750',
        memo: 'На семейный обед и книги',
        recipientMode: 'iban' // 'iban' | 'address'
      },
      qrScan: {
        simulateLanHttp: false,
        cameraActive: false,
        cameraDeniedReason: '',
        errorMessage: '',
        pasteValue: ''
      },
      qrConfirm: {
        rawUrl: '',
        parsed: null,
        amountInput: '',
        memoInput: '',
        submitError: ''
      },

      invites: [
        {
          code: 'FAM-2026-BABUSHKA',
          role: 'parent',
          hintName: 'Елена (Бабушка)',
          dailyLimitRub: null,
          status: 'active',
          createdByLabel: 'Алексей • 15 дек'
        },
        {
          code: 'KID-7742',
          role: 'child',
          hintName: 'Максим (Племянник, 10 лет)',
          dailyLimitRub: 600,
          status: 'active',
          createdByLabel: 'Алексей • 16 дек'
        },
        {
          code: 'FAM-2026-MARIA',
          role: 'parent',
          hintName: 'Мария (Мама)',
          dailyLimitRub: null,
          status: 'used',
          usedByAddress: makeBech32Address('member-maria-secp256k1'),
          createdByLabel: 'Алексей • 1 ноя'
        }
      ],

      members: [
        {
          id: 'alexey',
          login: 'alexey',
          name: 'Алексей',
          relation: 'Папа',
          role: 'admin', // 'admin' (Родитель-администратор «Центробанк») | 'parent' | 'child'
          subtitle: 'Родитель-администратор • «Центробанк»',
          avatar: 'АС',
          color: '#2563eb',
          address: makeBech32Address('member-alexey-secp256k1'),
          authMethods: ['password', 'google'],
          googleEmail: 'alexey.smirnov@gmail.com',
          pinCode: null,
          dailyLimitRub: null,
          balance: 84500,
          bonuses: 0,
          fxBalances: { USD: 1250, EUR: 840 }
        },
        {
          id: 'maria',
          login: 'maria',
          name: 'Мария',
          relation: 'Мама',
          role: 'parent',
          subtitle: 'Член семьи (Родитель) • Семейный бюджет',
          avatar: 'МС',
          color: '#7c3aed',
          address: makeBech32Address('member-maria-secp256k1'),
          authMethods: ['password'],
          googleEmail: null,
          pinCode: null,
          dailyLimitRub: null,
          balance: 62300,
          bonuses: 0,
          fxBalances: { USD: 620, EUR: 450 }
        },
        {
          id: 'timur',
          login: 'timur',
          name: 'Тимур',
          relation: 'Сын, 12 лет',
          role: 'child',
          subtitle: 'Ребёнок • 6 класс',
          avatar: 'ТС',
          color: '#059669',
          address: makeBech32Address('member-timur-secp256k1'),
          authMethods: ['pin'],
          googleEmail: null,
          pinCode: '1234',
          dailyLimitRub: 1500,
          balance: 4250,
          bonuses: 340,
          fxBalances: { USD: 45, EUR: 30 }
        },
        {
          id: 'sofia',
          login: 'sofia',
          name: 'София',
          relation: 'Дочь, 8 лет',
          role: 'child',
          subtitle: 'Ребёнок • 2 класс',
          avatar: 'СС',
          color: '#d97706',
          address: makeBech32Address('member-sofia-secp256k1'),
          authMethods: ['pin'],
          googleEmail: null,
          pinCode: '2580',
          dailyLimitRub: 700,
          balance: 1850,
          bonuses: 180,
          fxBalances: { USD: 25, EUR: 15 }
        }
      ],

      piggyBanks: [
        {
          id: 'piggy-timur',
          ownerId: 'timur',
          title: 'Горный велосипед',
          badge: 'Детская цель Тимура',
          principal: 15400,
          target: 25000,
          annualRatePct: 12,
          lastAccrualIso: '2026-11-16T12:00:00Z',
          capitalizedTotal: 615.40,
          targetDateHint: 'Март 2027'
        },
        {
          id: 'piggy-sofia',
          ownerId: 'sofia',
          title: 'LEGO Technic Марсоход',
          badge: 'Детская цель Софии',
          principal: 6800,
          target: 10000,
          annualRatePct: 14,
          lastAccrualIso: '2026-11-21T12:00:00Z',
          capitalizedTotal: 290.15,
          targetDateHint: 'Февраль 2027'
        },
        {
          id: 'piggy-family',
          ownerId: 'alexey',
          title: 'Летний отпуск у моря',
          badge: 'Общая семейная копилка',
          principal: 215000,
          target: 300000,
          annualRatePct: 10,
          lastAccrualIso: '2026-11-01T12:00:00Z',
          capitalizedTotal: 8420.00,
          targetDateHint: 'Июнь 2027'
        }
      ],

      tasks: [
        {
          id: 'task-101',
          title: 'Сделать уроки без напоминаний и собрать рюкзак',
          description: 'Выполнить письменные задания по математике и русскому, проверить пенал и сложить учебники на завтра.',
          createdById: 'maria',
          assigneeId: 'timur',
          fixedAssigneeId: 'timur',
          isOpenPool: false,
          rewardDenom: 'ubonus',
          rewardAmountRaw: 60,
          recurrence: 'daily',
          completedCount: 4,
          dueIso: '2026-12-16T19:00:00Z',
          status: 'submitted',
          submissionNote: 'Математику и русский сделал сам, портфель на завтра уже стоит у двери!',
          rejectReason: '',
          lastApprovedLabel: 'Мария • вчера'
        },
        {
          id: 'task-102',
          title: 'Генеральная уборка в детской и разбор полок с игрушками',
          description: 'Разложить конструкторы LEGO по контейнерам, протереть пыль на полках и освободить рабочий стол.',
          createdById: 'alexey',
          assigneeId: 'sofia',
          fixedAssigneeId: 'sofia',
          isOpenPool: false,
          rewardDenom: 'urub',
          rewardAmountRaw: 35000,
          recurrence: 'one_time',
          completedCount: 0,
          dueIso: '2026-12-17T18:00:00Z',
          status: 'submitted',
          submissionNote: 'Все кубики и куклы разложила по коробкам, стол чистый, можно проверять!',
          rejectReason: '',
          lastApprovedLabel: ''
        },
        {
          id: 'task-103',
          title: 'Помыть посуду после ужина и запустить посудомойку',
          description: 'Убрать со стола, загрузить тарелки в ПММ, сполоснуть крупную посуду и протереть столешницу.',
          createdById: 'maria',
          assigneeId: 'timur',
          fixedAssigneeId: null,
          isOpenPool: true,
          rewardDenom: 'urub',
          rewardAmountRaw: 15000,
          recurrence: 'repeatable',
          completedCount: 2,
          dueIso: '2026-12-15T20:00:00Z',
          status: 'in_progress',
          submissionNote: '',
          rejectReason: 'Кастрюля на плите и противень остались немытыми — сполосни их и отправь на проверку ещё раз.',
          lastApprovedLabel: 'Алексей • 13 дек'
        },
        {
          id: 'task-104',
          title: 'Итоговый тест по английскому языку (Unit 5) на 90%+',
          description: 'Повторить неправильные глаголы, пройти модульный тест без подсказок и показать результат.',
          createdById: 'alexey',
          assigneeId: 'timur',
          fixedAssigneeId: 'timur',
          isOpenPool: false,
          rewardDenom: 'uusd',
          rewardAmountRaw: 1500,
          recurrence: 'one_time',
          completedCount: 0,
          dueIso: '2026-12-20T18:00:00Z',
          status: 'in_progress',
          submissionNote: '',
          rejectReason: '',
          lastApprovedLabel: ''
        },
        {
          id: 'task-105',
          title: 'Полить домашние цветы и вынести отсортированное вторсырьё',
          description: 'Полить растения в гостиной и на кухне, сдать пластик и картон в контейнер у дома.',
          createdById: 'maria',
          assigneeId: null,
          fixedAssigneeId: null,
          isOpenPool: true,
          rewardDenom: 'ubonus',
          rewardAmountRaw: 45,
          recurrence: 'weekly',
          completedCount: 3,
          dueIso: '2026-12-19T18:00:00Z',
          status: 'open',
          submissionNote: '',
          rejectReason: '',
          lastApprovedLabel: 'Мария • 12 дек'
        },
        {
          id: 'task-106',
          title: 'Прочитать книгу из зимнего списка и рассказать сюжет семье',
          description: 'Любая повесть из списка внеклассного чтения + краткий пересказ за вечерним чаем.',
          createdById: 'alexey',
          assigneeId: null,
          fixedAssigneeId: null,
          isOpenPool: true,
          rewardDenom: 'ueur',
          rewardAmountRaw: 1000,
          recurrence: 'one_time',
          completedCount: 0,
          dueIso: null,
          status: 'open',
          submissionNote: '',
          rejectReason: '',
          lastApprovedLabel: ''
        },
        {
          id: 'task-107',
          title: 'Итоговая контрольная по математике без ошибок',
          description: 'Решить оба варианта подготовительных задач и получить пятёрку за четвертную работу.',
          createdById: 'maria',
          assigneeId: 'timur',
          fixedAssigneeId: 'timur',
          isOpenPool: false,
          rewardDenom: 'ubonus',
          rewardAmountRaw: 100,
          recurrence: 'one_time',
          completedCount: 1,
          dueIso: '2026-12-14T16:00:00Z',
          status: 'approved',
          submissionNote: 'Получил 5/5 за контрольную, фото в дневнике!',
          rejectReason: '',
          lastApprovedLabel: 'Мария • 14 дек'
        }
      ],

      bonusLog: [
        {
          id: 'bl-1',
          childId: 'timur',
          dateLabel: '15 дек, 18:40',
          text: 'Конвертация 80 ★ → +400 ₽ на карманный счёт',
          delta: -80
        },
        {
          id: 'bl-2',
          childId: 'timur',
          dateLabel: '14 дек, 16:15',
          text: 'Начислено за контрольную по математике (Мария)',
          delta: +100
        },
        {
          id: 'bl-3',
          childId: 'sofia',
          dateLabel: '13 дек, 19:05',
          text: 'Начислено за новогоднюю открытку бабушке (Мария)',
          delta: +60
        },
        {
          id: 'bl-4',
          childId: 'timur',
          dateLabel: '11 дек, 20:10',
          text: 'Начислено за неделю тренировок по плаванию (Алексей)',
          delta: +80
        }
      ],

      transactions: [
        {
          id: 'tx-100u',
          txHash: '0x9F18...C204',
          blockHeight: 1482,
          dateIso: '2026-12-16T10:25:00Z',
          memberId: 'alexey',
          toMemberId: 'maria',
          type: 'transfer',
          denom: 'uusd',
          amountRaw: 15000,
          amount: 150,
          title: 'Перевод на валютный счёт Марии (USD)',
          categoryId: 'transfer',
          comment: 'Валютный резерв на бронирование семейной поездки',
          signedById: 'alexey'
        },
        {
          id: 'tx-101',
          txHash: '0x9A4F...E21B',
          blockHeight: 1481,
          dateIso: '2026-12-16T09:15:00Z',
          memberId: 'maria',
          type: 'expense',
          denom: 'urub',
          amountRaw: 468000,
          amount: 4680,
          title: 'ВкусВилл — фермерские продукты',
          categoryId: 'groceries',
          comment: 'Закупка к семейному ужину и фрукты детям',
          signedById: 'maria'
        },
        {
          id: 'tx-101t',
          txHash: '0x8B77...1D9A',
          blockHeight: 1480,
          dateIso: '2026-12-15T20:10:00Z',
          memberId: 'alexey',
          toMemberId: 'timur',
          type: 'transfer',
          denom: 'urub',
          amountRaw: 250000,
          amount: 2500,
          title: 'Карманные деньги и школьное питание → Тимур',
          categoryId: 'transfer',
          comment: 'На неделю и кружок робототехники',
          signedById: 'alexey'
        },
        {
          id: 'tx-102',
          txHash: '0x7C12...44D0',
          blockHeight: 1479,
          dateIso: '2026-12-15T18:40:00Z',
          memberId: 'timur',
          type: 'bonus',
          denom: 'urub',
          amountRaw: 40000,
          bonusSpentRaw: 80,
          amount: 400,
          title: 'Конвертация 80 ★ бонусов в рубли',
          categoryId: 'bonus',
          comment: 'На карманные расходы на неделе',
          signedById: 'timur'
        },
        {
          id: 'tx-103',
          txHash: '0x3B8E...90A4',
          blockHeight: 1476,
          dateIso: '2026-12-15T15:20:00Z',
          memberId: 'timur',
          type: 'expense',
          denom: 'urub',
          amountRaw: 65000,
          amount: 650,
          title: 'Книжный «Читай-город»',
          categoryId: 'gifts',
          comment: 'Сборник олимпиадных задач и комикс',
          signedById: 'timur'
        },
        {
          id: 'tx-104b',
          txHash: '0x5E44...A901',
          blockHeight: 1472,
          dateIso: '2026-12-14T16:15:00Z',
          memberId: 'timur',
          fromMemberId: 'maria',
          type: 'task_reward',
          denom: 'ubonus',
          amountRaw: 100,
          amount: 0,
          title: 'Награда за задание: Итоговая контрольная по математике без ошибок',
          categoryId: 'task_reward',
          comment: 'Приняла Мария • +100 ★ из бонусного пула',
          signedById: 'maria'
        },
        {
          id: 'tx-104',
          txHash: '0x5D01...B712',
          blockHeight: 1471,
          dateIso: '2026-12-14T13:10:00Z',
          memberId: 'alexey',
          type: 'expense',
          denom: 'urub',
          amountRaw: 320000,
          amount: 3200,
          title: 'Семейная пиццерия «Додо»',
          categoryId: 'leisure',
          comment: 'Воскресный обед после прогулки в парке',
          signedById: 'alexey'
        },
        {
          id: 'tx-104e',
          txHash: '0x4C92...F305',
          blockHeight: 1470,
          dateIso: '2026-12-13T19:30:00Z',
          memberId: 'alexey',
          type: 'mint',
          denom: 'ueur',
          amountRaw: 84000,
          amount: 840,
          title: 'Выпуск семейного счёта в евро (MsgMint ueur)',
          categoryId: 'mint',
          comment: 'Резерв евро на летний отпуск семьи',
          signedById: 'alexey'
        },
        {
          id: 'tx-105',
          txHash: '0x1E77...C83A',
          blockHeight: 1468,
          dateIso: '2026-12-13T17:45:00Z',
          memberId: 'sofia',
          type: 'expense',
          amount: 420,
          title: 'Лавка художника — акварель и кисти',
          categoryId: 'leisure',
          comment: ''
        },
        {
          id: 'tx-106',
          txHash: '0x6A29...19F3',
          blockHeight: 1464,
          dateIso: '2026-12-12T11:05:00Z',
          memberId: 'alexey',
          type: 'expense',
          amount: 1850,
          title: 'Домашний гигабитный интернет и статический IP',
          categoryId: 'home',
          comment: 'Тариф для домашнего сервера RPi 4B'
        },
        {
          id: 'tx-107',
          txHash: '0x8D43...72E9',
          blockHeight: 1459,
          dateIso: '2026-12-11T16:30:00Z',
          memberId: 'maria',
          type: 'expense',
          amount: 5400,
          title: 'Школа английского языка SkyKids',
          categoryId: 'education',
          comment: 'Занятия Тимура и Софии за неделю'
        },
        {
          id: 'tx-108',
          txHash: '0x4F19...60CC',
          blockHeight: 1455,
          dateIso: '2026-12-10T19:00:00Z',
          memberId: 'alexey',
          type: 'expense',
          amount: 2790,
          title: 'АЗС Лукойл — заправка автомобиля',
          categoryId: 'transport',
          comment: ''
        },
        {
          id: 'tx-109',
          txHash: '0x2C88...A105',
          blockHeight: 1452,
          dateIso: '2026-12-10T10:15:00Z',
          memberId: 'timur',
          type: 'savings',
          amount: 1500,
          title: 'Пополнение копилки «Горный велосипед»',
          categoryId: 'savings',
          comment: 'Отложил часть карманных денег под 12%'
        },
        {
          id: 'tx-110',
          txHash: '0x9E02...55B1',
          blockHeight: 1430,
          dateIso: '2026-12-07T14:20:00Z',
          memberId: 'maria',
          type: 'expense',
          amount: 9840,
          title: 'Гипермаркет Metro Cash & Carry',
          categoryId: 'groceries',
          comment: 'Большая закупка бакалеи и бытовой химии на месяц'
        },
        {
          id: 'tx-111',
          txHash: '0x77A1...D408',
          blockHeight: 1412,
          dateIso: '2026-12-05T09:30:00Z',
          memberId: 'alexey',
          type: 'mint',
          amount: 145000,
          title: 'Эмиссия бюджета в казну (MsgMint urub)',
          categoryId: 'mint',
          comment: 'Основной выпуск декабря от Центробанка семьи'
        },
        {
          id: 'tx-112',
          txHash: '0x53C4...88E2',
          blockHeight: 1398,
          dateIso: '2026-12-03T18:10:00Z',
          memberId: 'alexey',
          type: 'expense',
          amount: 11200,
          title: 'Коммунальные платежи (ЖКХ и электроэнергия)',
          categoryId: 'home',
          comment: 'Квитанция ЕПД за ноябрь'
        },
        {
          id: 'tx-113',
          txHash: '0x19B7...31FA',
          blockHeight: 1384,
          dateIso: '2026-11-30T12:50:00Z',
          memberId: 'maria',
          type: 'expense',
          amount: 6500,
          title: 'Абонемент в спорткомплекс и бассейн',
          categoryId: 'health',
          comment: 'Семейный абонемент выходного дня'
        },
        {
          id: 'tx-114',
          txHash: '0x62D0...9E14',
          blockHeight: 1369,
          dateIso: '2026-11-27T17:05:00Z',
          memberId: 'timur',
          type: 'expense',
          amount: 1190,
          title: 'Московский планетарий — билеты и лекция',
          categoryId: 'education',
          comment: 'Поездка с классом на экскурсию'
        },
        {
          id: 'tx-115',
          txHash: '0x48F5...02CB',
          blockHeight: 1350,
          dateIso: '2026-11-24T15:40:00Z',
          memberId: 'sofia',
          type: 'expense',
          amount: 780,
          title: 'Детский мир — набор для лепки',
          categoryId: 'gifts',
          comment: 'Покупка с собственных накоплений Софии'
        },
        {
          id: 'tx-116',
          txHash: '0x81C3...67AD',
          blockHeight: 1335,
          dateIso: '2026-11-20T19:25:00Z',
          memberId: 'alexey',
          type: 'expense',
          amount: 4350,
          title: 'Городской транспорт и такси («Тройка» + Яндекс Go)',
          categoryId: 'transport',
          comment: 'Пополнение транспортных карт семьи'
        },
        {
          id: 'tx-117',
          txHash: '0x30E8...B520',
          blockHeight: 1321,
          dateIso: '2026-11-18T13:00:00Z',
          memberId: 'maria',
          type: 'expense',
          amount: 3420,
          title: 'Аптека «Ригла» — витамины на зиму',
          categoryId: 'health',
          comment: ''
        },
        {
          id: 'tx-118',
          txHash: '0xAA14...78F0',
          blockHeight: 1180,
          dateIso: '2026-10-14T16:00:00Z',
          memberId: 'alexey',
          type: 'expense',
          amount: 42000,
          title: 'Зимние шины и сезонный шиномонтаж',
          categoryId: 'transport',
          comment: 'Подготовка семейного авто к зиме'
        },
        {
          id: 'tx-119',
          txHash: '0xBB25...91C3',
          blockHeight: 1045,
          dateIso: '2026-08-26T14:30:00Z',
          memberId: 'maria',
          type: 'expense',
          amount: 36500,
          title: 'Подготовка детей к учебному году (форма, рюкзаки)',
          categoryId: 'education',
          comment: 'Школьная экипировка Тимуру и Софии'
        },
        {
          id: 'tx-120',
          txHash: '0xCC36...12D4',
          blockHeight: 890,
          dateIso: '2026-07-12T10:00:00Z',
          memberId: 'alexey',
          type: 'expense',
          amount: 118000,
          title: 'Семейная поездка в Карелию (коттедж и билеты)',
          categoryId: 'leisure',
          comment: 'Летний семейный отпуск'
        },
        {
          id: 'tx-121',
          txHash: '0xDD47...34E5',
          blockHeight: 740,
          dateIso: '2026-05-19T18:00:00Z',
          memberId: 'timur',
          type: 'expense',
          amount: 4800,
          title: 'Защитный шлем и перчатки для велопрогулок',
          categoryId: 'health',
          comment: 'Купил сам из накопленных бонусов'
        },
        {
          id: 'tx-122',
          txHash: '0xEE58...56F6',
          blockHeight: 615,
          dateIso: '2026-04-08T15:15:00Z',
          memberId: 'maria',
          type: 'expense',
          amount: 54000,
          title: 'Фермерские продукты и супермаркеты (весенний квартал)',
          categoryId: 'groceries',
          comment: 'Сводная запись семейного продуктового учёта'
        },
        {
          id: 'tx-123',
          txHash: '0xFF69...78A7',
          blockHeight: 490,
          dateIso: '2026-02-22T12:40:00Z',
          memberId: 'sofia',
          type: 'expense',
          amount: 2950,
          title: 'Подарки папе и брату своими руками + упаковка',
          categoryId: 'gifts',
          comment: 'Праздничные подарки от Софии'
        }
      ]
    };
  }

  let state = createInitialState();

  /* ---------- Pure Utility & Role Helpers ---------- */

  function roundCents(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  function escapeHtml(raw) {
    return String(raw === null || raw === undefined ? '' : raw)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRub(amount, showCents) {
    const num = Number(amount) || 0;
    const opts = showCents
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : { minimumFractionDigits: 0, maximumFractionDigits: 0 };
    return num.toLocaleString('ru-RU', opts) + ' ₽';
  }

  function formatDenomRaw(amountRaw, denom, withPlus) {
    const meta = REWARD_DENOMS[denom] || REWARD_DENOMS.urub;
    const raw = Math.round(Number(amountRaw) || 0);
    const prefix = withPlus ? '+' : '';
    if (meta.decimals === 0) {
      return prefix + raw.toLocaleString('ru-RU') + ' ' + meta.symbol;
    }
    const val = raw / 100;
    const showCents = denom !== 'urub' || raw % 100 !== 0;
    const opts = showCents
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : { minimumFractionDigits: 0, maximumFractionDigits: 0 };
    return prefix + val.toLocaleString('ru-RU', opts) + ' ' + meta.symbol;
  }

  function getMemberRawBalance(member, denom) {
    if (!member) return 0;
    if (denom === 'ubonus') return Math.round(Number(member.bonuses) || 0);
    if (denom === 'uusd') return Math.round(roundCents(getMemberCurrencyBalance(member, 'USD')) * 100);
    if (denom === 'ueur') return Math.round(roundCents(getMemberCurrencyBalance(member, 'EUR')) * 100);
    return Math.round(roundCents(Number(member.balance) || 0) * 100);
  }

  function adjustMemberRawBalance(member, denom, deltaRaw) {
    if (!member) return;
    const next = Math.max(0, getMemberRawBalance(member, denom) + Math.round(deltaRaw));
    if (denom === 'ubonus') {
      member.bonuses = next;
    } else if (denom === 'uusd') {
      if (!member.fxBalances) member.fxBalances = { USD: 0, EUR: 0 };
      member.fxBalances.USD = roundCents(next / 100);
    } else if (denom === 'ueur') {
      if (!member.fxBalances) member.fxBalances = { USD: 0, EUR: 0 };
      member.fxBalances.EUR = roundCents(next / 100);
    } else {
      member.balance = roundCents(next / 100);
    }
  }

  const ACCOUNT_DENOMS = ['urub', 'uusd', 'ueur', 'ubonus'];

  const DENOM_META = {
    urub: {
      denom: 'urub',
      code: 'RUB',
      symbol: '₽',
      decimals: 2,
      name: 'Семейный рубль',
      cardTitle: 'RUB ₽ • Рубли',
      accent: 'brand'
    },
    uusd: {
      denom: 'uusd',
      code: 'USD',
      symbol: '$',
      decimals: 2,
      name: 'Доллар США',
      cardTitle: 'USD $ • Доллары',
      accent: 'emerald'
    },
    ueur: {
      denom: 'ueur',
      code: 'EUR',
      symbol: '€',
      decimals: 2,
      name: 'Евро',
      cardTitle: 'EUR € • Евро',
      accent: 'violet'
    },
    ubonus: {
      denom: 'ubonus',
      code: 'BONUS',
      symbol: '★',
      decimals: 0,
      name: 'Бонусы ★',
      cardTitle: 'Бонусы ★ • Награды',
      accent: 'amber'
    }
  };

  function getAccountDenomList() {
    return ACCOUNT_DENOMS.slice();
  }

  function getDenomMeta(denomOrCode) {
    const raw = String(denomOrCode || '').trim().toLowerCase();
    if (DENOM_META[raw]) return DENOM_META[raw];
    if (raw === 'rub') return DENOM_META.urub;
    if (raw === 'usd') return DENOM_META.uusd;
    if (raw === 'eur') return DENOM_META.ueur;
    if (raw === 'bonus') return DENOM_META.ubonus;
    return DENOM_META.urub;
  }

  function getTxDenom(tx) {
    if (!tx) return 'urub';
    if (tx.denom && DENOM_META[tx.denom]) return tx.denom;
    if (tx.currency) return getDenomMeta(tx.currency).denom;
    return 'urub';
  }

  function getTxAmountRaw(tx) {
    if (!tx) return 0;
    if (tx.amountRaw !== undefined && tx.amountRaw !== null) {
      return Math.round(Number(tx.amountRaw) || 0);
    }
    const meta = getDenomMeta(getTxDenom(tx));
    if (meta.decimals === 0) return Math.round(Number(tx.amount) || 0);
    return Math.round(roundCents(Number(tx.amount) || 0) * 100);
  }

  function getTxSignerName(tx) {
    if (!tx || !tx.comment || !tx.comment.trim()) return '';
    const signerId = tx.signedById || tx.memberId;
    const signer = signerId ? getMember(signerId) : null;
    return signer ? signer.name : '';
  }

  function getAccountTxEntry(tx, ownerId, denom) {
    if (!tx) return null;
    if (tx.type === 'bonus') {
      if (tx.memberId !== ownerId) return null;
      if (denom === 'ubonus') {
        const stars = Math.round(
          Number(tx.bonusSpentRaw) || Math.round((Number(tx.amount) || 0) / BONUS_RATE_RUB)
        );
        return {
          matches: stars > 0,
          sign: '−',
          amtClass: 'expense',
          amountText: '−' + formatDenomRaw(stars, 'ubonus', false),
          directionHint: 'Обмен бонусов ★ → ' + formatRub(tx.amount || stars * BONUS_RATE_RUB, false)
        };
      }
      if (denom === 'urub' && tx.destination !== 'piggy') {
        const rubRaw = getTxAmountRaw(tx);
        return {
          matches: rubRaw > 0,
          sign: '+',
          amtClass: 'bonus',
          amountText: '+' + formatDenomRaw(rubRaw, 'urub', false),
          directionHint: 'Зачисление за обмен бонусов ★'
        };
      }
      return null;
    }

    const txDenom = getTxDenom(tx);
    if (txDenom !== denom) return null;
    const raw = getTxAmountRaw(tx);

    if (tx.type === 'transfer') {
      if (tx.memberId === ownerId && tx.toMemberId !== ownerId) {
        const rec = tx.toMemberId ? getMember(tx.toMemberId) : null;
        return {
          matches: true,
          sign: '−',
          amtClass: 'expense',
          amountText: '−' + formatDenomRaw(raw, denom, false),
          directionHint: 'Исходящий перевод → ' + (rec ? rec.name : 'внешний адрес')
        };
      }
      if (tx.toMemberId === ownerId) {
        const snd = tx.memberId ? getMember(tx.memberId) : null;
        return {
          matches: true,
          sign: '+',
          amtClass: 'income',
          amountText: '+' + formatDenomRaw(raw, denom, false),
          directionHint: 'Входящий перевод от ' + (snd ? snd.name : 'отправителя')
        };
      }
      return null;
    }

    if (tx.type === 'task_reward') {
      if (tx.memberId === ownerId) {
        const fromM = tx.fromMemberId ? getMember(tx.fromMemberId) : null;
        return {
          matches: true,
          sign: '+',
          amtClass: 'task_reward',
          amountText: '+' + formatDenomRaw(raw, denom, false),
          directionHint:
            denom === 'ubonus'
              ? 'Начислено из пула бонусов' + (fromM ? ' (' + fromM.name + ')' : '')
              : 'Выплата награды' + (fromM ? ' от ' + fromM.name : '')
        };
      }
      if (denom !== 'ubonus' && tx.fromMemberId === ownerId) {
        const recKid = tx.memberId ? getMember(tx.memberId) : null;
        return {
          matches: true,
          sign: '−',
          amtClass: 'expense',
          amountText: '−' + formatDenomRaw(raw, denom, false),
          directionHint: 'Выплата за задание → ' + (recKid ? recKid.name : 'ребёнку')
        };
      }
      return null;
    }

    if (tx.memberId !== ownerId) return null;

    if (tx.type === 'mint' || tx.type === 'income') {
      return {
        matches: true,
        sign: '+',
        amtClass: tx.type,
        amountText: '+' + formatDenomRaw(raw, denom, false),
        directionHint: tx.type === 'mint' ? 'Эмиссия Центробанка (MsgMint)' : 'Поступление на счёт'
      };
    }

    return {
      matches: true,
      sign: '−',
      amtClass: 'expense',
      amountText: '−' + formatDenomRaw(raw, denom, false),
      directionHint: tx.type === 'savings' ? 'Перевод в копилку с %' : 'Внешняя трата со счёта'
    };
  }

  function txMatchesAccount(tx, ownerId, denom) {
    const entry = getAccountTxEntry(tx, ownerId, denom);
    return Boolean(entry && entry.matches);
  }

  function formatTxDisplayAmount(tx) {
    const sign =
      tx.type === 'income' || tx.type === 'bonus' || tx.type === 'mint' || tx.type === 'task_reward'
        ? '+'
        : tx.type === 'expense'
        ? '−'
        : '⇄ ';
    const denom = getTxDenom(tx);
    if ((tx.denom && DENOM_META[tx.denom]) || tx.currency) {
      return sign + formatDenomRaw(getTxAmountRaw(tx), denom, false);
    }
    return sign + formatTxAmount(tx);
  }

  function renderTxAnnotationCells(tx) {
    const cat = CATEGORIES[tx.categoryId] || CATEGORIES.groceries;
    let categoryCellHtml = '';
    if (state.editingCategoryTxId === tx.id) {
      const catSelectOpts = Object.keys(CATEGORIES)
        .map(function (cid) {
          const c = CATEGORIES[cid];
          return (
            '<option value="' +
            escapeHtml(c.id) +
            '"' +
            (c.id === tx.categoryId ? ' selected' : '') +
            '>' +
            escapeHtml(c.name) +
            '</option>'
          );
        })
        .join('');
      categoryCellHtml =
        '<div class="inline-edit-group">' +
        '<select class="inline-input" data-testid="cat-select-' +
        escapeHtml(tx.id) +
        '" data-change="save-tx-category" data-tx-id="' +
        escapeHtml(tx.id) +
        '">' +
        catSelectOpts +
        '</select>' +
        '<button type="button" class="btn btn-sm btn-outline" data-action="cancel-tx-category">✕</button>' +
        '</div>';
    } else {
      categoryCellHtml =
        '<button type="button" class="cat-badge" title="Нажмите, чтобы сменить категорию" data-testid="cat-badge-' +
        escapeHtml(tx.id) +
        '" data-action="edit-tx-category" data-tx-id="' +
        escapeHtml(tx.id) +
        '">' +
        '<span class="cat-dot" style="background:' +
        escapeHtml(cat.color) +
        '"></span>' +
        '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
        escapeHtml(cat.name) +
        '</span>' +
        '<span style="color:var(--text-muted);font-size:11px;">✎</span>' +
        '</button>';
    }

    let commentCellHtml = '';
    if (state.editingCommentTxId === tx.id) {
      commentCellHtml =
        '<form class="inline-edit-group" data-submit="save-tx-comment" data-tx-id="' +
        escapeHtml(tx.id) +
        '">' +
        '<input type="text" class="inline-input" name="comment" maxlength="140" data-testid="comment-input-' +
        escapeHtml(tx.id) +
        '" value="' +
        escapeHtml(tx.comment || '') +
        '" placeholder="Подпись / комментарий операции..." autofocus />' +
        '<button type="submit" class="btn btn-sm btn-primary" data-testid="comment-save-' +
        escapeHtml(tx.id) +
        '">ОК</button>' +
        '<button type="button" class="btn btn-sm btn-outline" data-action="cancel-tx-comment">✕</button>' +
        '</form>';
    } else if (tx.comment && tx.comment.trim()) {
      const signerName = getTxSignerName(tx);
      commentCellHtml =
        '<div class="tx-comment-box">' +
        '<div class="tx-comment-wrap">' +
        '<button type="button" class="tx-comment-text" title="Нажмите для редактирования подписи" data-testid="comment-display-' +
        escapeHtml(tx.id) +
        '" data-action="edit-tx-comment" data-tx-id="' +
        escapeHtml(tx.id) +
        '">' +
        escapeHtml(tx.comment) +
        ' ✎</button>' +
        (signerName
          ? '<div class="tx-signer" data-testid="comment-signer-' +
            escapeHtml(tx.id) +
            '">Подписал: ' +
            escapeHtml(signerName) +
            '</div>'
          : '') +
        '</div>' +
        '</div>';
    } else {
      commentCellHtml =
        '<div class="tx-comment-box">' +
        '<button type="button" class="tx-comment-empty" data-testid="comment-add-' +
        escapeHtml(tx.id) +
        '" data-action="edit-tx-comment" data-tx-id="' +
        escapeHtml(tx.id) +
        '">+ Подписать операцию</button>' +
        '</div>';
    }

    return { categoryCellHtml: categoryCellHtml, commentCellHtml: commentCellHtml };
  }

  function renderRoleForbiddenCard(sectionTitle, detailText) {
    const active = getActiveMember();
    return (
      '<div class="role-forbidden-card" data-testid="role-forbidden-card">' +
      '<div style="display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:var(--emerald-50);color:var(--emerald-700);font-size:11.5px;font-weight:700;margin-bottom:8px;">' +
      'Детский кошелёк • Защита профиля' +
      '</div>' +
      '<h2 class="card-title" style="font-size:18px;margin-bottom:6px;">Раздел «' +
      escapeHtml(sectionTitle) +
      '» доступен только родителям</h2>' +
      '<p class="card-subtitle" style="margin:0 0 16px;font-size:13.5px;line-height:1.5;">' +
      escapeHtml(
        detailText ||
          'Привет, ' +
            active.name +
            '! В детском режиме открыты твои собственные счета, задания с наградами, обмен бонусов ★, копилка с % и твои операции.'
      ) +
      '</p>' +
      '<button type="button" class="btn btn-emerald" data-action="navigate" data-screen="dashboard">' +
      '← Вернуться в «Мой кошелёк»' +
      '</button>' +
      '</div>'
    );
  }

  function renderMyAccountsList(member) {
    const denoms = getAccountDenomList();
    const cardsHtml = denoms
      .map(function (denom) {
        const meta = getDenomMeta(denom);
        const rawBal = getMemberRawBalance(member, denom);
        const cleanIban = deriveFamilyIban(member.address, meta.code);
        const formattedIban = formatIbanGroups(cleanIban);
        const balStr =
          meta.decimals === 0
            ? rawBal.toLocaleString('ru-RU') + ' ★'
            : (rawBal / 100).toLocaleString('ru-RU', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
              }) +
              ' ' +
              meta.symbol;
        return (
          '<div class="account-card accent-' +
          escapeHtml(meta.accent) +
          '" role="button" tabindex="0" data-action="open-account" data-member-id="' +
          escapeHtml(member.id) +
          '" data-denom="' +
          escapeHtml(denom) +
          '" data-own-account="' +
          escapeHtml(denom) +
          '" data-testid="account-card-' +
          escapeHtml(member.id) +
          '-' +
          escapeHtml(denom) +
          '">' +
          '<div class="account-card-top">' +
          '<div class="account-denom-badge">' +
          '<span class="account-denom-icon">' +
          escapeHtml(meta.symbol) +
          '</span>' +
          '<div style="min-width:0;">' +
          '<div class="account-denom-title">' +
          escapeHtml(meta.cardTitle) +
          '</div>' +
          '<div class="account-denom-sub">' +
          escapeHtml(meta.name) +
          '</div>' +
          '</div>' +
          '</div>' +
          '<span class="account-open-hint">Выписка →</span>' +
          '</div>' +
          '<div class="account-balance-val num">' +
          escapeHtml(balStr) +
          '</div>' +
          '<div class="account-iban-box">' +
          '<span class="account-iban-text mono" title="IBAN ' +
          escapeHtml(formattedIban) +
          '">' +
          escapeHtml(formattedIban) +
          '</span>' +
          '<button type="button" class="account-copy-iban-btn" data-action="copy-account-iban" data-iban="' +
          escapeHtml(formattedIban) +
          '" data-label="IBAN ' +
          escapeHtml(member.name + ' (' + meta.code + ')') +
          '" data-testid="account-card-copy-iban-' +
          escapeHtml(member.id) +
          '-' +
          escapeHtml(denom) +
          '" title="Скопировать IBAN без перехода в выписку">IBAN</button>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    return '<div class="my-accounts-grid" data-testid="my-accounts-list">' + cardsHtml + '</div>';
  }

  function renderMemberCompactAccounts(member, withTestIds) {
    const active = getActiveMember();
    const isOwn = member.id === active.id;
    return getAccountDenomList()
      .map(function (denom) {
        const meta = getDenomMeta(denom);
        const rawBal = getMemberRawBalance(member, denom);
        const formattedIban = formatIbanGroups(deriveFamilyIban(member.address, meta.code));
        const balStr = formatDenomRaw(rawBal, denom, false);
        const cardTestIdAttr = withTestIds
          ? ' data-testid="account-card-' +
            escapeHtml(member.id) +
            '-' +
            escapeHtml(denom) +
            '"' +
            (isOwn ? ' data-own-account="' + escapeHtml(denom) + '"' : '')
          : '';
        const copyTestIdAttr = withTestIds
          ? ' data-testid="account-card-copy-iban-' +
            escapeHtml(member.id) +
            '-' +
            escapeHtml(denom) +
            '"'
          : '';
        return (
          '<div class="member-account-row" role="button" tabindex="0" data-action="open-account" data-member-id="' +
          escapeHtml(member.id) +
          '" data-denom="' +
          escapeHtml(denom) +
          '"' +
          cardTestIdAttr +
          ' title="Открыть выписку счёта ' +
          escapeHtml(member.name + ' • ' + meta.code) +
          '">' +
          '<div class="member-account-left">' +
          '<div class="member-account-top">' +
          '<span class="member-account-code">' +
          escapeHtml(meta.code + ' ' + meta.symbol) +
          '</span>' +
          '<span class="member-account-bal num">' +
          escapeHtml(balStr) +
          '</span>' +
          '</div>' +
          '<div class="member-account-iban mono">' +
          escapeHtml(formattedIban) +
          '</div>' +
          '</div>' +
          '<button type="button" class="account-copy-iban-btn" data-action="copy-account-iban" data-iban="' +
          escapeHtml(formattedIban) +
          '" data-label="IBAN ' +
          escapeHtml(member.name + ' (' + meta.code + ')') +
          '"' +
          copyTestIdAttr +
          ' title="Скопировать IBAN">IBAN</button>' +
          '</div>'
        );
      })
      .join('');
  }

  function isTaskOverdue(task) {
    if (!task || !task.dueIso) return false;
    if (task.status === 'approved' || task.status === 'cancelled') return false;
    return Date.parse(task.dueIso) < getEffectiveNowMs();
  }

  function approveTaskById(taskId) {
    if (!isAdultMode()) {
      showToast('Подтверждать задания могут только родители');
      return;
    }
    const task = state.tasks.find(function (t) { return t.id === taskId; });
    if (!task || task.status !== 'submitted') return;

    const approver = getActiveMember();
    const recipient = task.assigneeId ? getMember(task.assigneeId) : null;
    if (!recipient) return;

    const denom = task.rewardDenom || 'ubonus';
    const raw = Math.round(Number(task.rewardAmountRaw) || 0);

    if (denom === 'ubonus') {
      if (state.treasuryReserves.bonusEmissionPool < raw) {
        const msg =
          'Недостаточно бонусов в пуле смарт-контракта family-core: требуется ' +
          formatDenomRaw(raw, 'ubonus', false) +
          ', доступно ' +
          state.treasuryReserves.bonusEmissionPool +
          ' ★. Пополните пул бонусов в панели «Центробанка».';
        state.tasksError = { taskId: task.id, message: msg };
        render();
        showToast('Недостаточно бонусов в пуле для выплаты');
        return;
      }
      state.treasuryReserves.bonusEmissionPool -= raw;
    } else {
      const availRaw = getMemberRawBalance(approver, denom);
      if (availRaw < raw) {
        const meta = REWARD_DENOMS[denom] || REWARD_DENOMS.urub;
        const msg =
          'Недостаточно средств на валютном счёте ' +
          approver.name +
          ' (' +
          meta.code +
          '): для начисления нужно ' +
          formatDenomRaw(raw, denom, false) +
          ', доступно ' +
          formatDenomRaw(availRaw, denom, false) +
          '. Задание осталось на проверке — пополните баланс или примите с другого родительского аккаунта.';
        state.tasksError = { taskId: task.id, message: msg };
        render();
        showToast('Недостаточно валютного баланса (' + meta.code + ')');
        return;
      }
      adjustMemberRawBalance(approver, denom, -raw);
    }

    adjustMemberRawBalance(recipient, denom, raw);
    const effIso = new Date(getEffectiveNowMs()).toISOString();
    const rewardLabel = formatDenomRaw(raw, denom, true);

    state.transactions.unshift({
      id: 'tx-' + Date.now(),
      txHash: makeTxHash(),
      blockHeight: state.blockHeight,
      dateIso: effIso,
      memberId: recipient.id,
      fromMemberId: approver.id,
      type: 'task_reward',
      denom: denom,
      amountRaw: raw,
      amount: denom === 'urub' ? roundCents(raw / 100) : 0,
      title: 'Награда за задание: ' + task.title,
      categoryId: 'task_reward',
      comment:
        (task.submissionNote ? 'Отчёт ' + recipient.name + ': «' + task.submissionNote + '» • ' : '') +
        'Подтвердил(а) ' +
        approver.name +
        ' (' +
        rewardLabel +
        ')'
    });

    if (denom === 'ubonus') {
      state.bonusLog.unshift({
        id: 'bl-' + Date.now(),
        childId: recipient.id,
        dateLabel: 'Только что',
        text: 'Награда за задание: «' + task.title + '» (' + approver.name + ')',
        delta: +raw
      });
    }

    task.completedCount = (task.completedCount || 0) + 1;
    task.lastApprovedLabel = approver.name + ' • только что';
    state.tasksError = null;

    if (task.recurrence === 'one_time') {
      task.status = 'approved';
      render();
      showToast('Принято! Начислено ' + rewardLabel + ' для ' + recipient.name);
      return;
    }

    if (task.recurrence === 'daily' && task.dueIso) {
      task.dueIso = new Date(Date.parse(task.dueIso) + DAY_MS).toISOString();
    } else if (task.recurrence === 'weekly' && task.dueIso) {
      task.dueIso = new Date(Date.parse(task.dueIso) + 7 * DAY_MS).toISOString();
    }

    task.submissionNote = '';
    task.rejectReason = '';
    if (task.isOpenPool || !task.fixedAssigneeId) {
      task.status = 'open';
      task.assigneeId = null;
    } else {
      task.status = 'in_progress';
      task.assigneeId = task.fixedAssigneeId;
    }

    render();
    showToast(
      'Начислено ' +
        rewardLabel +
        ' (' +
        recipient.name +
        ') • задание переоткрыто на следующий цикл'
    );
  }

  function formatDateRu(isoString, includeTime) {
    const d = new Date(isoString);
    const months = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    const day = d.getUTCDate();
    const mon = months[d.getUTCMonth()];
    const year = d.getUTCFullYear();
    if (!includeTime) {
      return day + ' ' + mon + ' ' + year;
    }
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    return day + ' ' + mon + ', ' + hh + ':' + mm;
  }

  function getEffectiveNowMs() {
    return BASE_NOW_MS + state.simulatedDays * DAY_MS;
  }

  function getMember(memberId) {
    return state.members.find(function (m) { return m.id === memberId; }) || state.members[0];
  }

  function getActiveMember() {
    return getMember(state.activeMemberId);
  }

  function isAdminMode() {
    return getActiveMember().role === 'admin';
  }

  function isAdultMode() {
    const r = getActiveMember().role;
    return r === 'admin' || r === 'parent';
  }

  function getRoleTitle(role, shortForm) {
    if (role === 'admin') {
      return shortForm ? 'Центробанк' : 'Родитель-администратор («Центробанк»)';
    }
    if (role === 'parent') {
      return shortForm ? 'Родитель' : 'Член семьи (Родитель)';
    }
    return 'Ребёнок';
  }

  function formatDigitsCount(n) {
    if (n === 1) return '1 цифра';
    if (n >= 2 && n <= 4) return n + ' цифры';
    return n + ' цифр';
  }

  function formatAuthMethodsStatus(member) {
    const parts = [];
    if (member.authMethods.indexOf('password') !== -1) {
      parts.push('Локальный пароль');
    }
    if (member.authMethods.indexOf('google') !== -1) {
      parts.push('Google OAuth');
    }
    if (member.authMethods.indexOf('pin') !== -1) {
      const len = member.pinCode ? String(member.pinCode).length : 4;
      parts.push('Детский PIN (' + formatDigitsCount(len) + ')');
    }
    return parts.length > 0 ? parts.join(' + ') : 'Локальный профиль';
  }

  function getChildTodaySpent(memberId) {
    const nowMs = getEffectiveNowMs();
    const dayStartMs = nowMs - DAY_MS;
    let sum = 0;
    state.transactions.forEach(function (tx) {
      if (tx.type === 'expense' && tx.memberId === memberId && Date.parse(tx.dateIso) >= dayStartMs) {
        sum += tx.amount;
      }
    });
    return roundCents(sum);
  }

  function makeInitials(name) {
    const parts = String(name || 'Участник').trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }

  function formatCurrencyAmount(amount, currencyCode, forceDecimals) {
    const cur = CURRENCIES[currencyCode] || CURRENCIES.RUB;
    const num = Number(amount) || 0;
    if (cur.decimals === 0) {
      return Math.round(num).toLocaleString('ru-RU') + ' ' + cur.symbol;
    }
    const hasCents = Math.abs(Math.round(num * 100) % 100) > 0;
    const showDec = forceDecimals === true || (forceDecimals !== false && hasCents);
    const opts = showDec
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : { minimumFractionDigits: 0, maximumFractionDigits: 0 };
    return num.toLocaleString('ru-RU', opts) + ' ' + cur.symbol;
  }

  function formatTxAmount(tx) {
    if (tx && tx.currency && tx.currency !== 'RUB') {
      return formatCurrencyAmount(tx.amount, tx.currency);
    }
    return formatRub(tx.amount, Math.abs(Math.round((Number(tx.amount) || 0) * 100) % 100) > 0);
  }

  function getMemberCurrencyBalance(member, currencyCode) {
    const code = (CURRENCIES[currencyCode] || CURRENCIES.RUB).code;
    if (code === 'RUB') return Number(member.balance) || 0;
    if (code === 'BONUS') return Number(member.bonuses) || 0;
    if (!member.fxBalances) member.fxBalances = { USD: 0, EUR: 0 };
    return Number(member.fxBalances[code]) || 0;
  }

  function addMemberCurrencyBalance(member, currencyCode, delta) {
    const code = (CURRENCIES[currencyCode] || CURRENCIES.RUB).code;
    if (code === 'RUB') {
      member.balance = roundCents((Number(member.balance) || 0) + delta);
    } else if (code === 'BONUS') {
      member.bonuses = Math.round((Number(member.bonuses) || 0) + delta);
    } else {
      if (!member.fxBalances) member.fxBalances = { USD: 0, EUR: 0 };
      member.fxBalances[code] = roundCents((Number(member.fxBalances[code]) || 0) + delta);
    }
  }

  function resolvePaymentRecipient(parsed) {
    if (!parsed || !parsed.ok) return null;
    let foundMember = null;
    if (parsed.recipientKind === 'address') {
      foundMember = state.members.find(function (m) {
        return m.address.toLowerCase() === parsed.to.toLowerCase();
      }) || null;
    } else {
      foundMember = state.members.find(function (m) {
        return deriveFamilyIban(m.address, parsed.currency) === parsed.to;
      }) || null;
    }
    const active = getActiveMember();
    const isSelf = Boolean(foundMember && state.isAuthenticated && foundMember.id === active.id);
    return {
      member: foundMember,
      isExternal: !foundMember,
      isSelf: isSelf,
      displayIban: foundMember
        ? formatIbanGroups(deriveFamilyIban(foundMember.address, parsed.currency))
        : parsed.recipientKind === 'iban'
        ? formatIbanGroups(parsed.to)
        : '',
      walletAddress: foundMember ? foundMember.address : parsed.recipientKind === 'address' ? parsed.to : ''
    };
  }

  function copyTextToClipboard(text, label) {
    let copiedFallback = false;
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(text).catch(function () {});
      copiedFallback = true;
    }
    if (!copiedFallback) {
      try {
        const ta = document.createElement('textarea');
        ta.value = String(text || '');
        ta.setAttribute('readonly', 'readonly');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (_) {}
    }
    showToast('Скопировано (' + label + '): ' + text);
  }

  function computePiggyMetrics(piggy) {
    const nowMs = getEffectiveNowMs();
    const startMs = Date.parse(piggy.lastAccrualIso);
    const elapsedSec = Math.max(0, (nowMs - startMs) / 1000);
    const elapsedDays = elapsedSec / 86400;

    const pendingInterest = roundCents(
      piggy.principal * (piggy.annualRatePct / 100) * (elapsedSec / YEAR_SEC)
    );
    const dailyAccrual = roundCents((piggy.principal * (piggy.annualRatePct / 100)) / 365);

    const activeBlockDays = Math.max(0, elapsedDays - state.simulatedDowntimeDays);
    const naiveBlockInterest = roundCents(
      piggy.principal * (piggy.annualRatePct / 100) * ((activeBlockDays * 86400) / YEAR_SEC)
    );
    const savedFromDowntimeLoss = roundCents(Math.max(0, pendingInterest - naiveBlockInterest));

    const totalWithInterest = roundCents(piggy.principal + pendingInterest);
    const remainingToTarget = roundCents(Math.max(0, piggy.target - totalWithInterest));
    const progressPct = Math.min(100, Math.round((totalWithInterest / piggy.target) * 1000) / 10);

    return {
      elapsedSec: elapsedSec,
      elapsedDays: elapsedDays,
      pendingInterest: pendingInterest,
      dailyAccrual: dailyAccrual,
      naiveBlockInterest: naiveBlockInterest,
      savedFromDowntimeLoss: savedFromDowntimeLoss,
      totalWithInterest: totalWithInterest,
      remainingToTarget: remainingToTarget,
      progressPct: progressPct
    };
  }

  function computeFamilySummary() {
    let walletsTotal = 0;
    let bonusesTotal = 0;
    state.members.forEach(function (m) {
      walletsTotal += m.balance;
      bonusesTotal += m.bonuses;
    });

    let piggyPrincipalTotal = 0;
    let piggyPendingInterestTotal = 0;
    state.piggyBanks.forEach(function (p) {
      const metrics = computePiggyMetrics(p);
      piggyPrincipalTotal += p.principal;
      piggyPendingInterestTotal += metrics.pendingInterest;
    });

    const piggyTotalWithInterest = roundCents(piggyPrincipalTotal + piggyPendingInterestTotal);
    const grandTotal = roundCents(walletsTotal + piggyTotalWithInterest);

    return {
      walletsTotal: roundCents(walletsTotal),
      piggyPrincipalTotal: roundCents(piggyPrincipalTotal),
      piggyPendingInterestTotal: roundCents(piggyPendingInterestTotal),
      piggyTotalWithInterest: piggyTotalWithInterest,
      bonusesTotal: bonusesTotal,
      bonusesRubEquivalent: bonusesTotal * BONUS_RATE_RUB,
      grandTotal: grandTotal
    };
  }

  function getMemberPiggySummary(memberId) {
    let total = 0;
    let count = 0;
    state.piggyBanks.forEach(function (p) {
      if (p.ownerId === memberId) {
        total += computePiggyMetrics(p).totalWithInterest;
        count += 1;
      }
    });
    return { total: roundCents(total), count: count };
  }

  function getMemberMonthlyExpense(memberId) {
    const cutoff = getEffectiveNowMs() - 30 * DAY_MS;
    let sum = 0;
    state.transactions.forEach(function (tx) {
      if (tx.type === 'expense' && tx.memberId === memberId && Date.parse(tx.dateIso) >= cutoff) {
        sum += tx.amount;
      }
    });
    return roundCents(sum);
  }

  function showToast(message) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3400);
  }

  function makeTxHash() {
    state.blockHeight += 1;
    const hex = (1000 + state.blockHeight * 37).toString(16).toUpperCase();
    return '0x' + hex + '...F' + (state.blockHeight % 99);
  }

  /* ---------- Screen 0 (Phase 2): Auth & Initial Setup ---------- */

  function renderGoogleIconSvg() {
    return (
      '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" style="flex-shrink:0;">' +
      '<path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>' +
      '<path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>' +
      '<path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>' +
      '<path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>' +
      '</svg>'
    );
  }

  function renderAuthScreen() {
    const a = state.auth;
    const activeTab = !a.serverInitialized ? 'setup' : a.tab;
    const kids = state.members.filter(function (m) { return m.role === 'child'; });
    const selectedKid =
      kids.find(function (k) { return k.id === a.selectedKidId; }) || kids[0] || null;

    const pendingRaw = readPendingPayUrl();
    const pendingParsed = pendingRaw ? parsePaymentUrl(pendingRaw) : null;
    let pendingPayBannerHtml = '';
    if (pendingParsed && pendingParsed.ok) {
      const resolvedPending = resolvePaymentRecipient(pendingParsed);
      const recTitle = resolvedPending && resolvedPending.member
        ? resolvedPending.member.name + ' (' + getRoleTitle(resolvedPending.member.role, true) + ')'
        : pendingParsed.recipientKind === 'iban'
        ? formatIbanGroups(pendingParsed.to)
        : shortenAddress(pendingParsed.to);
      const amtTitle = pendingParsed.amountNum !== null
        ? formatCurrencyAmount(pendingParsed.amountNum, pendingParsed.currency, pendingParsed.currencyMeta.decimals > 0)
        : 'Открытый счёт (' + pendingParsed.currency + ', сумму введёт отправитель)';
      pendingPayBannerHtml =
        '<div class="auth-pending-pay" data-testid="auth-pending-pay-notice">' +
        '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
        '<div>' +
        '<strong>Ожидает подтверждения перевод по платёжной ссылке:</strong><br/>' +
        'Получатель: <strong>' + escapeHtml(recTitle) + '</strong> • Сумма: <strong class="num">' + escapeHtml(amtTitle) + '</strong>' +
        (pendingParsed.memo ? ' • Подпись: «' + escapeHtml(pendingParsed.memo) + '»' : '') +
        '<div style="margin-top:4px;color:#334155;font-size:11.5px;">Войдите по паролю или детскому PIN — окно подтверждения откроется сразу после входа (автосписания без вашего клика нет).</div>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-outline" data-action="cancel-pending-pay">Отменить</button>' +
        '</div>' +
        '</div>';
    }

    const alertHtml =
      pendingPayBannerHtml +
      (a.errorMessage
        ? '<div class="auth-alert error" data-testid="auth-error-box">' + escapeHtml(a.errorMessage) + '</div>'
        : '') +
      (a.infoMessage
        ? '<div class="auth-alert info" data-testid="auth-info-box">' + escapeHtml(a.infoMessage) + '</div>'
        : '');

    const googleSectionHtml =
      '<button type="button" class="google-btn' +
      (a.googleOAuthEnabled ? '' : ' lan-offline') +
      '" data-action="auth-google-login" data-testid="auth-google-btn">' +
      renderGoogleIconSvg() +
      '<span>Войти через Google</span>' +
      '<span class="status-pill ' +
      (a.googleOAuthEnabled ? 'done' : 'pending') +
      '">' +
      (a.googleOAuthEnabled ? 'OAuth активен' : 'LAN офлайн / нет .env') +
      '</span>' +
      '</button>' +
      (a.googleOAuthEnabled
        ? '<div class="lan-notice online" data-testid="auth-google-lan-notice">' +
          '<strong>Google OAuth настроен:</strong> переменные <code>GOOGLE_CLIENT_ID</code> и <code>GOOGLE_CLIENT_SECRET</code> заданы в <code>.env</code>. Нажатие выполнит вход в связанный профиль с кошельком <code>firma1...</code>.' +
          '</div>'
        : '<div class="lan-notice" data-testid="auth-google-lan-notice">' +
          '<strong>Автономный режим домашней сети (LAN):</strong> вход через Google сейчас недоступен — сервер Raspberry Pi 4B работает без внешнего интернета или в <code>.env</code> не задан <code>GOOGLE_CLIENT_ID</code>. Используйте локальный логин и пароль или детский PIN ниже.' +
          '</div>');

    let formBodyHtml = '';

    if (activeTab === 'login') {
      formBodyHtml =
        '<div style="margin-bottom:14px;">' +
        '<h2 class="card-title" style="font-size:18px;">Вход для родителей и взрослых</h2>' +
        '<p class="card-subtitle">Локальный пароль в домашней сети или привязанный Google-аккаунт</p>' +
        '</div>' +
        alertHtml +
        '<form data-submit="auth-login-form">' +
        '<div class="form-field">' +
        '<label for="auth-login-input">Логин участника семьи</label>' +
        '<input id="auth-login-input" type="text" name="login" class="form-input" data-testid="auth-login-input" value="alexey" placeholder="Например: alexey или maria" autocomplete="username" required />' +
        '<span style="font-size:11.5px;color:var(--text-muted);">Демо-профили: <code>alexey</code> (Центробанк) или <code>maria</code> (Родитель)</span>' +
        '</div>' +
        '<div class="form-field">' +
        '<label for="auth-password-input">Пароль</label>' +
        '<input id="auth-password-input" type="password" name="password" class="form-input" data-testid="auth-password-input" value="demo1234" placeholder="Введите локальный пароль" autocomplete="current-password" required />' +
        '</div>' +
        '<button type="submit" class="btn btn-primary" style="width:100%;padding:10px 14px;" data-testid="auth-login-submit">' +
        'Войти в семейный кошелёк' +
        '</button>' +
        '</form>' +
        '<div class="auth-divider">или вход через внешний провайдер</div>' +
        googleSectionHtml;
    } else if (activeTab === 'kid-pin') {
      const submodeToggleHtml =
        '<div class="segmented" style="width:100%;margin-bottom:14px;" data-testid="kid-submode-switcher">' +
        '<button type="button" class="seg-btn' +
        (a.kidSubmode === 'pin' ? ' active' : '') +
        '" style="flex:1;" data-action="set-kid-submode" data-submode="pin">Я уже в семье (вход по PIN)</button>' +
        '<button type="button" class="seg-btn' +
        (a.kidSubmode === 'kid-invite' ? ' active' : '') +
        '" style="flex:1;" data-action="set-kid-submode" data-submode="kid-invite" data-testid="kid-activate-invite-toggle">Активировать детский код</button>' +
        '</div>';

      if (a.kidSubmode === 'kid-invite') {
        formBodyHtml =
          '<div style="margin-bottom:10px;">' +
          '<h2 class="card-title" style="font-size:18px;">Первый вход ребёнка по коду родителей</h2>' +
          '<p class="card-subtitle">Активация одноразового детского инвайт-кода и создание PIN + кошелька firma1...</p>' +
          '</div>' +
          submodeToggleHtml +
          alertHtml +
          '<form data-submit="auth-kid-invite-form">' +
          '<div class="form-field">' +
          '<label>Детский инвайт-код от родителей</label>' +
          '<input type="text" name="inviteCode" class="form-input mono" data-testid="auth-kid-invite-code" value="KID-7742" placeholder="Например: KID-7742" required />' +
          '<span style="font-size:11.5px;color:var(--text-muted);">Демо-код: <code>KID-7742</code> (или выпустите новый в «Управлении семьёй»)</span>' +
          '</div>' +
          '<div class="form-field">' +
          '<label>Имя ребёнка</label>' +
          '<input type="text" name="displayName" class="form-input" data-testid="auth-kid-invite-name" value="Максим" required />' +
          '</div>' +
          '<div class="form-field">' +
          '<label>Придумай свой PIN-код (4–6 цифр)</label>' +
          '<input type="password" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" name="pin" class="form-input mono num" data-testid="auth-kid-invite-pin" value="5566" placeholder="4–6 цифр" required />' +
          '</div>' +
          '<button type="submit" class="btn btn-emerald" style="width:100%;padding:10px 14px;" data-testid="auth-kid-invite-submit">' +
          'Создать детский кошелёк firma1... и войти' +
          '</button>' +
          '</form>';
      } else {
        const kidCardsHtml =
          kids.length === 0
            ? '<div style="grid-column:1/-1;font-size:12.5px;color:var(--text-muted);">Детские профили ещё не созданы. Активируйте детский инвайт-код во вкладке справа.</div>'
            : kids
                .map(function (k) {
                  const isSel = selectedKid && k.id === selectedKid.id;
                  return (
                    '<button type="button" class="kid-profile-btn' +
                    (isSel ? ' active' : '') +
                    '" data-action="select-auth-kid" data-kid-id="' +
                    escapeHtml(k.id) +
                    '" data-testid="kid-profile-' +
                    escapeHtml(k.id) +
                    '">' +
                    '<span class="avatar-sm" style="width:34px;height:34px;font-size:12px;background:' +
                    escapeHtml(k.color) +
                    '">' +
                    escapeHtml(k.avatar) +
                    '</span>' +
                    '<div style="min-width:0;">' +
                    '<div style="font-weight:700;font-size:13.5px;color:var(--text-primary);">' +
                    escapeHtml(k.name) +
                    '</div>' +
                    '<div class="mono" style="font-size:11px;color:var(--text-muted);">PIN демо: ' +
                    escapeHtml(k.pinCode || '1234') +
                    '</div>' +
                    '</div>' +
                    '</button>'
                  );
                })
                .join('');

        const maskedPin = a.pinBuffer
          ? a.pinBuffer.replace(/./g, '●') + ' (' + formatDigitsCount(a.pinBuffer.length) + ')'
          : 'Введите 4–6 цифр PIN';

        formBodyHtml =
          '<div style="margin-bottom:10px;">' +
          '<h2 class="card-title" style="font-size:18px;">Быстрый вход для детей (PIN)</h2>' +
          '<p class="card-subtitle">Выбери свой профиль и введи PIN 4–6 цифр без сложных паролей</p>' +
          '</div>' +
          submodeToggleHtml +
          alertHtml +
          '<form data-submit="auth-kid-pin-form">' +
          '<div class="kid-profiles-grid">' +
          kidCardsHtml +
          '</div>' +
          '<div class="form-field">' +
          '<label for="auth-pin-input">PIN-код профиля ' +
          escapeHtml(selectedKid ? selectedKid.name : '') +
          '</label>' +
          '<div class="pin-dots-box">' +
          '<input id="auth-pin-input" type="password" inputmode="numeric" maxlength="6" name="pin" class="form-input mono num" style="border:none;background:transparent;padding:2px 4px;font-weight:700;letter-spacing:0.18em;" data-testid="auth-pin-input" data-input="auth-pin-field" value="' +
          escapeHtml(a.pinBuffer) +
          '" placeholder="4–6 цифр PIN" required />' +
          '<span style="font-size:11.5px;color:var(--text-muted);flex-shrink:0;">' +
          escapeHtml(maskedPin) +
          '</span>' +
          '</div>' +
          '</div>' +
          '<div class="pin-keypad" aria-label="Цифровая клавиатура PIN">' +
          ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫']
            .map(function (key) {
              return (
                '<button type="button" class="pin-key num" data-action="pin-key" data-key="' +
                key +
                '">' +
                key +
                '</button>'
              );
            })
            .join('') +
          '</div>' +
          '<button type="submit" class="btn btn-emerald" style="width:100%;padding:10px 14px;" data-testid="auth-pin-submit">' +
          'Войти в детский кошелёк' +
          '</button>' +
          '</form>';
      }
    } else if (activeTab === 'invite') {
      const activeInvitesHint = state.invites
        .filter(function (inv) { return inv.status === 'active'; })
        .map(function (inv) { return inv.code + ' (' + getRoleTitle(inv.role, true) + ')'; })
        .join(', ');

      formBodyHtml =
        '<div style="margin-bottom:12px;">' +
        '<h2 class="card-title" style="font-size:18px;">Регистрация члена семьи по инвайт-коду</h2>' +
        '<p class="card-subtitle">Одноразовый код от Родителя-администратора автоматически создаёт кошелёк firma1...</p>' +
        '</div>' +
        alertHtml +
        '<form data-submit="auth-invite-form">' +
        '<div class="form-field">' +
        '<label>Одноразовый инвайт-код</label>' +
        '<input type="text" name="inviteCode" class="form-input mono" data-testid="auth-invite-code" value="' +
        escapeHtml(a.prefilledInviteCode) +
        '" placeholder="Например: FAM-2026-BABUSHKA" required />' +
        '<span style="font-size:11.5px;color:var(--text-muted);">Активные коды: <code>' +
        escapeHtml(activeInvitesHint || 'выпустите код в Управлении семьёй') +
        '</code></span>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">' +
        '<div class="form-field">' +
        '<label>Ваше имя</label>' +
        '<input type="text" name="displayName" class="form-input" data-testid="auth-invite-name" value="Елена" required />' +
        '</div>' +
        '<div class="form-field">' +
        '<label>Кто вы в семье</label>' +
        '<input type="text" name="relation" class="form-input" value="Бабушка" required />' +
        '</div>' +
        '</div>' +
        '<div class="form-field">' +
        '<label>Логин для локального входа</label>' +
        '<input type="text" name="login" class="form-input" data-testid="auth-invite-login" value="elena" required />' +
        '</div>' +
        '<div class="form-field">' +
        '<label>Способ входа</label>' +
        '<div class="segmented" style="width:100%;">' +
        '<button type="button" class="seg-btn' +
        (a.inviteAuthMethod === 'password' ? ' active' : '') +
        '" style="flex:1;" data-action="set-invite-method" data-method="password" data-testid="auth-invite-method-password">Локальный пароль / PIN</button>' +
        '<button type="button" class="seg-btn' +
        (a.inviteAuthMethod === 'google' ? ' active' : '') +
        '" style="flex:1;" data-action="set-invite-method" data-method="google" data-testid="auth-invite-method-google">Привязать Google</button>' +
        '</div>' +
        '</div>' +
        (a.inviteAuthMethod === 'password'
          ? '<div class="form-field">' +
            '<label>Пароль (для взрослого) или PIN 4–6 цифр (для детского кода)</label>' +
            '<input type="password" name="secret" class="form-input" data-testid="auth-invite-secret" value="family2026" required />' +
            '</div>'
          : '<div class="lan-notice ' +
            (a.googleOAuthEnabled ? 'online' : '') +
            '" style="margin-bottom:12px;">' +
            (a.googleOAuthEnabled
              ? 'Google OAuth активен: аккаунт Google будет привязан к новому кошельку <code>firma1...</code>.'
              : 'Внимание: сейчас включён режим LAN без Google OAuth. Включите OAuth в панели сверху или выберите «Локальный пароль / PIN».') +
            '</div>') +
        '<button type="submit" class="btn btn-primary" style="width:100%;padding:10px 14px;" data-testid="auth-invite-submit">' +
        'Активировать инвайт и выпустить кошелёк firma1...' +
        '</button>' +
        '</form>';
    } else {
      formBodyHtml =
        '<div style="margin-bottom:12px;">' +
        '<span class="status-pill pending" style="margin-bottom:6px;">Первичная инициализация узла</span>' +
        '<h2 class="card-title" style="font-size:18px;">Создание первого аккаунта — «Центробанк»</h2>' +
        '<p class="card-subtitle">Первый зарегистрированный на чистом сервере пользователь становится Родителем-администратором</p>' +
        '</div>' +
        alertHtml +
        '<form data-submit="auth-setup-form">' +
        '<div class="form-field">' +
        '<label>Название семейного банка</label>' +
        '<input type="text" name="bankTitle" class="form-input" data-testid="auth-setup-bank-title" value="Семейный банк Смирновых" required />' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">' +
        '<div class="form-field">' +
        '<label>Имя администратора</label>' +
        '<input type="text" name="adminName" class="form-input" data-testid="auth-setup-name" value="Алексей" required />' +
        '</div>' +
        '<div class="form-field">' +
        '<label>Логин в локальной сети</label>' +
        '<input type="text" name="adminLogin" class="form-input" data-testid="auth-setup-login" value="alexey" required />' +
        '</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">' +
        '<div class="form-field">' +
        '<label>Локальный пароль (мин. 8 симв.)</label>' +
        '<input type="password" name="adminPassword" class="form-input" data-testid="auth-setup-password" value="admin2026!" minlength="6" required />' +
        '</div>' +
        '<div class="form-field">' +
        '<label>Начальная эмиссия в казну (₽)</label>' +
        '<input type="number" name="initialMint" class="form-input num" data-testid="auth-setup-mint" min="0" max="10000000" value="100000" required />' +
        '</div>' +
        '</div>' +
        '<div style="background:var(--bg-subtle);border:1px solid var(--border-subtle);border-radius:10px;padding:10px 12px;font-size:12px;color:var(--text-secondary);margin-bottom:12px;">' +
        '<strong>Автоматически на узле FirmaChain:</strong> генерация ключа <code>secp256k1</code> (шифрование <code>AES-256-GCM</code> в SQLite), активация <code>firma1...</code> в <code>x/auth</code> (<code>1 ufct</code>), выпуск токенов <code>urub</code> и <code>ubonus</code> и назначение роли <strong>Родитель-администратор («Центробанк»)</strong>.' +
        '</div>' +
        '<button type="submit" class="btn btn-amber" style="width:100%;padding:10px 14px;" data-testid="auth-setup-submit">' +
        'Инициализировать «Центробанк» и создать кошелёк firma1...' +
        '</button>' +
        '</form>';
    }

    return (
      '<div class="auth-env-bar" data-testid="auth-env-bar">' +
      '<div class="auth-env-group">' +
      '<span class="status-dot"></span>' +
      '<strong>Стенд RPi 4B (LAN :8080):</strong>' +
      '<button type="button" class="auth-env-chip' +
      (a.serverInitialized ? ' active' : '') +
      '" data-action="set-server-init" data-init="true" data-testid="env-server-ready">Сервер настроен (' +
      state.members.length +
      ' участн.)</button>' +
      '<button type="button" class="auth-env-chip amber' +
      (!a.serverInitialized ? ' active' : '') +
      '" data-action="set-server-init" data-init="false" data-testid="env-server-clean">Чистый сервер (первый запуск)</button>' +
      '</div>' +
      '<div class="auth-env-group">' +
      '<span>Google OAuth (.env):</span>' +
      '<button type="button" class="auth-env-chip amber' +
      (!a.googleOAuthEnabled ? ' active' : '') +
      '" data-action="set-google-env" data-enabled="false" data-testid="env-google-off">LAN без интернета / нет GOOGLE_CLIENT_ID</button>' +
      '<button type="button" class="auth-env-chip' +
      (a.googleOAuthEnabled ? ' active' : '') +
      '" data-action="set-google-env" data-enabled="true" data-testid="env-google-on">Google OAuth настроен</button>' +
      '</div>' +
      '</div>' +
      '<div class="auth-layout">' +
      '<section class="auth-info-panel">' +
      '<div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">' +
      '<div class="brand-logo" style="width:44px;height:44px;font-size:18px;">СБ</div>' +
      '<div>' +
      '<div style="font-size:19px;font-weight:800;color:#ffffff;">' +
      escapeHtml(state.familyBankTitle) +
      '</div>' +
      '<div style="font-size:12.5px;color:#93c5fd;">Домашний банковский реестр на Raspberry Pi 4B • FirmaChain</div>' +
      '</div>' +
      '</div>' +
      '<p style="font-size:13.5px;color:#cbd5e1;margin:0 0 14px;">Автономный семейный кошелёк в вашей локальной сети: работает даже при отключённом интернете, хранит балансы и копилки в блокчейне FirmaChain, а комментарии и отчёты — в быстрой локальной БД SQLite WAL.</p>' +
      '<ul class="auth-feature-list">' +
      '<li class="auth-feature-item"><span class="auth-feature-dot">1</span><div><strong style="color:#ffffff;">Гибридный вход:</strong> Google OAuth (при наличии <code>.env</code>), локальный логин/пароль для взрослых и быстрый PIN 4–6 цифр для детей в LAN.</div></li>' +
      '<li class="auth-feature-item"><span class="auth-feature-dot">2</span><div><strong style="color:#ffffff;">Автокошельки FirmaChain:</strong> каждому участнику автоматически создаётся и привязывается личный счёт <code>firma1...</code> без ручных сид-фраз.</div></li>' +
      '<li class="auth-feature-item"><span class="auth-feature-dot">3</span><div><strong style="color:#ffffff;">Родитель-администратор («Центробанк»):</strong> выпуск семейной валюты <code>urub</code> (<code>MsgMint</code>), распределение «себе → семье» и управление резервами копилок и бонусов.</div></li>' +
      '<li class="auth-feature-item"><span class="auth-feature-dot">4</span><div><strong style="color:#ffffff;">Честные календарные %:</strong> выключение Raspberry Pi на день или неделю не сжигает ни копейки детских накоплений.</div></li>' +
      '</ul>' +
      '<div class="quick-demo-strip">' +
      '<div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#94a3b8;">Быстрый вход в демо-профили (1 клик):</div>' +
      '<div class="quick-demo-btns">' +
      '<button type="button" class="btn btn-sm btn-amber" data-action="quick-demo-login" data-role="admin" data-testid="quick-login-admin">Алексей (Центробанк)</button>' +
      '<button type="button" class="btn btn-sm btn-primary" data-action="quick-demo-login" data-role="parent" data-testid="quick-login-parent">Мария (Родитель)</button>' +
      '<button type="button" class="btn btn-sm btn-emerald" data-action="quick-demo-login" data-role="child" data-testid="quick-login-child">Тимур (Ребёнок • PIN)</button>' +
      '</div>' +
      '</div>' +
      '</section>' +
      '<section class="auth-card">' +
      (a.serverInitialized
        ? '<div class="auth-tabs" role="tablist" data-testid="auth-tabs">' +
          '<button type="button" class="auth-tab-btn' +
          (activeTab === 'login' ? ' active' : '') +
          '" data-action="set-auth-tab" data-tab="login" data-testid="auth-tab-login">Вход взрослым</button>' +
          '<button type="button" class="auth-tab-btn' +
          (activeTab === 'kid-pin' ? ' active' : '') +
          '" data-action="set-auth-tab" data-tab="kid-pin" data-testid="auth-tab-kid">Детям (PIN)</button>' +
          '<button type="button" class="auth-tab-btn' +
          (activeTab === 'invite' ? ' active' : '') +
          '" data-action="set-auth-tab" data-tab="invite" data-testid="auth-tab-invite">Инвайт-код</button>' +
          '<button type="button" class="auth-tab-btn' +
          (activeTab === 'setup' ? ' active' : '') +
          '" data-action="set-auth-tab" data-tab="setup" data-testid="auth-tab-setup">1-й запуск</button>' +
          '</div>'
        : '<div style="margin-bottom:14px;padding:9px 12px;border-radius:10px;background:var(--amber-50);border:1px solid #fde68a;font-size:12px;color:#78350f;">' +
          '<strong>Режим чистого сервера:</strong> база пользователей пуста — доступна первичная регистрация Родителя-администратора («Центробанк»).' +
          '</div>') +
      formBodyHtml +
      '</section>' +
      '</div>'
    );
  }

  /* ---------- Screen 6 (Phase 2): Family Management (Управление семьёй) ---------- */

  function renderFamilyManagement() {
    const activeMember = getActiveMember();
    if (activeMember.role === 'child') {
      return renderRoleBanner() + renderRoleForbiddenCard('Управление семьёй');
    }
    const isAdmin = activeMember.role === 'admin';

    const readonlyBannerHtml = !isAdmin
      ? '<div class="auth-alert info" data-testid="family-readonly-banner" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
        '<div><strong>Режим чтения состава семьи:</strong> вы вошли как <strong>' +
        escapeHtml(activeMember.name) +
        ' (' +
        escapeHtml(getRoleTitle(activeMember.role, false)) +
        ')</strong>. Добавление участников, выпуск инвайт-кодов, настройка лимитов и сброс детских PIN доступны только Родителю-администратору («Центробанк»).</div>' +
        '</div>'
      : '';

    const memberRowsHtml = state.members
      .map(function (m) {
        const isChild = m.role === 'child';
        const todaySpent = isChild ? getChildTodaySpent(m.id) : 0;
        return (
          '<div class="family-member-row" data-testid="family-member-row-' +
          escapeHtml(m.id) +
          '">' +
          '<div style="display:flex;align-items:center;gap:11px;min-width:0;">' +
          '<div class="avatar-lg" style="background:' +
          escapeHtml(m.color) +
          '">' +
          escapeHtml(m.avatar) +
          '</div>' +
          '<div style="min-width:0;">' +
          '<div class="member-name">' +
          '<span>' +
          escapeHtml(m.name) +
          '</span>' +
          '<span class="member-role-pill ' +
          escapeHtml(m.role) +
          '">' +
          escapeHtml(getRoleTitle(m.role, false)) +
          '</span>' +
          '</div>' +
          '<div class="member-sub">' +
          escapeHtml(m.relation) +
          ' • логин: <code class="mono">' +
          escapeHtml(m.login) +
          '</code> • баланс: <strong class="num">' +
          formatRub(m.balance, false) +
          '</strong></div>' +
          '</div>' +
          '</div>' +
          '<div style="min-width:0;">' +
          '<div style="font-size:11px;color:var(--text-muted);margin-bottom:3px;">Автопривязанный кошелёк FirmaChain (x/auth):</div>' +
          '<div class="addr-box">' +
          '<span class="addr-text mono" title="' +
          escapeHtml(m.address) +
          '" data-testid="member-address-' +
          escapeHtml(m.id) +
          '">' +
          escapeHtml(m.address) +
          '</span>' +
          '<button type="button" class="btn btn-sm btn-ghost" style="padding:2px 6px;flex-shrink:0;" data-action="copy-member-address" data-member-id="' +
          escapeHtml(m.id) +
          '" data-testid="copy-addr-' +
          escapeHtml(m.id) +
          '">Копировать</button>' +
          '</div>' +
          '</div>' +
          '<div>' +
          '<div style="font-size:11.5px;font-weight:600;color:var(--text-primary);">' +
          escapeHtml(formatAuthMethodsStatus(m)) +
          '</div>' +
          '<div class="num" style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">' +
          (isChild
            ? 'Дневной лимит: <strong>' +
              formatRub(m.dailyLimitRub || 1000, false) +
              '/день</strong> (сегодня: ' +
              formatRub(todaySpent, false) +
              ')'
            : 'Дневной лимит: без ограничений') +
          '</div>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">' +
          (isAdmin && isChild
            ? '<button type="button" class="btn btn-sm btn-outline" data-action="open-pin-modal" data-member-id="' +
              escapeHtml(m.id) +
              '" data-testid="reset-pin-btn-' +
              escapeHtml(m.id) +
              '">Сбросить PIN</button>' +
              '<button type="button" class="btn btn-sm btn-outline" data-action="open-limit-modal" data-member-id="' +
              escapeHtml(m.id) +
              '" data-testid="edit-limit-btn-' +
              escapeHtml(m.id) +
              '">Лимит ₽</button>'
            : '<span class="status-pill done">Активен on-chain</span>') +
          '</div>' +
          '<div class="family-accounts-strip">' +
          renderMemberCompactAccounts(m, true) +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    const invitesHtml = state.invites
      .map(function (inv) {
        const isUsed = inv.status === 'used';
        return (
          '<div class="invite-row" data-testid="invite-row-' +
          escapeHtml(inv.code) +
          '">' +
          '<div style="min-width:0;">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
          '<code class="mono" style="font-size:13.5px;font-weight:700;color:var(--text-primary);">' +
          escapeHtml(inv.code) +
          '</code>' +
          '<span class="member-role-pill ' +
          escapeHtml(inv.role) +
          '">' +
          escapeHtml(getRoleTitle(inv.role, false)) +
          '</span>' +
          '<span class="status-pill ' +
          (isUsed ? 'done' : 'pending') +
          '">' +
          (isUsed ? 'Использован ✓' : 'Ожидает активации') +
          '</span>' +
          '</div>' +
          '<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">' +
          'Для: <strong>' +
          escapeHtml(inv.hintName || 'Новый участник') +
          '</strong>' +
          (inv.dailyLimitRub ? ' • лимит ребёнка: ' + formatRub(inv.dailyLimitRub, false) + '/день' : '') +
          ' • создан: ' +
          escapeHtml(inv.createdByLabel) +
          (inv.usedByAddress ? ' • привязан ' + shortenAddress(inv.usedByAddress) : '') +
          '</div>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
          '<button type="button" class="btn btn-sm btn-outline" data-action="copy-invite-code" data-code="' +
          escapeHtml(inv.code) +
          '">Скопировать код</button>' +
          (!isUsed
            ? '<button type="button" class="btn btn-sm btn-primary" data-action="try-invite-in-auth" data-code="' +
              escapeHtml(inv.code) +
              '" data-role="' +
              escapeHtml(inv.role) +
              '" data-testid="use-invite-' +
              escapeHtml(inv.code) +
              '">Открыть экран входа с кодом →</button>'
            : '') +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    return (
      renderRoleBanner() +
      readonlyBannerHtml +
      '<div class="card" style="margin-bottom:18px;">' +
      '<div class="card-header">' +
      '<div>' +
      '<h2 class="card-title">Состав семьи, роли и привязанные кошельки FirmaChain (' +
      state.members.length +
      ')</h2>' +
      '<p class="card-subtitle">При создании пользователя сервер автоматически генерирует ключ secp256k1 (AES-256-GCM), пополняет 1 ufct и регистрирует роль в family-core</p>' +
      '</div>' +
      (isAdmin
        ? '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          '<button type="button" class="btn btn-outline" data-action="open-modal" data-modal="create-invite" data-testid="btn-create-invite">+ Выпустить инвайт-код</button>' +
          '<button type="button" class="btn btn-primary" data-action="open-modal" data-modal="add-member" data-testid="btn-add-member">+ Добавить участника сразу</button>' +
          '</div>'
        : '') +
      '</div>' +
      '<div class="family-member-list">' +
      memberRowsHtml +
      '</div>' +
      '</div>' +
      '<div class="two-col-grid">' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div>' +
      '<h2 class="card-title">Одноразовые инвайт-коды для входа в LAN</h2>' +
      '<p class="card-subtitle">Позволяют родным и детям зарегистрироваться со своего телефона в домашнем Wi-Fi</p>' +
      '</div>' +
      '</div>' +
      '<div class="invite-card-list" data-testid="family-invites-list">' +
      invitesHtml +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<h2 class="card-title" style="margin-bottom:8px;">Архитектура ключей и ролей (on-chain + SQLite)</h2>' +
      '<div class="explain-callout" style="background:var(--bg-subtle);border-color:var(--border-subtle);color:var(--text-secondary);">' +
      '<div style="margin-bottom:8px;"><strong>1. Никаких сложных сид-фраз для детей и близких:</strong> приватный ключ каждого <code>firma1...</code> хранится в SQLite зашифрованным <code>AES-256-GCM</code> на домашнем сервере и архивируется в <code>backup.sh</code> (права <code>0600</code>).</div>' +
      '<div style="margin-bottom:8px;"><strong>2. Три чёткие роли:</strong> <em>Родитель-администратор («Центробанк»)</em> управляет эмиссией <code>urub</code> и составом семьи; <em>Член семьи (Родитель)</em> ведёт бюджет, задания и ставки копилок; <em>Ребёнок</em> входит по PIN 4–6 цифр и тратит в пределах баланса и дневного лимита.</div>' +
      '<div><strong>3. Нулевой газ для семьи:</strong> казначейство автоматически выдаёт <code>x/feegrant</code> и <code>1 ufct</code> каждому новому адресу при регистрации.</div>' +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Screen 7 (Phase 2): Central Bank Panel (Панель «Центробанка») ---------- */

  function renderTreasuryScreen() {
    const active = getActiveMember();
    if (active.role === 'child') {
      return renderRoleBanner() + renderRoleForbiddenCard('Центробанк • Эмиссия');
    }
    if (active.role !== 'admin') {
      return (
        renderRoleBanner() +
        '<div class="card" data-testid="treasury-forbidden">' +
        '<h2 class="card-title">Доступ ограничен: только Родитель-администратор («Центробанк»)</h2>' +
        '<p class="card-subtitle" style="margin:8px 0 14px;">Выпуск семейной валюты (MsgMint urub), первичное распределение казны и управление резервами смарт-контракта family-core недоступны для роли «' +
        escapeHtml(getRoleTitle(active.role, false)) +
        '».</p>' +
        '<button type="button" class="btn btn-primary" data-action="navigate" data-screen="dashboard">Вернуться в «Мой кошелёк»</button>' +
        '</div>'
      );
    }

    const summary = computeFamilySummary();
    const res = state.treasuryReserves;
    const otherMembers = state.members.filter(function (m) { return m.id !== active.id; });

    const distributeInputsHtml = otherMembers
      .map(function (m) {
        const defVal = m.role === 'parent' ? 15000 : 1000;
        return (
          '<div class="distribute-row">' +
          '<div style="display:flex;align-items:center;gap:10px;min-width:0;">' +
          '<span class="avatar-sm" style="background:' +
          escapeHtml(m.color) +
          '">' +
          escapeHtml(m.avatar) +
          '</span>' +
          '<div style="min-width:0;">' +
          '<div style="font-weight:700;font-size:13.5px;">' +
          escapeHtml(m.name) +
          ' <span class="member-role-pill ' +
          escapeHtml(m.role) +
          '">' +
          escapeHtml(getRoleTitle(m.role, true)) +
          '</span></div>' +
          '<div class="num" style="font-size:11.5px;color:var(--text-muted);">Сейчас на счёте: ' +
          formatRub(m.balance, false) +
          ' • ' +
          shortenAddress(m.address) +
          '</div>' +
          '</div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;">' +
          '<input type="number" class="form-input num" style="width:130px;font-weight:700;" min="0" max="1000000" step="100" name="dist_' +
          escapeHtml(m.id) +
          '" data-testid="dist-input-' +
          escapeHtml(m.id) +
          '" value="' +
          defVal +
          '" />' +
          '<span style="font-weight:600;color:var(--text-secondary);">₽</span>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    const logHtml = state.treasuryLog
      .slice(0, 6)
      .map(function (item) {
        return (
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:9px 0;border-bottom:1px solid var(--bg-muted);font-size:12.5px;">' +
          '<div>' +
          '<div style="font-weight:600;color:var(--text-primary);">' +
          escapeHtml(item.title) +
          '</div>' +
          '<div class="mono" style="font-size:11px;color:var(--text-muted);">' +
          escapeHtml(item.dateLabel) +
          ' • Блок #' +
          item.blockHeight +
          ' • ' +
          escapeHtml(item.txHash) +
          '</div>' +
          '</div>' +
          '<strong class="num" style="color:var(--emerald-700);">' +
          escapeHtml(item.amountLabel) +
          '</strong>' +
          '</div>'
        );
      })
      .join('');

    return (
      renderRoleBanner() +
      '<div class="cb-hero-card" data-testid="treasury-screen">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;">' +
      '<div>' +
      '<div style="font-size:12px;color:#fde68a;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;">Семейное казначейство • x/token + x/wasm</div>' +
      '<h2 style="margin:4px 0;font-size:24px;font-weight:800;">Панель «Центробанка» (' +
      escapeHtml(active.name) +
      ')</h2>' +
      '<div class="mono" style="font-size:12px;color:#bfdbfe;">Казначейский адрес Treasury: ' +
      escapeHtml(state.treasuryAddress) +
      '</div>' +
      '</div>' +
      '<div class="num" style="text-align:right;">' +
      '<div style="font-size:12px;color:#bfdbfe;">Доступно на вашем счёте Центробанка</div>' +
      '<div style="font-size:30px;font-weight:800;color:#ffffff;" data-testid="treasury-admin-balance">' +
      formatRub(active.balance, false) +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="reserve-grid num">' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Денежная масса (Supply urub)</div>' +
      '<div class="kpi-value" data-testid="treasury-total-supply">' +
      formatRub(summary.grandTotal + res.interestReserveRub + res.redemptionReserveRub, false) +
      '</div>' +
      '<div class="kpi-note">Всего выпущено: ' +
      formatRub(res.totalMintedRub, false) +
      '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Процентный резерв копилок</div>' +
      '<div class="kpi-value" style="color:var(--emerald-700);" data-testid="reserve-interest-val">' +
      formatRub(res.interestReserveRub, false) +
      '</div>' +
      '<div class="kpi-note">interest_reserve_urub</div>' +
      '</div>' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Резерв выкупа бонусов ★</div>' +
      '<div class="kpi-value" style="color:var(--brand-700);" data-testid="reserve-redemption-val">' +
      formatRub(res.redemptionReserveRub, false) +
      '</div>' +
      '<div class="kpi-note">bonus_redemption_reserve</div>' +
      '</div>' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Пул бонусов для заданий</div>' +
      '<div class="kpi-value" style="color:var(--amber-700);" data-testid="reserve-bonus-val">' +
      res.bonusEmissionPool +
      ' ★</div>' +
      '<div class="kpi-note">bonus_emission_pool_ubonus</div>' +
      '</div>' +
      '</div>' +
      '<div class="two-col-grid" style="margin-bottom:16px;">' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div>' +
      '<h3 class="card-title">1. Выпуск (эмиссия) валюты себе в казну</h3>' +
      '<p class="card-subtitle">Транзакция <code>firmachain.token.MsgMint</code> зачисляет новые <code>urub</code> (1 ₽ = 100 urub) на счёт Родителя-администратора</p>' +
      '</div>' +
      '</div>' +
      '<form data-submit="treasury-mint-form">' +
      '<div class="form-field">' +
      '<label>Сумма выпуска (₽)</label>' +
      '<input type="number" name="amount" class="form-input num" data-testid="mint-amount-input" min="100" max="10000000" step="100" value="50000" required />' +
      '</div>' +
      '<div class="chip-row" style="margin-bottom:12px;">' +
      '<button type="button" class="filter-chip" data-action="preset-mint" data-val="10000">+10 000 ₽</button>' +
      '<button type="button" class="filter-chip" data-action="preset-mint" data-val="50000">+50 000 ₽</button>' +
      '<button type="button" class="filter-chip" data-action="preset-mint" data-val="150000">+150 000 ₽</button>' +
      '</div>' +
      '<div class="form-field">' +
      '<label>Основание / комментарий к эмиссии</label>' +
      '<input type="text" name="comment" class="form-input" data-testid="mint-comment-input" value="Пополнение семейной казны (зарплата и бюджет месяца)" required />' +
      '</div>' +
      '<button type="submit" class="btn btn-amber" style="width:100%;padding:10px 14px;" data-testid="mint-submit-btn">' +
      'Выпустить валюту (MsgMint) на свой счёт казны' +
      '</button>' +
      '</form>' +
      '<hr style="border:none;border-top:1px solid var(--border-subtle);margin:18px 0;" />' +
      '<h3 class="card-title" style="margin-bottom:4px;">3. Пополнение резервных пулов смарт-контракта</h3>' +
      '<p class="card-subtitle" style="margin-bottom:12px;">Обеспечение выплат процентов по копилкам и конвертации детских бонусов ★</p>' +
      '<form data-submit="treasury-reserve-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;">' +
      '<div class="form-field" style="flex:1;min-width:170px;margin-bottom:0;">' +
      '<label>Целевой резерв family-core</label>' +
      '<select name="reserveKind" class="form-input" data-testid="reserve-kind-select">' +
      '<option value="interest">Процентный резерв копилок (₽ со счёта)</option>' +
      '<option value="redemption">Резерв выкупа бонусов (₽ со счёта)</option>' +
      '<option value="bonus_pool">Эмиссия пула бонусов заданий (+★ ubonus)</option>' +
      '</select>' +
      '</div>' +
      '<div class="form-field" style="width:120px;margin-bottom:0;">' +
      '<label>Сумма</label>' +
      '<input type="number" name="amount" class="form-input num" data-testid="reserve-amount-input" min="50" max="1000000" value="3000" required />' +
      '</div>' +
      '<button type="submit" class="btn btn-outline" data-testid="reserve-submit-btn">Пополнить</button>' +
      '</form>' +
      '</div>' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div>' +
      '<h3 class="card-title">2. Распределение средств «себе → семье»</h3>' +
      '<p class="card-subtitle">Пакетный перевод <code>MsgMultiSend</code> с вашего счёта Центробанка на кошельки родителей и детей</p>' +
      '</div>' +
      '</div>' +
      '<form data-submit="treasury-distribute-form">' +
      '<div class="distribute-list" style="margin-bottom:12px;">' +
      distributeInputsHtml +
      '</div>' +
      '<div class="form-field">' +
      '<label>Общий комментарий к распределению</label>' +
      '<input type="text" name="comment" class="form-input" data-testid="distribute-comment-input" value="Семейный бюджет и карманные деньги на неделю" />' +
      '</div>' +
      '<button type="submit" class="btn btn-primary" style="width:100%;padding:10px 14px;" data-testid="distribute-submit-btn">' +
      'Распределить средства со счёта Центробанка семье' +
      '</button>' +
      '</form>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<h3 class="card-title" style="margin-bottom:8px;">Журнал эмиссий и казначейских операций</h3>' +
      logHtml +
      '</div>'
    );
  }

  /* ---------- Header & Shell Rendering ---------- */

  const SCREEN_META = {
    dashboard: {
      title: 'Семейные балансы и обзор',
      subtitle: 'Общий бюджет семьи, счета родителей и детей, быстрые операции в локальной сети'
    },
    account: {
      title: 'Выписка и реквизиты счёта',
      subtitle: 'Баланс, семейный IBAN, офлайн QR-код пополнения и операции выбранного счёта'
    },
    treasury: {
      title: 'Панель «Центробанка» и эмиссия',
      subtitle: 'Выпуск семейной валюты urub, распределение «себе → семье» и резервы контракта family-core'
    },
    family: {
      title: 'Управление семьёй и кошельками',
      subtitle: 'Роли участников, автопривязанные счета firma1..., кликабельные IBAN, инвайт-коды и детские PIN'
    },
    transactions: {
      title: 'Лента транзакций семьи',
      subtitle: 'Учёт всех операций с фильтрацией по участникам и счетам, подписями и категориями'
    },
    reports: {
      title: 'Отчёты и статистика трат',
      subtitle: 'Аналитика расходов за неделю, месяц и год — свои траты и траты родных'
    },
    tasks: {
      title: 'Задания и мотивация детей',
      subtitle: 'Задания от родителей с наградой в бонусах ★ или валютах (RUB, USD, EUR), проверка и история выплат'
    },
    kids: {
      title: 'Детский кабинет: бонусы и обмен',
      subtitle: 'Детские балансы, конвертация накопленных бонусов ★ в рубли и сводка заданий'
    },
    piggy: {
      title: 'Копилка с честными процентами',
      subtitle: 'Начисление процентов по календарному времени без потерь при простое сервера'
    }
  };

  function getRoleScreenMeta(screen, member) {
    if (screen === 'dashboard') {
      if (member.role === 'parent') {
        return {
          title: 'Мой кошелёк',
          subtitle: 'Личные валютные счета (' + member.name + '), переводы, семейные задания и обзор бюджета'
        };
      }
      if (member.role === 'child') {
        return {
          title: 'Мой кошелёк',
          subtitle: 'Детский кошелёк (' + member.name + '): твои счета, задания с наградами, бонусы ★ и копилка'
        };
      }
      return {
        title: 'Центробанк • Главная и счета семьи',
        subtitle: 'Личные счета администратора, панель эмиссии Центробанка и все счета членов семьи'
      };
    }
    if (screen === 'account') {
      const av = state.accountView || { memberId: member.id, denom: 'urub' };
      const owner = getMember(av.memberId);
      const dm = getDenomMeta(av.denom);
      if (member.role === 'child' && owner.id !== member.id) {
        return {
          title: 'Мой кошелёк • Доступ ограничен',
          subtitle: 'В детском кошельке открываются только твои собственные счета'
        };
      }
      return {
        title: 'Выписка счёта • ' + dm.code + ' ' + dm.symbol + ' (' + owner.name + ')',
        subtitle: dm.name + ' • реквизиты IBAN, офлайн QR-код и история операций счёта'
      };
    }
    if (screen === 'transactions' && member.role === 'child') {
      return {
        title: 'Мои операции',
        subtitle: 'Твои зачисления, награды за задания, переводы и покупки с подписями'
      };
    }
    if (screen === 'kids' && member.role === 'child') {
      return {
        title: 'Бонусы и обмен ★',
        subtitle: 'Твои заработанные звёзды ★ и мгновенная конвертация в рубли по курсу 1 ★ = 5 ₽'
      };
    }
    if (screen === 'piggy' && member.role === 'child') {
      return {
        title: 'Моя копилка с %',
        subtitle: 'Твои накопления с календарными процентами 24/7'
      };
    }
    return SCREEN_META[screen] || SCREEN_META.dashboard;
  }

  function renderChrome() {
    const activeMember = getActiveMember();
    const appShell = document.getElementById('app-shell');
    if (appShell) {
      appShell.className = 'app-shell role-' + activeMember.role;
    }

    const meta = getRoleScreenMeta(state.activeScreen, activeMember);
    document.getElementById('page-title').textContent = meta.title;
    document.getElementById('page-subtitle').textContent = meta.subtitle;

    // Role-based menu item visibility
    const navTreasuryItem = document.getElementById('nav-item-treasury');
    if (navTreasuryItem) {
      navTreasuryItem.hidden = activeMember.role !== 'admin';
    }
    const navFamilyItem = document.getElementById('nav-item-family');
    if (navFamilyItem) {
      navFamilyItem.hidden = activeMember.role === 'child';
    }
    const navReportsItem = document.getElementById('nav-item-reports');
    if (navReportsItem) {
      navReportsItem.hidden = activeMember.role === 'child';
    }

    // Role-based menu labels
    const lblDash = document.getElementById('nav-label-dashboard');
    if (lblDash) {
      lblDash.textContent =
        activeMember.role === 'admin' ? 'Главная • Балансы' : 'Мой кошелёк';
    }
    const lblTx = document.getElementById('nav-label-transactions');
    if (lblTx) {
      lblTx.textContent =
        activeMember.role === 'child' ? 'Мои операции' : 'Лента транзакций';
    }
    const lblKids = document.getElementById('nav-label-kids');
    if (lblKids) {
      lblKids.textContent =
        activeMember.role === 'child' ? 'Бонусы и обмен' : 'Детский кабинет';
    }

    const highlightedNav =
      state.activeScreen === 'account'
        ? (state.accountView && state.accountView.backScreen) || 'dashboard'
        : state.activeScreen;

    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      const target = btn.getAttribute('data-screen');
      btn.classList.toggle('active', target === highlightedNav);
    });

    const familyBadge = document.getElementById('nav-family-badge');
    if (familyBadge) {
      familyBadge.textContent = String(state.members.length);
    }

    const submittedTasksCount = state.tasks.filter(function (t) {
      return t.status === 'submitted';
    }).length;
    const activeTasksCount = state.tasks.filter(function (t) {
      return t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted';
    }).length;
    const childTasksCount = state.tasks.filter(function (t) {
      return (
        (t.assigneeId === activeMember.id &&
          (t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted')) ||
        (!t.assigneeId && t.status === 'open')
      );
    }).length;

    const tasksBadge = document.getElementById('nav-tasks-badge');
    if (tasksBadge) {
      if (activeMember.role === 'child') {
        tasksBadge.textContent = String(childTasksCount);
        tasksBadge.classList.remove('nav-badge-amber');
      } else {
        tasksBadge.textContent = String(
          submittedTasksCount > 0 ? submittedTasksCount : activeTasksCount
        );
        tasksBadge.classList.toggle('nav-badge-amber', submittedTasksCount > 0);
      }
    }

    const kidsBadge = document.getElementById('nav-kids-badge');
    if (kidsBadge) {
      kidsBadge.textContent = '★';
    }

    // Session user badge in topbar
    const avatarEl = document.getElementById('active-avatar');
    avatarEl.textContent = activeMember.avatar;
    avatarEl.style.background = activeMember.color;

    const nameEl = document.getElementById('session-user-name');
    if (nameEl) nameEl.textContent = activeMember.name;

    const roleEl = document.getElementById('session-user-role');
    if (roleEl) {
      roleEl.textContent = getRoleTitle(activeMember.role, true);
      roleEl.className = 'session-role-tag ' + activeMember.role;
    }

    const addrEl = document.getElementById('session-wallet-addr');
    if (addrEl) {
      addrEl.textContent = shortenAddress(activeMember.address);
      addrEl.title = 'Кошелёк FirmaChain: ' + activeMember.address + ' (нажмите для копирования)';
    }

    // Demo role switcher buttons
    document.querySelectorAll('.role-switch-btn').forEach(function (btn) {
      const role = btn.getAttribute('data-role');
      btn.classList.toggle('active', role === activeMember.role);
    });

    const selectEl = document.getElementById('profile-select');
    selectEl.innerHTML = state.members
      .map(function (m) {
        const roleTag = getRoleTitle(m.role, true);
        const sel = m.id === activeMember.id ? ' selected' : '';
        return (
          '<option value="' +
          escapeHtml(m.id) +
          '"' +
          sel +
          '>' +
          escapeHtml(m.name + ' (' + roleTag + ')') +
          '</option>'
        );
      })
      .join('');

    const nodeBlockEl = document.getElementById('node-block-height');
    const nodeDateEl = document.getElementById('node-clock-label');
    const nodeDotEl = document.getElementById('node-status-dot');
    if (nodeBlockEl) nodeBlockEl.textContent = '#' + state.blockHeight.toLocaleString('ru-RU');
    if (nodeDateEl) {
      const effIso = new Date(getEffectiveNowMs()).toISOString();
      nodeDateEl.textContent =
        formatDateRu(effIso, false) +
        (state.simulatedDays > 0 ? ' (+' + state.simulatedDays + ' дн.)' : '');
    }
    if (nodeDotEl) {
      nodeDotEl.classList.toggle('paused', state.simulatedDowntimeDays > 0);
    }
  }

  function renderRoleBanner() {
    const member = getActiveMember();
    const roleClass =
      member.role === 'admin'
        ? 'admin-mode'
        : member.role === 'parent'
        ? 'parent-mode'
        : 'child-mode';
    const desc =
      member.role === 'admin'
        ? 'Полный доступ: эмиссия валюты urub («Центробанк»), распределение «себе → семье», управление участниками, инвайтами и детскими PIN.'
        : member.role === 'parent'
        ? 'Доступны переводы, учёт трат, подтверждение детских заданий, копилки и просмотр состава семьи (без эмиссии Центробанка).'
        : 'Детский профиль (вход по PIN): свой счёт ' +
          shortenAddress(member.address) +
          ', переводы, фиксация трат (лимит ' +
          formatRub(member.dailyLimitRub || 1000, false) +
          '/день), задания, бонусы ★ и копилка.';

    return (
      '<div class="role-banner ' +
      roleClass +
      '" data-testid="role-banner">' +
      '<div>' +
      '<span class="role-banner-badge">' +
      escapeHtml(getRoleTitle(member.role, false)) +
      '</span>' +
      'Сессия: <strong>' +
      escapeHtml(member.name) +
      ' (' +
      escapeHtml(member.relation) +
      ')</strong>. ' +
      escapeHtml(desc) +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-shrink:0;">' +
      '<button type="button" class="btn btn-sm btn-outline" data-action="cycle-role">' +
      'Сменить демо-роль →' +
      '</button>' +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Screen 1: Role-Based Dashboards (Центробанк / Мой кошелёк / Детский кошелёк) ---------- */

  function renderQuickActionsCard(activeMember) {
    const isAdult = isAdultMode();
    return (
      '<div class="card">' +
      '<div class="card-header" style="margin-bottom:10px;">' +
      '<div>' +
      '<h2 class="card-title">Быстрые действия (' +
      escapeHtml(activeMember.name) +
      ')</h2>' +
      '<p class="card-subtitle">Операции сразу отражаются в балансах счетов, выписке и ленте</p>' +
      '</div>' +
      '</div>' +
      '<div class="quick-actions-grid">' +
      '<div class="qa-qr-pair">' +
      '<button type="button" class="qa-btn qa-btn-qr" data-action="open-qr-receive" data-testid="qa-qr-receive">' +
      '<span class="qa-icon" style="background:var(--emerald-50);color:var(--emerald-700);">' +
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect><path d="M14 14h3v3h-3z"></path><path d="M20 14v7h-6"></path></svg>' +
      '</span>' +
      '<div style="min-width:0;"><div class="qa-title">Получить по QR</div><div class="qa-desc">QR-счёт и ссылка</div></div>' +
      '</button>' +
      '<button type="button" class="qa-btn qa-btn-qr" data-action="open-qr-scan" data-testid="qa-qr-scan">' +
      '<span class="qa-icon" style="background:var(--violet-50);color:var(--violet-700);">' +
      '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7V5a2 2 0 0 1 2-2h2"></path><path d="M17 3h2a2 2 0 0 1 2 2v2"></path><path d="M21 17v2a2 2 0 0 1-2 2h-2"></path><path d="M7 21H5a2 2 0 0 1-2-2v-2"></path><line x1="4" y1="12" x2="20" y2="12"></line></svg>' +
      '</span>' +
      '<div style="min-width:0;"><div class="qa-title">Сканировать QR</div><div class="qa-desc">Камера / фото в LAN</div></div>' +
      '</button>' +
      '</div>' +
      '<button type="button" class="qa-btn" data-action="open-modal" data-modal="transfer" data-testid="qa-transfer">' +
      '<span class="qa-icon" style="background:var(--brand-50);color:var(--brand-700);">⇄</span>' +
      '<div><div class="qa-title">' +
      (isAdult ? 'Перевод члену семьи' : 'Перевести родным') +
      '</div><div class="qa-desc">По семейному IBAN или адресу firma1...</div></div>' +
      '</button>' +
      '<button type="button" class="qa-btn" data-action="open-modal" data-modal="expense" data-testid="qa-expense">' +
      '<span class="qa-icon" style="background:var(--rose-50);color:var(--rose-700);">−</span>' +
      '<div><div class="qa-title">' +
      (isAdult ? 'Зафиксировать внешнюю трату' : 'Записать покупку') +
      '</div><div class="qa-desc">С выбором категории и подписью</div></div>' +
      '</button>' +
      (isAdult
        ? '<button type="button" class="qa-btn" data-action="open-modal" data-modal="bonus" data-testid="qa-bonus">' +
          '<span class="qa-icon" style="background:var(--amber-100);color:var(--amber-700);">★</span>' +
          '<div><div class="qa-title">Начислить бонусы ребёнку</div><div class="qa-desc">Поощрение за учёбу, помощь по дому или прогресс</div></div>' +
          '</button>' +
          '<button type="button" class="qa-btn" data-action="open-modal" data-modal="piggy" data-testid="qa-piggy">' +
          '<span class="qa-icon" style="background:var(--emerald-50);color:var(--emerald-700);">%</span>' +
          '<div><div class="qa-title">Пополнить копилку с процентами</div><div class="qa-desc">Отложить на цель с календарным начислением дохода</div></div>' +
          '</button>'
        : '') +
      '</div>' +
      '</div>'
    );
  }

  function renderFamilyMemberCardsGrid(activeMember) {
    return (
      '<div class="members-grid">' +
      state.members
        .map(function (m) {
          const isCurrent = m.id === activeMember.id;
          // Own account cards already carry account-card-<id>-<denom> in my-accounts-list above
          const compactAccountsHtml = renderMemberCompactAccounts(m, !isCurrent);
          return (
            '<div class="member-card' +
            (isCurrent ? ' active-profile' : '') +
            '" data-testid="member-card-' +
            escapeHtml(m.id) +
            '">' +
            '<div class="member-top">' +
            '<div class="avatar-lg" style="background:' +
            escapeHtml(m.color) +
            '">' +
            escapeHtml(m.avatar) +
            '</div>' +
            '<div style="min-width:0;">' +
            '<div class="member-name">' +
            escapeHtml(m.name) +
            '<span class="member-role-pill ' +
            escapeHtml(m.role) +
            '">' +
            escapeHtml(getRoleTitle(m.role, true)) +
            '</span>' +
            '</div>' +
            '<div class="member-sub">' +
            escapeHtml(m.relation) +
            ' • <span class="mono" style="font-size:11px;">' +
            escapeHtml(shortenAddress(m.address)) +
            '</span>' +
            '</div>' +
            '</div>' +
            '</div>' +
            '<div>' +
            '<div class="member-balance-label">Основной баланс (RUB)</div>' +
            '<div class="member-balance-val num" data-testid="member-balance-' +
            escapeHtml(m.id) +
            '">' +
            formatRub(m.balance, false) +
            '</div>' +
            '</div>' +
            '<div class="member-accounts-list">' +
            compactAccountsHtml +
            '</div>' +
            '<div class="member-actions">' +
            '<button type="button" class="btn btn-sm btn-outline" style="flex:1" data-action="member-transactions" data-member-id="' +
            escapeHtml(m.id) +
            '">Операции</button>' +
            (isCurrent
              ? '<button type="button" class="btn btn-sm btn-outline" style="flex:1" data-action="open-qr-receive" data-testid="member-qr-receive-' +
                escapeHtml(m.id) +
                '">Мой QR</button>'
              : m.role === 'child'
              ? '<button type="button" class="btn btn-sm btn-outline" style="flex:1" data-action="open-child-cabinet" data-member-id="' +
                escapeHtml(m.id) +
                '">Кабинет ★</button>'
              : '<button type="button" class="btn btn-sm btn-outline" style="flex:1" data-action="member-report" data-member-id="' +
                escapeHtml(m.id) +
                '">Отчёт трат</button>') +
            '</div>' +
            '</div>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  function renderCompactTxPreviewList(txList, emptyText) {
    if (!txList.length) {
      return (
        '<div style="padding:18px 8px;text-align:center;color:var(--text-muted);font-size:13px;">' +
        escapeHtml(emptyText) +
        '</div>'
      );
    }
    return txList
      .map(function (tx) {
        const m = getMember(tx.memberId);
        const cat = CATEGORIES[tx.categoryId] || CATEGORIES.groceries;
        return (
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--bg-muted);">' +
          '<div style="display:flex;align-items:center;gap:10px;min-width:0;">' +
          '<span class="avatar-sm" style="background:' +
          escapeHtml(m.color) +
          '">' +
          escapeHtml(m.avatar) +
          '</span>' +
          '<div style="min-width:0;">' +
          '<div style="font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' +
          escapeHtml(tx.title) +
          '</div>' +
          '<div style="font-size:11.5px;color:var(--text-muted);">' +
          escapeHtml(m.name) +
          ' • <span style="color:' +
          escapeHtml(cat.color) +
          ';font-weight:600;">' +
          escapeHtml(cat.name) +
          '</span>' +
          (tx.comment ? ' • «' + escapeHtml(tx.comment) + '»' : '') +
          '</div>' +
          '</div>' +
          '</div>' +
          '<div class="num tx-amount ' +
          escapeHtml(tx.type) +
          '" style="flex-shrink:0;">' +
          escapeHtml(formatTxDisplayAmount(tx)) +
          '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  function renderPiggyPreviewCards(piggyList) {
    return piggyList
      .map(function (p) {
        const owner = getMember(p.ownerId);
        const metrics = computePiggyMetrics(p);
        return (
          '<div style="padding:10px 12px;border:1px solid var(--border-subtle);border-radius:11px;background:var(--bg-subtle);margin-bottom:9px;cursor:pointer;" data-action="goto-piggy" data-piggy-id="' +
          escapeHtml(p.id) +
          '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px;font-weight:700;">' +
          '<span>' +
          escapeHtml(p.title) +
          ' <span style="font-weight:500;color:var(--text-muted);">(' +
          escapeHtml(owner.name) +
          ')</span></span>' +
          '<span style="color:var(--emerald-700);">' +
          p.annualRatePct +
          '% годовых</span>' +
          '</div>' +
          '<div class="progress-track-lg" style="height:7px;margin:7px 0;">' +
          '<div class="progress-fill-lg" style="width:' +
          metrics.progressPct +
          '%"></div>' +
          '</div>' +
          '<div class="num" style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--text-secondary);">' +
          '<span>Накоплено: <strong>' +
          formatRub(metrics.totalWithInterest, true) +
          '</strong> (в т.ч. +' +
          formatRub(metrics.pendingInterest, true) +
          ' %)</span>' +
          '<span>Цель: ' +
          formatRub(p.target, false) +
          '</span>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  function renderAdminDashboard(activeMember, summary) {
    const res = state.treasuryReserves;
    const centralBankStripHtml =
      '<div class="cb-strip-card" data-testid="dashboard-treasury-panel">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">' +
      '<div>' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
      '<span class="member-role-pill admin">Панель «Центробанка»</span>' +
      '<strong style="font-size:14.5px;">Эмиссия семейной валюты и распределение бюджета</strong>' +
      '</div>' +
      '<div class="num" style="font-size:12.5px;color:var(--text-secondary);margin-top:3px;">' +
      'Казна (ваш счёт): <strong>' +
      formatRub(activeMember.balance, false) +
      '</strong> • Резерв %: <strong>' +
      formatRub(res.interestReserveRub, false) +
      '</strong> • Резерв ★: <strong>' +
      formatRub(res.redemptionReserveRub, false) +
      '</strong> (' +
      res.bonusEmissionPool +
      ' ★ в пуле)' +
      '</div>' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button type="button" class="btn btn-sm btn-amber" data-action="open-modal" data-modal="mint" data-testid="btn-open-mint">+ Выпустить валюту (MsgMint)</button>' +
      '<button type="button" class="btn btn-sm btn-primary" data-action="navigate" data-screen="treasury" data-testid="btn-open-distribute">⇄ Распределить «себе → семье»</button>' +
      '<button type="button" class="btn btn-sm btn-outline" data-action="navigate" data-screen="family">Семья и инвайты</button>' +
      '</div>' +
      '</div>' +
      '</div>';

    const recentTx = state.transactions
      .slice()
      .sort(function (a, b) { return Date.parse(b.dateIso) - Date.parse(a.dateIso); })
      .slice(0, 5);

    return (
      '<div data-testid="admin-wallet-view">' +
      renderRoleBanner() +
      centralBankStripHtml +
      '<div class="hero-grid">' +
      '<div class="hero-balance-card">' +
      '<div>' +
      '<div class="hero-label">' +
      '<span>Общий семейный капитал (счета + копилки с %)</span>' +
      '<span class="hero-chip">Центробанк • FirmaChain</span>' +
      '</div>' +
      '<div class="hero-total num" data-testid="family-grand-total">' +
      formatRub(summary.grandTotal, true) +
      '</div>' +
      '</div>' +
      '<div class="hero-metrics num">' +
      '<div>' +
      '<div class="hero-metric-label">Текущие счета (' +
      state.members.length +
      ')</div>' +
      '<div class="hero-metric-val">' +
      formatRub(summary.walletsTotal, false) +
      '</div>' +
      '</div>' +
      '<div>' +
      '<div class="hero-metric-label">В копилках (+накопл. %)</div>' +
      '<div class="hero-metric-val">' +
      formatRub(summary.piggyTotalWithInterest, true) +
      '</div>' +
      '</div>' +
      '<div>' +
      '<div class="hero-metric-label">Бонусы детей</div>' +
      '<div class="hero-metric-val">' +
      summary.bonusesTotal +
      ' ★ ≈ ' +
      formatRub(summary.bonusesRubEquivalent, false) +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      renderQuickActionsCard(activeMember) +
      '</div>' +
      '<div class="section-heading-row">' +
      '<h2 class="card-title">Мои счета (' +
      escapeHtml(activeMember.name) +
      ' • Центробанк)</h2>' +
      '<span style="font-size:12px;color:var(--text-muted);">Нажмите на любой счёт для открытия выписки, QR-кода и эмиссии валюты</span>' +
      '</div>' +
      renderMyAccountsList(activeMember) +
      '<div class="section-heading-row">' +
      '<h2 class="card-title">Счета членов семьи (родители и дети)</h2>' +
      '<span style="font-size:12px;color:var(--text-muted);">Клик по любому валютному счёту открывает его персональную выписку</span>' +
      '</div>' +
      renderFamilyMemberCardsGrid(activeMember) +
      '<div class="two-col-grid">' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Последние операции семьи</h2><p class="card-subtitle">Живая лента с подписями и категориями</p></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-action="navigate" data-screen="transactions">Вся лента →</button>' +
      '</div>' +
      renderCompactTxPreviewList(recentTx, 'Операций пока нет.') +
      '</div>' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Цели и копилки с %</h2><p class="card-subtitle">Проценты начисляются по календарю 24/7</p></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-action="navigate" data-screen="piggy">Подробнее →</button>' +
      '</div>' +
      renderPiggyPreviewCards(state.piggyBanks) +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  function renderParentDashboard(activeMember, summary) {
    const usdBal = getMemberCurrencyBalance(activeMember, 'USD');
    const eurBal = getMemberCurrencyBalance(activeMember, 'EUR');
    const monthSpent = getMemberMonthlyExpense(activeMember.id);
    const submittedCount = state.tasks.filter(function (t) { return t.status === 'submitted'; }).length;

    const myRecentTx = state.transactions
      .slice()
      .sort(function (a, b) { return Date.parse(b.dateIso) - Date.parse(a.dateIso); })
      .filter(function (tx) {
        return (
          tx.memberId === activeMember.id ||
          tx.toMemberId === activeMember.id ||
          tx.fromMemberId === activeMember.id
        );
      })
      .slice(0, 5);

    const tasksCompactHtml =
      '<div style="padding:11px 13px;border-radius:11px;background:var(--amber-50);border:1px solid #fde68a;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
      '<div>' +
      '<div style="font-weight:700;font-size:13px;color:#92400e;">Задания детей на проверке: <span class="num">' +
      submittedCount +
      '</span></div>' +
      '<div style="font-size:11.5px;color:#78350f;">Подтверждение заданий и начисление наград ★ / ₽ / $ / €</div>' +
      '</div>' +
      '<button type="button" class="btn btn-sm btn-amber" data-action="navigate" data-screen="tasks">Открыть задания →</button>' +
      '</div>';

    return (
      '<div data-testid="parent-wallet-view">' +
      renderRoleBanner() +
      '<div class="hero-grid">' +
      '<div class="parent-hero-card" data-testid="parent-wallet-hero">' +
      '<div>' +
      '<div class="hero-label">' +
      '<span>Мой кошелёк • ' +
      escapeHtml(activeMember.name) +
      ' (' +
      escapeHtml(activeMember.relation) +
      ')</span>' +
      '<span class="hero-chip mono">' +
      escapeHtml(shortenAddress(activeMember.address)) +
      '</span>' +
      '</div>' +
      '<div class="hero-total num">' +
      formatRub(activeMember.balance, true) +
      '</div>' +
      '</div>' +
      '<div class="hero-metrics num">' +
      '<div>' +
      '<div class="hero-metric-label">Счёт в долларах (USD)</div>' +
      '<div class="hero-metric-val">' +
      formatCurrencyAmount(usdBal, 'USD', true) +
      '</div>' +
      '</div>' +
      '<div>' +
      '<div class="hero-metric-label">Счёт в евро (EUR)</div>' +
      '<div class="hero-metric-val">' +
      formatCurrencyAmount(eurBal, 'EUR', true) +
      '</div>' +
      '</div>' +
      '<div>' +
      '<div class="hero-metric-label">Мои траты за 30 дн.</div>' +
      '<div class="hero-metric-val">' +
      formatRub(monthSpent, false) +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      renderQuickActionsCard(activeMember) +
      '</div>' +
      '<div class="section-heading-row">' +
      '<h2 class="card-title">Мои счета (' +
      escapeHtml(activeMember.name) +
      ')</h2>' +
      '<span style="font-size:12px;color:var(--text-muted);">Нажмите на карточку счёта, чтобы открыть выписку, IBAN и QR-код</span>' +
      '</div>' +
      renderMyAccountsList(activeMember) +
      '<div class="two-col-grid">' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Мои последние операции</h2><p class="card-subtitle">Личные траты, входящие переводы и выплаты за задания</p></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-action="member-transactions" data-member-id="' +
      escapeHtml(activeMember.id) +
      '">Все мои операции →</button>' +
      '</div>' +
      renderCompactTxPreviewList(myRecentTx, 'По вашим счетам пока нет операций.') +
      '</div>' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Задания и копилки с %</h2><p class="card-subtitle">Проверка детских поручений и накопления</p></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-action="navigate" data-screen="piggy">Все копилки →</button>' +
      '</div>' +
      tasksCompactHtml +
      renderPiggyPreviewCards(state.piggyBanks) +
      '</div>' +
      '</div>' +
      '<section class="parent-family-overview" data-testid="parent-family-overview">' +
      '<div class="card-header" style="margin-bottom:14px;">' +
      '<div>' +
      '<h2 class="card-title">Обзор счетов семьи</h2>' +
      '<p class="card-subtitle">Быстрый просмотр балансов близких и переход в выписку любого счёта</p>' +
      '</div>' +
      '<div class="family-total-pill num">' +
      '<span>Сводный капитал семьи:</span>' +
      '<strong style="font-size:15px;color:var(--text-primary);" data-testid="family-grand-total">' +
      formatRub(summary.grandTotal, true) +
      '</strong>' +
      '</div>' +
      '</div>' +
      renderFamilyMemberCardsGrid(activeMember) +
      '</section>' +
      '</div>'
    );
  }

  function renderChildDashboard(activeMember) {
    const todaySpent = getChildTodaySpent(activeMember.id);
    const limitRub = activeMember.dailyLimitRub || 1000;
    const limitPct = Math.min(100, Math.round((todaySpent / Math.max(1, limitRub)) * 100));
    const leftRub = Math.max(0, roundCents(limitRub - todaySpent));

    const myTasks = state.tasks.filter(function (t) {
      return (
        (t.assigneeId === activeMember.id &&
          (t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted')) ||
        (!t.assigneeId && t.status === 'open')
      );
    });

    const myPiggies = state.piggyBanks.filter(function (p) {
      return p.ownerId === activeMember.id;
    });

    const myRecentTx = state.transactions
      .slice()
      .sort(function (a, b) { return Date.parse(b.dateIso) - Date.parse(a.dateIso); })
      .filter(function (tx) {
        return tx.memberId === activeMember.id || tx.toMemberId === activeMember.id;
      })
      .slice(0, 5);

    const tasksPreviewHtml =
      myTasks.length === 0
        ? '<div style="font-size:12.5px;color:var(--text-muted);">Сейчас нет активных поручений — загляни позже!</div>'
        : myTasks
            .slice(0, 3)
            .map(function (t) {
              const rew = formatDenomRaw(t.rewardAmountRaw, t.rewardDenom, true);
              const isReturned = Boolean(t.rejectReason);
              return (
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border-radius:9px;background:' +
                (isReturned ? 'var(--rose-50)' : 'var(--bg-subtle)') +
                ';border:1px solid ' +
                (isReturned ? '#fecdd3' : 'var(--border-subtle)') +
                ';font-size:12px;">' +
                '<span style="font-weight:600;color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
                escapeHtml(t.title) +
                '</span>' +
                '<span class="chore-reward num" style="flex-shrink:0;">' +
                escapeHtml(rew) +
                '</span>' +
                '</div>'
              );
            })
            .join('');

    const ownPiggyHtml =
      myPiggies.length === 0
        ? '<div style="font-size:12.5px;color:var(--text-muted);">Личная копилка пока не открыта.</div>'
        : myPiggies
            .map(function (p) {
              const pm = computePiggyMetrics(p);
              return (
                '<div>' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px;font-weight:700;">' +
                '<span>' +
                escapeHtml(p.title) +
                '</span>' +
                '<span style="color:var(--emerald-700);">' +
                p.annualRatePct +
                '% годовых</span>' +
                '</div>' +
                '<div class="progress-track-lg" style="height:8px;margin:8px 0 6px;">' +
                '<div class="progress-fill-lg" style="width:' +
                pm.progressPct +
                '%"></div>' +
                '</div>' +
                '<div class="num" style="font-size:12px;color:var(--text-secondary);">Накоплено: <strong>' +
                formatRub(pm.totalWithInterest, true) +
                '</strong> из ' +
                formatRub(p.target, false) +
                ' (+' +
                formatRub(pm.pendingInterest, true) +
                ' %)</div>' +
                '</div>'
              );
            })
            .join('');

    return (
      '<div data-testid="child-wallet-view">' +
      '<div class="hero-grid">' +
      '<div class="child-hero-card" data-testid="child-wallet-hero">' +
      '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
      '<div>' +
      '<div style="font-size:12px;color:#a7f3d0;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;">Детский кошелёк • ' +
      escapeHtml(activeMember.relation) +
      '</div>' +
      '<h2 style="margin:3px 0 0;font-size:24px;font-weight:800;color:#ffffff;">Привет, ' +
      escapeHtml(activeMember.name) +
      '!</h2>' +
      '</div>' +
      '<button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.18);color:#ffffff;border:1px solid rgba(255,255,255,0.3);" data-action="open-qr-receive" data-testid="member-qr-receive-' +
      escapeHtml(activeMember.id) +
      '">Мой QR-код</button>' +
      '</div>' +
      '<div class="child-hero-balances num">' +
      '<div class="child-hero-stat">' +
      '<div class="child-hero-stat-label">Карманные рубли (₽)</div>' +
      '<div class="child-hero-stat-val">' +
      formatRub(activeMember.balance, false) +
      '</div>' +
      '</div>' +
      '<div class="child-hero-stat">' +
      '<div class="child-hero-stat-label">Мои бонусы (★)</div>' +
      '<div class="child-hero-stat-val">' +
      activeMember.bonuses +
      ' ★</div>' +
      '<div style="font-size:11.5px;color:#fde68a;font-weight:600;">≈ ' +
      formatRub(activeMember.bonuses * BONUS_RATE_RUB, false) +
      ' к обмену</div>' +
      '</div>' +
      '</div>' +
      '<div class="child-limit-box num">' +
      '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
      '<span>Дневной лимит покупок: <strong>' +
      formatRub(limitRub, false) +
      '/день</strong></span>' +
      '<span>Осталось сегодня: <strong>' +
      formatRub(leftRub, false) +
      '</strong></span>' +
      '</div>' +
      '<div class="child-limit-track"><div class="child-limit-fill" style="width:' +
      limitPct +
      '%"></div></div>' +
      '</div>' +
      '</div>' +
      renderQuickActionsCard(activeMember) +
      '</div>' +
      '<div class="section-heading-row">' +
      '<h2 class="card-title">Мои счета</h2>' +
      '<span style="font-size:12px;color:var(--text-muted);">Нажми на любой свой счёт, чтобы посмотреть выписку и QR-код</span>' +
      '</div>' +
      renderMyAccountsList(activeMember) +
      '<div class="child-widgets-grid">' +
      '<div class="child-widget-card tasks-accent" data-testid="child-tasks-widget">' +
      '<div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">' +
      '<h3 class="card-title" style="font-size:15px;">Мои задания с наградами</h3>' +
      '<span class="status-pill available num">' +
      myTasks.length +
      ' активн.</span>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:6px;">' +
      tasksPreviewHtml +
      '</div>' +
      '</div>' +
      '<button type="button" class="btn btn-sm btn-primary" style="width:100%;" data-action="navigate" data-screen="tasks">Перейти к заданиям →</button>' +
      '</div>' +
      '<div class="child-widget-card bonus-accent" data-testid="child-convert-widget">' +
      '<div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">' +
      '<h3 class="card-title" style="font-size:15px;">Конвертация бонусов ★</h3>' +
      '<span class="chore-reward num">1 ★ = ' +
      BONUS_RATE_RUB +
      ' ₽</span>' +
      '</div>' +
      '<p class="card-subtitle" style="margin-bottom:10px;">Обменяй заработанные звёзды на рубли на свой счёт или прямо в копилку</p>' +
      '<div class="converter-preview num" style="padding:10px 12px;">' +
      '<span>Доступно: ' +
      activeMember.bonuses +
      ' ★</span>' +
      '<strong>+' +
      formatRub(activeMember.bonuses * BONUS_RATE_RUB, false) +
      '</strong>' +
      '</div>' +
      '</div>' +
      '<button type="button" class="btn btn-sm btn-amber" style="width:100%;" data-action="navigate" data-screen="kids">Обменять бонусы ★ →</button>' +
      '</div>' +
      '<div class="child-widget-card piggy-accent" data-testid="child-piggy-widget">' +
      '<div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">' +
      '<h3 class="card-title" style="font-size:15px;">Моя копилка с %</h3>' +
      '<span class="status-pill done">24/7 %</span>' +
      '</div>' +
      ownPiggyHtml +
      '</div>' +
      '<button type="button" class="btn btn-sm btn-emerald" style="width:100%;" data-action="navigate" data-screen="piggy">Открыть мою копилку →</button>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Мои последние операции</h2><p class="card-subtitle">Твои награды, переводы и покупки</p></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-action="navigate" data-screen="transactions">Все мои операции →</button>' +
      '</div>' +
      renderCompactTxPreviewList(myRecentTx, 'У тебя пока нет записанных операций.') +
      '</div>' +
      '</div>'
    );
  }

  function renderDashboard() {
    const summary = computeFamilySummary();
    const activeMember = getActiveMember();
    if (activeMember.role === 'child') {
      return renderChildDashboard(activeMember);
    }
    if (activeMember.role === 'parent') {
      return renderParentDashboard(activeMember, summary);
    }
    return renderAdminDashboard(activeMember, summary);
  }

  /* ---------- Screen 1B: Account Statement (Выписка счёта, #account/<memberId>/<denom>) ---------- */

  function renderAccountStatement() {
    const activeMember = getActiveMember();
    const av = state.accountView || { memberId: activeMember.id, denom: 'urub', backScreen: 'dashboard' };
    const owner = getMember(av.memberId);
    const denom = getDenomMeta(av.denom).denom;
    const meta = getDenomMeta(denom);

    if (activeMember.role === 'child' && owner.id !== activeMember.id) {
      return renderRoleForbiddenCard(
        'Выписка чужого счёта',
        'В детском кошельке можно просматривать только свои собственные счета (' +
          activeMember.name +
          ').'
      );
    }

    const isOwn = owner.id === activeMember.id;
    const isAdmin = activeMember.role === 'admin';
    const rawBal = getMemberRawBalance(owner, denom);
    const balStr =
      meta.decimals === 0
        ? rawBal.toLocaleString('ru-RU') + ' ★'
        : (rawBal / 100).toLocaleString('ru-RU', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          }) +
          ' ' +
          meta.symbol;

    const cleanIban = deriveFamilyIban(owner.address, meta.code);
    const formattedIban = formatIbanGroups(cleanIban);
    const payBuilt = buildPaymentUrls(cleanIban, meta.code, '', '');
    const payUrl = payBuilt.ok
      ? payBuilt.webUrl
      : getCanonicalOrigin() + '/pay?v=1&to=' + encodeURIComponent(cleanIban) + '&currency=' + meta.code;

    const switcherTabsHtml = getAccountDenomList()
      .map(function (dn) {
        const dm = getDenomMeta(dn);
        return (
          '<button type="button" class="seg-btn' +
          (dn === denom ? ' active' : '') +
          '" data-action="open-account" data-member-id="' +
          escapeHtml(owner.id) +
          '" data-denom="' +
          escapeHtml(dn) +
          '">' +
          escapeHtml(dm.code + ' ' + dm.symbol) +
          '</button>'
        );
      })
      .join('');

    const accountTxs = state.transactions
      .slice()
      .sort(function (a, b) { return Date.parse(b.dateIso) - Date.parse(a.dateIso); })
      .filter(function (tx) { return txMatchesAccount(tx, owner.id, denom); });

    const txRowsHtml =
      accountTxs.length === 0
        ? '<div class="account-tx-empty" data-testid="account-tx-empty">' +
          '<div style="font-weight:700;font-size:14.5px;color:var(--text-primary);margin-bottom:4px;">По этому счёту (' +
          escapeHtml(meta.code + ' ' + meta.symbol) +
          ') пока нет операций</div>' +
          '<div style="font-size:12.5px;">Отсканируйте QR-код выше, отправьте семейный перевод по IBAN' +
          (isAdmin ? ' или выполните эмиссию (MsgMint).' : '.') +
          '</div>' +
          '</div>'
        : '<div class="tx-table-head">' +
          '<div>Операция по счёту</div>' +
          '<div>Категория (клик для смены)</div>' +
          '<div>Подпись операции (клик для правки)</div>' +
          '<div style="text-align:right;">Движение</div>' +
          '</div>' +
          accountTxs
            .map(function (tx) {
              const entry = getAccountTxEntry(tx, owner.id, denom);
              const cells = renderTxAnnotationCells(tx);
              return (
                '<div class="tx-row" data-testid="tx-row-' +
                escapeHtml(tx.id) +
                '">' +
                '<div class="tx-main">' +
                '<span class="avatar-sm" style="background:' +
                escapeHtml(owner.color) +
                '">' +
                escapeHtml(entry && entry.sign === '+' ? '+' : '−') +
                '</span>' +
                '<div style="min-width:0;">' +
                '<div class="tx-title" title="' +
                escapeHtml(tx.title) +
                '">' +
                escapeHtml(tx.title) +
                '</div>' +
                '<div class="tx-meta">' +
                '<span>' +
                escapeHtml(entry ? entry.directionHint : owner.name) +
                '</span>' +
                '<span>•</span>' +
                '<span>' +
                formatDateRu(tx.dateIso, true) +
                '</span>' +
                '<span class="mono" style="font-size:10.5px;color:#94a3b8;">Блок #' +
                tx.blockHeight +
                '</span>' +
                '</div>' +
                '</div>' +
                '</div>' +
                '<div>' +
                cells.categoryCellHtml +
                '</div>' +
                '<div>' +
                cells.commentCellHtml +
                '</div>' +
                '<div class="tx-amount num ' +
                escapeHtml(entry ? entry.amtClass : tx.type) +
                '">' +
                escapeHtml(entry ? entry.amountText : formatTxDisplayAmount(tx)) +
                '</div>' +
                '</div>'
              );
            })
            .join('');

    const backTarget = av.backScreen && av.backScreen !== 'account' ? av.backScreen : 'dashboard';

    return (
      '<div data-testid="account-statement-screen">' +
      (activeMember.role !== 'child' ? renderRoleBanner() : '') +
      '<div class="statement-nav-bar">' +
      '<button type="button" class="btn btn-outline" data-action="account-back" data-back-screen="' +
      escapeHtml(backTarget) +
      '" data-testid="account-back-btn">← Назад</button>' +
      '<div class="segmented" aria-label="Валютные счета владельца">' +
      switcherTabsHtml +
      '</div>' +
      '</div>' +
      '<div class="statement-top-grid">' +
      '<div class="statement-hero-card">' +
      '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">' +
      '<div style="display:flex;align-items:center;gap:12px;min-width:0;">' +
      '<div class="avatar-lg" style="background:' +
      escapeHtml(owner.color) +
      '">' +
      escapeHtml(owner.avatar) +
      '</div>' +
      '<div style="min-width:0;">' +
      '<div class="member-name" data-testid="account-owner-name">' +
      '<span>' +
      escapeHtml(owner.name) +
      '</span>' +
      '<span class="member-role-pill ' +
      escapeHtml(owner.role) +
      '">' +
      escapeHtml(getRoleTitle(owner.role, true)) +
      '</span>' +
      '</div>' +
      '<div class="member-sub">' +
      escapeHtml(owner.relation) +
      (isOwn ? ' • ваш личный счёт' : ' • счёт члена семьи') +
      '</div>' +
      '</div>' +
      '</div>' +
      '<span class="status-pill available" style="font-size:12px;padding:4px 11px;" data-testid="account-currency-badge">' +
      escapeHtml(meta.code + ' ' + meta.symbol + ' • ' + meta.name) +
      '</span>' +
      '</div>' +
      '<div>' +
      '<div style="font-size:12px;color:var(--text-muted);font-weight:600;margin-bottom:2px;">Доступный баланс счёта</div>' +
      '<div class="statement-balance-big num" data-testid="account-balance">' +
      escapeHtml(balStr) +
      '</div>' +
      (denom === 'ubonus'
        ? '<div class="num" style="font-size:12.5px;color:var(--amber-700);font-weight:600;margin-top:3px;">Экв. к обмену по курсу семьи: ' +
          formatRub(rawBal * BONUS_RATE_RUB, false) +
          ' (1 ★ = ' +
          BONUS_RATE_RUB +
          ' ₽)</div>'
        : '') +
      '</div>' +
      '<div class="statement-req-grid">' +
      '<div class="statement-req-box">' +
      '<div class="statement-req-label">Семейный IBAN этого счёта (' +
      escapeHtml(meta.code) +
      ')</div>' +
      '<div class="statement-req-val-row">' +
      '<span class="statement-req-code mono" data-testid="account-iban">' +
      escapeHtml(formattedIban) +
      '</span>' +
      '<button type="button" class="btn btn-sm btn-outline" style="flex-shrink:0;" data-action="copy-account-iban" data-iban="' +
      escapeHtml(formattedIban) +
      '" data-label="IBAN ' +
      escapeHtml(owner.name + ' (' + meta.code + ')') +
      '" data-testid="account-copy-iban-btn">Копировать IBAN</button>' +
      '</div>' +
      '</div>' +
      '<div class="statement-req-box">' +
      '<div class="statement-req-label">Кошелёк FirmaChain (Bech32)</div>' +
      '<div class="statement-req-val-row">' +
      '<span class="statement-req-code mono" data-testid="account-wallet-addr">' +
      escapeHtml(owner.address) +
      '</span>' +
      '<button type="button" class="btn btn-sm btn-ghost" style="flex-shrink:0;" data-action="copy-member-address" data-member-id="' +
      escapeHtml(owner.id) +
      '">Копир.</button>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="account-actions-bar" data-testid="account-actions-bar">' +
      '<button type="button" class="btn btn-primary" data-action="account-open-transfer" data-member-id="' +
      escapeHtml(owner.id) +
      '" data-denom="' +
      escapeHtml(denom) +
      '" data-testid="account-action-transfer">' +
      (isOwn ? '⇄ Перевести' : '⇄ Перевести на этот счёт') +
      '</button>' +
      (denom === 'ubonus'
        ? '<button type="button" class="btn btn-amber" data-action="account-open-convert" data-member-id="' +
          escapeHtml(owner.id) +
          '" data-testid="account-action-convert">★ Обменять бонусы ★</button>'
        : isOwn
        ? '<button type="button" class="btn btn-outline" data-action="account-open-expense" data-denom="' +
          escapeHtml(denom) +
          '" data-testid="account-action-expense">− Записать трату</button>'
        : '') +
      '<button type="button" class="btn btn-outline" data-action="account-open-qr" data-member-id="' +
      escapeHtml(owner.id) +
      '" data-denom="' +
      escapeHtml(denom) +
      '" data-testid="account-action-qr">Получить по QR</button>' +
      (isAdmin
        ? '<button type="button" class="btn btn-amber" data-action="account-open-mint" data-member-id="' +
          escapeHtml(owner.id) +
          '" data-denom="' +
          escapeHtml(denom) +
          '" data-testid="account-action-mint">+ Пополнить / Эмиссия</button>'
        : '') +
      '</div>' +
      '</div>' +
      '<div class="statement-qr-card">' +
      '<div style="font-size:12px;font-weight:700;color:var(--text-primary);">QR-код счёта (' +
      escapeHtml(meta.code + ' ' + meta.symbol) +
      ')</div>' +
      '<div class="statement-qr-frame" data-testid="account-qr-code">' +
      renderQrSvgHtml(payUrl) +
      '</div>' +
      '<div style="font-size:11.5px;color:var(--text-muted);line-height:1.35;">Офлайн ISO/IEC 18004 • сканируйте камерой для перевода на IBAN этого счёта</div>' +
      '<button type="button" class="btn btn-sm btn-outline" style="width:100%;" data-action="copy-raw-text" data-text="' +
      escapeHtml(payUrl) +
      '" data-label="платёжная ссылка счёта" data-testid="account-copy-pay-url-btn">Копировать ссылку на оплату</button>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div>' +
      '<h2 class="card-title">Выписка операций по счёту (' +
      accountTxs.length +
      ')</h2>' +
      '<p class="card-subtitle">Все зачисления (+) и списания (−) по паре (' +
      escapeHtml(shortenAddress(owner.address) + ', ' + denom) +
      ') с инлайн-подписями и категориями</p>' +
      '</div>' +
      '</div>' +
      '<div class="tx-list" data-testid="account-tx-list">' +
      txRowsHtml +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Screen 2: Transactions Feed (Лента транзакций) ---------- */

  function getEffectiveTxMemberFilter() {
    const active = getActiveMember();
    if (active.role === 'child') return active.id;
    return state.txFilters.memberId || 'all';
  }

  function getFilteredTransactions() {
    const f = state.txFilters;
    const effectiveMemberId = getEffectiveTxMemberFilter();
    const denomFilter = f.denom || 'all';
    const q = f.search.trim().toLowerCase();
    return state.transactions
      .slice()
      .sort(function (a, b) { return Date.parse(b.dateIso) - Date.parse(a.dateIso); })
      .filter(function (tx) {
        if (effectiveMemberId !== 'all' && denomFilter !== 'all') {
          if (!txMatchesAccount(tx, effectiveMemberId, denomFilter)) return false;
        } else {
          if (
            effectiveMemberId !== 'all' &&
            tx.memberId !== effectiveMemberId &&
            tx.toMemberId !== effectiveMemberId &&
            tx.fromMemberId !== effectiveMemberId
          ) {
            return false;
          }
          if (denomFilter !== 'all') {
            const txDenom = getTxDenom(tx);
            const isBonusConvert = denomFilter === 'ubonus' && tx.type === 'bonus';
            if (txDenom !== denomFilter && !isBonusConvert) return false;
          }
        }
        if (f.categoryId !== 'all' && tx.categoryId !== f.categoryId) return false;
        if (f.type !== 'all' && tx.type !== f.type) return false;
        if (q) {
          const catName = (CATEGORIES[tx.categoryId] ? CATEGORIES[tx.categoryId].name : '').toLowerCase();
          const m = getMember(tx.memberId);
          const mName = m.name.toLowerCase();
          const ibanStr = formatIbanGroups(deriveFamilyIban(m.address, getDenomMeta(getTxDenom(tx)).code)).toLowerCase();
          const hay = (
            tx.title +
            ' ' +
            (tx.comment || '') +
            ' ' +
            (tx.txHash || '') +
            ' ' +
            catName +
            ' ' +
            mName +
            ' ' +
            ibanStr
          ).toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });
  }

  function renderTransactions() {
    const active = getActiveMember();
    const isChild = active.role === 'child';
    const f = state.txFilters;
    const effectiveMemberId = getEffectiveTxMemberFilter();
    const denomFilter = f.denom || 'all';
    const filtered = getFilteredTransactions();

    const memberOptions =
      '<option value="all">Все участники семьи</option>' +
      state.members
        .map(function (m) {
          return (
            '<option value="' +
            escapeHtml(m.id) +
            '"' +
            (effectiveMemberId === m.id ? ' selected' : '') +
            '>' +
            escapeHtml(m.name + ' (' + m.relation + ')') +
            '</option>'
          );
        })
        .join('');

    const denomOptions =
      '<option value="all"' +
      (denomFilter === 'all' ? ' selected' : '') +
      '>Все счета / валюты</option>' +
      getAccountDenomList()
        .map(function (dn) {
          const dm = getDenomMeta(dn);
          return (
            '<option value="' +
            escapeHtml(dn) +
            '"' +
            (denomFilter === dn ? ' selected' : '') +
            '>' +
            escapeHtml(dm.code + ' ' + dm.symbol + ' — ' + dm.name + ' (' + dn + ')') +
            '</option>'
          );
        })
        .join('');

    const categoryOptions =
      '<option value="all">Все категории</option>' +
      Object.keys(CATEGORIES)
        .map(function (cid) {
          const c = CATEGORIES[cid];
          return (
            '<option value="' +
            escapeHtml(c.id) +
            '"' +
            (f.categoryId === c.id ? ' selected' : '') +
            '>' +
            escapeHtml(c.name) +
            '</option>'
          );
        })
        .join('');

    let selectedAccountBannerHtml = '';
    if (effectiveMemberId !== 'all' && denomFilter !== 'all') {
      const targetMember = getMember(effectiveMemberId);
      const dm = getDenomMeta(denomFilter);
      const formattedIban = formatIbanGroups(deriveFamilyIban(targetMember.address, dm.code));
      const balText = formatDenomRaw(getMemberRawBalance(targetMember, denomFilter), denomFilter, false);
      selectedAccountBannerHtml =
        '<div class="tx-account-strip">' +
        '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;">' +
        '<span class="status-pill available">' +
        escapeHtml(targetMember.name + ' • ' + dm.code + ' ' + dm.symbol) +
        '</span>' +
        '<span class="num">Баланс: <strong>' +
        escapeHtml(balText) +
        '</strong></span>' +
        '<span class="mono" style="font-size:11.5px;color:var(--text-secondary);">IBAN: <strong>' +
        escapeHtml(formattedIban) +
        '</strong></span>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-primary" data-action="open-account" data-member-id="' +
        escapeHtml(targetMember.id) +
        '" data-denom="' +
        escapeHtml(denomFilter) +
        '" data-testid="tx-open-account-btn">Открыть выписку счёта →</button>' +
        '</div>';
    }

    const rowsHtml =
      filtered.length === 0
        ? '<div style="padding:32px;text-align:center;color:var(--text-muted);">По выбранным фильтрам операций не найдено. Сбросьте фильтры, чтобы увидеть ' +
          (isChild ? 'все свои операции.' : 'всю ленту семьи.') +
          '</div>'
        : filtered
            .map(function (tx) {
              const m = getMember(tx.memberId);
              const cells = renderTxAnnotationCells(tx);
              const entryForSelected =
                effectiveMemberId !== 'all' && denomFilter !== 'all'
                  ? getAccountTxEntry(tx, effectiveMemberId, denomFilter)
                  : null;
              const amtClass = entryForSelected ? entryForSelected.amtClass : tx.type;
              const amtText = entryForSelected
                ? entryForSelected.amountText
                : formatTxDisplayAmount(tx);

              return (
                '<div class="tx-row" data-testid="tx-row-' +
                escapeHtml(tx.id) +
                '">' +
                '<div class="tx-main">' +
                '<span class="avatar-sm" style="background:' +
                escapeHtml(m.color) +
                '">' +
                escapeHtml(m.avatar) +
                '</span>' +
                '<div style="min-width:0;">' +
                '<div class="tx-title" title="' +
                escapeHtml(tx.title) +
                '">' +
                escapeHtml(tx.title) +
                '</div>' +
                '<div class="tx-meta">' +
                '<span>' +
                escapeHtml(m.name) +
                (tx.toMemberId ? ' → ' + escapeHtml(getMember(tx.toMemberId).name) : '') +
                '</span>' +
                '<span>•</span>' +
                '<span>' +
                formatDateRu(tx.dateIso, true) +
                '</span>' +
                '<span class="mono" style="font-size:10.5px;color:#94a3b8;">Блок #' +
                tx.blockHeight +
                '</span>' +
                '</div>' +
                '</div>' +
                '</div>' +
                '<div>' +
                cells.categoryCellHtml +
                '</div>' +
                '<div>' +
                cells.commentCellHtml +
                '</div>' +
                '<div class="tx-amount num ' +
                escapeHtml(amtClass) +
                '">' +
                escapeHtml(amtText) +
                '</div>' +
                '</div>'
              );
            })
            .join('');

    return (
      (isChild ? '' : renderRoleBanner()) +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div>' +
      '<h2 class="card-title">' +
      (isChild ? 'Мои операции' : 'Операции и семейная бухгалтерия') +
      ' (' +
      filtered.length +
      ')</h2>' +
      '<p class="card-subtitle">Суммы зафиксированы в реестре FirmaChain, а категории и подписи редактируются в локальной БД SQLite WAL</p>' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button type="button" class="btn btn-outline" data-action="open-qr-scan">Скан QR</button>' +
      '<button type="button" class="btn btn-outline" data-action="open-modal" data-modal="transfer">⇄ Перевод</button>' +
      '<button type="button" class="btn btn-primary" data-action="open-modal" data-modal="expense" data-testid="btn-add-expense">+ Зафиксировать трату</button>' +
      '</div>' +
      '</div>' +
      '<div class="filters-bar">' +
      '<select class="filter-control" data-testid="tx-member-filter" data-change="tx-filter-member"' +
      (isChild ? ' hidden' : '') +
      '>' +
      memberOptions +
      '</select>' +
      (isChild
        ? '<span class="status-pill done" style="padding:6px 11px;font-size:12px;">Участник: ' +
          escapeHtml(active.name) +
          '</span>'
        : '') +
      '<select class="filter-control" data-testid="tx-denom-filter" data-change="tx-filter-denom">' +
      denomOptions +
      '</select>' +
      '<select class="filter-control" id="tx-kind-filter" data-testid="tx-kind-filter" data-change="tx-filter-type">' +
      '<option value="all"' +
      (f.type === 'all' ? ' selected' : '') +
      '>Все типы операций</option>' +
      '<option value="expense"' +
      (f.type === 'expense' ? ' selected' : '') +
      '>Только траты (расходы)</option>' +
      '<option value="transfer"' +
      (f.type === 'transfer' ? ' selected' : '') +
      '>Внутренние переводы</option>' +
      '<option value="mint"' +
      (f.type === 'mint' ? ' selected' : '') +
      '>Эмиссия Центробанка</option>' +
      '<option value="task_reward"' +
      (f.type === 'task_reward' ? ' selected' : '') +
      '>Награды за задания</option>' +
      '<option value="bonus"' +
      (f.type === 'bonus' ? ' selected' : '') +
      '>Конвертация бонусов</option>' +
      '<option value="savings"' +
      (f.type === 'savings' ? ' selected' : '') +
      '>Отчисления в копилки</option>' +
      '<option value="income"' +
      (f.type === 'income' ? ' selected' : '') +
      '>Поступления и доходы</option>' +
      '</select>' +
      '<select class="filter-control" data-testid="filter-category" data-change="tx-filter-category">' +
      categoryOptions +
      '</select>' +
      '<input type="search" id="tx-search-input" class="filter-control filter-search" data-testid="tx-search-input" data-input="tx-filter-search" value="' +
      escapeHtml(f.search) +
      '" placeholder="Поиск по описанию, подписи, IBAN или участнику..." />' +
      '<button type="button" class="btn btn-sm btn-outline" data-action="reset-tx-filters" data-testid="tx-reset-filters-btn">Сбросить</button>' +
      '</div>' +
      selectedAccountBannerHtml +
      '<div class="tx-table-head">' +
      '<div>Операция и участник</div>' +
      '<div>Категория (клик для смены)</div>' +
      '<div>Подпись / комментарий (клик для правки)</div>' +
      '<div style="text-align:right;">Сумма</div>' +
      '</div>' +
      '<div class="tx-list">' +
      rowsHtml +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Screen 3: Spending Reports (Отчёты и статистика трат) ---------- */

  function getPeriodMeta(period) {
    if (period === 'week') {
      return { days: 7, label: 'Неделя (последние 7 дней)', shortLabel: '7 дней' };
    }
    if (period === 'year') {
      return { days: 365, label: 'Год (янв – дек 2026)', shortLabel: '365 дней' };
    }
    return { days: 30, label: 'Месяц (последние 30 дней)', shortLabel: '30 дней' };
  }

  function renderDonutSvg(items, total) {
    if (total <= 0 || items.length === 0) {
      return (
        '<svg viewBox="0 0 180 180" width="180" height="180">' +
        '<circle cx="90" cy="90" r="64" fill="none" stroke="#e2e8f0" stroke-width="24" />' +
        '<text x="90" y="94" text-anchor="middle" font-size="13" fill="#64748b">Нет трат</text>' +
        '</svg>'
      );
    }
    const r = 64;
    const c = 2 * Math.PI * r;
    let offset = 0;
    const circles = items
      .map(function (it) {
        const frac = it.amount / total;
        const dash = frac * c;
        const el =
          '<circle cx="90" cy="90" r="' +
          r +
          '" fill="none" stroke="' +
          escapeHtml(it.color) +
          '" stroke-width="24" stroke-dasharray="' +
          dash.toFixed(2) +
          ' ' +
          c.toFixed(2) +
          '" stroke-dashoffset="' +
          (-offset).toFixed(2) +
          '" transform="rotate(-90 90 90)" />';
        offset += dash;
        return el;
      })
      .join('');

    return (
      '<svg viewBox="0 0 180 180" width="188" height="188" role="img" aria-label="Структура расходов по категориям">' +
      '<circle cx="90" cy="90" r="64" fill="none" stroke="#f1f5f9" stroke-width="24" />' +
      circles +
      '<text x="90" y="83" text-anchor="middle" font-size="11" fill="#64748b" font-weight="600">Итого трат</text>' +
      '<text x="90" y="102" text-anchor="middle" font-size="14" fill="#0f172a" font-weight="800">' +
      escapeHtml(formatRub(total, false)) +
      '</text>' +
      '</svg>'
    );
  }

  function buildDynamicsBuckets(expenses, period) {
    const nowMs = getEffectiveNowMs();
    if (period === 'week') {
      const labels = ['Д-6', 'Д-5', 'Д-4', 'Д-3', 'Д-2', 'Вчера', 'Сегодня'];
      const sums = [0, 0, 0, 0, 0, 0, 0];
      expenses.forEach(function (tx) {
        const diffDays = Math.floor((nowMs - Date.parse(tx.dateIso)) / DAY_MS);
        const idx = 6 - Math.min(6, Math.max(0, diffDays));
        sums[idx] += tx.amount;
      });
      return labels.map(function (l, i) { return { label: l, value: sums[i] }; });
    }
    if (period === 'month') {
      const labels = ['Нед 1', 'Нед 2', 'Нед 3', 'Нед 4'];
      const sums = [0, 0, 0, 0];
      expenses.forEach(function (tx) {
        const diffDays = Math.floor((nowMs - Date.parse(tx.dateIso)) / DAY_MS);
        const bucket = 3 - Math.min(3, Math.floor(Math.max(0, diffDays) / 7.6));
        sums[bucket] += tx.amount;
      });
      return labels.map(function (l, i) { return { label: l, value: sums[i] }; });
    }
    const qLabels = ['Янв–Фев', 'Мар–Апр', 'Май–Июн', 'Июл–Авг', 'Сен–Окт', 'Ноя–Дек'];
    const qSums = [0, 0, 0, 0, 0, 0];
    expenses.forEach(function (tx) {
      const m = new Date(tx.dateIso).getUTCMonth();
      const idx = Math.min(5, Math.floor(m / 2));
      qSums[idx] += tx.amount;
    });
    return qLabels.map(function (l, i) { return { label: l, value: qSums[i] }; });
  }

  function renderReports() {
    const activeMember = getActiveMember();
    if (activeMember.role === 'child') {
      return renderRoleBanner() + renderRoleForbiddenCard('Отчёты и траты');
    }
    const pMeta = getPeriodMeta(state.reportPeriod);
    const nowMs = getEffectiveNowMs();
    const cutoffMs = nowMs - pMeta.days * DAY_MS;

    // Внешние траты семьи в рублях (внутренние переводы transfer и копилки savings автоматически исключены)
    const allPeriodExpenses = state.transactions.filter(function (tx) {
      const ts = Date.parse(tx.dateIso);
      return tx.type === 'expense' && getTxDenom(tx) === 'urub' && ts >= cutoffMs && ts <= nowMs + DAY_MS;
    });

    const familyTotalPeriod = allPeriodExpenses.reduce(function (acc, tx) {
      return acc + tx.amount;
    }, 0);

    let sliceLabel = '';
    if (state.reportSlice === 'own') {
      sliceLabel = 'Свои траты (' + activeMember.name + ')';
    } else if (state.reportRelativeTarget === 'all_relatives') {
      sliceLabel = 'Траты родных (без ' + activeMember.name + ')';
    } else if (state.reportRelativeTarget === 'whole_family') {
      sliceLabel = 'Вся семья (' + state.members.length + ' участн.)';
    } else {
      const tmLabel = getMember(state.reportRelativeTarget);
      sliceLabel = 'Траты: ' + tmLabel.name + ' (' + tmLabel.relation + ')';
    }

    const sliceExpenses = allPeriodExpenses.filter(function (tx) {
      if (state.reportSlice === 'own') {
        return tx.memberId === activeMember.id;
      }
      const target = state.reportRelativeTarget;
      if (target === 'all_relatives') {
        return tx.memberId !== activeMember.id;
      }
      if (target === 'whole_family') {
        return true;
      }
      return tx.memberId === getMember(target).id;
    });

    const sliceTotal = sliceExpenses.reduce(function (acc, tx) { return acc + tx.amount; }, 0);
    const avgPerDay = roundCents(sliceTotal / pMeta.days);
    const shareOfFamily =
      familyTotalPeriod > 0 ? Math.round((sliceTotal / familyTotalPeriod) * 1000) / 10 : 0;

    const byCatMap = {};
    sliceExpenses.forEach(function (tx) {
      if (!byCatMap[tx.categoryId]) {
        const c = CATEGORIES[tx.categoryId] || CATEGORIES.groceries;
        byCatMap[tx.categoryId] = {
          id: tx.categoryId,
          name: c.name,
          color: c.color,
          amount: 0,
          count: 0
        };
      }
      byCatMap[tx.categoryId].amount += tx.amount;
      byCatMap[tx.categoryId].count += 1;
    });

    const categoryStats = Object.keys(byCatMap)
      .map(function (k) { return byCatMap[k]; })
      .sort(function (a, b) { return b.amount - a.amount; });

    const topCategory = categoryStats.length > 0 ? categoryStats[0] : null;

    const memberStats = state.members.map(function (m) {
      const sum = allPeriodExpenses
        .filter(function (tx) { return tx.memberId === m.id; })
        .reduce(function (acc, tx) { return acc + tx.amount; }, 0);
      const pct = familyTotalPeriod > 0 ? Math.round((sum / familyTotalPeriod) * 1000) / 10 : 0;
      return { member: m, amount: sum, pct: pct };
    });

    const dynamics = buildDynamicsBuckets(sliceExpenses, state.reportPeriod);
    const maxBucket = Math.max.apply(
      null,
      dynamics.map(function (b) { return b.value; }).concat([1])
    );

    const relativesFilterChipsHtml =
      state.reportSlice === 'relatives'
        ? '<div class="chip-row" style="margin-bottom:16px;" data-testid="relatives-subfilter">' +
          '<span style="font-size:12.5px;color:var(--text-muted);font-weight:600;">Член семьи:</span>' +
          '<button type="button" class="filter-chip' +
          (state.reportRelativeTarget === 'all_relatives' ? ' active' : '') +
          '" data-action="set-relative-target" data-target="all_relatives">Все родные (без меня)</button>' +
          '<button type="button" class="filter-chip' +
          (state.reportRelativeTarget === 'whole_family' ? ' active' : '') +
          '" data-action="set-relative-target" data-target="whole_family">Вся семья вместе</button>' +
          state.members
            .map(function (m) {
              return (
                '<button type="button" class="filter-chip' +
                (state.reportRelativeTarget === m.id ? ' active' : '') +
                '" data-action="set-relative-target" data-target="' +
                escapeHtml(m.id) +
                '">' +
                escapeHtml(m.name + ' (' + getRoleTitle(m.role, true) + ')') +
                '</button>'
              );
            })
            .join('') +
          '</div>'
        : '';

    const catBarsHtml =
      categoryStats.length === 0
        ? '<div style="color:var(--text-muted);font-size:13px;">За выбранный период у этого участника ещё не было расходных операций.</div>'
        : categoryStats
            .map(function (cs) {
              const pct = sliceTotal > 0 ? Math.round((cs.amount / sliceTotal) * 1000) / 10 : 0;
              return (
                '<div class="cat-bar-item" style="cursor:pointer;" title="Открыть операции этой категории" data-action="jump-category" data-category-id="' +
                escapeHtml(cs.id) +
                '">' +
                '<div class="cat-bar-head num">' +
                '<span style="display:inline-flex;align-items:center;gap:7px;">' +
                '<span class="cat-dot" style="background:' +
                escapeHtml(cs.color) +
                '"></span>' +
                escapeHtml(cs.name) +
                ' <span style="font-weight:400;color:var(--text-muted);font-size:12px;">(' +
                cs.count +
                ' оп.)</span></span>' +
                '<span>' +
                formatRub(cs.amount, false) +
                ' <span style="color:var(--text-muted);font-weight:500;">(' +
                pct +
                '%)</span></span>' +
                '</div>' +
                '<div class="cat-bar-track">' +
                '<div class="cat-bar-fill" style="width:' +
                Math.max(3, pct) +
                '%;background:' +
                escapeHtml(cs.color) +
                '"></div>' +
                '</div>' +
                '</div>'
              );
            })
            .join('');

    const memberCompareHtml = memberStats
      .map(function (ms) {
        const isCurrent = ms.member.id === activeMember.id;
        return (
          '<div class="cat-bar-item" style="margin-bottom:11px;cursor:pointer;" data-action="select-member-report" data-member-id="' +
          escapeHtml(ms.member.id) +
          '">' +
          '<div class="cat-bar-head num">' +
          '<span style="display:inline-flex;align-items:center;gap:8px;">' +
          '<span class="avatar-sm" style="width:22px;height:22px;font-size:10px;background:' +
          escapeHtml(ms.member.color) +
          '">' +
          escapeHtml(ms.member.avatar) +
          '</span>' +
          escapeHtml(ms.member.name) +
          (isCurrent ? ' <span style="font-size:11px;color:var(--brand-600);">(Вы)</span>' : '') +
          '</span>' +
          '<span>' +
          formatRub(ms.amount, false) +
          ' <span style="color:var(--text-muted);font-weight:500;">(' +
          ms.pct +
          '%)</span></span>' +
          '</div>' +
          '<div class="cat-bar-track">' +
          '<div class="cat-bar-fill" style="width:' +
          Math.max(2, ms.pct) +
          '%;background:' +
          escapeHtml(ms.member.color) +
          '"></div>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    const vbarsColsHtml = dynamics
      .map(function (b) {
        const hPct = Math.round((b.value / maxBucket) * 100);
        return (
          '<div class="vbar-col">' +
          '<div class="vbar-val num">' +
          (b.value > 0 ? Math.round(b.value / 100) / 10 + 'к' : '0') +
          '</div>' +
          '<div class="vbar-pill" style="height:' +
          Math.max(4, hPct) +
          '%" title="' +
          escapeHtml(b.label + ': ' + formatRub(b.value, false)) +
          '"></div>' +
          '</div>'
        );
      })
      .join('');

    const vbarsLabelsHtml = dynamics
      .map(function (b) { return '<div>' + escapeHtml(b.label) + '</div>'; })
      .join('');

    return (
      renderRoleBanner() +
      '<div class="card" style="margin-bottom:16px;">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;">' +
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
      '<span style="font-size:12.5px;font-weight:700;color:var(--text-secondary);">Период:</span>' +
      '<div class="segmented" data-testid="period-switcher">' +
      '<button type="button" class="seg-btn' +
      (state.reportPeriod === 'week' ? ' active' : '') +
      '" data-action="set-report-period" data-period="week">Неделя</button>' +
      '<button type="button" class="seg-btn' +
      (state.reportPeriod === 'month' ? ' active' : '') +
      '" data-action="set-report-period" data-period="month">Месяц</button>' +
      '<button type="button" class="seg-btn' +
      (state.reportPeriod === 'year' ? ' active' : '') +
      '" data-action="set-report-period" data-period="year">Год</button>' +
      '</div>' +
      '<span style="font-size:12px;color:var(--text-muted);">' +
      escapeHtml(pMeta.label) +
      '</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
      '<span style="font-size:12.5px;font-weight:700;color:var(--text-secondary);">Срез учёта:</span>' +
      '<div class="segmented" data-testid="slice-switcher">' +
      '<button type="button" class="seg-btn' +
      (state.reportSlice === 'own' ? ' active' : '') +
      '" data-action="set-report-slice" data-slice="own">Свои траты (' +
      escapeHtml(activeMember.name) +
      ')</button>' +
      '<button type="button" class="seg-btn' +
      (state.reportSlice === 'relatives' ? ' active' : '') +
      '" data-action="set-report-slice" data-slice="relatives">Траты родных (по членам семьи)</button>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      relativesFilterChipsHtml +
      '<div class="kpi-grid num">' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">' +
      escapeHtml(sliceLabel) +
      '</div>' +
      '<div class="kpi-value" data-testid="report-slice-total">' +
      formatRub(sliceTotal, false) +
      '</div>' +
      '<div class="kpi-note">' +
      sliceExpenses.length +
      ' расходных операций за ' +
      escapeHtml(pMeta.shortLabel) +
      '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Доля в общих тратах семьи</div>' +
      '<div class="kpi-value">' +
      shareOfFamily +
      '%</div>' +
      '<div class="kpi-note">Внешние траты семьи: ' +
      formatRub(familyTotalPeriod, false) +
      '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Средний расход в день</div>' +
      '<div class="kpi-value">' +
      formatRub(avgPerDay, false) +
      '</div>' +
      '<div class="kpi-note">В расчёте на ' +
      pMeta.days +
      ' календ. дн.</div>' +
      '</div>' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Главная категория</div>' +
      '<div class="kpi-value" style="font-size:17px;">' +
      escapeHtml(topCategory ? topCategory.name : '—') +
      '</div>' +
      '<div class="kpi-note">' +
      (topCategory ? formatRub(topCategory.amount, false) : 'Нет операций') +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="two-col-grid">' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Категории расходов: ' +
      escapeHtml(sliceLabel) +
      '</h2><p class="card-subtitle">Внутренние переводы внутри семьи и операции копилок исключены из расхода</p></div>' +
      '</div>' +
      '<div class="donut-layout">' +
      '<div style="display:flex;justify-content:center;">' +
      renderDonutSvg(categoryStats, sliceTotal) +
      '</div>' +
      '<div class="cat-bars">' +
      catBarsHtml +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:16px;">' +
      '<div class="card">' +
      '<div class="card-header" style="margin-bottom:10px;">' +
      '<div><h2 class="card-title">Сравнение по членам семьи</h2><p class="card-subtitle">Все внешние расходы семьи за ' +
      escapeHtml(pMeta.shortLabel) +
      ' (' +
      formatRub(familyTotalPeriod, false) +
      ')</p></div>' +
      '</div>' +
      memberCompareHtml +
      '</div>' +
      '<div class="card">' +
      '<div class="card-header" style="margin-bottom:4px;">' +
      '<div><h2 class="card-title">Динамика трат по интервалам</h2><p class="card-subtitle">В тысячах рублей (' +
      escapeHtml(sliceLabel) +
      ')</p></div>' +
      '</div>' +
      '<div class="vbar-chart">' +
      vbarsColsHtml +
      '</div>' +
      '<div class="vbar-labels">' +
      vbarsLabelsHtml +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Screen 4A: Tasks Tab (Вкладка «Задания», #tasks) ---------- */

  function getTaskStatusMeta(task) {
    if (task.status === 'submitted') {
      return { pillClass: 'pending', cardState: 'state-submitted', label: 'На проверке' };
    }
    if (task.status === 'in_progress' && task.rejectReason) {
      return { pillClass: 'returned', cardState: 'state-returned', label: 'На доработке' };
    }
    if (task.status === 'in_progress') {
      return { pillClass: 'in-progress', cardState: 'state-in_progress', label: 'В работе' };
    }
    if (task.status === 'approved') {
      return { pillClass: 'done', cardState: 'state-approved', label: 'Выполнено ✓' };
    }
    if (task.status === 'cancelled') {
      return { pillClass: 'cancelled', cardState: 'state-cancelled', label: 'Отменено' };
    }
    return {
      pillClass: 'available',
      cardState: 'state-open',
      label: task.assigneeId ? 'Назначено' : 'Доступно всем'
    };
  }

  function renderTasksScreen() {
    const active = getActiveMember();
    const isAdult = isAdultMode();
    const children = state.members.filter(function (m) { return m.role === 'child'; });

    const submittedTasks = state.tasks.filter(function (t) { return t.status === 'submitted'; });
    const allActiveTasks = state.tasks.filter(function (t) {
      return t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted';
    });
    const availablePoolTasks = state.tasks.filter(function (t) {
      return t.status === 'open' && !t.assigneeId;
    });
    const doneOrCancelledTasks = state.tasks.filter(function (t) {
      return t.status === 'approved' || t.status === 'cancelled';
    });
    const childMineTasks = state.tasks.filter(function (t) {
      return (
        t.assigneeId === active.id &&
        (t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted')
      );
    });
    const childDoneTasks = state.tasks.filter(function (t) {
      return (
        t.assigneeId === active.id &&
        (t.status === 'approved' || (t.completedCount > 0 && t.recurrence !== 'one_time'))
      );
    });

    const activeFilter = isAdult ? state.tasksParentFilter : state.tasksChildModeFilter;

    let visibleTasks = state.tasks.filter(function (t) {
      if (isAdult) {
        if (state.tasksSelectedChildFilter === 'any' && t.assigneeId !== null) return false;
        if (
          state.tasksSelectedChildFilter !== 'all' &&
          state.tasksSelectedChildFilter !== 'any' &&
          t.assigneeId !== state.tasksSelectedChildFilter
        ) {
          return false;
        }
        if (activeFilter === 'review') return t.status === 'submitted';
        if (activeFilter === 'available') return t.status === 'open' && !t.assigneeId;
        if (activeFilter === 'done') return t.status === 'approved' || t.status === 'cancelled';
        return t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted';
      }

      if (activeFilter === 'available') return t.status === 'open' && !t.assigneeId;
      if (activeFilter === 'done') {
        return (
          t.assigneeId === active.id &&
          (t.status === 'approved' || (t.completedCount > 0 && t.recurrence !== 'one_time'))
        );
      }
      return (
        t.assigneeId === active.id &&
        (t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted')
      );
    });

    // Order priority: submitted (for adults) / returned (for kids) first, then in_progress, open, archived
    const orderWeight = function (t) {
      if (isAdult) {
        if (t.status === 'submitted') return 1;
        if (t.status === 'in_progress' && t.rejectReason) return 2;
        if (t.status === 'in_progress') return 3;
        if (t.status === 'open') return 4;
        return 5;
      }
      if (t.status === 'in_progress' && t.rejectReason) return 1;
      if (t.status === 'in_progress' || (t.status === 'open' && t.assigneeId === active.id)) return 2;
      if (t.status === 'open') return 3;
      if (t.status === 'submitted') return 4;
      return 5;
    };
    visibleTasks = visibleTasks.slice().sort(function (a, b) {
      return orderWeight(a) - orderWeight(b);
    });

    let heroHtml = '';
    if (isAdult) {
      heroHtml =
        '<div class="tasks-hero parent-view">' +
        '<div class="tasks-hero-top">' +
        '<div style="min-width:0;">' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">' +
        '<span class="member-role-pill ' +
        escapeHtml(active.role) +
        '">Режим родителя • ' +
        escapeHtml(active.name) +
        '</span>' +
        (submittedTasks.length > 0
          ? '<span class="status-pill pending">Ждут проверки: ' + submittedTasks.length + '</span>'
          : '<span class="status-pill done">Все сданные задания проверены</span>') +
        '<span class="task-meta-pill">Активных: ' +
        allActiveTasks.length +
        '</span>' +
        '</div>' +
        '<h2 class="card-title" style="font-size:18px;">Управление детскими заданиями и наградами</h2>' +
        '<p class="card-subtitle">Ставьте разовые и повторяемые поручения с выплатой в бонусах ★ (из пула контракта) или валютах RUB / USD / EUR (со счёта родителя при приёмке)</p>' +
        '</div>' +
        '<button type="button" class="btn btn-primary" style="padding:10px 16px;flex-shrink:0;" data-action="open-modal" data-modal="create-task" data-testid="btn-open-create-task">+ Создать задание</button>' +
        '</div>' +
        '<div class="tasks-wallets-strip num">' +
        '<div class="tasks-wallet-pill bonus">' +
        '<div class="tasks-wallet-label">Бонусный пул контракта (★)</div>' +
        '<div class="tasks-wallet-val">' +
        state.treasuryReserves.bonusEmissionPool.toLocaleString('ru-RU') +
        ' ★</div>' +
        '</div>' +
        '<div class="tasks-wallet-pill">' +
        '<div class="tasks-wallet-label">Ваш счёт RUB (' +
        escapeHtml(active.name) +
        ')</div>' +
        '<div class="tasks-wallet-val">' +
        formatDenomRaw(getMemberRawBalance(active, 'urub'), 'urub', false) +
        '</div>' +
        '</div>' +
        '<div class="tasks-wallet-pill">' +
        '<div class="tasks-wallet-label">Ваш счёт USD ($)</div>' +
        '<div class="tasks-wallet-val">' +
        formatDenomRaw(getMemberRawBalance(active, 'uusd'), 'uusd', false) +
        '</div>' +
        '</div>' +
        '<div class="tasks-wallet-pill">' +
        '<div class="tasks-wallet-label">Ваш счёт EUR (€)</div>' +
        '<div class="tasks-wallet-val">' +
        formatDenomRaw(getMemberRawBalance(active, 'ueur'), 'ueur', false) +
        '</div>' +
        '</div>' +
        '</div>' +
        '</div>';
    } else {
      heroHtml =
        '<div class="tasks-hero child-view">' +
        '<div class="tasks-hero-top">' +
        '<div style="display:flex;align-items:center;gap:12px;min-width:0;">' +
        '<div class="avatar-lg" style="width:48px;height:48px;font-size:16px;background:' +
        escapeHtml(active.color) +
        '">' +
        escapeHtml(active.avatar) +
        '</div>' +
        '<div style="min-width:0;">' +
        '<h2 class="card-title" style="font-size:18px;">Мои задания и награды — ' +
        escapeHtml(active.name) +
        '</h2>' +
        '<p class="card-subtitle">Бери свободные задания, отмечай выполнение с коротким комментарием и получай бонусы ★ или валюту на свой кошелёк</p>' +
        '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-amber" data-action="navigate" data-screen="kids">★ Обменять бонусы в ₽ →</button>' +
        '</div>' +
        '<div class="tasks-wallets-strip num">' +
        '<div class="tasks-wallet-pill bonus">' +
        '<div class="tasks-wallet-label">Мои бонусы (★)</div>' +
        '<div class="tasks-wallet-val">' +
        formatDenomRaw(getMemberRawBalance(active, 'ubonus'), 'ubonus', false) +
        '</div>' +
        '</div>' +
        '<div class="tasks-wallet-pill">' +
        '<div class="tasks-wallet-label">Кошелёк RUB (₽)</div>' +
        '<div class="tasks-wallet-val">' +
        formatDenomRaw(getMemberRawBalance(active, 'urub'), 'urub', false) +
        '</div>' +
        '</div>' +
        '<div class="tasks-wallet-pill">' +
        '<div class="tasks-wallet-label">Кошелёк USD ($)</div>' +
        '<div class="tasks-wallet-val">' +
        formatDenomRaw(getMemberRawBalance(active, 'uusd'), 'uusd', false) +
        '</div>' +
        '</div>' +
        '<div class="tasks-wallet-pill">' +
        '<div class="tasks-wallet-label">Кошелёк EUR (€)</div>' +
        '<div class="tasks-wallet-val">' +
        formatDenomRaw(getMemberRawBalance(active, 'ueur'), 'ueur', false) +
        '</div>' +
        '</div>' +
        '</div>' +
        '</div>';
    }

    const filterTabsHtml = isAdult
      ? '<div class="segmented" role="tablist" data-testid="tasks-filter-tabs">' +
        '<button type="button" class="seg-btn' +
        (activeFilter === 'review' ? ' active' : '') +
        (submittedTasks.length > 0 ? ' review-highlight' : '') +
        '" data-action="set-tasks-filter" data-filter="review" data-testid="tasks-filter-review">' +
        'На проверке<span class="seg-btn-count num">' +
        submittedTasks.length +
        '</span></button>' +
        '<button type="button" class="seg-btn' +
        (activeFilter === 'all' ? ' active' : '') +
        '" data-action="set-tasks-filter" data-filter="all" data-testid="tasks-filter-all">' +
        'Все активные<span class="seg-btn-count num">' +
        allActiveTasks.length +
        '</span></button>' +
        '<button type="button" class="seg-btn' +
        (activeFilter === 'available' ? ' active' : '') +
        '" data-action="set-tasks-filter" data-filter="available" data-testid="tasks-filter-available">' +
        'Доступные<span class="seg-btn-count num">' +
        availablePoolTasks.length +
        '</span></button>' +
        '<button type="button" class="seg-btn' +
        (activeFilter === 'done' ? ' active' : '') +
        '" data-action="set-tasks-filter" data-filter="done" data-testid="tasks-filter-done">' +
        'Выполненные / Архив<span class="seg-btn-count num">' +
        doneOrCancelledTasks.length +
        '</span></button>' +
        '</div>'
      : '<div class="segmented" role="tablist" data-testid="tasks-filter-tabs">' +
        '<button type="button" class="seg-btn' +
        (activeFilter === 'mine' ? ' active' : '') +
        '" data-action="set-tasks-filter" data-filter="mine" data-testid="tasks-filter-mine">' +
        'Мои задания<span class="seg-btn-count num">' +
        childMineTasks.length +
        '</span></button>' +
        '<button type="button" class="seg-btn' +
        (activeFilter === 'available' ? ' active' : '') +
        '" data-action="set-tasks-filter" data-filter="available" data-testid="tasks-filter-available">' +
        'Доступные всем<span class="seg-btn-count num">' +
        availablePoolTasks.length +
        '</span></button>' +
        '<button type="button" class="seg-btn' +
        (activeFilter === 'done' ? ' active' : '') +
        '" data-action="set-tasks-filter" data-filter="done" data-testid="tasks-filter-done">' +
        'Выполненные<span class="seg-btn-count num">' +
        childDoneTasks.length +
        '</span></button>' +
        '</div>';

    const childFilterSelectHtml = isAdult
      ? '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
        '<label for="tasks-child-filter-el" style="font-size:12.5px;font-weight:600;color:var(--text-secondary);">Ребёнок:</label>' +
        '<select id="tasks-child-filter-el" class="filter-control" data-change="tasks-child-filter" data-testid="tasks-child-filter">' +
        '<option value="all"' +
        (state.tasksSelectedChildFilter === 'all' ? ' selected' : '') +
        '>Все дети и общие</option>' +
        '<option value="any"' +
        (state.tasksSelectedChildFilter === 'any' ? ' selected' : '') +
        '>Любому ребёнку (свободные)</option>' +
        children
          .map(function (c) {
            return (
              '<option value="' +
              escapeHtml(c.id) +
              '"' +
              (state.tasksSelectedChildFilter === c.id ? ' selected' : '') +
              '>' +
              escapeHtml(c.name + ' (' + c.relation + ')') +
              '</option>'
            );
          })
          .join('') +
        '</select>' +
        '</div>'
      : '';

    const errorBannerHtml = state.tasksError
      ? '<div class="tasks-error-banner" data-testid="tasks-error-banner">' +
        '<div><strong>Не удалось начислить награду:</strong> ' +
        escapeHtml(state.tasksError.message) +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-outline" data-action="dismiss-tasks-error">Понятно</button>' +
        '</div>'
      : '';

    const cardsHtml =
      visibleTasks.length === 0
        ? '<div class="card" style="text-align:center;padding:32px 20px;color:var(--text-muted);">' +
          '<div style="font-weight:700;font-size:15px;color:var(--text-secondary);margin-bottom:4px;">В этом срезе пока нет заданий</div>' +
          '<div style="font-size:13px;">Переключите вкладку фильтра' +
          (isAdult ? ' или нажмите «+ Создать задание», чтобы добавить новое поручение.' : ', чтобы посмотреть открытые задания для всей семьи.') +
          '</div>' +
          '</div>'
        : visibleTasks
            .map(function (t) {
              const stMeta = getTaskStatusMeta(t);
              const recMeta = RECURRENCE_META[t.recurrence] || RECURRENCE_META.one_time;
              const isBonus = t.rewardDenom === 'ubonus';
              const rewardText = formatDenomRaw(t.rewardAmountRaw, t.rewardDenom, true);
              const overdue = isTaskOverdue(t);
              const assignee = t.assigneeId ? getMember(t.assigneeId) : null;
              const creator = t.createdById ? getMember(t.createdById) : null;

              const assigneeHtml = assignee
                ? '<span class="task-meta-pill" data-testid="task-assignee-' +
                  escapeHtml(t.id) +
                  '">' +
                  '<span class="avatar-sm" style="width:18px;height:18px;font-size:9px;background:' +
                  escapeHtml(assignee.color) +
                  '">' +
                  escapeHtml(assignee.avatar) +
                  '</span>' +
                  escapeHtml(assignee.name) +
                  '</span>'
                : '<span class="task-meta-pill any-child" data-testid="task-assignee-' +
                  escapeHtml(t.id) +
                  '">Любому ребёнку</span>';

              const recurrenceText =
                recMeta.label +
                (t.completedCount > 0 && t.recurrence !== 'one_time'
                  ? ' • цикл ×' + t.completedCount
                  : '');

              const dueText = t.dueIso ? 'Срок: до ' + formatDateRu(t.dueIso, false) : 'Без срока';

              const overdueHtml = overdue
                ? '<span class="task-meta-pill overdue" data-testid="task-overdue-badge-' +
                  escapeHtml(t.id) +
                  '">Просрочено</span>'
                : '';

              const submissionCalloutHtml =
                t.submissionNote && (t.status === 'submitted' || t.status === 'approved')
                  ? '<div class="task-note-callout submission">' +
                    '<div style="font-weight:700;margin-bottom:2px;">Комментарий ребёнка' +
                    (assignee ? ' (' + escapeHtml(assignee.name) + ')' : '') +
                    ' при сдаче:</div>' +
                    '<div data-testid="task-submission-note-' +
                    escapeHtml(t.id) +
                    '">«' +
                    escapeHtml(t.submissionNote) +
                    '»</div>' +
                    (isAdult && t.status === 'submitted'
                      ? '<div class="num" style="margin-top:6px;font-size:11.5px;color:#92400e;">' +
                        (isBonus
                          ? 'Источник выплаты: бонусный пул контракта family-core (доступно ' +
                            state.treasuryReserves.bonusEmissionPool +
                            ' ★)'
                          : 'Источник выплаты: ваш валютный счёт ' +
                            (REWARD_DENOMS[t.rewardDenom] ? REWARD_DENOMS[t.rewardDenom].code : 'RUB') +
                            ' (' +
                            escapeHtml(active.name) +
                            ', доступно ' +
                            formatDenomRaw(getMemberRawBalance(active, t.rewardDenom), t.rewardDenom, false) +
                            ')') +
                        '</div>'
                      : '') +
                    '</div>'
                  : '';

              const rejectCalloutHtml =
                t.rejectReason && t.status === 'in_progress'
                  ? '<div class="task-note-callout rejected">' +
                    '<div style="font-weight:700;margin-bottom:2px;">Возвращено на доработку родителем:</div>' +
                    '<div data-testid="task-reject-reason-' +
                    escapeHtml(t.id) +
                    '">' +
                    escapeHtml(t.rejectReason) +
                    '</div>' +
                    '</div>'
                  : '';

              let actionsHtml = '';
              if (isAdult) {
                if (t.status === 'submitted') {
                  actionsHtml =
                    '<button type="button" class="btn btn-emerald" data-action="approve-task" data-task-id="' +
                    escapeHtml(t.id) +
                    '" data-testid="task-approve-btn-' +
                    escapeHtml(t.id) +
                    '">✓ Принять и начислить (' +
                    escapeHtml(rewardText) +
                    ')</button>' +
                    '<button type="button" class="btn btn-rose-outline" data-action="open-reject-task" data-task-id="' +
                    escapeHtml(t.id) +
                    '" data-testid="task-open-reject-btn-' +
                    escapeHtml(t.id) +
                    '">↩ Вернуть на доработку</button>' +
                    '<button type="button" class="btn btn-sm btn-outline" data-action="cancel-task" data-task-id="' +
                    escapeHtml(t.id) +
                    '" data-testid="task-cancel-btn-' +
                    escapeHtml(t.id) +
                    '">Отменить</button>';
                } else if (t.status === 'open' || t.status === 'in_progress') {
                  actionsHtml =
                    '<button type="button" class="btn btn-sm btn-outline" data-action="cancel-task" data-task-id="' +
                    escapeHtml(t.id) +
                    '" data-testid="task-cancel-btn-' +
                    escapeHtml(t.id) +
                    '">' +
                    (t.recurrence !== 'one_time' ? 'Завершить серию / Отменить' : 'Отменить задание') +
                    '</button>';
                }
              } else {
                if (t.status === 'open' && !t.assigneeId) {
                  actionsHtml =
                    '<button type="button" class="btn btn-primary" data-action="claim-task" data-task-id="' +
                    escapeHtml(t.id) +
                    '" data-testid="task-claim-btn-' +
                    escapeHtml(t.id) +
                    '">Взять задание себе</button>';
                } else if (
                  t.assigneeId === active.id &&
                  (t.status === 'in_progress' || t.status === 'open')
                ) {
                  actionsHtml =
                    '<button type="button" class="btn btn-emerald" data-action="open-submit-task" data-task-id="' +
                    escapeHtml(t.id) +
                    '" data-testid="task-open-submit-btn-' +
                    escapeHtml(t.id) +
                    '">✓ Выполнено</button>';
                } else if (t.status === 'submitted' && t.assigneeId === active.id) {
                  actionsHtml =
                    '<span style="font-size:12px;font-weight:600;color:var(--amber-700);">Ожидает подтверждения родителей</span>';
                }
              }

              const footerLeftMeta =
                (creator ? 'Создал(а): ' + escapeHtml(creator.name) : '') +
                (t.lastApprovedLabel
                  ? (creator ? ' • ' : '') + 'Последняя приёмка: ' + escapeHtml(t.lastApprovedLabel)
                  : '');

              return (
                '<article class="task-card ' +
                stMeta.cardState +
                '" data-testid="task-card-' +
                escapeHtml(t.id) +
                '">' +
                '<div class="task-card-header">' +
                '<div class="task-card-main">' +
                '<h3 class="task-card-title">' +
                escapeHtml(t.title) +
                '</h3>' +
                '<div class="task-badges-row">' +
                '<span class="status-pill ' +
                stMeta.pillClass +
                '" data-testid="task-status-' +
                escapeHtml(t.id) +
                '">' +
                escapeHtml(stMeta.label) +
                '</span>' +
                assigneeHtml +
                '<span class="task-meta-pill recurrence num" data-testid="task-recurrence-' +
                escapeHtml(t.id) +
                '">' +
                escapeHtml(recurrenceText) +
                '</span>' +
                '<span class="task-meta-pill num" data-testid="task-due-' +
                escapeHtml(t.id) +
                '">' +
                escapeHtml(dueText) +
                '</span>' +
                overdueHtml +
                '</div>' +
                '</div>' +
                '<div class="task-reward-box' +
                (isBonus ? ' bonus' : '') +
                '">' +
                '<div class="task-reward-amount num" data-testid="task-reward-' +
                escapeHtml(t.id) +
                '">' +
                escapeHtml(rewardText) +
                '</div>' +
                '<div class="task-reward-source">' +
                (isBonus
                  ? 'Бонусы ★ • из пула'
                  : (REWARD_DENOMS[t.rewardDenom] ? REWARD_DENOMS[t.rewardDenom].code : 'RUB') +
                    ' • со счёта родителя') +
                '</div>' +
                '</div>' +
                '</div>' +
                (t.description
                  ? '<p class="task-desc">' + escapeHtml(t.description) + '</p>'
                  : '') +
                rejectCalloutHtml +
                submissionCalloutHtml +
                '<div class="task-card-footer">' +
                '<div style="font-size:11.5px;color:var(--text-muted);">' +
                footerLeftMeta +
                '</div>' +
                '<div class="task-actions-group">' +
                actionsHtml +
                '</div>' +
                '</div>' +
                '</article>'
              );
            })
            .join('');

    return (
      renderRoleBanner() +
      '<section data-testid="tasks-screen">' +
      heroHtml +
      errorBannerHtml +
      '<div class="tasks-toolbar">' +
      filterTabsHtml +
      childFilterSelectHtml +
      '</div>' +
      '<div class="tasks-list">' +
      cardsHtml +
      '</div>' +
      '</section>'
    );
  }

  /* ---------- Screen 4B: Kids Cabinet (Детский кабинет) ---------- */

  function renderKidsCabinet() {
    const activeMember = getActiveMember();
    const isAdult = isAdultMode();
    const children = state.members.filter(function (m) { return m.role === 'child'; });
    const child = !isAdult
      ? activeMember
      : children.find(function (c) { return c.id === state.kidsSelectedChildId; }) ||
        children[0] ||
        activeMember;
    const piggyInfo = getMemberPiggySummary(child.id);

    const maxConvert = child.bonuses;
    const clampedAmount = Math.max(0, Math.min(maxConvert, Number(state.convertBonusAmount) || 0));
    const rubPreview = clampedAmount * BONUS_RATE_RUB;

    const childTasks = state.tasks.filter(function (t) {
      return (
        t.assigneeId === child.id ||
        (!t.assigneeId && t.status === 'open')
      );
    });

    const choresSummaryHtml =
      childTasks.length === 0
        ? '<div style="font-size:13px;color:var(--text-muted);padding:12px 0;">Активных заданий сейчас нет. Откройте вкладку «Задания», чтобы поставить новое поручение.</div>'
        : childTasks
            .slice(0, 5)
            .map(function (t) {
              const stMeta = getTaskStatusMeta(t);
              const rewardText = formatDenomRaw(t.rewardAmountRaw, t.rewardDenom, true);
              const quickActionHtml =
                t.status === 'submitted' && isAdult
                  ? '<button type="button" class="btn btn-sm btn-emerald" data-testid="approve-chore-' +
                    escapeHtml(t.id) +
                    '" data-action="approve-task" data-task-id="' +
                    escapeHtml(t.id) +
                    '">Принять (' +
                    escapeHtml(rewardText) +
                    ')</button>'
                  : '';

              return (
                '<div class="chore-item' +
                (t.status === 'approved' ? ' completed' : '') +
                '">' +
                '<div style="min-width:0;">' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:3px;">' +
                '<span style="font-weight:600;font-size:13.5px;">' +
                escapeHtml(t.title) +
                '</span>' +
                '<span class="status-pill ' +
                stMeta.pillClass +
                '">' +
                escapeHtml(stMeta.label) +
                '</span>' +
                '</div>' +
                '<div style="font-size:12px;color:var(--text-muted);">' +
                escapeHtml(
                  t.rejectReason
                    ? 'Доработка: ' + t.rejectReason
                    : t.submissionNote
                    ? 'Отчёт: ' + t.submissionNote
                    : (RECURRENCE_META[t.recurrence] || RECURRENCE_META.one_time).label
                ) +
                '</div>' +
                '</div>' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' +
                '<span class="chore-reward num">' +
                escapeHtml(rewardText) +
                '</span>' +
                quickActionHtml +
                '</div>' +
                '</div>'
              );
            })
            .join('');

    const childLogHtml = state.bonusLog
      .filter(function (l) { return l.childId === child.id; })
      .slice(0, 5)
      .map(function (l) {
        const pos = l.delta > 0;
        return (
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--bg-muted);font-size:12.5px;">' +
          '<div>' +
          '<div style="font-weight:500;color:var(--text-primary);">' +
          escapeHtml(l.text) +
          '</div>' +
          '<div style="font-size:11px;color:var(--text-muted);">' +
          escapeHtml(l.dateLabel) +
          '</div>' +
          '</div>' +
          '<strong class="num" style="color:' +
          (pos ? 'var(--emerald-600)' : 'var(--amber-700)') +
          ';flex-shrink:0;">' +
          (pos ? '+' : '') +
          l.delta +
          ' ★</strong>' +
          '</div>'
        );
      })
      .join('');

    return (
      (isAdult ? renderRoleBanner() : '') +
      (isAdult
        ? '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;">' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
          '<span style="font-size:13px;font-weight:700;color:var(--text-secondary);">Детский кабинет:</span>' +
          '<div class="segmented" data-testid="kids-child-switcher">' +
          children
            .map(function (c) {
              return (
                '<button type="button" class="seg-btn' +
                (c.id === child.id ? ' active' : '') +
                '" data-action="select-kid" data-child-id="' +
                escapeHtml(c.id) +
                '">' +
                escapeHtml(c.name + ' (' + c.bonuses + ' ★)') +
                '</button>'
              );
            })
            .join('') +
          '</div>' +
          '</div>'
        : '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;">' +
          '<div style="font-size:13.5px;font-weight:700;color:var(--emerald-700);">Твои заработанные бонусы ★ и обмен в рубли (' +
          escapeHtml(child.name) +
          ')</div>') +
      (isAdult
        ? '<button type="button" class="btn btn-amber" data-action="open-modal" data-modal="bonus">★ Начислить бонус напрямую</button>'
        : '') +
      '</div>' +
      '<div class="kids-hero num">' +
      '<div style="display:flex;align-items:center;gap:14px;">' +
      '<div class="avatar-lg" style="width:52px;height:52px;font-size:17px;background:' +
      escapeHtml(child.color) +
      '">' +
      escapeHtml(child.avatar) +
      '</div>' +
      '<div>' +
      '<div style="font-size:12.5px;color:#92400e;font-weight:600;">Баланс бонусов: ' +
      escapeHtml(child.name) +
      '</div>' +
      '<div class="bonus-big" data-testid="kid-bonus-balance">' +
      child.bonuses +
      ' ★ <span style="font-size:16px;font-weight:600;color:#b45309;">(= ' +
      formatRub(child.bonuses * BONUS_RATE_RUB, false) +
      ')</span></div>' +
      '</div>' +
      '</div>' +
      '<div style="display:flex;gap:22px;flex-wrap:wrap;">' +
      '<div><div style="font-size:11.5px;color:#92400e;">Карманный счёт</div><div style="font-size:19px;font-weight:800;color:#78350f;" data-testid="kid-rub-balance">' +
      formatRub(child.balance, false) +
      '</div></div>' +
      '<div><div style="font-size:11.5px;color:#92400e;">Валюта USD / EUR</div><div style="font-size:17px;font-weight:800;color:#78350f;">' +
      formatDenomRaw(getMemberRawBalance(child, 'uusd'), 'uusd', false) +
      ' • ' +
      formatDenomRaw(getMemberRawBalance(child, 'ueur'), 'ueur', false) +
      '</div></div>' +
      '<div><div style="font-size:11.5px;color:#92400e;">В копилке с %</div><div style="font-size:19px;font-weight:800;color:#065f46;">' +
      formatRub(piggyInfo.total, true) +
      '</div></div>' +
      '<div><div style="font-size:11.5px;color:#92400e;">Семейный курс</div><div style="font-size:19px;font-weight:800;color:#78350f;">1 ★ = ' +
      BONUS_RATE_RUB +
      ' ₽</div></div>' +
      '</div>' +
      '</div>' +
      '<div class="two-col-grid">' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Сводка заданий (' +
      escapeHtml(child.name) +
      ')</h2><p class="card-subtitle">Полное управление заданиями, валютами наград и проверкой — во вкладке «Задания»</p></div>' +
      '<button type="button" class="btn btn-sm btn-primary" data-action="open-tasks-for-child" data-child-id="' +
      escapeHtml(child.id) +
      '">Все задания →</button>' +
      '</div>' +
      '<div class="chore-list">' +
      choresSummaryHtml +
      '</div>' +
      '<div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button type="button" class="btn btn-outline" style="flex:1;" data-action="open-tasks-for-child" data-child-id="' +
      escapeHtml(child.id) +
      '">Перейти во вкладку «Задания»</button>' +
      (isAdult
        ? '<button type="button" class="btn btn-primary" data-action="open-modal" data-modal="create-task">+ Создать задание</button>'
        : '') +
      '</div>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:16px;">' +
      '<div class="card">' +
      '<div class="card-header" style="margin-bottom:10px;">' +
      '<div><h2 class="card-title">Конвертация бонусов в деньги</h2><p class="card-subtitle">Обменяйте накопленные ★ на реальные рубли на счёт или в копилку</p></div>' +
      '</div>' +
      '<form class="converter-box" data-submit="convert-bonuses">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:600;">' +
      '<span>Количество бонусов к обмену:</span>' +
      '<span class="num" style="color:var(--amber-700);">Доступно: ' +
      child.bonuses +
      ' ★</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:10px;">' +
      '<input type="range" min="0" max="' +
      Math.max(10, child.bonuses) +
      '" step="10" value="' +
      clampedAmount +
      '" style="flex:1;" data-input="bonus-slider" ' +
      (child.bonuses === 0 ? 'disabled' : '') +
      ' />' +
      '<input type="number" class="filter-control num" style="width:92px;font-weight:700;" min="1" max="' +
      child.bonuses +
      '" value="' +
      clampedAmount +
      '" data-testid="convert-bonus-input" data-input="bonus-number" ' +
      (child.bonuses === 0 ? 'disabled' : '') +
      ' />' +
      '</div>' +
      '<div class="chip-row">' +
      '<button type="button" class="filter-chip" data-action="preset-bonus" data-val="50">50 ★</button>' +
      '<button type="button" class="filter-chip" data-action="preset-bonus" data-val="100">100 ★</button>' +
      '<button type="button" class="filter-chip" data-action="preset-bonus" data-val="' +
      child.bonuses +
      '">Все (' +
      child.bonuses +
      ' ★)</button>' +
      '</div>' +
      '<div style="display:flex;gap:12px;flex-wrap:wrap;font-size:12.5px;font-weight:600;color:var(--text-secondary);">' +
      '<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">' +
      '<input type="radio" name="dest" value="wallet"' +
      (state.convertDestination === 'wallet' ? ' checked' : '') +
      ' data-change="convert-dest" /> На карманный счёт (₽)</label>' +
      '<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">' +
      '<input type="radio" name="dest" value="piggy"' +
      (state.convertDestination === 'piggy' ? ' checked' : '') +
      ' data-change="convert-dest" /> Сразу в копилку под %</label>' +
      '</div>' +
      '<div class="converter-preview num">' +
      '<span>Будет зачислено:</span>' +
      '<span style="font-size:18px;font-weight:800;" data-testid="convert-rub-preview">+' +
      formatRub(rubPreview, false) +
      '</span>' +
      '</div>' +
      '<button type="submit" class="btn btn-emerald" data-testid="convert-submit-btn" ' +
      (clampedAmount <= 0 || child.bonuses <= 0 ? 'disabled' : '') +
      '>Конвертировать ' +
      clampedAmount +
      ' ★ → ' +
      formatRub(rubPreview, false) +
      '</button>' +
      '</form>' +
      '</div>' +
      '<div class="card">' +
      '<h3 class="card-title" style="margin-bottom:8px;">История бонусов (' +
      escapeHtml(child.name) +
      ')</h3>' +
      childLogHtml +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Screen 5: Piggy Bank with Calendar Interest (Копилка с процентами) ---------- */

  function renderPiggyBank() {
    const activeMember = getActiveMember();
    const isChild = activeMember.role === 'child';
    const visiblePiggies = isChild
      ? state.piggyBanks.filter(function (p) { return p.ownerId === activeMember.id; })
      : state.piggyBanks;
    const pool = visiblePiggies.length > 0 ? visiblePiggies : state.piggyBanks;
    const selected =
      pool.find(function (p) { return p.id === state.selectedPiggyId; }) || pool[0];
    const owner = getMember(selected.ownerId);
    const m = computePiggyMetrics(selected);
    const effNowIso = new Date(getEffectiveNowMs()).toISOString();

    const selectorHtml = pool
      .map(function (p) {
        const po = getMember(p.ownerId);
        const pm = computePiggyMetrics(p);
        const isSel = p.id === selected.id;
        return (
          '<button type="button" class="piggy-tab-card' +
          (isSel ? ' active' : '') +
          '" data-action="select-piggy" data-piggy-id="' +
          escapeHtml(p.id) +
          '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">' +
          '<span style="font-size:11.5px;font-weight:700;color:var(--emerald-700);">' +
          escapeHtml(p.badge) +
          '</span>' +
          '<span class="status-pill done">' +
          p.annualRatePct +
          '% годовых</span>' +
          '</div>' +
          '<div style="font-size:15px;font-weight:700;color:var(--text-primary);">' +
          escapeHtml(p.title) +
          '</div>' +
          '<div class="num" style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;">' +
          '<strong>' +
          formatRub(pm.totalWithInterest, true) +
          '</strong> из ' +
          formatRub(p.target, false) +
          ' (' +
          pm.progressPct +
          '%)' +
          '</div>' +
          '<div class="progress-track-lg" style="height:6px;margin:7px 0 0;">' +
          '<div class="progress-fill-lg" style="width:' +
          pm.progressPct +
          '%"></div>' +
          '</div>' +
          '<div style="font-size:11px;color:var(--text-muted);margin-top:5px;">Владелец: ' +
          escapeHtml(po.name) +
          ' • +' +
          formatRub(pm.pendingInterest, true) +
          ' накопл. %</div>' +
          '</button>'
        );
      })
      .join('');

    return (
      renderRoleBanner() +
      '<div class="piggy-selector-grid">' +
      selectorHtml +
      '</div>' +
      '<div class="two-col-grid">' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div>' +
      '<span class="status-pill done" style="margin-bottom:6px;">Ставка ' +
      selected.annualRatePct +
      '% годовых • Календарное начисление</span>' +
      '<h2 class="card-title" style="font-size:19px;">Копилка «' +
      escapeHtml(selected.title) +
      '» (' +
      escapeHtml(owner.name) +
      ')</h2>' +
      '<p class="card-subtitle">Ориентир достижения цели: ' +
      escapeHtml(selected.targetDateHint) +
      '</p>' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button type="button" class="btn btn-emerald" data-action="open-modal" data-modal="piggy">+ Пополнить копилку</button>' +
      '<button type="button" class="btn btn-outline" data-testid="capitalize-btn" data-action="capitalize-interest" ' +
      (m.pendingInterest <= 0 ? 'disabled' : '') +
      '>Зачислить % во вклад</button>' +
      '</div>' +
      '</div>' +
      '<div style="background:var(--bg-subtle);border:1px solid var(--border-subtle);border-radius:14px;padding:16px 18px;margin-bottom:16px;">' +
      '<div class="num" style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;">' +
      '<div>' +
      '<div style="font-size:12px;color:var(--text-muted);">Итого в копилке с накопленными процентами</div>' +
      '<div style="font-size:30px;font-weight:800;color:var(--text-primary);" data-testid="piggy-total-with-interest">' +
      formatRub(m.totalWithInterest, true) +
      '</div>' +
      '</div>' +
      '<div style="text-align:right;">' +
      '<div style="font-size:12px;color:var(--text-muted);">Цель накопления</div>' +
      '<div style="font-size:18px;font-weight:700;color:var(--text-secondary);">' +
      formatRub(selected.target, false) +
      ' (' +
      m.progressPct +
      '%)</div>' +
      '</div>' +
      '</div>' +
      '<div class="progress-track-lg">' +
      '<div class="progress-fill-lg" style="width:' +
      m.progressPct +
      '%"></div>' +
      '</div>' +
      '<div class="num" style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--text-secondary);">' +
      '<span>Тело вклада: <strong>' +
      formatRub(selected.principal, true) +
      '</strong></span>' +
      '<span>Осталось до цели: <strong>' +
      formatRub(m.remainingToTarget, true) +
      '</strong></span>' +
      '</div>' +
      '</div>' +
      '<div class="kpi-grid-3 num">' +
      '<div class="kpi-card" style="background:#f0fdf4;border-color:#bbf7d0;">' +
      '<div class="kpi-label" style="color:#166534;">Начислено % за период</div>' +
      '<div class="kpi-value" style="color:#15803d;font-size:20px;" data-testid="piggy-pending-interest">+' +
      formatRub(m.pendingInterest, true) +
      '</div>' +
      '<div class="kpi-note" style="color:#166534;">за ' +
      m.elapsedDays.toFixed(1) +
      ' календ. суток</div>' +
      '</div>' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Доходность в день</div>' +
      '<div class="kpi-value" style="font-size:20px;">+' +
      formatRub(m.dailyAccrual, true) +
      '</div>' +
      '<div class="kpi-note">при ставке ' +
      selected.annualRatePct +
      '% годовых</div>' +
      '</div>' +
      '<div class="kpi-card">' +
      '<div class="kpi-label">Ранее выплачено %</div>' +
      '<div class="kpi-value" style="font-size:20px;">+' +
      formatRub(selected.capitalizedTotal, true) +
      '</div>' +
      '<div class="kpi-note">капитализировано в тело</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<h2 class="card-title" style="margin-bottom:8px;">Почему простой сервера не сжигает проценты</h2>' +
      '<div class="explain-callout">' +
      '<strong>Честный календарный расчёт (Actual/365 Fixed):</strong> домашний узел Raspberry Pi 4B работает с настройкой <code>create_empty_blocks = false</code> и может быть выключен из розетки на день или неделю. Проценты в «Семейном банке» считаются <strong>по разнице реальных календарных дат</strong> в <code>Uint256</code> с переносом остатка <code>remainder_num</code>:' +
      '<div class="formula-box">' +
      'Начисление = ' +
      formatRub(selected.principal, false) +
      ' × (' +
      selected.annualRatePct +
      '% / 100) × (' +
      m.elapsedDays.toFixed(1) +
      ' сут. / 365) = +' +
      formatRub(m.pendingInterest, true) +
      '</div>' +
      '<div class="num" style="font-size:12px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">' +
      '<span>Последний расчёт T₁: <strong>' +
      formatDateRu(selected.lastAccrualIso, false) +
      '</strong></span>' +
      '<span>Текущая метка T₂: <strong>' +
      formatDateRu(effNowIso, false) +
      '</strong></span>' +
      '</div>' +
      '</div>' +
      '<div style="margin-top:14px;">' +
      '<div style="font-size:13px;font-weight:700;margin-bottom:8px;">Интерактивный симулятор календарного времени и выключения RPi 4B:</div>' +
      '<div class="chip-row">' +
      '<button type="button" class="btn btn-sm btn-outline" data-testid="sim-work-7d" data-action="simulate-time" data-days="7" data-downtime="0">+7 дней штатной работы</button>' +
      '<button type="button" class="btn btn-sm btn-amber" data-testid="sim-downtime-14d" data-action="simulate-time" data-days="14" data-downtime="14">⚡ Выключить RPi на 14 дней (0 блоков)</button>' +
      '<button type="button" class="btn btn-sm btn-outline" data-action="simulate-time" data-days="30" data-downtime="0">+30 дней</button>' +
      (state.simulatedDays > 0
        ? '<button type="button" class="btn btn-sm btn-ghost" data-action="reset-simulation">Сбросить время</button>'
        : '') +
      '</div>' +
      '<div class="compare-grid num">' +
      '<div class="compare-box good">' +
      '<div style="font-size:11.5px;font-weight:700;color:#166534;">✓ Календарная модель Family Bank</div>' +
      '<div style="font-size:19px;font-weight:800;color:#15803d;margin:4px 0;">+' +
      formatRub(m.pendingInterest, true) +
      '</div>' +
      '<div style="font-size:11.5px;color:#166534;">Учтены все ' +
      m.elapsedDays.toFixed(0) +
      ' календ. дн. (потерь при простое: 0,00 ₽)</div>' +
      '</div>' +
      '<div class="compare-box bad">' +
      '<div style="font-size:11.5px;font-weight:700;color:#9f1239;">✕ Если бы считали по блокам</div>' +
      '<div style="font-size:19px;font-weight:800;color:#be123c;margin:4px 0;">+' +
      formatRub(m.naiveBlockInterest, true) +
      '</div>' +
      '<div style="font-size:11.5px;color:#9f1239;">' +
      (state.simulatedDowntimeDays > 0
        ? 'Сгорело бы ' +
          formatRub(m.savedFromDowntimeLoss, true) +
          ' за ' +
          state.simulatedDowntimeDays +
          ' дн. выключенного сервера'
        : 'Нажмите «Выключить RPi на 14 дней» для сравнения') +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Modals ---------- */

  /* ---------- QR Modals, Camera Lifecycle & Offline Photo Decoding ---------- */

  let activeQrStream = null;
  let activeQrScanTimer = null;

  function stopQrCameraStream() {
    if (activeQrScanTimer) {
      clearInterval(activeQrScanTimer);
      activeQrScanTimer = null;
    }
    if (activeQrStream) {
      try {
        activeQrStream.getTracks().forEach(function (track) {
          track.stop();
        });
      } catch (_) {}
      activeQrStream = null;
    }
    const vid = document.querySelector('[data-testid="qr-scan-video"]');
    if (vid && vid.srcObject) {
      try { vid.srcObject = null; } catch (_) {}
    }
    if (state && state.qrScan) {
      state.qrScan.cameraActive = false;
    }
  }

  function isBrowserCameraSupported() {
    if (state.qrScan.simulateLanHttp) return false;
    if (typeof window !== 'undefined' && window.isSecureContext === false) return false;
    return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  }

  function computeQrReceiveModel() {
    const active = state.qrReceive.targetMemberId
      ? getMember(state.qrReceive.targetMemberId)
      : getActiveMember();
    const cur = CURRENCIES[state.qrReceive.currency] || CURRENCIES.RUB;
    const iban = deriveFamilyIban(active.address, cur.code);
    const recipientVal = state.qrReceive.recipientMode === 'address' ? active.address : iban;
    const built = buildPaymentUrls(recipientVal, cur.code, state.qrReceive.amount, state.qrReceive.memo);
    return {
      active: active,
      cur: cur,
      iban: iban,
      formattedIban: formatIbanGroups(iban),
      recipientVal: recipientVal,
      built: built
    };
  }

  function renderQrReceiveStageInner(model) {
    if (!model.built.ok) {
      return (
        '<div class="qr-error-box" style="margin:0;width:100%;text-align:left;" data-testid="qr-receive-validation-error">' +
        '<strong>Проверьте параметры QR-счёта:</strong><br/>' +
        escapeHtml(model.built.error) +
        '</div>'
      );
    }
    const amtLabel = model.built.amountCheck.empty
      ? 'Открытый счёт • ' + model.cur.code + ' (' + model.cur.symbol + ')'
      : formatCurrencyAmount(model.built.amountCheck.amountNum, model.cur.code, model.cur.decimals > 0);
    const subLabel = model.built.amountCheck.empty
      ? 'Сумму введёт отправитель при подтверждении'
      : model.built.memo
      ? '«' + model.built.memo + '»'
      : 'Фиксированная сумма к получению';

    return (
      '<div class="qr-code-frame" data-testid="qr-receive-code">' +
      renderQrSvgHtml(model.built.webUrl) +
      '</div>' +
      '<div class="qr-stage-amount num">' + escapeHtml(amtLabel) + '</div>' +
      '<div class="qr-stage-meta">' +
      escapeHtml(model.active.name) + ' (' + escapeHtml(getRoleTitle(model.active.role, true)) + ') • ' +
      escapeHtml(subLabel) +
      '</div>' +
      '<div style="margin-top:6px;display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--emerald-700);background:var(--emerald-50);border:1px solid var(--emerald-100);padding:2px 9px;border-radius:999px;font-weight:600;">' +
      '✓ Офлайн ISO/IEC 18004 • открывается камерой телефона в браузере' +
      '</div>' +
      '<output class="qr-url-box mono" data-testid="qr-receive-url">' +
      escapeHtml(model.built.webUrl) +
      '</output>' +
      '<div class="qr-actions-grid">' +
      '<button type="button" class="btn btn-sm btn-primary" data-action="qr-copy-web-url" data-testid="qr-receive-copy-url">Копировать ссылку</button>' +
      '<button type="button" class="btn btn-sm btn-outline" data-action="qr-copy-custom-uri" data-testid="qr-receive-copy-uri">URI familybank://</button>' +
      '<button type="button" class="btn btn-sm btn-emerald btn-full" data-action="qr-download-png" data-testid="qr-receive-download-png">↓ Скачать PNG QR-кода</button>' +
      '</div>'
    );
  }

  function openQrReceiveModal() {
    stopQrCameraStream();
    const backdrop = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    body.className = 'modal-card modal-wide';

    const model = computeQrReceiveModel();
    const curKeys = ['RUB', 'USD', 'EUR', 'BONUS'];
    const curOptionsHtml = curKeys
      .map(function (code) {
        const c = CURRENCIES[code];
        const bal = getMemberCurrencyBalance(model.active, code);
        return (
          '<option value="' +
          escapeHtml(code) +
          '"' +
          (code === model.cur.code ? ' selected' : '') +
          '>' +
          escapeHtml(c.code + ' (' + c.symbol + ') — ' + c.name + ' (' + formatCurrencyAmount(bal, code) + ')') +
          '</option>'
        );
      })
      .join('');

    const presets = model.cur.decimals === 0 ? ['25', '50', '100', ''] : ['250', '750', '1500', ''];
    const presetsHtml = presets
      .map(function (val) {
        const isOpen = val === '';
        const activeChip = String(state.qrReceive.amount || '').trim() === val;
        return (
          '<button type="button" class="filter-chip' +
          (activeChip ? ' active' : '') +
          '" data-action="qr-preset-amount" data-val="' +
          escapeHtml(val) +
          '">' +
          (isOpen ? 'Любая сумма' : '+' + val + ' ' + model.cur.symbol) +
          '</button>'
        );
      })
      .join('');

    const memoLen = String(state.qrReceive.memo || '').length;

    body.innerHTML =
      '<div data-testid="qr-receive-modal">' +
      '<div class="qr-modal-head">' +
      '<div>' +
      '<span class="member-role-pill ' + escapeHtml(model.active.role) + '" style="margin-bottom:4px;display:inline-block;">Платёжный QR-запрос • LAN офлайн</span>' +
      '<h3 class="card-title" style="font-size:18px;">Получить перевод по QR-коду</h3>' +
      '<p class="card-subtitle">Покажите QR-код на экране или отправьте ссылку — штатная камера смартфона откроет форму подтверждения в браузере</p>' +
      '</div>' +
      '<button type="button" class="qr-close-x" data-action="close-modal" aria-label="Закрыть">✕</button>' +
      '</div>' +
      '<div class="qr-receive-grid">' +
      '<div>' +
      '<div class="qr-account-strip">' +
      '<div style="display:flex;align-items:center;gap:9px;min-width:0;">' +
      '<span class="avatar-sm" style="background:' + escapeHtml(model.active.color) + '">' + escapeHtml(model.active.avatar) + '</span>' +
      '<div style="min-width:0;">' +
      '<div style="font-weight:700;font-size:13px;">Получатель: ' + escapeHtml(model.active.name) + '</div>' +
      '<div style="font-size:11.5px;color:var(--text-muted);">' + escapeHtml(getRoleTitle(model.active.role, false)) + '</div>' +
      '</div>' +
      '</div>' +
      '<div class="segmented" style="padding:2px;">' +
      '<button type="button" class="seg-btn' + (state.qrReceive.recipientMode === 'iban' ? ' active' : '') + '" style="padding:4px 9px;font-size:11.5px;" data-action="qr-set-recipient-mode" data-mode="iban">Семейный IBAN</button>' +
      '<button type="button" class="seg-btn' + (state.qrReceive.recipientMode === 'address' ? ' active' : '') + '" style="padding:4px 9px;font-size:11.5px;" data-action="qr-set-recipient-mode" data-mode="address">firma1...</button>' +
      '</div>' +
      '</div>' +
      '<div class="qr-iban-line mono" id="qr-receive-requisite-line">' +
      (state.qrReceive.recipientMode === 'iban'
        ? 'Счёт IBAN (' + escapeHtml(model.cur.code) + '): <strong>' + escapeHtml(model.formattedIban) + '</strong>'
        : 'Кошелёк FirmaChain: <strong>' + escapeHtml(model.active.address) + '</strong>') +
      '</div>' +
      '<div class="form-field">' +
      '<label for="qr-receive-currency">Валюта получения</label>' +
      '<select id="qr-receive-currency" class="form-input" data-testid="qr-receive-currency" data-change="qr-receive-currency">' +
      curOptionsHtml +
      '</select>' +
      '</div>' +
      '<div class="form-field">' +
      '<label for="qr-receive-amount">Сумма перевода <span style="font-weight:400;color:var(--text-muted);">(необязательно — пусто = сумму введёт отправитель)</span></label>' +
      '<input id="qr-receive-amount" type="text" inputmode="decimal" class="form-input num" data-testid="qr-receive-amount" data-input="qr-receive-amount" value="' +
      escapeHtml(state.qrReceive.amount) +
      '" placeholder="' +
      (model.cur.decimals === 0 ? 'Целое число ★ или оставьте пустым' : 'Например: 750 или 1250.50 (пусто — открытый счёт)') +
      '" />' +
      '<div class="chip-row" style="margin-top:5px;" id="qr-receive-presets">' +
      presetsHtml +
      '</div>' +
      '</div>' +
      '<div class="form-field" style="margin-bottom:10px;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
      '<label for="qr-receive-memo" style="margin:0;">Подпись / назначение платежа</label>' +
      '<span class="num" id="qr-receive-memo-count" style="font-size:11px;color:var(--text-muted);">' + memoLen + ' / 140</span>' +
      '</div>' +
      '<input id="qr-receive-memo" type="text" maxlength="140" class="form-input" data-testid="qr-receive-memo" data-input="qr-receive-memo" value="' +
      escapeHtml(state.qrReceive.memo) +
      '" placeholder="Например: Скинуться на подарок маме" />' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:6px;border-top:1px dashed var(--border-subtle);">' +
      '<button type="button" class="btn btn-sm btn-outline" data-action="qr-test-open-confirm" data-testid="qr-receive-preview-confirm">Проверить экран оплаты по этой ссылке →</button>' +
      '</div>' +
      '</div>' +
      '<div class="qr-stage-card" id="qr-receive-stage">' +
      renderQrReceiveStageInner(model) +
      '</div>' +
      '</div>' +
      '</div>';

    backdrop.hidden = false;
  }

  function refreshQrReceiveStageInPlace() {
    const stage = document.getElementById('qr-receive-stage');
    if (!stage) return;
    const model = computeQrReceiveModel();
    stage.innerHTML = renderQrReceiveStageInner(model);
    const reqLine = document.getElementById('qr-receive-requisite-line');
    if (reqLine) {
      reqLine.innerHTML =
        state.qrReceive.recipientMode === 'iban'
          ? 'Счёт IBAN (' + escapeHtml(model.cur.code) + '): <strong>' + escapeHtml(model.formattedIban) + '</strong>'
          : 'Кошелёк FirmaChain: <strong>' + escapeHtml(model.active.address) + '</strong>';
    }
    const cnt = document.getElementById('qr-receive-memo-count');
    if (cnt) {
      cnt.textContent = String(state.qrReceive.memo || '').length + ' / 140';
    }
    const curAmtTrim = String(state.qrReceive.amount || '').trim();
    document.querySelectorAll('#qr-receive-presets [data-action="qr-preset-amount"]').forEach(function (btn) {
      btn.classList.toggle('active', (btn.getAttribute('data-val') || '') === curAmtTrim);
    });
  }

  function buildQrPngDataUrl(model) {
    if (!model || !model.built || !model.built.ok) return null;
    const qr = encodeQrMatrix(model.built.webUrl);
    const quiet = 5;
    const scale = Math.max(6, Math.min(10, Math.floor(380 / (qr.size + quiet * 2))));
    const qrBoxPx = (qr.size + quiet * 2) * scale;
    const padX = 28;
    const topH = 44;
    const botH = 58;
    const canvas = document.createElement('canvas');
    canvas.width = qrBoxPx + padX * 2;
    canvas.height = qrBoxPx + topH + botH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Семейный банк • ' + model.active.name, canvas.width / 2, 27);

    // Pure white quiet zone + crisp dark QR modules
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(padX, topH, qrBoxPx, qrBoxPx);
    ctx.fillStyle = '#0f172a';
    for (let y = 0; y < qr.size; y += 1) {
      for (let x = 0; x < qr.size; x += 1) {
        if (qr.modules[y * qr.size + x]) {
          ctx.fillRect(padX + (x + quiet) * scale, topH + (y + quiet) * scale, scale, scale);
        }
      }
    }

    const amtLabel = model.built.amountCheck.empty
      ? 'Открытый счёт (' + model.cur.code + ')'
      : formatCurrencyAmount(model.built.amountCheck.amountNum, model.cur.code, model.cur.decimals > 0);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(amtLabel, canvas.width / 2, topH + qrBoxPx + 24);
    ctx.fillStyle = '#475569';
    ctx.font = '12px monospace';
    ctx.fillText(model.formattedIban, canvas.width / 2, topH + qrBoxPx + 44);
    return canvas.toDataURL('image/png');
  }

  function downloadQrReceivePng() {
    const model = computeQrReceiveModel();
    const dataUrl = buildQrPngDataUrl(model);
    if (!dataUrl) {
      showToast('Исправьте параметры суммы или подписи перед скачиванием QR');
      return;
    }
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = 'family-bank-qr-' + model.active.login + '-' + model.cur.code.toLowerCase() + '.png';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('PNG-файл QR-кода сохранён (' + link.download + ')');
  }

  function openQrScanModal(keepError) {
    if (!keepError) {
      state.qrScan.errorMessage = '';
    }
    const backdrop = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    body.className = 'modal-card modal-medium';

    const camSupported = isBrowserCameraSupported();
    const showFallbackNotice = !camSupported || Boolean(state.qrScan.cameraDeniedReason);
    let fallbackReasonHtml = '';
    if (state.qrScan.simulateLanHttp || (typeof window !== 'undefined' && window.isSecureContext === false)) {
      fallbackReasonHtml =
        '<strong>Режим домашней сети LAN по HTTP (без HTTPS):</strong> браузер блокирует прямой доступ к потоку веб-камеры (<code>getUserMedia</code>) на адресах вида <code>http://192.168.x.x:8080</code>. Используйте кнопку <strong>«Сфотографировать или выбрать фото QR»</strong> ниже — на телефоне она сразу откроет системную камеру, а декодирование выполнится офлайн в браузере.';
    } else if (state.qrScan.cameraDeniedReason) {
      fallbackReasonHtml =
        '<strong>Видоискатель камеры недоступен:</strong> ' +
        escapeHtml(state.qrScan.cameraDeniedReason) +
        ' Загрузите снимок или скриншот QR-кода ниже либо вставьте платёжную ссылку.';
    } else {
      fallbackReasonHtml =
        '<strong>Камера устройства не обнаружена:</strong> выберите сохранённый PNG/фото QR-кода или вставьте платёжную ссылку ниже.';
    }

    body.innerHTML =
      '<div data-testid="qr-scan-modal">' +
      '<div class="qr-modal-head">' +
      '<div>' +
      '<span class="member-role-pill parent" style="margin-bottom:4px;display:inline-block;">Офлайн-сканер • 0 сетевых запросов</span>' +
      '<h3 class="card-title" style="font-size:18px;">Сканировать платёжный QR-код</h3>' +
      '<p class="card-subtitle">Наведите камеру, загрузите фото/скриншот QR или вставьте платёжную ссылку</p>' +
      '</div>' +
      '<button type="button" class="qr-close-x" data-action="close-modal" aria-label="Закрыть">✕</button>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;padding:7px 10px;border-radius:10px;background:var(--bg-subtle);border:1px solid var(--border-subtle);font-size:11.5px;">' +
      '<span style="color:var(--text-secondary);font-weight:600;">Среда подключения (прототип):</span>' +
      '<div class="segmented" style="padding:2px;">' +
      '<button type="button" class="seg-btn' + (!state.qrScan.simulateLanHttp ? ' active' : '') + '" style="padding:3px 9px;font-size:11.5px;" data-action="qr-set-lan-sim" data-lan="false" data-testid="qr-env-https">Камера (HTTPS / localhost)</button>' +
      '<button type="button" class="seg-btn' + (state.qrScan.simulateLanHttp ? ' active' : '') + '" style="padding:3px 9px;font-size:11.5px;" data-action="qr-set-lan-sim" data-lan="true" data-testid="qr-env-lan-http">LAN HTTP (без HTTPS)</button>' +
      '</div>' +
      '</div>' +
      '<div class="qr-viewfinder-wrap"' + (showFallbackNotice && !state.qrScan.cameraActive ? ' style="min-height:132px;"' : '') + '>' +
      '<video class="qr-scan-video" data-testid="qr-scan-video" playsinline muted' + (state.qrScan.cameraActive ? '' : ' hidden') + '></video>' +
      (state.qrScan.cameraActive
        ? '<div class="qr-reticle"><div class="qr-scan-beam"></div></div>' +
          '<div style="position:absolute;bottom:10px;left:12px;right:12px;display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
          '<span style="font-size:11.5px;background:rgba(15,23,42,0.82);color:#ecfdf5;padding:4px 9px;border-radius:999px;font-weight:600;">● Поиск QR-кода в кадре…</span>' +
          '<button type="button" class="btn btn-sm btn-outline" style="background:rgba(255,255,255,0.92);" data-action="qr-toggle-camera" data-testid="qr-scan-camera-btn">Остановить камеру</button>' +
          '</div>'
        : '<div style="padding:18px 16px;text-align:center;">' +
          '<div style="font-size:13px;font-weight:600;color:#f8fafc;margin-bottom:4px;">' +
          (camSupported ? 'Видоискатель камеры готов к сканированию' : 'Прямой видеопоток камеры отключён в HTTP LAN') +
          '</div>' +
          '<div style="font-size:11.5px;color:#94a3b8;margin-bottom:10px;">' +
          (camSupported
            ? 'Нажмите кнопку ниже для доступа к камере (getUserMedia) или выберите фото QR'
            : 'Доступно мгновенное распознавание фото QR с камеры телефона и буфера') +
          '</div>' +
          '<button type="button" class="btn btn-sm ' + (camSupported ? 'btn-emerald' : 'btn-outline') + '" data-action="qr-toggle-camera" data-testid="qr-scan-camera-btn"' +
          (!camSupported ? ' disabled' : '') +
          '>' +
          (camSupported ? 'Включить камеру для сканирования' : 'Камера недоступна без HTTPS') +
          '</button>' +
          '</div>') +
      '</div>' +
      (showFallbackNotice
        ? '<div class="qr-fallback-notice" data-testid="qr-scan-fallback-notice">' + fallbackReasonHtml + '</div>'
        : '<div class="qr-fallback-notice" data-testid="qr-scan-fallback-notice" hidden></div>') +
      '<div class="qr-error-box" data-testid="qr-scan-error"' + (state.qrScan.errorMessage ? '' : ' hidden') + '>' +
      escapeHtml(state.qrScan.errorMessage) +
      '</div>' +
      '<div class="qr-upload-box' + (showFallbackNotice ? ' primary-fallback' : '') + '">' +
      '<label for="qr-scan-file-input" style="display:flex;align-items:center;gap:7px;font-weight:700;font-size:13px;color:var(--text-primary);cursor:pointer;">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0;color:var(--brand-700);"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle></svg>' +
      '<span>Сфотографировать или загрузить изображение QR-кода (PNG / JPG)</span>' +
      '</label>' +
      '<span style="font-size:11.5px;color:var(--text-secondary);">Работает на любом устройстве в домашней сети по HTTP без HTTPS — кадр декодируется локально в браузере</span>' +
      '<input id="qr-scan-file-input" type="file" accept="image/*" class="qr-file-input" data-testid="qr-scan-file-input" data-change="qr-scan-file" />' +
      '</div>' +
      '<form data-submit="qr-scan-paste-form">' +
      '<div class="form-field" style="margin-bottom:8px;">' +
      '<label for="qr-scan-paste-input">Или вставьте платёжную ссылку вручную</label>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<input id="qr-scan-paste-input" type="text" name="payUrl" class="form-input mono" style="flex:1;min-width:180px;font-size:12px;" data-testid="qr-scan-paste-input" value="' +
      escapeHtml(state.qrScan.pasteValue) +
      '" placeholder="http://.../pay?v=1&to=... или familybank://pay?..." />' +
      '<button type="submit" class="btn btn-primary" data-testid="qr-scan-paste-submit">Проверить →</button>' +
      '</div>' +
      '</div>' +
      '</form>' +
      '</div>';

    backdrop.hidden = false;
  }

  function setQrScanErrorInDom(msg) {
    state.qrScan.errorMessage = String(msg || '');
    const box = document.querySelector('[data-testid="qr-scan-error"]');
    if (box) {
      box.textContent = state.qrScan.errorMessage;
      box.hidden = !state.qrScan.errorMessage;
    }
  }

  function handleDecodedQrPayload(rawText) {
    const parsed = parsePaymentUrl(rawText);
    if (!parsed.ok) {
      setQrScanErrorInDom(parsed.error);
      return false;
    }
    stopQrCameraStream();
    openQrConfirmModalFromUrl(rawText);
    return true;
  }

  function startQrCameraStream() {
    if (!isBrowserCameraSupported()) {
      state.qrScan.cameraDeniedReason = 'Браузер не предоставляет getUserMedia в текущем HTTP-контексте.';
      openQrScanModal(true);
      return;
    }
    state.qrScan.errorMessage = '';
    state.qrScan.cameraDeniedReason = '';
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
      .then(function (stream) {
        const modalStillOpen = document.querySelector('[data-testid="qr-scan-modal"]');
        if (!modalStillOpen) {
          stream.getTracks().forEach(function (t) { t.stop(); });
          return;
        }
        activeQrStream = stream;
        state.qrScan.cameraActive = true;
        openQrScanModal(true);
        const video = document.querySelector('[data-testid="qr-scan-video"]');
        if (!video) return;
        video.srcObject = stream;
        video.play().catch(function () {});

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        let nativeDetector = null;
        if (typeof window.BarcodeDetector === 'function') {
          try { nativeDetector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (_) {}
        }

        activeQrScanTimer = setInterval(function () {
          if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const text = decodeQrFromImageData(imgData.data, canvas.width, canvas.height);
          if (text) {
            handleDecodedQrPayload(text);
            return;
          }
          if (nativeDetector) {
            nativeDetector.detect(canvas).then(function (codes) {
              if (codes && codes.length > 0 && codes[0].rawValue && activeQrStream) {
                handleDecodedQrPayload(codes[0].rawValue);
              }
            }).catch(function () {});
          }
        }, 200);
      })
      .catch(function (err) {
        stopQrCameraStream();
        const name = err && err.name ? err.name : '';
        state.qrScan.cameraDeniedReason =
          name === 'NotAllowedError' || name === 'PermissionDeniedError'
            ? 'Доступ к камере отклонён в разрешениях браузера.'
            : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? 'На этом устройстве не найдена подключённая веб-камера.'
            : 'Не удалось запустить поток камеры (' + (name || 'ошибка устройства') + ').';
        openQrScanModal(true);
      });
  }

  function decodeQrFromUploadedFile(file) {
    if (!file) return;
    setQrScanErrorInDom('');
    const reader = new FileReader();
    reader.onerror = function () {
      setQrScanErrorInDom('Не удалось прочитать выбранный файл изображения.');
    };
    reader.onload = function () {
      const img = new Image();
      img.onerror = function () {
        setQrScanErrorInDom('Файл не является поддерживаемым изображением (выберите PNG или фото с QR-кодом).');
      };
      img.onload = function () {
        const scales = [900, 560, 1400];
        for (let i = 0; i < scales.length; i += 1) {
          const maxSide = scales[i];
          const w0 = img.naturalWidth || img.width || 300;
          const h0 = img.naturalHeight || img.height || 300;
          const ratio = Math.max(w0, h0) > maxSide ? maxSide / Math.max(w0, h0) : 1;
          const w = Math.max(32, Math.round(w0 * ratio));
          const h = Math.max(32, Math.round(h0 * ratio));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          const decodedText = decodeQrFromImageData(imgData.data, w, h);
          if (decodedText) {
            handleDecodedQrPayload(decodedText);
            return;
          }
        }
        setQrScanErrorInDom('QR-код на изображении не найден. Убедитесь, что код виден целиком и имеет светлую рамку вокруг краёв.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  function openQrConfirmModalFromUrl(rawUrl) {
    stopQrCameraStream();
    const parsed = parsePaymentUrl(rawUrl);
    if (!parsed.ok) {
      showToast(parsed.error);
      return false;
    }
    state.qrConfirm = {
      rawUrl: String(rawUrl),
      parsed: parsed,
      amountInput: parsed.amountStr || '',
      memoInput: parsed.memo || '',
      submitError: ''
    };
    renderQrConfirmModal();
    return true;
  }

  function renderQrConfirmModal() {
    const parsed = state.qrConfirm.parsed;
    if (!parsed || !parsed.ok) return;
    const backdrop = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    body.className = 'modal-card modal-medium';

    const active = getActiveMember();
    const cur = parsed.currencyMeta;
    const senderBal = getMemberCurrencyBalance(active, cur.code);
    const resolved = resolvePaymentRecipient(parsed);

    let recipientHtml = '';
    if (resolved.member) {
      const rm = resolved.member;
      recipientHtml =
        '<div class="qr-recipient-card verified" data-testid="qr-confirm-recipient">' +
        '<div class="avatar-lg" style="background:' + escapeHtml(rm.color) + '">' + escapeHtml(rm.avatar) + '</div>' +
        '<div style="min-width:0;flex:1;">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
        '<strong style="font-size:15px;">' + escapeHtml(rm.name) + '</strong>' +
        '<span class="member-role-pill ' + escapeHtml(rm.role) + '">' + escapeHtml(getRoleTitle(rm.role, false)) + '</span>' +
        '<span class="status-pill done">Участник семьи ✓</span>' +
        '</div>' +
        '<div class="mono" style="font-size:11.5px;color:var(--text-secondary);margin-top:3px;word-break:break-all;">' +
        'IBAN: ' + escapeHtml(resolved.displayIban) +
        '</div>' +
        '<div class="mono" style="font-size:11px;color:var(--text-muted);word-break:break-all;">' +
        'Кошелёк: ' + escapeHtml(rm.address) +
        '</div>' +
        '</div>' +
        '</div>';
    } else {
      recipientHtml =
        '<div class="qr-recipient-card external" data-testid="qr-confirm-recipient">' +
        '<div class="avatar-lg" style="background:#d97706;">ВН</div>' +
        '<div style="min-width:0;flex:1;">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
        '<strong style="font-size:14.5px;">Внешний счёт вне списка семьи</strong>' +
        '<span class="status-pill pending">Внешний адрес</span>' +
        '</div>' +
        '<div class="mono" style="font-size:11.5px;color:#78350f;margin-top:4px;word-break:break-all;">' +
        escapeHtml(parsed.recipientKind === 'iban' ? formatIbanGroups(parsed.to) : parsed.to) +
        '</div>' +
        '</div>' +
        '</div>';
    }

    let warningHtml = '<div class="qr-warning-box" data-testid="qr-confirm-warning" hidden></div>';
    if (resolved.isSelf) {
      warningHtml =
        '<div class="qr-warning-box blocked" data-testid="qr-confirm-warning">' +
        '<strong>Перевод самому себе заблокирован:</strong> эта платёжная ссылка указывает на ваш текущий счёт (' +
        escapeHtml(active.name) +
        '). Чтобы оплатить QR-счёт от имени другого участника семьи, переключите аккаунт — ссылка сохранится.' +
        '<div style="margin-top:8px;">' +
        '<button type="button" class="btn btn-sm btn-outline" style="background:#ffffff;" data-action="qr-switch-account-for-pay">Сменить аккаунт для оплаты этой ссылки →</button>' +
        '</div>' +
        '</div>';
    } else if (state.qrConfirm.submitError) {
      warningHtml =
        '<div class="qr-warning-box blocked" data-testid="qr-confirm-warning">' +
        escapeHtml(state.qrConfirm.submitError) +
        '</div>';
    } else if (resolved.isExternal) {
      warningHtml =
        '<div class="qr-warning-box caution" data-testid="qr-confirm-warning">' +
        '<strong>Внимание — получатель вне семьи:</strong> адрес <code class="mono" style="word-break:break-all;">' +
        escapeHtml(parsed.recipientKind === 'iban' ? formatIbanGroups(parsed.to) : parsed.to) +
        '</code> не зарегистрирован в вашем семейном банке. Внимательно сверьте реквизиты перед отправкой <code>MsgSend</code>.' +
        '</div>';
    }

    body.innerHTML =
      '<div data-testid="qr-confirm-modal">' +
      '<div class="qr-modal-head">' +
      '<div>' +
      '<span class="member-role-pill ' + escapeHtml(active.role) + '" style="margin-bottom:4px;display:inline-block;">Подтверждение перевода • MsgSend</span>' +
      '<h3 class="card-title" style="font-size:18px;">Проверьте реквизиты перевода по QR</h3>' +
      '<p class="card-subtitle">Средства списываются только после вашего явного подтверждения</p>' +
      '</div>' +
      '<button type="button" class="qr-close-x" data-action="close-modal" aria-label="Закрыть">✕</button>' +
      '</div>' +
      recipientHtml +
      '<div class="qr-currency-bar" data-testid="qr-confirm-currency">' +
      '<div>Отправитель: <strong>' + escapeHtml(active.name) + '</strong> (' + escapeHtml(getRoleTitle(active.role, true)) + ')</div>' +
      '<div class="num">Валюта: <strong>' + escapeHtml(cur.code + ' ' + cur.symbol) + '</strong> • Доступно: <strong>' +
      escapeHtml(formatCurrencyAmount(senderBal, cur.code)) +
      '</strong></div>' +
      '</div>' +
      warningHtml +
      '<form data-submit="qr-confirm-form">' +
      '<div class="form-field">' +
      '<label for="qr-confirm-amount-input">Сумма перевода (' + escapeHtml(cur.code + ' ' + cur.symbol) + ')' +
      (parsed.amountStr ? ' <span style="font-weight:400;color:var(--emerald-700);">• подставлена из QR-счёта</span>' : ' <span style="font-weight:400;color:var(--brand-700);">• открытый счёт — введите сумму</span>') +
      '</label>' +
      '<input id="qr-confirm-amount-input" type="text" inputmode="decimal" name="amount" class="form-input num" style="font-size:16px;font-weight:700;" data-testid="qr-confirm-amount-input" value="' +
      escapeHtml(state.qrConfirm.amountInput) +
      '" placeholder="' + (cur.decimals === 0 ? 'Целое число ★' : '0.00') + '" required />' +
      '</div>' +
      '<div class="form-field">' +
      '<label for="qr-confirm-memo-input">Подпись / комментарий к переводу</label>' +
      '<input id="qr-confirm-memo-input" type="text" maxlength="140" name="memo" class="form-input" data-testid="qr-confirm-memo-input" value="' +
      escapeHtml(state.qrConfirm.memoInput) +
      '" placeholder="Назначение перевода (сохранится в ленте операций)" />' +
      '</div>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;flex-wrap:wrap;">' +
      '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
      '<button type="submit" class="btn btn-primary" data-testid="qr-confirm-submit-btn"' +
      (resolved.isSelf ? ' disabled' : '') +
      '>Подтвердить и отправить перевод</button>' +
      '</div>' +
      '</form>' +
      '</div>';

    backdrop.hidden = false;
  }

  function openModal(kind, extraMemberId) {
    stopQrCameraStream();
    if (kind === 'qr-receive') {
      openQrReceiveModal();
      return;
    }
    if (kind === 'qr-scan') {
      openQrScanModal(false);
      return;
    }
    const backdrop = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    body.className = 'modal-card';
    const active = getActiveMember();
    const isAdult = isAdultMode();
    let html = '';

    if (kind === 'transfer') {
      const ctx = extraMemberId && typeof extraMemberId === 'object' ? extraMemberId : {};
      const selDenom = ctx.denom && DENOM_META[ctx.denom] ? ctx.denom : 'urub';
      const dm = getDenomMeta(selDenom);
      const fromOpts = state.members
        .filter(function (m) { return isAdult || m.id === active.id; })
        .map(function (m) {
          const balText = formatDenomRaw(getMemberRawBalance(m, selDenom), selDenom, false);
          return (
            '<option value="' +
            escapeHtml(m.id) +
            '"' +
            (m.id === active.id ? ' selected' : '') +
            '>' +
            escapeHtml(m.name + ' — доступно ' + balText) +
            '</option>'
          );
        })
        .join('');
      const fallbackTarget = state.members.find(function (m) { return m.id !== active.id; }) || active;
      const targetId =
        ctx.toId && ctx.toId !== active.id
          ? getMember(ctx.toId).id
          : fallbackTarget.id;
      const targetMember = getMember(targetId);
      const targetIban = formatIbanGroups(deriveFamilyIban(targetMember.address, dm.code));
      const toOpts = state.members
        .map(function (m) {
          const sel = m.id === targetId ? ' selected' : '';
          return (
            '<option value="' +
            escapeHtml(m.id) +
            '"' +
            sel +
            '>' +
            escapeHtml(m.name + ' (' + m.relation + ' • ' + shortenAddress(m.address) + ')') +
            '</option>'
          );
        })
        .join('');
      const denomOpts = getAccountDenomList()
        .map(function (dn) {
          const meta = getDenomMeta(dn);
          return (
            '<option value="' +
            escapeHtml(dn) +
            '"' +
            (dn === selDenom ? ' selected' : '') +
            '>' +
            escapeHtml(meta.code + ' ' + meta.symbol + ' — ' + meta.name) +
            '</option>'
          );
        })
        .join('');
      const defAmount =
        dm.decimals === 0 ? '25' : selDenom === 'urub' ? '1000' : '25.00';

      html =
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:12px;">' +
        '<h3 class="card-title" style="font-size:17px;margin:0;">Перевод между счетами семьи (MsgSend)</h3>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
        '<button type="button" class="btn btn-sm btn-outline" data-action="open-qr-receive" data-testid="transfer-qr-receive">Мой QR</button>' +
        '<button type="button" class="btn btn-sm btn-outline" data-action="open-qr-scan" data-testid="transfer-qr-scan">Скан QR</button>' +
        '</div>' +
        '</div>' +
        '<form data-submit="modal-transfer">' +
        '<div class="modal-grid-2">' +
        '<div class="form-field"><label>Со счёта отправителя</label><select name="fromId" class="form-input" data-testid="transfer-from-select" data-change="transfer-modal-sync">' +
        fromOpts +
        '</select></div>' +
        '<div class="form-field"><label>Валюта счёта</label><select name="denom" class="form-input" data-testid="transfer-denom-select" data-change="transfer-modal-sync">' +
        denomOpts +
        '</select></div>' +
        '</div>' +
        '<div class="form-field"><label>Получатель</label><select name="toId" class="form-input" data-testid="transfer-to-select" data-change="transfer-modal-sync">' +
        toOpts +
        '</select></div>' +
        '<div class="form-field"><label>Семейный IBAN счёта получателя</label><input type="text" name="toIban" id="transfer-to-iban" class="form-input mono" data-testid="transfer-iban-input" value="' +
        escapeHtml(targetIban) +
        '" readonly /></div>' +
        '<div class="form-field"><label id="transfer-amount-label">Сумма перевода (' +
        escapeHtml(dm.code + ' ' + dm.symbol) +
        ')</label><input type="number" name="amount" id="transfer-amount-field" class="form-input num" data-testid="transfer-amount-input" min="' +
        (dm.decimals === 0 ? '1' : '0.01') +
        '" max="500000" step="' +
        (dm.decimals === 0 ? '1' : '0.01') +
        '" value="' +
        defAmount +
        '" required /></div>' +
        '<div class="form-field"><label>Комментарий</label><input type="text" name="comment" class="form-input" data-testid="transfer-comment-input" placeholder="Например: Карманные деньги на неделю" value="Карманные деньги на неделю" /></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary" data-testid="transfer-submit-btn">Отправить перевод</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'bonus') {
      const childOpts = state.members
        .filter(function (m) { return m.role === 'child'; })
        .map(function (c) {
          return (
            '<option value="' +
            escapeHtml(c.id) +
            '"' +
            (c.id === state.kidsSelectedChildId ? ' selected' : '') +
            '>' +
            escapeHtml(c.name + ' (сейчас ' + c.bonuses + ' ★)') +
            '</option>'
          );
        })
        .join('');

      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">★ Начисление бонусов ребёнку</h3>' +
        '<form data-submit="modal-bonus">' +
        '<div class="form-field"><label>Кому начислить</label><select name="childId" class="form-input">' +
        childOpts +
        '</select></div>' +
        '<div class="form-field"><label>Количество бонусов (1 ★ = ' +
        BONUS_RATE_RUB +
        ' ₽)</label><input type="number" name="bonuses" class="form-input num" min="5" max="1000" step="5" value="50" required /></div>' +
        '<div class="form-field"><label>За что начисляем</label><input type="text" name="reason" class="form-input" value="Помощь по дому и отличная учёба" required /></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-amber">Начислить ★</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'piggy') {
      const piggyOpts = state.piggyBanks
        .map(function (p) {
          return (
            '<option value="' +
            escapeHtml(p.id) +
            '"' +
            (p.id === state.selectedPiggyId ? ' selected' : '') +
            '>' +
            escapeHtml(p.title + ' (' + p.annualRatePct + '% годовых)') +
            '</option>'
          );
        })
        .join('');
      const payerOpts = state.members
        .filter(function (m) { return isAdult || m.id === active.id; })
        .map(function (m) {
          return (
            '<option value="' +
            escapeHtml(m.id) +
            '"' +
            (m.id === active.id ? ' selected' : '') +
            '>' +
            escapeHtml(m.name + ' — доступно ' + formatRub(m.balance, false)) +
            '</option>'
          );
        })
        .join('');

      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Пополнение копилки с процентами</h3>' +
        '<form data-submit="modal-piggy">' +
        '<div class="form-field"><label>Выберите копилку</label><select name="piggyId" class="form-input">' +
        piggyOpts +
        '</select></div>' +
        '<div class="form-field"><label>Списать со счёта</label><select name="fromId" class="form-input">' +
        payerOpts +
        '</select></div>' +
        '<div class="form-field"><label>Сумма пополнения (₽)</label><input type="number" name="amount" class="form-input num" min="50" max="500000" value="1000" required /></div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;">Перед пополнением уже накопленные календарные проценты автоматически фиксируются (checkpoint_accrual).</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-emerald">Пополнить копилку</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'expense') {
      const ctx = extraMemberId && typeof extraMemberId === 'object' ? extraMemberId : {};
      const selDenom =
        ctx.denom && DENOM_META[ctx.denom] && ctx.denom !== 'ubonus' ? ctx.denom : 'urub';
      const dm = getDenomMeta(selDenom);
      const availText = formatDenomRaw(getMemberRawBalance(active, selDenom), selDenom, false);
      const expenseDenomOpts = ['urub', 'uusd', 'ueur']
        .map(function (dn) {
          const meta = getDenomMeta(dn);
          const b = formatDenomRaw(getMemberRawBalance(active, dn), dn, false);
          return (
            '<option value="' +
            escapeHtml(dn) +
            '"' +
            (dn === selDenom ? ' selected' : '') +
            '>' +
            escapeHtml(meta.code + ' ' + meta.symbol + ' (доступно ' + b + ')') +
            '</option>'
          );
        })
        .join('');
      const catOpts = EXPENSE_CATEGORY_IDS
        .map(function (cid) {
          const c = CATEGORIES[cid];
          return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.name) + '</option>';
        })
        .join('');
      const childLimitHint =
        active.role === 'child'
          ? '<div class="lan-notice" style="margin-bottom:12px;">' +
            'Дневной лимит ребёнка: <strong>' +
            formatRub(active.dailyLimitRub || 1000, false) +
            '</strong> (потрачено за сутки: ' +
            formatRub(getChildTodaySpent(active.id), false) +
            ').</div>'
          : '';
      const defExpenseVal = selDenom === 'urub' ? '450' : '15.00';

      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Фиксация внешней траты (' +
        escapeHtml(active.name) +
        ')</h3>' +
        childLimitHint +
        '<form data-submit="modal-expense">' +
        '<input type="hidden" name="txType" value="expense" />' +
        '<div class="form-field"><label>Счёт списания</label><select name="denom" class="form-input" data-testid="expense-denom-select">' +
        expenseDenomOpts +
        '</select></div>' +
        '<div class="form-field"><label>Описание покупки / расхода</label><input type="text" name="title" class="form-input" data-testid="expense-title-input" placeholder="Например: Покупка фруктов и молока" value="Фермерская лавка — продукты к ужину" required /></div>' +
        '<div class="form-field"><label>Категория семейного учёта</label><select name="categoryId" class="form-input" data-testid="expense-category-select">' +
        catOpts +
        '</select></div>' +
        '<div class="form-field"><label>Сумма (' +
        escapeHtml(dm.code + ' ' + dm.symbol + ', доступно ' + availText) +
        ')</label><input type="number" name="amount" class="form-input num" data-testid="expense-amount-input" min="0.01" max="1000000" step="0.01" value="' +
        defExpenseVal +
        '" required /></div>' +
        '<div class="form-field"><label>Подпись / комментарий (сохраняется в SQLite WAL)</label><input type="text" name="comment" class="form-input" data-testid="expense-comment-input" placeholder="Заметка для выписки и отчётов семьи" value="Свежие ягоды и хлеб" /></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary" data-testid="expense-submit-btn">Записать трату</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'mint' && isAdminMode()) {
      const ctx = extraMemberId && typeof extraMemberId === 'object' ? extraMemberId : {};
      const targetOwner = ctx.targetMemberId ? getMember(ctx.targetMemberId) : active;
      const selDenom = ctx.denom && DENOM_META[ctx.denom] ? ctx.denom : 'urub';
      const dm = getDenomMeta(selDenom);
      const targetIban = formatIbanGroups(deriveFamilyIban(targetOwner.address, dm.code));
      const ownerOpts = state.members
        .map(function (m) {
          return (
            '<option value="' +
            escapeHtml(m.id) +
            '"' +
            (m.id === targetOwner.id ? ' selected' : '') +
            '>' +
            escapeHtml(m.name + ' (' + getRoleTitle(m.role, true) + ')') +
            '</option>'
          );
        })
        .join('');
      const mintDenomOpts = getAccountDenomList()
        .map(function (dn) {
          const meta = getDenomMeta(dn);
          return (
            '<option value="' +
            escapeHtml(dn) +
            '"' +
            (dn === selDenom ? ' selected' : '') +
            '>' +
            escapeHtml(meta.code + ' ' + meta.symbol + ' (' + dn + ')') +
            '</option>'
          );
        })
        .join('');
      const defMintAmt = dm.decimals === 0 ? '100' : selDenom === 'urub' ? '30000' : '250';

      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Пополнение / Эмиссия «Центробанка» (MsgMint)</h3>' +
        '<form data-submit="modal-account-mint">' +
        '<div class="modal-grid-2">' +
        '<div class="form-field"><label>Получатель эмиссии</label><select name="targetMemberId" class="form-input" data-testid="modal-mint-recipient">' +
        ownerOpts +
        '</select></div>' +
        '<div class="form-field"><label>Валюта (denom)</label><select name="denom" class="form-input" data-testid="modal-mint-denom">' +
        mintDenomOpts +
        '</select></div>' +
        '</div>' +
        '<div class="form-field"><label>Сумма выпуска (' +
        escapeHtml(dm.code + ' ' + dm.symbol) +
        ')</label><input type="number" name="amount" class="form-input num" data-testid="modal-mint-amount" min="' +
        (dm.decimals === 0 ? '1' : '0.01') +
        '" max="10000000" step="' +
        (dm.decimals === 0 ? '1' : '0.01') +
        '" value="' +
        defMintAmt +
        '" required /></div>' +
        '<div class="form-field"><label>Основание эмиссии</label><input type="text" name="comment" class="form-input" data-testid="modal-mint-comment" value="Пополнение счёта Центробанком семьи" required /></div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;">Целевой счёт IBAN: <code class="mono">' +
        escapeHtml(targetIban) +
        '</code> (<code>' +
        escapeHtml(shortenAddress(targetOwner.address)) +
        '</code>).</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-amber" data-testid="modal-mint-submit">Выпустить ' +
        escapeHtml(dm.symbol) +
        '</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'add-member' && isAdminMode()) {
      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Добавить члена семьи с автокошельком firma1...</h3>' +
        '<form data-submit="modal-add-member">' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">' +
        '<div class="form-field"><label>Имя</label><input type="text" name="name" class="form-input" data-testid="add-member-name" placeholder="Например: Илья" required /></div>' +
        '<div class="form-field"><label>Родство / описание</label><input type="text" name="relation" class="form-input" data-testid="add-member-relation" placeholder="Сын, 10 лет / Дедушка" value="Сын, 10 лет" required /></div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">' +
        '<div class="form-field"><label>Роль в семье</label><select name="role" class="form-input" data-testid="add-member-role"><option value="child">Ребёнок (вход по PIN)</option><option value="parent">Член семьи (Родитель)</option></select></div>' +
        '<div class="form-field"><label>Логин</label><input type="text" name="login" class="form-input mono" data-testid="add-member-login" placeholder="ilya" required /></div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">' +
        '<div class="form-field"><label>Детский PIN (4–6 цифр) или пароль</label><input type="text" name="secret" class="form-input mono" data-testid="add-member-secret" value="4321" required /></div>' +
        '<div class="form-field"><label>Дневной лимит (₽, для детей)</label><input type="number" name="dailyLimit" class="form-input num" data-testid="add-member-limit" min="100" max="100000" value="800" /></div>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;">Сервер мгновенно создаст ключ <code>secp256k1</code>, привяжет новый адрес <code>firma1...</code> и активирует роль в контракте <code>family-core</code>.</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary" data-testid="add-member-submit">Создать профиль и firma1...</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'create-invite' && isAdminMode()) {
      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Выпуск одноразового инвайт-кода</h3>' +
        '<form data-submit="modal-create-invite">' +
        '<div class="form-field"><label>Для кого выпускается код</label><input type="text" name="hintName" class="form-input" data-testid="create-invite-hint" placeholder="Например: Дедушка Виктор" value="Дедушка Виктор" required /></div>' +
        '<div class="form-field"><label>Назначаемая роль</label><select name="role" class="form-input" data-testid="create-invite-role"><option value="parent">Член семьи (Родитель)</option><option value="child">Ребёнок (быстрый вход по PIN)</option></select></div>' +
        '<div class="form-field"><label>Дневной лимит трат (₽, если роль «Ребёнок»)</label><input type="number" name="dailyLimit" class="form-input num" min="100" max="100000" value="1000" /></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary" data-testid="create-invite-submit">Выпустить код</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'reset-pin' && isAdminMode()) {
      const targetKid = getMember(extraMemberId);
      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Установка / сброс детского PIN (' +
        escapeHtml(targetKid.name) +
        ')</h3>' +
        '<form data-submit="modal-reset-pin" data-member-id="' +
        escapeHtml(targetKid.id) +
        '">' +
        '<div class="form-field"><label>Новый PIN-код (4–6 цифр)</label><input type="text" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" name="newPin" class="form-input mono num" data-testid="reset-pin-input" value="7890" required /></div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;">Счёт ребёнка <code>' +
        escapeHtml(shortenAddress(targetKid.address)) +
        '</code> и накопления в копилке сохраняются без изменений.</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-emerald" data-testid="reset-pin-submit">Сохранить PIN</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'edit-limit' && isAdminMode()) {
      const targetKid = getMember(extraMemberId);
      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Дневной лимит трат ребёнка (' +
        escapeHtml(targetKid.name) +
        ')</h3>' +
        '<form data-submit="modal-edit-limit" data-member-id="' +
        escapeHtml(targetKid.id) +
        '">' +
        '<div class="form-field"><label>Максимум внешних трат в сутки (₽)</label><input type="number" name="dailyLimit" class="form-input num" data-testid="edit-limit-input" min="50" max="100000" step="50" value="' +
        escapeHtml(targetKid.dailyLimitRub || 1000) +
        '" required /></div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;">Обновляет политику <code>SetChildSpendPolicy</code> в смарт-контракте <code>family-core</code>.</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary" data-testid="edit-limit-submit">Обновить лимит</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'create-task' && isAdult) {
      const children = state.members.filter(function (m) { return m.role === 'child'; });
      const assigneeOpts =
        '<option value="any">Любому ребёнку (открытое задание)</option>' +
        children
          .map(function (c) {
            return (
              '<option value="' +
              escapeHtml(c.id) +
              '">' +
              escapeHtml(c.name + ' (' + c.relation + ')') +
              '</option>'
            );
          })
          .join('');

      const presetChipsHtml = TASK_TEMPLATES.map(function (tpl, idx) {
        return (
          '<button type="button" class="filter-chip" data-action="apply-task-template" data-tpl-index="' +
          idx +
          '">' +
          escapeHtml(tpl.title) +
          '</button>'
        );
      }).join('');

      const defaultDueDate = new Date(getEffectiveNowMs() + 2 * DAY_MS).toISOString().slice(0, 10);

      html =
        '<div data-testid="create-task-modal">' +
        '<h3 class="card-title" style="font-size:17px;margin-bottom:4px;">Новое задание для детей</h3>' +
        '<p class="card-subtitle" style="margin-bottom:12px;">Выберите пример в 1 клик или заполните своё поручение с наградой в бонусах ★ или валюте</p>' +
        '<div class="chip-row" style="margin-bottom:12px;">' +
        presetChipsHtml +
        '</div>' +
        '<div id="create-task-modal-error" class="auth-alert error" hidden></div>' +
        '<form data-submit="modal-create-task">' +
        '<div class="form-field">' +
        '<label for="task-title-input">Название задания</label>' +
        '<input id="task-title-input" type="text" name="title" class="form-input" data-testid="task-title-input" placeholder="Например: Помыть посуду или Сделать уроки без напоминаний" value="Помыть посуду после ужина" required />' +
        '</div>' +
        '<div class="form-field">' +
        '<label for="task-desc-input">Описание и критерий готовности</label>' +
        '<textarea id="task-desc-input" name="description" rows="2" class="form-input" data-testid="task-desc-input" placeholder="Что именно нужно сделать (например: загрузить посудомойку и протереть стол)">Убрать со стола, загрузить посудомоечную машину и протереть столешницу</textarea>' +
        '</div>' +
        '<div class="modal-grid-2">' +
        '<div class="form-field">' +
        '<label for="task-assignee-select">Кому назначено</label>' +
        '<select id="task-assignee-select" name="assignee" class="form-input" data-testid="task-assignee-select">' +
        assigneeOpts +
        '</select>' +
        '</div>' +
        '<div class="form-field">' +
        '<label for="task-recurrence-select">Повторяемость</label>' +
        '<select id="task-recurrence-select" name="recurrence" class="form-input" data-testid="task-recurrence-select">' +
        '<option value="one_time">Разовое задание</option>' +
        '<option value="daily">Ежедневное (+1 день)</option>' +
        '<option value="weekly">Еженедельное (+7 дней)</option>' +
        '<option value="repeatable">Многоразовое (по мере выполнения)</option>' +
        '</select>' +
        '</div>' +
        '</div>' +
        '<div class="modal-grid-2">' +
        '<div class="form-field">' +
        '<label for="task-reward-denom-select">Валюта / тип награды</label>' +
        '<select id="task-reward-denom-select" name="rewardDenom" class="form-input" data-change="task-reward-denom" data-testid="task-reward-denom-select">' +
        '<option value="ubonus">Бонусы ★ (BONUS)</option>' +
        '<option value="urub">Рубли ₽ (RUB)</option>' +
        '<option value="uusd">Доллары $ (USD)</option>' +
        '<option value="ueur">Евро € (EUR)</option>' +
        '</select>' +
        '</div>' +
        '<div class="form-field">' +
        '<label for="task-reward-amount-input" id="task-reward-amount-label">Размер награды (целые ★)</label>' +
        '<input id="task-reward-amount-input" type="number" name="rewardAmount" class="form-input num" data-testid="task-reward-amount-input" min="1" max="1000000" step="1" value="50" required />' +
        '</div>' +
        '</div>' +
        '<div id="task-reward-source-hint" class="num" style="font-size:12px;color:var(--text-secondary);background:var(--bg-subtle);border:1px solid var(--border-subtle);border-radius:9px;padding:8px 11px;margin-bottom:12px;">' +
        'Выплата при приёмке: из бонусного пула контракта family-core (доступно <strong>' +
        state.treasuryReserves.bonusEmissionPool.toLocaleString('ru-RU') +
        ' ★</strong>).' +
        '</div>' +
        '<div class="form-field">' +
        '<label for="task-due-input">Срок выполнения (опционально)</label>' +
        '<input id="task-due-input" type="date" name="dueDate" class="form-input num" data-testid="task-due-input" value="' +
        defaultDueDate +
        '" />' +
        '<span style="font-size:11.5px;color:var(--text-muted);">Можно очистить поле для бессрочного задания; просрочка не блокирует сдачу и приёмку.</span>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;flex-wrap:wrap;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary" data-testid="task-create-submit">Создать задание</button>' +
        '</div>' +
        '</form>' +
        '</div>';
    } else if (kind === 'submit-task' && !isAdult) {
      const task = state.tasks.find(function (t) { return t.id === extraMemberId; });
      if (!task) return;
      const rewardText = formatDenomRaw(task.rewardAmountRaw, task.rewardDenom, true);

      html =
        '<div data-testid="submit-task-modal">' +
        '<h3 class="card-title" style="font-size:17px;margin-bottom:4px;">Отметить задание выполненным</h3>' +
        '<p class="card-subtitle" style="margin-bottom:12px;">«' +
        escapeHtml(task.title) +
        '» • награда после проверки родителем: <strong class="num">' +
        escapeHtml(rewardText) +
        '</strong></p>' +
        (task.rejectReason
          ? '<div class="task-note-callout rejected" style="margin-bottom:12px;">' +
            '<strong>Прошлое замечание родителя:</strong> ' +
            escapeHtml(task.rejectReason) +
            '</div>'
          : '') +
        '<form data-submit="modal-submit-task" data-task-id="' +
        escapeHtml(task.id) +
        '">' +
        '<div class="form-field">' +
        '<label for="task-submit-note-input">Короткий комментарий для родителей</label>' +
        '<textarea id="task-submit-note-input" name="note" rows="3" class="form-input" data-testid="task-submit-note-input" placeholder="Напиши, что сделано (например: Всё помыл и протёр стол)" required>Всё выполнил аккуратно, можно проверять!</textarea>' +
        '</div>' +
        '<div class="chip-row" style="margin-bottom:14px;">' +
        '<button type="button" class="filter-chip" data-action="preset-submit-note" data-note="Сделал сам без напоминаний, проверьте!">Без напоминаний</button>' +
        '<button type="button" class="filter-chip" data-action="preset-submit-note" data-note="Исправил замечание и всё доделал до конца!">Исправил замечание</button>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-emerald" data-testid="task-submit-confirm-btn">Отправить на проверку</button>' +
        '</div>' +
        '</form>' +
        '</div>';
    } else if (kind === 'reject-task' && isAdult) {
      const task = state.tasks.find(function (t) { return t.id === extraMemberId; });
      if (!task) return;
      const kid = task.assigneeId ? getMember(task.assigneeId) : null;

      html =
        '<div data-testid="reject-task-modal">' +
        '<h3 class="card-title" style="font-size:17px;margin-bottom:4px;">Вернуть задание на доработку</h3>' +
        '<p class="card-subtitle" style="margin-bottom:12px;">«' +
        escapeHtml(task.title) +
        '»' +
        (kid ? ' • исполнитель: <strong>' + escapeHtml(kid.name) + '</strong>' : '') +
        '</p>' +
        (task.submissionNote
          ? '<div class="task-note-callout submission" style="margin-bottom:12px;">' +
            '<strong>Комментарий ребёнка:</strong> «' +
            escapeHtml(task.submissionNote) +
            '»</div>'
          : '') +
        '<form data-submit="modal-reject-task" data-task-id="' +
        escapeHtml(task.id) +
        '">' +
        '<div class="form-field">' +
        '<label for="task-reject-reason-input">Что нужно доделать (увидит ребёнок в карточке)</label>' +
        '<textarea id="task-reject-reason-input" name="reason" rows="3" class="form-input" data-testid="task-reject-reason-input" placeholder="Спокойно подскажи, что осталось доделать..." required></textarea>' +
        '</div>' +
        '<div class="chip-row" style="margin-bottom:14px;">' +
        '<button type="button" class="filter-chip" data-action="preset-reject-reason" data-reason="Пожалуйста, проверь ещё раз по списку и доделай оставшуюся часть.">Проверить по списку</button>' +
        '<button type="button" class="filter-chip" data-action="preset-reject-reason" data-reason="Остались неубранные вещи на полке — сложи их и отправь снова.">Доубирать вещи</button>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-rose-outline" style="font-weight:700;" data-testid="task-reject-confirm-btn">Вернуть на доработку</button>' +
        '</div>' +
        '</form>' +
        '</div>';
    }

    if (!html) return;
    body.innerHTML = html;
    backdrop.hidden = false;
  }

  function closeModal() {
    stopQrCameraStream();
    state.qrReceive.targetMemberId = null;
    const backdrop = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    if (body) body.className = 'modal-card';
    if (backdrop) backdrop.hidden = true;
  }

  /* ---------- Main Render Dispatcher & Session ---------- */

  function render() {
    const authShell = document.getElementById('auth-shell');
    const appShell = document.getElementById('app-shell');

    if (!state.isAuthenticated) {
      authShell.hidden = false;
      appShell.hidden = true;
      authShell.innerHTML = renderAuthScreen();
      return;
    }

    authShell.hidden = true;
    appShell.hidden = false;
    renderChrome();

    const container = document.getElementById('screen-container');
    if (state.activeScreen === 'account') {
      container.innerHTML = renderAccountStatement();
    } else if (state.activeScreen === 'treasury') {
      container.innerHTML = renderTreasuryScreen();
    } else if (state.activeScreen === 'family') {
      container.innerHTML = renderFamilyManagement();
    } else if (state.activeScreen === 'transactions') {
      container.innerHTML = renderTransactions();
    } else if (state.activeScreen === 'reports') {
      container.innerHTML = renderReports();
    } else if (state.activeScreen === 'tasks') {
      container.innerHTML = renderTasksScreen();
    } else if (state.activeScreen === 'kids') {
      container.innerHTML = renderKidsCabinet();
    } else if (state.activeScreen === 'piggy') {
      container.innerHTML = renderPiggyBank();
    } else {
      container.innerHTML = renderDashboard();
    }
  }

  function setActiveMember(memberId) {
    const m = getMember(memberId);
    state.activeMemberId = m.id;
    state.tasksError = null;
    state.editingCommentTxId = null;
    state.editingCategoryTxId = null;
    if (m.role === 'admin') {
      state.lastAdminId = m.id;
    } else if (m.role === 'parent') {
      state.lastParentId = m.id;
    } else {
      state.lastChildId = m.id;
      state.kidsSelectedChildId = m.id;
      const childPiggy = state.piggyBanks.find(function (p) { return p.ownerId === m.id; });
      if (childPiggy) state.selectedPiggyId = childPiggy.id;
    }
    if (state.activeScreen === 'treasury' && m.role !== 'admin') {
      state.activeScreen = 'dashboard';
      replaceCleanScreenUrl('dashboard');
    } else if (
      m.role === 'child' &&
      (state.activeScreen === 'family' ||
        state.activeScreen === 'reports' ||
        (state.activeScreen === 'account' &&
          state.accountView &&
          state.accountView.memberId !== m.id))
    ) {
      state.activeScreen = 'dashboard';
      replaceCleanScreenUrl('dashboard');
    }
  }

  function openAccountStatement(memberId, denom) {
    const targetMember = getMember(memberId);
    const cleanDenom = getDenomMeta(denom).denom;
    const prevBack =
      state.activeScreen !== 'account'
        ? state.activeScreen
        : (state.accountView && state.accountView.backScreen) || 'dashboard';
    state.accountView = {
      memberId: targetMember.id,
      denom: cleanDenom,
      backScreen: prevBack
    };
    state.isAuthenticated = true;
    state.activeScreen = 'account';
    state.editingCommentTxId = null;
    state.editingCategoryTxId = null;
    replaceCleanScreenUrl('account/' + targetMember.id + '/' + cleanDenom);
    render();
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  }

  function replaceCleanScreenUrl(screenOrHash) {
    if (!window.history || !window.history.replaceState) return;
    const rawPath = String((window.location && window.location.pathname) || '/');
    const cleanPath = rawPath.replace(/\/pay\/?$/i, '/') || '/';
    const targetHash = String(screenOrHash || 'dashboard').replace(/^#/, '');
    window.history.replaceState(null, '', cleanPath + '#' + targetHash);
  }

  function loginAsMember(memberId, toastMsg, targetScreen) {
    state.isAuthenticated = true;
    state.auth.errorMessage = '';
    state.auth.infoMessage = '';
    state.auth.pinBuffer = '';
    setActiveMember(memberId);
    const nextScreen = targetScreen && SCREEN_META[targetScreen] ? targetScreen : 'dashboard';
    state.activeScreen = nextScreen;
    replaceCleanScreenUrl(nextScreen);
    render();
    if (toastMsg) showToast(toastMsg);

    const pendingRaw = readPendingPayUrl();
    if (pendingRaw) {
      clearPendingPayUrl();
      openQrConfirmModalFromUrl(pendingRaw);
    }
  }

  function logoutToAuth(infoMsg) {
    closeModal();
    state.isAuthenticated = false;
    state.auth.errorMessage = '';
    state.auth.infoMessage = infoMsg || '';
    state.auth.pinBuffer = '';
    replaceCleanScreenUrl('auth');
    render();
  }

  function navigateTo(screen) {
    if (screen === 'auth') {
      logoutToAuth('');
      return;
    }
    if (!SCREEN_META[screen]) return;
    state.isAuthenticated = true;
    state.activeScreen = screen;
    state.editingCommentTxId = null;
    state.editingCategoryTxId = null;
    replaceCleanScreenUrl(screen);
    render();
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  }

  /* ---------- Event Delegation ---------- */

  document.addEventListener('click', function (e) {
    const target = e.target.closest('[data-action], .nav-btn, .role-switch-btn');
    if (!target) {
      if (e.target.id === 'modal-backdrop') closeModal();
      return;
    }

    if (target.classList.contains('nav-btn')) {
      navigateTo(target.getAttribute('data-screen'));
      return;
    }

    if (target.classList.contains('role-switch-btn')) {
      const role = target.getAttribute('data-role');
      let nextId = state.lastAdminId;
      if (role === 'parent') {
        const p = state.members.find(function (m) { return m.role === 'parent'; });
        nextId = p ? p.id : state.lastAdminId;
      } else if (role === 'child') {
        const c = state.members.find(function (m) { return m.role === 'child'; });
        nextId = c ? c.id : state.lastChildId;
      }
      setActiveMember(nextId);
      render();
      showToast(
        'Демо-сессия переключена: ' +
          getActiveMember().name +
          ' (' +
          getRoleTitle(getActiveMember().role, false) +
          ')'
      );
      return;
    }

    const action = target.getAttribute('data-action');
    if (!action) return;

    // Auth actions
    if (action === 'set-auth-tab') {
      state.auth.tab = target.getAttribute('data-tab');
      state.auth.errorMessage = '';
      state.auth.infoMessage = '';
      render();
    } else if (action === 'set-server-init') {
      state.auth.serverInitialized = target.getAttribute('data-init') === 'true';
      state.auth.tab = state.auth.serverInitialized ? 'login' : 'setup';
      state.auth.errorMessage = '';
      state.auth.infoMessage = '';
      render();
    } else if (action === 'set-google-env') {
      state.auth.googleOAuthEnabled = target.getAttribute('data-enabled') === 'true';
      state.auth.errorMessage = '';
      state.auth.infoMessage = state.auth.googleOAuthEnabled
        ? 'Симуляция .env: GOOGLE_CLIENT_ID активен, вход через Google доступен.'
        : 'Симуляция LAN: интернет/GOOGLE_CLIENT_ID отключены, активен автономный локальный вход.';
      render();
    } else if (action === 'auth-google-login') {
      if (!state.auth.googleOAuthEnabled) {
        state.auth.errorMessage = '';
        state.auth.infoMessage =
          'Google OAuth не настроен на домашнем сервере (нет GOOGLE_CLIENT_ID в .env или сеть LAN без интернета). Войдите по локальному логину и паролю или детскому PIN.';
        render();
        return;
      }
      const googleMember =
        state.members.find(function (m) { return m.authMethods.indexOf('google') !== -1; }) ||
        state.members[0];
      loginAsMember(
        googleMember.id,
        'Вход через Google OAuth выполнен: ' +
          googleMember.name +
          ' (' +
          shortenAddress(googleMember.address) +
          ')'
      );
    } else if (action === 'set-kid-submode') {
      state.auth.kidSubmode = target.getAttribute('data-submode');
      state.auth.errorMessage = '';
      render();
    } else if (action === 'select-auth-kid') {
      state.auth.selectedKidId = target.getAttribute('data-kid-id');
      state.auth.pinBuffer = '';
      state.auth.errorMessage = '';
      render();
    } else if (action === 'pin-key') {
      const k = target.getAttribute('data-key');
      if (k === 'C') {
        state.auth.pinBuffer = '';
      } else if (k === '⌫') {
        state.auth.pinBuffer = state.auth.pinBuffer.slice(0, -1);
      } else if (state.auth.pinBuffer.length < 6) {
        state.auth.pinBuffer += k;
      }
      state.auth.errorMessage = '';
      render();
    } else if (action === 'set-invite-method') {
      state.auth.inviteAuthMethod = target.getAttribute('data-method');
      state.auth.errorMessage = '';
      render();
    } else if (action === 'quick-demo-login') {
      const r = target.getAttribute('data-role');
      const m =
        state.members.find(function (it) { return it.role === r; }) || state.members[0];
      loginAsMember(
        m.id,
        'Открыта демо-сессия: ' + m.name + ' (' + getRoleTitle(m.role, true) + ')'
      );
    } else if (action === 'logout') {
      logoutToAuth('Вы вышли из сессии. Кошелёк заблокирован до следующего входа.');
      showToast('Сессия завершена');
    } else if (action === 'cancel-pending-pay') {
      clearPendingPayUrl();
      replaceCleanScreenUrl('auth');
      render();
      showToast('Ожидающий переход по платёжной ссылке отменён');
    } else if (action === 'open-qr-receive') {
      state.qrReceive.targetMemberId = null;
      openQrReceiveModal();
    } else if (action === 'copy-account-iban') {
      e.stopPropagation();
      copyTextToClipboard(
        target.getAttribute('data-iban') || '',
        target.getAttribute('data-label') || 'IBAN'
      );
    } else if (action === 'copy-raw-text') {
      e.stopPropagation();
      copyTextToClipboard(
        target.getAttribute('data-text') || '',
        target.getAttribute('data-label') || 'ссылка'
      );
    } else if (action === 'open-account') {
      openAccountStatement(
        target.getAttribute('data-member-id') || state.activeMemberId,
        target.getAttribute('data-denom') || 'urub'
      );
    } else if (action === 'account-back') {
      const backScreen = target.getAttribute('data-back-screen') || 'dashboard';
      navigateTo(SCREEN_META[backScreen] ? backScreen : 'dashboard');
    } else if (action === 'account-open-transfer') {
      const ownerId = target.getAttribute('data-member-id') || state.activeMemberId;
      const denom = target.getAttribute('data-denom') || 'urub';
      const active = getActiveMember();
      openModal('transfer', {
        denom: denom,
        toId: ownerId !== active.id ? ownerId : null
      });
    } else if (action === 'account-open-expense') {
      openModal('expense', { denom: target.getAttribute('data-denom') || 'urub' });
    } else if (action === 'account-open-convert') {
      const ownerId = target.getAttribute('data-member-id');
      const owner = ownerId ? getMember(ownerId) : null;
      if (owner && owner.role === 'child') {
        state.kidsSelectedChildId = owner.id;
      }
      navigateTo('kids');
    } else if (action === 'account-open-qr') {
      const ownerId = target.getAttribute('data-member-id') || state.activeMemberId;
      const dm = getDenomMeta(target.getAttribute('data-denom') || 'urub');
      state.qrReceive.targetMemberId = ownerId;
      state.qrReceive.currency = dm.code;
      state.qrReceive.recipientMode = 'iban';
      if (dm.decimals === 0 && state.qrReceive.amount && state.qrReceive.amount.indexOf('.') !== -1) {
        state.qrReceive.amount = String(Math.max(1, Math.round(Number(state.qrReceive.amount) || 50)));
      }
      openQrReceiveModal();
    } else if (action === 'account-open-mint') {
      if (!isAdminMode()) return;
      openModal('mint', {
        targetMemberId: target.getAttribute('data-member-id') || state.activeMemberId,
        denom: target.getAttribute('data-denom') || 'urub'
      });
    } else if (action === 'open-qr-scan') {
      openQrScanModal(false);
    } else if (action === 'qr-set-recipient-mode') {
      state.qrReceive.recipientMode = target.getAttribute('data-mode') === 'address' ? 'address' : 'iban';
      openQrReceiveModal();
    } else if (action === 'qr-preset-amount') {
      state.qrReceive.amount = target.getAttribute('data-val') || '';
      openQrReceiveModal();
    } else if (action === 'qr-copy-web-url') {
      const m = computeQrReceiveModel();
      if (m.built.ok) copyTextToClipboard(m.built.webUrl, 'платёжная ссылка');
    } else if (action === 'qr-copy-custom-uri') {
      const m = computeQrReceiveModel();
      if (m.built.ok) copyTextToClipboard(m.built.customUri, 'URI familybank://');
    } else if (action === 'qr-download-png') {
      downloadQrReceivePng();
    } else if (action === 'qr-test-open-confirm') {
      const m = computeQrReceiveModel();
      if (m.built.ok) openQrConfirmModalFromUrl(m.built.webUrl);
    } else if (action === 'qr-set-lan-sim') {
      stopQrCameraStream();
      state.qrScan.simulateLanHttp = target.getAttribute('data-lan') === 'true';
      state.qrScan.cameraDeniedReason = '';
      openQrScanModal(true);
    } else if (action === 'qr-toggle-camera') {
      if (state.qrScan.cameraActive) {
        stopQrCameraStream();
        openQrScanModal(true);
      } else {
        startQrCameraStream();
      }
    } else if (action === 'qr-switch-account-for-pay') {
      const urlToKeep = state.qrConfirm.rawUrl;
      if (urlToKeep) savePendingPayUrl(urlToKeep);
      logoutToAuth('Войдите под профилем отправителя — окно подтверждения платежа откроется автоматически.');
    } else if (action === 'copy-active-address') {
      copyTextToClipboard(getActiveMember().address, getActiveMember().name);
    } else if (action === 'copy-member-address') {
      const m = getMember(target.getAttribute('data-member-id'));
      copyTextToClipboard(m.address, m.name);
    } else if (action === 'copy-invite-code') {
      copyTextToClipboard(target.getAttribute('data-code'), 'инвайт-код');
    } else if (action === 'try-invite-in-auth') {
      const code = target.getAttribute('data-code');
      const role = target.getAttribute('data-role');
      state.isAuthenticated = false;
      state.auth.serverInitialized = true;
      state.auth.errorMessage = '';
      state.auth.infoMessage = 'Код ' + code + ' подставлен — завершите регистрацию нового участника.';
      if (role === 'child') {
        state.auth.tab = 'kid-pin';
        state.auth.kidSubmode = 'kid-invite';
      } else {
        state.auth.tab = 'invite';
        state.auth.prefilledInviteCode = code;
      }
      render();
      if (role === 'child') {
        const inp = document.querySelector('[data-testid="auth-kid-invite-code"]');
        if (inp) inp.value = code;
      }
    } else if (action === 'open-pin-modal') {
      openModal('reset-pin', target.getAttribute('data-member-id'));
    } else if (action === 'open-limit-modal') {
      openModal('edit-limit', target.getAttribute('data-member-id'));
    } else if (action === 'preset-mint') {
      const inp = document.querySelector('[data-testid="mint-amount-input"]');
      if (inp) inp.value = target.getAttribute('data-val');
    } else if (action === 'navigate') {
      navigateTo(target.getAttribute('data-screen'));
    } else if (action === 'cycle-role') {
      const curRole = getActiveMember().role;
      const nextRole = curRole === 'admin' ? 'parent' : curRole === 'parent' ? 'child' : 'admin';
      const candidate =
        state.members.find(function (m) { return m.role === nextRole; }) || state.members[0];
      setActiveMember(candidate.id);
      render();
      showToast('Профиль переключён на: ' + getActiveMember().name);
    } else if (action === 'reset-demo') {
      const wasAuth = state.isAuthenticated;
      const prevScreen = state.activeScreen;
      state = createInitialState();
      state.isAuthenticated = wasAuth;
      if (wasAuth && SCREEN_META[prevScreen]) {
        state.activeScreen = prevScreen;
      }
      render();
      showToast('Демо-данные прототипа восстановлены в исходное состояние');
    } else if (action === 'open-modal') {
      openModal(target.getAttribute('data-modal'));
    } else if (action === 'close-modal') {
      closeModal();
    } else if (action === 'member-transactions') {
      state.txFilters.memberId = target.getAttribute('data-member-id');
      state.txFilters.denom = 'all';
      state.txFilters.categoryId = 'all';
      state.txFilters.type = 'all';
      navigateTo('transactions');
    } else if (action === 'member-report') {
      const mid = target.getAttribute('data-member-id');
      if (mid === state.activeMemberId) {
        state.reportSlice = 'own';
      } else {
        state.reportSlice = 'relatives';
        state.reportRelativeTarget = mid;
      }
      navigateTo('reports');
    } else if (action === 'open-child-cabinet') {
      state.kidsSelectedChildId = target.getAttribute('data-member-id');
      navigateTo('kids');
    } else if (action === 'goto-piggy') {
      state.selectedPiggyId = target.getAttribute('data-piggy-id');
      navigateTo('piggy');
    } else if (action === 'reset-tx-filters') {
      state.txFilters = { memberId: 'all', denom: 'all', categoryId: 'all', type: 'all', search: '' };
      render();
    } else if (action === 'edit-tx-category') {
      state.editingCategoryTxId = target.getAttribute('data-tx-id');
      state.editingCommentTxId = null;
      render();
    } else if (action === 'cancel-tx-category') {
      state.editingCategoryTxId = null;
      render();
    } else if (action === 'edit-tx-comment') {
      state.editingCommentTxId = target.getAttribute('data-tx-id');
      state.editingCategoryTxId = null;
      render();
    } else if (action === 'cancel-tx-comment') {
      state.editingCommentTxId = null;
      render();
    } else if (action === 'set-report-period') {
      state.reportPeriod = target.getAttribute('data-period');
      render();
    } else if (action === 'set-report-slice') {
      state.reportSlice = target.getAttribute('data-slice');
      render();
    } else if (action === 'set-relative-target') {
      state.reportRelativeTarget = target.getAttribute('data-target');
      render();
    } else if (action === 'jump-category') {
      state.txFilters.categoryId = target.getAttribute('data-category-id');
      state.txFilters.type = 'expense';
      state.txFilters.memberId =
        state.reportSlice === 'own'
          ? state.activeMemberId
          : state.reportRelativeTarget === 'whole_family' ||
            state.reportRelativeTarget === 'all_relatives'
          ? 'all'
          : state.reportRelativeTarget;
      navigateTo('transactions');
    } else if (action === 'select-member-report') {
      const mid = target.getAttribute('data-member-id');
      if (mid === state.activeMemberId) {
        state.reportSlice = 'own';
      } else {
        state.reportSlice = 'relatives';
        state.reportRelativeTarget = mid;
      }
      render();
    } else if (action === 'select-kid') {
      state.kidsSelectedChildId = target.getAttribute('data-child-id');
      const kid = getMember(state.kidsSelectedChildId);
      state.convertBonusAmount = Math.min(100, kid.bonuses);
      render();
    } else if (action === 'open-tasks-for-child') {
      if (isAdultMode()) {
        state.tasksSelectedChildFilter = target.getAttribute('data-child-id') || 'all';
        state.tasksParentFilter = 'all';
      } else {
        state.tasksChildModeFilter = 'mine';
      }
      navigateTo('tasks');
    } else if (action === 'set-tasks-filter') {
      const f = target.getAttribute('data-filter');
      state.tasksError = null;
      if (isAdultMode()) {
        state.tasksParentFilter = f;
      } else {
        state.tasksChildModeFilter = f;
      }
      render();
    } else if (action === 'dismiss-tasks-error') {
      state.tasksError = null;
      render();
    } else if (action === 'claim-task') {
      const active = getActiveMember();
      if (active.role !== 'child') return;
      const task = state.tasks.find(function (t) {
        return t.id === target.getAttribute('data-task-id');
      });
      if (task && task.status === 'open' && !task.assigneeId) {
        task.assigneeId = active.id;
        task.status = 'in_progress';
        state.tasksChildModeFilter = 'mine';
        state.blockHeight += 1;
        render();
        showToast('Задание «' + task.title + '» закреплено за тобой!');
      }
    } else if (action === 'open-submit-task') {
      openModal('submit-task', target.getAttribute('data-task-id'));
    } else if (action === 'approve-task') {
      approveTaskById(target.getAttribute('data-task-id'));
    } else if (action === 'open-reject-task') {
      openModal('reject-task', target.getAttribute('data-task-id'));
    } else if (action === 'cancel-task') {
      if (!isAdultMode()) return;
      const task = state.tasks.find(function (t) {
        return t.id === target.getAttribute('data-task-id');
      });
      if (task && task.status !== 'approved' && task.status !== 'cancelled') {
        task.status = 'cancelled';
        state.tasksError = null;
        state.blockHeight += 1;
        render();
        showToast('Задание «' + task.title + '» отменено');
      }
    } else if (action === 'apply-task-template') {
      const idx = Number(target.getAttribute('data-tpl-index')) || 0;
      const tpl = TASK_TEMPLATES[idx];
      if (!tpl) return;
      const titleInp = document.querySelector('[data-testid="task-title-input"]');
      const descInp = document.querySelector('[data-testid="task-desc-input"]');
      const denomSel = document.querySelector('[data-testid="task-reward-denom-select"]');
      const amtInp = document.querySelector('[data-testid="task-reward-amount-input"]');
      const recSel = document.querySelector('[data-testid="task-recurrence-select"]');
      if (titleInp) titleInp.value = tpl.title;
      if (descInp) descInp.value = tpl.desc;
      if (recSel) recSel.value = tpl.recurrence;
      if (denomSel) {
        denomSel.value = tpl.denom;
        denomSel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (amtInp) amtInp.value = tpl.amount;
    } else if (action === 'preset-submit-note') {
      const noteInp = document.querySelector('[data-testid="task-submit-note-input"]');
      if (noteInp) noteInp.value = target.getAttribute('data-note') || '';
    } else if (action === 'preset-reject-reason') {
      const reasonInp = document.querySelector('[data-testid="task-reject-reason-input"]');
      if (reasonInp) reasonInp.value = target.getAttribute('data-reason') || '';
    } else if (action === 'preset-bonus') {
      const val = Number(target.getAttribute('data-val')) || 0;
      const kid = getMember(state.kidsSelectedChildId);
      state.convertBonusAmount = Math.min(kid.bonuses, Math.max(0, val));
      render();
    } else if (action === 'select-piggy') {
      state.selectedPiggyId = target.getAttribute('data-piggy-id');
      render();
    } else if (action === 'simulate-time') {
      const addDays = Number(target.getAttribute('data-days')) || 0;
      const addDown = Number(target.getAttribute('data-downtime')) || 0;
      state.simulatedDays += addDays;
      state.simulatedDowntimeDays += addDown;
      if (addDown === 0) {
        state.blockHeight += addDays * 18;
      } else {
        state.blockHeight += 1;
      }
      render();
      showToast(
        addDown > 0
          ? 'Симуляция: RPi был выключен ' +
              addDown +
              ' дн. (0 блоков) и снова запущен — все календарные % сохранены!'
          : 'Календарное время перемотано на +' + addDays + ' дн.'
      );
    } else if (action === 'reset-simulation') {
      state.simulatedDays = 0;
      state.simulatedDowntimeDays = 0;
      render();
      showToast('Симуляция календарного времени сброшена');
    } else if (action === 'capitalize-interest') {
      const piggy = state.piggyBanks.find(function (p) { return p.id === state.selectedPiggyId; });
      if (!piggy) return;
      const m = computePiggyMetrics(piggy);
      if (m.pendingInterest <= 0) return;
      const effIso = new Date(getEffectiveNowMs()).toISOString();
      piggy.principal = roundCents(piggy.principal + m.pendingInterest);
      piggy.capitalizedTotal = roundCents(piggy.capitalizedTotal + m.pendingInterest);
      piggy.lastAccrualIso = effIso;
      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: makeTxHash(),
        blockHeight: state.blockHeight,
        dateIso: effIso,
        memberId: piggy.ownerId,
        type: 'income',
        amount: m.pendingInterest,
        title: 'Капитализация процентов копилки «' + piggy.title + '»',
        categoryId: 'savings',
        comment: 'Календарное начисление ' + piggy.annualRatePct + '% годовых'
      });
      render();
      showToast('Начисленные +' + formatRub(m.pendingInterest, true) + ' добавлены к телу копилки');
    }
  });

  document.addEventListener('change', function (e) {
    const el = e.target;
    if (el.id === 'profile-select') {
      setActiveMember(el.value);
      render();
      showToast('Активный профиль: ' + getActiveMember().name);
      return;
    }

    const changeKind = el.getAttribute('data-change');
    if (!changeKind) return;

    if (changeKind === 'tx-filter-member') {
      state.txFilters.memberId = el.value;
      render();
    } else if (changeKind === 'tx-filter-denom') {
      state.txFilters.denom = el.value;
      render();
    } else if (changeKind === 'tx-filter-category') {
      state.txFilters.categoryId = el.value;
      render();
    } else if (changeKind === 'tx-filter-type') {
      state.txFilters.type = el.value;
      render();
    } else if (changeKind === 'transfer-modal-sync') {
      const form = el.closest('form');
      if (form) {
        const denom = form.elements.denom ? form.elements.denom.value : 'urub';
        const dm = getDenomMeta(denom);
        const toMember = form.elements.toId ? getMember(form.elements.toId.value) : null;
        const ibanInp = document.getElementById('transfer-to-iban');
        if (ibanInp && toMember) {
          ibanInp.value = formatIbanGroups(deriveFamilyIban(toMember.address, dm.code));
        }
        const lbl = document.getElementById('transfer-amount-label');
        if (lbl) lbl.textContent = 'Сумма перевода (' + dm.code + ' ' + dm.symbol + ')';
        const amtField = document.getElementById('transfer-amount-field');
        if (amtField) {
          amtField.step = dm.decimals === 0 ? '1' : '0.01';
          amtField.min = dm.decimals === 0 ? '1' : '0.01';
          if (dm.decimals === 0) {
            amtField.value = String(Math.max(1, Math.round(Number(amtField.value) || 25)));
          }
        }
        const fromSel = form.elements.fromId;
        if (fromSel) {
          Array.prototype.forEach.call(fromSel.options, function (opt) {
            const m = getMember(opt.value);
            opt.textContent =
              m.name + ' — доступно ' + formatDenomRaw(getMemberRawBalance(m, denom), denom, false);
          });
        }
      }
    } else if (changeKind === 'save-tx-category') {
      const txId = el.getAttribute('data-tx-id');
      const tx = state.transactions.find(function (t) { return t.id === txId; });
      if (tx && CATEGORIES[el.value]) {
        tx.categoryId = el.value;
        tx.signedById = getActiveMember().id;
        state.editingCategoryTxId = null;
        render();
        showToast('Категория обновлена: ' + CATEGORIES[el.value].name);
      }
    } else if (changeKind === 'convert-dest') {
      state.convertDestination = el.value;
      render();
    } else if (changeKind === 'qr-receive-currency') {
      const nextCur = CURRENCIES[el.value] || CURRENCIES.RUB;
      state.qrReceive.currency = nextCur.code;
      if (nextCur.decimals === 0 && state.qrReceive.amount && state.qrReceive.amount.indexOf('.') !== -1) {
        state.qrReceive.amount = String(Math.max(1, Math.round(Number(state.qrReceive.amount) || 50)));
      }
      openQrReceiveModal();
    } else if (changeKind === 'qr-scan-file') {
      const f = el.files && el.files[0];
      if (f) decodeQrFromUploadedFile(f);
      el.value = '';
    } else if (changeKind === 'tasks-child-filter') {
      state.tasksSelectedChildFilter = el.value;
      render();
    } else if (changeKind === 'task-reward-denom') {
      const denom = el.value;
      const meta = REWARD_DENOMS[denom] || REWARD_DENOMS.ubonus;
      const amtInput = document.querySelector('[data-testid="task-reward-amount-input"]');
      const lbl = document.getElementById('task-reward-amount-label');
      const hint = document.getElementById('task-reward-source-hint');
      const active = getActiveMember();
      if (amtInput) {
        if (meta.decimals === 0) {
          amtInput.step = '1';
          amtInput.min = '1';
          const cur = Math.round(Number(amtInput.value) || 50);
          amtInput.value = String(Math.max(1, cur));
        } else {
          amtInput.step = '0.01';
          amtInput.min = '0.01';
          if (denom === 'urub') {
            amtInput.value = '200.00';
          } else {
            amtInput.value = '10.00';
          }
        }
      }
      if (lbl) {
        lbl.textContent =
          meta.decimals === 0
            ? 'Размер награды (целые ★)'
            : 'Размер награды (' + meta.code + ' ' + meta.symbol + ', шаг 0.01)';
      }
      if (hint) {
        if (meta.decimals === 0) {
          hint.innerHTML =
            'Выплата при приёмке: из бонусного пула контракта family-core (доступно <strong>' +
            state.treasuryReserves.bonusEmissionPool.toLocaleString('ru-RU') +
            ' ★</strong>).';
        } else {
          hint.innerHTML =
            'Выплата при приёмке: с вашего валютного счёта ' +
            escapeHtml(meta.code) +
            ' (<strong>' +
            escapeHtml(active.name) +
            '</strong>, сейчас доступно <strong>' +
            escapeHtml(formatDenomRaw(getMemberRawBalance(active, denom), denom, false)) +
            '</strong>).';
        }
      }
    }
  });

  document.addEventListener('input', function (e) {
    const el = e.target;
    const inputKind = el.getAttribute('data-input');
    if (!inputKind) return;

    if (inputKind === 'auth-pin-field') {
      state.auth.pinBuffer = String(el.value || '').replace(/[^0-9]/g, '').slice(0, 6);
      el.value = state.auth.pinBuffer;
    } else if (inputKind === 'qr-receive-amount') {
      state.qrReceive.amount = el.value;
      refreshQrReceiveStageInPlace();
    } else if (inputKind === 'qr-receive-memo') {
      state.qrReceive.memo = el.value;
      refreshQrReceiveStageInPlace();
    } else if (inputKind === 'tx-filter-search') {
      state.txFilters.search = el.value;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      render();
      const restored = document.querySelector('[data-input="tx-filter-search"]');
      if (restored) {
        restored.focus();
        try {
          restored.setSelectionRange(start, end);
        } catch (_) {}
      }
    } else if (inputKind === 'bonus-slider' || inputKind === 'bonus-number') {
      const kid = getMember(state.kidsSelectedChildId);
      const val = Math.max(0, Math.min(kid.bonuses, Number(el.value) || 0));
      state.convertBonusAmount = val;
      const slider = document.querySelector('[data-input="bonus-slider"]');
      const numInput = document.querySelector('[data-input="bonus-number"]');
      const preview = document.querySelector('[data-testid="convert-rub-preview"]');
      const btn = document.querySelector('[data-testid="convert-submit-btn"]');
      if (slider && slider !== el) slider.value = String(val);
      if (numInput && numInput !== el) numInput.value = String(val);
      if (preview) preview.textContent = '+' + formatRub(val * BONUS_RATE_RUB, false);
      if (btn) {
        btn.disabled = val <= 0 || kid.bonuses <= 0;
        btn.textContent =
          'Конвертировать ' + val + ' ★ → ' + formatRub(val * BONUS_RATE_RUB, false);
      }
    }
  });

  document.addEventListener('submit', function (e) {
    const form = e.target;
    const kind = form.getAttribute('data-submit');
    if (!kind) return;
    e.preventDefault();

    // 1. Auth forms
    if (kind === 'auth-login-form') {
      const login = String(form.elements.login.value || '').trim().toLowerCase();
      const pwd = String(form.elements.password.value || '');
      const member = state.members.find(function (m) {
        return m.login.toLowerCase() === login || m.name.toLowerCase() === login;
      });
      if (!member) {
        state.auth.errorMessage = 'Пользователь «' + login + '» не найден на домашнем сервере.';
        render();
        return;
      }
      if (member.role === 'child') {
        state.auth.errorMessage = 'Для детского профиля используйте вкладку «Детям (PIN)».';
        render();
        return;
      }
      if (pwd.length < 4) {
        state.auth.errorMessage = 'Неверный пароль (минимум 4 символа в демо).';
        render();
        return;
      }
      loginAsMember(
        member.id,
        'Вход выполнен: ' + member.name + ' (' + getRoleTitle(member.role, true) + ')'
      );
    } else if (kind === 'auth-kid-pin-form') {
      const kid = state.members.find(function (m) {
        return m.id === state.auth.selectedKidId && m.role === 'child';
      });
      const pin = String(form.elements.pin.value || state.auth.pinBuffer || '').trim();
      if (!kid) return;
      if (state.auth.pinFailedAttempts >= 5) {
        state.auth.errorMessage =
          'Превышено число попыток ввода PIN (защита от перебора). Попросите Родителя-администратора сбросить PIN.';
        render();
        return;
      }
      if (pin !== String(kid.pinCode)) {
        state.auth.pinFailedAttempts += 1;
        state.auth.pinBuffer = '';
        state.auth.errorMessage =
          'Неверный PIN-код для ' +
          kid.name +
          ' (попытка ' +
          state.auth.pinFailedAttempts +
          '/5; демо-PIN: ' +
          kid.pinCode +
          ').';
        render();
        return;
      }
      state.auth.pinFailedAttempts = 0;
      loginAsMember(kid.id, 'Привет, ' + kid.name + '! Вход по PIN выполнен');
    } else if (kind === 'auth-kid-invite-form') {
      const code = String(form.elements.inviteCode.value || '').trim().toUpperCase();
      const name = String(form.elements.displayName.value || '').trim();
      const pin = String(form.elements.pin.value || '').trim();
      if (!/^[0-9]{4,6}$/.test(pin)) {
        state.auth.errorMessage = 'Детский PIN должен состоять из 4–6 цифр.';
        render();
        return;
      }
      const inv = state.invites.find(function (it) {
        return it.code.toUpperCase() === code && it.status === 'active';
      });
      if (!inv) {
        state.auth.errorMessage = 'Инвайт-код «' + code + '» не найден или уже использован.';
        render();
        return;
      }
      const id = 'kid-' + Date.now();
      const addr = makeBech32Address(id + '-' + name);
      const newKid = {
        id: id,
        login: name.toLowerCase().replace(/[^a-zа-я0-9]/gi, '') || id,
        name: name,
        relation: 'Ребёнок',
        role: 'child',
        subtitle: 'Ребёнок • новый кошелёк',
        avatar: makeInitials(name),
        color: '#0d9488',
        address: addr,
        authMethods: ['pin'],
        googleEmail: null,
        pinCode: pin,
        dailyLimitRub: inv.dailyLimitRub || 800,
        balance: 0,
        bonuses: 25,
        fxBalances: { USD: 0, EUR: 0 }
      };
      state.members.push(newKid);
      inv.status = 'used';
      inv.usedByAddress = addr;
      state.blockHeight += 1;
      loginAsMember(
        newKid.id,
        'Создан детский профиль ' + newKid.name + ' и привязан кошелёк ' + shortenAddress(addr)
      );
    } else if (kind === 'auth-invite-form') {
      const code = String(form.elements.inviteCode.value || '').trim().toUpperCase();
      const name = String(form.elements.displayName.value || '').trim();
      const relation = String(form.elements.relation.value || '').trim() || 'Член семьи';
      const login = String(form.elements.login.value || '').trim().toLowerCase();
      const inv = state.invites.find(function (it) {
        return it.code.toUpperCase() === code && it.status === 'active';
      });
      if (!inv) {
        state.auth.errorMessage = 'Одноразовый код «' + code + '» не найден или уже погашен.';
        render();
        return;
      }
      if (state.auth.inviteAuthMethod === 'google' && !state.auth.googleOAuthEnabled) {
        state.auth.errorMessage =
          'В режиме LAN без GOOGLE_CLIENT_ID привязка Google недоступна. Выберите «Локальный пароль / PIN» или включите OAuth в панели стенда.';
        render();
        return;
      }
      const secretVal = form.elements.secret ? String(form.elements.secret.value || '').trim() : '';
      const isChildRole = inv.role === 'child';
      if (isChildRole && state.auth.inviteAuthMethod === 'password' && !/^[0-9]{4,6}$/.test(secretVal)) {
        state.auth.errorMessage = 'Для детского инвайт-кода укажите PIN из 4–6 цифр.';
        render();
        return;
      }
      const id = 'mem-' + Date.now();
      const addr = makeBech32Address(id + '-' + login);
      const newMember = {
        id: id,
        login: login || id,
        name: name,
        relation: relation,
        role: inv.role,
        subtitle: getRoleTitle(inv.role, false),
        avatar: makeInitials(name),
        color: isChildRole ? '#059669' : '#4f46e5',
        address: addr,
        authMethods:
          state.auth.inviteAuthMethod === 'google'
            ? ['google']
            : isChildRole
            ? ['pin']
            : ['password'],
        googleEmail: state.auth.inviteAuthMethod === 'google' ? login + '@gmail.com' : null,
        pinCode: isChildRole ? (secretVal || '1234') : null,
        dailyLimitRub: isChildRole ? (inv.dailyLimitRub || 800) : null,
        balance: 0,
        bonuses: isChildRole ? 20 : 0,
        fxBalances: { USD: 0, EUR: 0 }
      };
      state.members.push(newMember);
      inv.status = 'used';
      inv.usedByAddress = addr;
      state.blockHeight += 1;
      loginAsMember(
        newMember.id,
        'Участник ' + newMember.name + ' зарегистрирован! Кошелёк: ' + shortenAddress(addr)
      );
    } else if (kind === 'auth-setup-form') {
      const bankTitle = String(form.elements.bankTitle.value || '').trim();
      const adminName = String(form.elements.adminName.value || '').trim();
      const adminLogin = String(form.elements.adminLogin.value || '').trim().toLowerCase();
      const initialMint = Math.max(0, roundCents(Number(form.elements.initialMint.value) || 0));
      const addr = makeBech32Address('fresh-admin-' + adminLogin + '-' + Date.now());
      const adminId = 'admin-' + Date.now();
      const freshAdmin = {
        id: adminId,
        login: adminLogin || 'admin',
        name: adminName || 'Администратор',
        relation: 'Основатель семьи',
        role: 'admin',
        subtitle: 'Родитель-администратор • «Центробанк»',
        avatar: makeInitials(adminName || 'АД'),
        color: '#2563eb',
        address: addr,
        authMethods: ['password'],
        googleEmail: null,
        pinCode: null,
        dailyLimitRub: null,
        balance: initialMint,
        bonuses: 0,
        fxBalances: { USD: 0, EUR: 0 }
      };
      state.familyBankTitle = bankTitle || 'Семейный банк';
      state.auth.serverInitialized = true;
      state.members = [freshAdmin];
      state.piggyBanks = [
        {
          id: 'piggy-family',
          ownerId: adminId,
          title: 'Семейный резервный вклад',
          badge: 'Общая семейная копилка',
          principal: 0,
          target: 100000,
          annualRatePct: 12,
          lastAccrualIso: BASE_NOW_ISO,
          capitalizedTotal: 0,
          targetDateHint: '2027'
        }
      ];
      state.selectedPiggyId = 'piggy-family';
      state.tasks = [];
      state.tasksError = null;
      state.bonusLog = [];
      state.invites = [];
      state.treasuryReserves = {
        totalMintedRub: initialMint,
        interestReserveRub: 0,
        redemptionReserveRub: 0,
        bonusEmissionPool: 0
      };
      state.transactions =
        initialMint > 0
          ? [
              {
                id: 'tx-' + Date.now(),
                txHash: makeTxHash(),
                blockHeight: state.blockHeight,
                dateIso: BASE_NOW_ISO,
                memberId: adminId,
                type: 'mint',
                amount: initialMint,
                title: 'Первичная эмиссия Центробанка при инициализации узла',
                categoryId: 'mint',
                comment: 'Создание казны ' + state.familyBankTitle
              }
            ]
          : [];
      state.treasuryLog = [
        {
          id: 'cb-init',
          txHash: makeTxHash(),
          blockHeight: state.blockHeight,
          dateLabel: 'Только что',
          kind: 'mint',
          title: 'Инициализация Центробанка и выпуск стартовой казны',
          amountLabel: '+' + formatRub(initialMint, false)
        }
      ];
      loginAsMember(
        adminId,
        'Сервер инициализирован! Роль «Центробанк» и кошелёк ' + shortenAddress(addr) + ' созданы'
      );
    }

    // 2. Central Bank & Family Management forms
    else if (kind === 'treasury-mint-form') {
      if (!isAdminMode()) return;
      const admin = getActiveMember();
      const amount = roundCents(Number(form.elements.amount.value) || 0);
      const comment = String(form.elements.comment.value || '').trim();
      if (amount <= 0) return;
      admin.balance = roundCents(admin.balance + amount);
      state.treasuryReserves.totalMintedRub = roundCents(
        state.treasuryReserves.totalMintedRub + amount
      );
      const txHash = makeTxHash();
      const effIso = new Date(getEffectiveNowMs()).toISOString();
      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: txHash,
        blockHeight: state.blockHeight,
        dateIso: effIso,
        memberId: admin.id,
        type: 'mint',
        amount: amount,
        title: 'Эмиссия валюты Центробанком (MsgMint → ' + admin.name + ')',
        categoryId: 'mint',
        comment: comment
      });
      state.treasuryLog.unshift({
        id: 'cb-' + Date.now(),
        txHash: txHash,
        blockHeight: state.blockHeight,
        dateLabel: 'Только что',
        kind: 'mint',
        title: comment || 'Выпуск валюты себе в казну (MsgMint)',
        amountLabel: '+' + formatRub(amount, false)
      });
      closeModal();
      render();
      showToast('Выпущено +' + formatRub(amount, false) + ' на ваш счёт Центробанка');
    } else if (kind === 'treasury-distribute-form') {
      if (!isAdminMode()) return;
      const admin = getActiveMember();
      const comment = String(form.elements.comment.value || '').trim();
      const transfers = [];
      let totalDist = 0;
      state.members.forEach(function (m) {
        if (m.id === admin.id) return;
        const field = form.elements['dist_' + m.id];
        const val = field ? roundCents(Number(field.value) || 0) : 0;
        if (val > 0) {
          transfers.push({ member: m, amount: val });
          totalDist = roundCents(totalDist + val);
        }
      });
      if (transfers.length === 0 || totalDist <= 0) {
        showToast('Укажите положительную сумму хотя бы для одного члена семьи');
        return;
      }
      if (admin.balance < totalDist) {
        showToast(
          'Недостаточно средств на счёте Центробанка (' +
            formatRub(admin.balance, false) +
            ') для распределения ' +
            formatRub(totalDist, false) +
            '. Сначала выполните выпуск (MsgMint).'
        );
        return;
      }
      admin.balance = roundCents(admin.balance - totalDist);
      const effIso = new Date(getEffectiveNowMs()).toISOString();
      const batchTxHash = makeTxHash();
      transfers.forEach(function (tr, idx) {
        tr.member.balance = roundCents(tr.member.balance + tr.amount);
        state.transactions.unshift({
          id: 'tx-' + Date.now() + '-' + idx,
          txHash: batchTxHash,
          blockHeight: state.blockHeight,
          dateIso: effIso,
          memberId: admin.id,
          toMemberId: tr.member.id,
          type: 'transfer',
          amount: tr.amount,
          title: 'Распределение Центробанка → ' + tr.member.name,
          categoryId: 'transfer',
          comment: comment
        });
      });
      state.treasuryLog.unshift({
        id: 'cb-' + Date.now(),
        txHash: batchTxHash,
        blockHeight: state.blockHeight,
        dateLabel: 'Только что',
        kind: 'distribute',
        title:
          'Распределение «себе → семье» (' +
          transfers.map(function (t) { return t.member.name; }).join(', ') +
          ')',
        amountLabel: formatRub(totalDist, false)
      });
      render();
      showToast(
        'Распределено ' +
          formatRub(totalDist, false) +
          ' между ' +
          transfers.length +
          ' членами семьи'
      );
    } else if (kind === 'treasury-reserve-form') {
      if (!isAdminMode()) return;
      const admin = getActiveMember();
      const rKind = form.elements.reserveKind.value;
      const amount = Math.max(1, roundCents(Number(form.elements.amount.value) || 0));
      const txHash = makeTxHash();
      if (rKind === 'bonus_pool') {
        const stars = Math.round(amount);
        state.treasuryReserves.bonusEmissionPool += stars;
        state.treasuryLog.unshift({
          id: 'cb-' + Date.now(),
          txHash: txHash,
          blockHeight: state.blockHeight,
          dateLabel: 'Только что',
          kind: 'reserve',
          title: 'Пополнение пула бонусов заданий (FundBonusPool)',
          amountLabel: '+' + stars + ' ★'
        });
        render();
        showToast('Пул бонусов пополнен на +' + stars + ' ★');
        return;
      }
      if (admin.balance < amount) {
        showToast('Недостаточно ₽ на счёте Центробанка для пополнения резерва');
        return;
      }
      admin.balance = roundCents(admin.balance - amount);
      if (rKind === 'interest') {
        state.treasuryReserves.interestReserveRub = roundCents(
          state.treasuryReserves.interestReserveRub + amount
        );
      } else {
        state.treasuryReserves.redemptionReserveRub = roundCents(
          state.treasuryReserves.redemptionReserveRub + amount
        );
      }
      state.treasuryLog.unshift({
        id: 'cb-' + Date.now(),
        txHash: txHash,
        blockHeight: state.blockHeight,
        dateLabel: 'Только что',
        kind: 'reserve',
        title:
          rKind === 'interest'
            ? 'Пополнение процентного резерва вкладов (FundInterestReserve)'
            : 'Пополнение резерва выкупа бонусов (FundRedemptionReserve)',
        amountLabel: '+' + formatRub(amount, false)
      });
      render();
      showToast('Резерв смарт-контракта пополнен на ' + formatRub(amount, false));
    } else if (kind === 'modal-add-member') {
      if (!isAdminMode()) return;
      const name = String(form.elements.name.value || '').trim();
      const relation = String(form.elements.relation.value || '').trim();
      const role = form.elements.role.value === 'parent' ? 'parent' : 'child';
      const login = String(form.elements.login.value || '').trim().toLowerCase();
      const secret = String(form.elements.secret.value || '').trim();
      const limit = Math.max(100, Number(form.elements.dailyLimit.value) || 800);
      if (!name || !login) return;
      if (role === 'child' && !/^[0-9]{4,6}$/.test(secret)) {
        showToast('Для роли «Ребёнок» укажите PIN из 4–6 цифр');
        return;
      }
      const id = 'member-' + Date.now();
      const addr = makeBech32Address(id + '-' + login);
      state.members.push({
        id: id,
        login: login,
        name: name,
        relation: relation,
        role: role,
        subtitle: getRoleTitle(role, false),
        avatar: makeInitials(name),
        color: role === 'child' ? '#059669' : '#7c3aed',
        address: addr,
        authMethods: role === 'child' ? ['pin'] : ['password'],
        googleEmail: null,
        pinCode: role === 'child' ? secret : null,
        dailyLimitRub: role === 'child' ? limit : null,
        balance: 0,
        bonuses: 0,
        fxBalances: { USD: 0, EUR: 0 }
      });
      state.blockHeight += 1;
      closeModal();
      render();
      showToast('Добавлен участник ' + name + ' с кошельком ' + shortenAddress(addr));
    } else if (kind === 'modal-create-invite') {
      if (!isAdminMode()) return;
      const hintName = String(form.elements.hintName.value || '').trim();
      const role = form.elements.role.value === 'child' ? 'child' : 'parent';
      const dailyLimit = role === 'child' ? Math.max(100, Number(form.elements.dailyLimit.value) || 800) : null;
      const suffix = String(1000 + ((state.blockHeight * 73 + state.invites.length * 19) % 8999));
      const code = (role === 'child' ? 'KID-' : 'FAM-') + suffix;
      state.invites.unshift({
        code: code,
        role: role,
        hintName: hintName,
        dailyLimitRub: dailyLimit,
        status: 'active',
        createdByLabel: getActiveMember().name + ' • только что'
      });
      closeModal();
      render();
      showToast('Выпущен одноразовый инвайт-код: ' + code);
    } else if (kind === 'modal-reset-pin') {
      if (!isAdminMode()) return;
      const kid = getMember(form.getAttribute('data-member-id'));
      const newPin = String(form.elements.newPin.value || '').trim();
      if (!/^[0-9]{4,6}$/.test(newPin)) {
        showToast('PIN должен состоять из 4–6 цифр');
        return;
      }
      kid.pinCode = newPin;
      state.auth.pinFailedAttempts = 0;
      closeModal();
      render();
      showToast('Новый PIN для ' + kid.name + ' сохранён');
    } else if (kind === 'modal-edit-limit') {
      if (!isAdminMode()) return;
      const kid = getMember(form.getAttribute('data-member-id'));
      const lim = Math.max(50, Math.round(Number(form.elements.dailyLimit.value) || 1000));
      kid.dailyLimitRub = lim;
      state.blockHeight += 1;
      closeModal();
      render();
      showToast('Дневной лимит ' + kid.name + ' обновлён: ' + formatRub(lim, false) + '/день');
    }

    // 3. Phase 1 existing forms
    else if (kind === 'save-tx-comment') {
      const txId = form.getAttribute('data-tx-id');
      const tx = state.transactions.find(function (t) { return t.id === txId; });
      if (tx) {
        tx.comment = (form.elements.comment.value || '').trim();
        tx.signedById = tx.comment ? getActiveMember().id : null;
        state.editingCommentTxId = null;
        render();
        showToast(tx.comment ? 'Подпись к операции сохранена' : 'Подпись удалена');
      }
    } else if (kind === 'modal-account-mint') {
      if (!isAdminMode()) return;
      const targetMember = form.elements.targetMemberId
        ? getMember(form.elements.targetMemberId.value)
        : getActiveMember();
      const denom = form.elements.denom && DENOM_META[form.elements.denom.value]
        ? form.elements.denom.value
        : 'urub';
      const dm = getDenomMeta(denom);
      const rawNum = Number(form.elements.amount.value) || 0;
      const comment = String(form.elements.comment.value || '').trim();
      const amountRaw = dm.decimals === 0 ? Math.round(rawNum) : Math.round(roundCents(rawNum) * 100);
      if (amountRaw <= 0) {
        showToast('Введите сумму эмиссии больше нуля');
        return;
      }
      adjustMemberRawBalance(targetMember, denom, amountRaw);
      if (denom === 'urub') {
        state.treasuryReserves.totalMintedRub = roundCents(
          state.treasuryReserves.totalMintedRub + amountRaw / 100
        );
      }
      const txHash = makeTxHash();
      const effIso = new Date(getEffectiveNowMs()).toISOString();
      const label = formatDenomRaw(amountRaw, denom, true);
      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: txHash,
        blockHeight: state.blockHeight,
        dateIso: effIso,
        memberId: targetMember.id,
        type: 'mint',
        denom: denom,
        amountRaw: amountRaw,
        amount: denom === 'urub' ? roundCents(amountRaw / 100) : 0,
        title: 'Эмиссия Центробанка (' + dm.code + ') → ' + targetMember.name,
        categoryId: 'mint',
        comment: comment,
        signedById: getActiveMember().id
      });
      state.treasuryLog.unshift({
        id: 'cb-' + Date.now(),
        txHash: txHash,
        blockHeight: state.blockHeight,
        dateLabel: 'Только что',
        kind: 'mint',
        title: (comment || 'MsgMint') + ' → ' + targetMember.name + ' (' + dm.code + ')',
        amountLabel: label
      });
      state.blockHeight += 1;
      closeModal();
      render();
      showToast('Выпущено ' + label + ' на счёт ' + targetMember.name);
    } else if (kind === 'modal-create-task') {
      if (!isAdultMode()) return;
      const errEl = document.getElementById('create-task-modal-error');
      const showModalError = function (msg) {
        if (errEl) {
          errEl.textContent = msg;
          errEl.hidden = false;
        } else {
          showToast(msg);
        }
      };

      const title = String(form.elements.title.value || '').trim();
      const description = String(form.elements.description.value || '').trim();
      const assigneeRaw = form.elements.assignee.value;
      const denom = REWARD_DENOMS[form.elements.rewardDenom.value]
        ? form.elements.rewardDenom.value
        : 'ubonus';
      const recurrence = RECURRENCE_META[form.elements.recurrence.value]
        ? form.elements.recurrence.value
        : 'one_time';
      const dueDateVal = String(form.elements.dueDate.value || '').trim();
      const rawInputNum = Number(form.elements.rewardAmount.value);

      if (!title) {
        showModalError('Укажите название задания.');
        return;
      }
      if (!Number.isFinite(rawInputNum) || rawInputNum <= 0) {
        showModalError('Размер награды должен быть больше нуля.');
        return;
      }

      let rewardAmountRaw = 0;
      if (REWARD_DENOMS[denom].decimals === 0) {
        if (Math.abs(rawInputNum - Math.round(rawInputNum)) > 1e-9) {
          showModalError('Награда в бонусах ★ должна быть целым числом.');
          return;
        }
        rewardAmountRaw = Math.round(rawInputNum);
      } else {
        rewardAmountRaw = Math.round(rawInputNum * 100);
      }
      if (rewardAmountRaw <= 0) {
        showModalError('Минимальный размер награды — 1 ★ или 0.01 в выбранной валюте.');
        return;
      }

      const assigneeId = assigneeRaw === 'any' ? null : getMember(assigneeRaw).id;
      const dueIso = dueDateVal ? dueDateVal + 'T18:00:00Z' : null;
      const newTask = {
        id: 'task-' + Date.now(),
        title: title,
        description: description,
        createdById: getActiveMember().id,
        assigneeId: assigneeId,
        fixedAssigneeId: assigneeId,
        isOpenPool: !assigneeId,
        rewardDenom: denom,
        rewardAmountRaw: rewardAmountRaw,
        recurrence: recurrence,
        completedCount: 0,
        dueIso: dueIso,
        status: assigneeId ? 'in_progress' : 'open',
        submissionNote: '',
        rejectReason: '',
        lastApprovedLabel: ''
      };

      state.tasks.unshift(newTask);
      state.blockHeight += 1;
      state.tasksError = null;
      if (state.tasksParentFilter === 'review' || state.tasksParentFilter === 'done') {
        state.tasksParentFilter = 'all';
      }
      if (
        state.tasksSelectedChildFilter !== 'all' &&
        ((assigneeId && state.tasksSelectedChildFilter !== assigneeId) ||
          (!assigneeId && state.tasksSelectedChildFilter !== 'any'))
      ) {
        state.tasksSelectedChildFilter = 'all';
      }
      closeModal();
      render();
      showToast(
        'Создано задание «' +
          title +
          '» (' +
          formatDenomRaw(rewardAmountRaw, denom, true) +
          ')'
      );
    } else if (kind === 'modal-submit-task') {
      const active = getActiveMember();
      if (active.role !== 'child') return;
      const taskId = form.getAttribute('data-task-id');
      const task = state.tasks.find(function (t) { return t.id === taskId; });
      if (!task || task.assigneeId !== active.id) return;
      const note = String(form.elements.note.value || '').trim();
      task.status = 'submitted';
      task.submissionNote = note || 'Задание выполнено!';
      task.rejectReason = '';
      state.blockHeight += 1;
      closeModal();
      render();
      showToast('Отправлено родителям на проверку!');
    } else if (kind === 'modal-reject-task') {
      if (!isAdultMode()) return;
      const taskId = form.getAttribute('data-task-id');
      const task = state.tasks.find(function (t) { return t.id === taskId; });
      if (!task || task.status !== 'submitted') return;
      const reason = String(form.elements.reason.value || '').trim();
      if (!reason) {
        showToast('Укажите короткий комментарий, что именно нужно доделать');
        return;
      }
      task.status = 'in_progress';
      task.rejectReason = reason + ' (' + getActiveMember().name + ')';
      state.tasksError = null;
      state.blockHeight += 1;
      closeModal();
      render();
      showToast('Задание возвращено ребёнку на доработку');
    } else if (kind === 'convert-bonuses') {
      const kid = getMember(state.kidsSelectedChildId);
      const bonuses = Math.max(0, Math.min(kid.bonuses, Number(state.convertBonusAmount) || 0));
      if (bonuses <= 0) return;
      const rub = bonuses * BONUS_RATE_RUB;
      kid.bonuses -= bonuses;
      const effIso = new Date(getEffectiveNowMs()).toISOString();

      if (state.convertDestination === 'piggy') {
        const piggy =
          state.piggyBanks.find(function (p) { return p.ownerId === kid.id; }) ||
          state.piggyBanks[0];
        const pm = computePiggyMetrics(piggy);
        piggy.principal = roundCents(piggy.principal + pm.pendingInterest + rub);
        piggy.capitalizedTotal = roundCents(piggy.capitalizedTotal + pm.pendingInterest);
        piggy.lastAccrualIso = effIso;
      } else {
        kid.balance = roundCents(kid.balance + rub);
      }

      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: makeTxHash(),
        blockHeight: state.blockHeight,
        dateIso: effIso,
        memberId: kid.id,
        type: 'bonus',
        denom: 'urub',
        amountRaw: Math.round(roundCents(rub) * 100),
        bonusSpentRaw: bonuses,
        destination: state.convertDestination,
        amount: rub,
        title:
          'Конвертация ' +
          bonuses +
          ' ★ в рубли' +
          (state.convertDestination === 'piggy' ? ' (в копилку)' : ''),
        categoryId: 'bonus',
        comment: 'Обмен бонусов по курсу 1 ★ = ' + BONUS_RATE_RUB + ' ₽',
        signedById: getActiveMember().id
      });

      state.bonusLog.unshift({
        id: 'bl-' + Date.now(),
        childId: kid.id,
        dateLabel: 'Только что',
        text:
          'Конвертация ' +
          bonuses +
          ' ★ → +' +
          formatRub(rub, false) +
          (state.convertDestination === 'piggy' ? ' в копилку под %' : ' на карманный счёт'),
        delta: -bonuses
      });

      state.convertBonusAmount = Math.min(50, kid.bonuses);
      render();
      showToast('Конвертировано ' + bonuses + ' ★ → +' + formatRub(rub, false));
    } else if (kind === 'modal-transfer') {
      const from = getMember(form.elements.fromId.value);
      const to = getMember(form.elements.toId.value);
      const denom =
        form.elements.denom && DENOM_META[form.elements.denom.value]
          ? form.elements.denom.value
          : 'urub';
      const dm = getDenomMeta(denom);
      const rawInput = Number(form.elements.amount.value) || 0;
      const amountRaw =
        dm.decimals === 0 ? Math.round(rawInput) : Math.round(roundCents(rawInput) * 100);
      const comment = (form.elements.comment.value || '').trim();
      if (from.id === to.id) {
        showToast('Выберите разных отправителя и получателя');
        return;
      }
      if (amountRaw <= 0 || getMemberRawBalance(from, denom) < amountRaw) {
        showToast('Недостаточно средств (' + dm.code + ') на счёте отправителя');
        return;
      }
      adjustMemberRawBalance(from, denom, -amountRaw);
      adjustMemberRawBalance(to, denom, +amountRaw);
      const formattedAmt = formatDenomRaw(amountRaw, denom, false);
      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: makeTxHash(),
        blockHeight: state.blockHeight,
        dateIso: new Date(getEffectiveNowMs()).toISOString(),
        memberId: from.id,
        toMemberId: to.id,
        type: 'transfer',
        denom: denom,
        amountRaw: amountRaw,
        amount: denom === 'urub' ? roundCents(amountRaw / 100) : 0,
        title: 'Перевод для ' + to.name + ' (от ' + from.name + ')',
        categoryId: 'transfer',
        comment: comment,
        signedById: comment ? getActiveMember().id : null
      });
      closeModal();
      render();
      showToast('Перевод ' + formattedAmt + ' для ' + to.name + ' выполнен');
    } else if (kind === 'modal-bonus') {
      const kid = getMember(form.elements.childId.value);
      const bonuses = Math.max(1, Math.round(Number(form.elements.bonuses.value) || 0));
      const reason = (form.elements.reason.value || '').trim();
      kid.bonuses += bonuses;
      state.blockHeight += 1;
      state.bonusLog.unshift({
        id: 'bl-' + Date.now(),
        childId: kid.id,
        dateLabel: 'Только что',
        text: reason + ' (' + getActiveMember().name + ')',
        delta: +bonuses
      });
      closeModal();
      render();
      showToast('Начислено +' + bonuses + ' ★ для ' + kid.name);
    } else if (kind === 'modal-piggy') {
      const piggy = state.piggyBanks.find(function (p) {
        return p.id === form.elements.piggyId.value;
      });
      const payer = getMember(form.elements.fromId.value);
      const amount = roundCents(Number(form.elements.amount.value) || 0);
      if (!piggy || amount <= 0 || payer.balance < amount) {
        showToast('Недостаточно средств на выбранном счёте');
        return;
      }
      const pm = computePiggyMetrics(piggy);
      const effIso = new Date(getEffectiveNowMs()).toISOString();
      payer.balance = roundCents(payer.balance - amount);
      piggy.principal = roundCents(piggy.principal + pm.pendingInterest + amount);
      piggy.capitalizedTotal = roundCents(piggy.capitalizedTotal + pm.pendingInterest);
      piggy.lastAccrualIso = effIso;

      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: makeTxHash(),
        blockHeight: state.blockHeight,
        dateIso: effIso,
        memberId: payer.id,
        type: 'savings',
        amount: amount,
        title: 'Пополнение копилки «' + piggy.title + '»',
        categoryId: 'savings',
        comment: 'Перевод под ' + piggy.annualRatePct + '% годовых'
      });
      closeModal();
      render();
      showToast('Копилка «' + piggy.title + '» пополнена на ' + formatRub(amount, false));
    } else if (kind === 'modal-expense') {
      const txType = form.elements.txType && form.elements.txType.value === 'income' ? 'income' : 'expense';
      const denom =
        form.elements.denom && DENOM_META[form.elements.denom.value] && form.elements.denom.value !== 'ubonus'
          ? form.elements.denom.value
          : 'urub';
      const dm = getDenomMeta(denom);
      const title = (form.elements.title.value || '').trim();
      const categoryId = form.elements.categoryId.value;
      const amount = roundCents(Number(form.elements.amount.value) || 0);
      const amountRaw = Math.round(amount * 100);
      const comment = (form.elements.comment.value || '').trim();
      const active = getActiveMember();
      if (!title || amountRaw <= 0) return;
      if (txType === 'expense' && getMemberRawBalance(active, denom) < amountRaw) {
        showToast('Недостаточно средств (' + dm.code + ') на счёте ' + active.name);
        return;
      }
      if (txType === 'expense' && denom === 'urub' && active.role === 'child' && active.dailyLimitRub) {
        const spentToday = getChildTodaySpent(active.id);
        if (spentToday + amount > active.dailyLimitRub) {
          showToast(
            'Превышен дневной лимит ребёнка (' +
              formatRub(active.dailyLimitRub, false) +
              '/день; уже потрачено ' +
              formatRub(spentToday, false) +
              ')'
          );
          return;
        }
      }
      adjustMemberRawBalance(active, denom, txType === 'income' ? +amountRaw : -amountRaw);
      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: makeTxHash(),
        blockHeight: state.blockHeight,
        dateIso: new Date(getEffectiveNowMs()).toISOString(),
        memberId: active.id,
        type: txType,
        denom: denom,
        amountRaw: amountRaw,
        amount: denom === 'urub' ? amount : 0,
        title: title,
        categoryId: txType === 'income' ? 'income' : categoryId,
        comment: comment,
        signedById: comment ? active.id : null
      });
      closeModal();
      render();
      showToast('Операция «' + title + '» (' + formatDenomRaw(amountRaw, denom, false) + ') отражена в выписке и ленте');
    } else if (kind === 'qr-scan-paste-form') {
      const raw = String(form.elements.payUrl.value || '').trim();
      state.qrScan.pasteValue = raw;
      handleDecodedQrPayload(raw);
    } else if (kind === 'qr-confirm-form') {
      const parsed = state.qrConfirm.parsed;
      if (!parsed || !parsed.ok) return;
      const active = getActiveMember();
      const cur = parsed.currencyMeta;
      const resolved = resolvePaymentRecipient(parsed);
      const rawAmt = String(form.elements.amount.value || '').trim();
      const rawMemo = String(form.elements.memo.value || '');
      state.qrConfirm.amountInput = rawAmt;
      state.qrConfirm.memoInput = rawMemo;

      if (resolved.isSelf) {
        state.qrConfirm.submitError = 'Перевод самому себе заблокирован — смените аккаунт отправителя.';
        renderQrConfirmModal();
        return;
      }
      const amtCheck = validateAmountForCurrency(rawAmt, cur);
      if (!amtCheck.ok || amtCheck.empty) {
        state.qrConfirm.submitError = amtCheck.empty ? 'Введите сумму перевода больше нуля.' : amtCheck.error;
        renderQrConfirmModal();
        return;
      }
      const memoCheck = validateMemoText(rawMemo);
      if (!memoCheck.ok) {
        state.qrConfirm.submitError = memoCheck.error;
        renderQrConfirmModal();
        return;
      }
      const avail = getMemberCurrencyBalance(active, cur.code);
      if (avail < amtCheck.amountNum) {
        state.qrConfirm.submitError =
          'Недостаточно средств на счёте (' +
          formatCurrencyAmount(avail, cur.code, cur.decimals > 0) +
          ') для отправки ' +
          formatCurrencyAmount(amtCheck.amountNum, cur.code, cur.decimals > 0) +
          '.';
        renderQrConfirmModal();
        return;
      }

      addMemberCurrencyBalance(active, cur.code, -amtCheck.amountNum);
      if (resolved.member) {
        addMemberCurrencyBalance(resolved.member, cur.code, +amtCheck.amountNum);
      }

      const recipientTitle = resolved.member
        ? resolved.member.name
        : shortenAddress(parsed.to);
      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: makeTxHash(),
        blockHeight: state.blockHeight,
        dateIso: new Date(getEffectiveNowMs()).toISOString(),
        memberId: active.id,
        toMemberId: resolved.member ? resolved.member.id : null,
        type: 'transfer',
        currency: cur.code,
        amount: amtCheck.amountNum,
        title: 'Перевод по QR → ' + recipientTitle + ' (от ' + active.name + ')',
        categoryId: 'transfer',
        comment: memoCheck.memo
      });

      closeModal();
      render();
      showToast(
        'Перевод по QR ' +
          formatCurrencyAmount(amtCheck.amountNum, cur.code, cur.decimals > 0) +
          ' для ' +
          recipientTitle +
          ' выполнен!'
      );
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      closeModal();
      if (state.editingCommentTxId || state.editingCategoryTxId) {
        state.editingCommentTxId = null;
        state.editingCategoryTxId = null;
        render();
      }
    }
  });

  function extractIncomingPayUrlFromLocation() {
    const loc = window.location;
    if (!loc) return '';
    const rawHash = String(loc.hash || '');
    const strippedHash = rawHash.replace(/^#\/?/, '');
    if (/^pay(\?|$)/i.test(strippedHash)) {
      return '#' + strippedHash;
    }
    const pathName = String(loc.pathname || '');
    if (/\/pay\/?$/i.test(pathName)) {
      return '/pay' + String(loc.search || '');
    }
    return '';
  }

  function applyLocationHash() {
    const incomingPay = extractIncomingPayUrlFromLocation();
    if (incomingPay) {
      const parsed = parsePaymentUrl(incomingPay);
      if (!state.isAuthenticated) {
        if (parsed.ok) {
          savePendingPayUrl(incomingPay);
          state.auth.errorMessage = '';
        } else {
          clearPendingPayUrl();
          state.auth.errorMessage = parsed.error;
          replaceCleanScreenUrl('auth');
        }
        render();
        return;
      }
      replaceCleanScreenUrl(state.activeScreen || 'dashboard');
      render();
      if (parsed.ok) {
        openQrConfirmModalFromUrl(incomingPay);
      } else {
        showToast(parsed.error);
      }
      return;
    }

    const h = (window.location.hash || '').replace(/^#\/?/, '');
    if (h === 'auth') {
      state.isAuthenticated = false;
      render();
      return;
    }
    const accountMatch = h.match(/^account(?:\/([A-Za-z0-9_-]+)(?:\/([A-Za-z0-9_-]+))?)?$/i);
    if (accountMatch) {
      state.auth.serverInitialized = true;
      state.isAuthenticated = true;
      const reqMemberId = accountMatch[1] || state.activeMemberId;
      const reqDenom = accountMatch[2] ? getDenomMeta(accountMatch[2]).denom : 'urub';
      state.accountView = {
        memberId: getMember(reqMemberId).id,
        denom: reqDenom,
        backScreen:
          state.activeScreen && state.activeScreen !== 'account' ? state.activeScreen : 'dashboard'
      };
      state.activeScreen = 'account';
      render();
      return;
    }
    if (h && SCREEN_META[h]) {
      state.auth.serverInitialized = true;
      state.isAuthenticated = true;
      state.activeScreen = h;
      render();
    }
  }

  window.addEventListener('hashchange', applyLocationHash);

  // Boot: open Auth screen by default; deep hash (#dashboard, #family, etc.) opens active demo session directly
  applyLocationHash();
  render();
})();
