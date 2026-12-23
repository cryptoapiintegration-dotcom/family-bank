'use strict';

(() => {
  const state = {
    addressPrefix: 'fbank',
    authStatus: null,
    authTab: 'login',
    kidSubmode: 'pin',
    selectedKidLoginId: null,
    pinInput: '',
    authError: '',
    inviteMethod: 'password',
    inviteCodePrefill: '',
    convertDenom: 'urub',

    dashboard: null,
    screen: 'dashboard',
    txSearch: '',
    txFilterKind: 'all',
    txFilterMemberId: '',
    txFilterDenom: 'all',
    txFilteredList: null,
    txFilterLoading: false,
    accountView: {
      memberId: '',
      denom: 'urub',
      prevScreen: 'dashboard',
      txs: [],
      loading: false,
      error: '',
      forbidden: false,
    },
    editingCommentKey: null,
    editingCatKey: null,

    reportPeriod: 'month',
    reportSlice: 'family',
    reportMemberId: '',
    reportData: null,

    selectedKidId: '',
    selectedVaultId: null,
    taskFilter: 'all',
    taskChildFilter: '',
    busyText: '',
    memberIbanDenom: {},
    transferResolveSeq: 0,
    transferResolved: null,

    qrReceive: {
      currency: 'RUB',
      amount: '',
      memo: '',
      recipientMode: 'iban',
      targetMemberId: '',
    },
    qrScan: {
      cameraActive: false,
      cameraDeniedReason: '',
      errorMessage: '',
      pasteValue: '',
    },
    qrConfirm: {
      resolved: null,
      rawUrl: '',
      amountInput: '',
      memoInput: '',
      errorMessage: '',
      submitting: false,
    },
  };

  let activeQrStream = null;
  let activeQrScanTimer = null;

  const SCREEN_META = {
    dashboard: ['Семейные балансы и обзор', 'Общий бюджет семьи, счета родителей и детей, быстрые операции'],
    account: ['Выписка счёта', 'Баланс, реквизиты IBAN, офлайн QR-код и отфильтрованная история операций'],
    treasury: ['Центробанк • Эмиссия', 'Выпуск валют (RUB, USD, EUR), распределение и резервы family-core'],
    family: ['Управление семьёй', 'Участники, привязанные кошельки FirmaChain, инвайт-коды и детские PIN'],
    transactions: ['Лента транзакций', 'Индексированные операции чейна и редактируемые категории/комментарии в SQLite WAL'],
    reports: ['Отчёты и траты', 'Аналитика за неделю, месяц и год с автоматическим исключением внутренних переводов'],
    tasks: ['Задания', 'Создание, выполнение с комментариями, приёмка и выплаты в бонусах и валютах FirmaChain'],
    kids: ['Детский кабинет', 'Балансы ребёнка, конвертация бонусов ubonus → urub и сводка заданий'],
    piggy: ['Копилка с %', 'Календарные проценты Actual/365 Fixed, устойчивые к простоям узла Raspberry Pi'],
  };

  const CURRENCY_META = {
    urub: { symbol: 'RUB', sign: '₽', name: 'Family Ruble', decimal: 2, label: 'Рубли (RUB)' },
    uusd: { symbol: 'USD', sign: '$', name: 'US Dollar', decimal: 2, label: 'Доллары (USD)' },
    ueur: { symbol: 'EUR', sign: '€', name: 'Euro', decimal: 2, label: 'Евро (EUR)' },
    ubonus: { symbol: 'BONUS', sign: '★', name: 'Family Bonus', decimal: 0, label: 'Бонусы (BONUS)' },
  };
  const CURRENCY_ORDER = ['urub', 'uusd', 'ueur', 'ubonus'];

  const DENOM_META = {
    ubonus: { code: 'BONUS', symbol: '★', decimals: 0, label: 'Бонусы (BONUS ★)' },
    urub: { code: 'RUB', symbol: '₽', decimals: 2, label: 'Рубли (RUB ₽)' },
    uusd: { code: 'USD', symbol: '$', decimals: 2, label: 'Доллары (USD $)' },
    ueur: { code: 'EUR', symbol: '€', decimals: 2, label: 'Евро (EUR €)' },
  };

  const OP_KIND_LABELS = {
    currency_create: 'Выпуск новой валюты',
    emission: 'Эмиссия (поступление)',
    burn: 'Списание / сжигание',
    transfer: 'Перевод в семье',
    expense: 'Внешняя трата',
    bonus_reward: 'Начисление бонусов',
    task_reward: 'Награда за задание',
    rate_update: 'Изменение курса бонусов',
    bonus_convert: 'Конвертация бонусов',
    vault_deposit: 'Пополнение копилки',
    vault_withdraw: 'Снятие из копилки',
    interest_payout: 'Выплата процентов',
  };

  function opKindLabel(kind) {
    return OP_KIND_LABELS[kind] || kind || 'Операция';
  }

  function parseCurrencyAmount(raw, denom = 'urub') {
    const meta = CURRENCY_META[denom] || CURRENCY_META.urub;
    if (meta.decimal === 0) {
      const s = String(raw || '').trim().replace(/\s+/g, '');
      if (!/^\d+$/.test(s)) return null;
      const n = Number(s);
      return Number.isSafeInteger(n) ? n : null;
    }
    return parseRubToUrub(raw);
  }

  function getDynamicCurrencyMeta(denom) {
    const key = String(denom || 'urub').toLowerCase();
    if (CURRENCY_META[key]) return CURRENCY_META[key];
    const issued = getIssuedCurrencyMap()[key];
    if (issued) {
      const sym = String(issued.symbol || key.replace(/^u/, '')).toUpperCase();
      return {
        symbol: sym,
        sign: sym,
        name: issued.name || sym,
        decimal: Number(issued.decimal ?? 2),
        label: `${issued.name || sym} (${sym})`,
      };
    }
    const code = key.replace(/^u/, '').toUpperCase() || 'CUR';
    return { symbol: code, sign: code, name: code, decimal: 2, label: code };
  }

  function formatAmount(raw, denom = 'urub') {
    const meta = getDynamicCurrencyMeta(denom);
    if (meta.decimal === 0) {
      const n = Math.trunc(Number(raw || 0));
      return `${n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${meta.sign}`;
    }
    const n = Number(raw || 0);
    const neg = n < 0;
    const abs = Math.abs(Math.trunc(n));
    const whole = Math.floor(abs / 100);
    const frac = abs % 100;
    const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return `${neg ? '−' : ''}${wholeStr}.${String(frac).padStart(2, '0')} ${meta.sign}`;
  }

  function getIssuedCurrencyMap() {
    const list = state.dashboard?.currencies || [];
    return Object.fromEntries(list.map((c) => [String(c.token_id || '').toLowerCase(), c]));
  }

  function getAvailableDenoms(includeBonus = true) {
    const issued = getIssuedCurrencyMap();
    const seen = new Set();
    const list = [];
    for (const d of CURRENCY_ORDER) {
      if ((includeBonus || d !== 'ubonus') && issued[d]) {
        seen.add(d);
        list.push(d);
      }
    }
    for (const key of Object.keys(issued)) {
      if (!key || key === 'ufct' || seen.has(key)) continue;
      if (!includeBonus && key === 'ubonus') continue;
      seen.add(key);
      list.push(key);
    }
    return list.length ? list : ['urub'];
  }

  function getMemberAccountDenoms(member, isChildView = false) {
    const issued = getIssuedCurrencyMap();
    const seen = new Set();
    const out = [];
    const add = (dn) => {
      const k = String(dn || '').toLowerCase();
      if (!k || k === 'ufct' || seen.has(k)) return;
      seen.add(k);
      out.push(k);
    };
    if (isChildView) {
      add('urub');
      add('ubonus');
      for (const dn of CURRENCY_ORDER) {
        if (issued[dn] || Number(member?.balances?.[dn] || 0) > 0) add(dn);
      }
    } else {
      for (const dn of CURRENCY_ORDER) add(dn);
    }
    for (const dn of Object.keys(issued)) add(dn);
    if (member && member.balances) {
      for (const [dn, val] of Object.entries(member.balances)) {
        if (Number(val || 0) > 0) add(dn);
      }
    }
    return out;
  }

  function getMemberDenomBalance(member, denom) {
    if (!member) return 0;
    const k = String(denom || 'urub').toLowerCase();
    if (member.balances && member.balances[k] !== undefined && member.balances[k] !== null) {
      return Number(member.balances[k]);
    }
    if (k === 'urub') return Number(member.rub_balance_urub || 0);
    if (k === 'ubonus') return Number(member.bonus_balance_ubonus || 0);
    return 0;
  }

  function getMemberDenomIbanRaw(member, denom) {
    if (!member) return '';
    const k = String(denom || 'urub').toLowerCase();
    const fromMap = member.ibans && member.ibans[k];
    if (fromMap) return String(fromMap).replace(/\s+/g, '').toUpperCase();
    if (k === 'urub' && member.iban) return String(member.iban).replace(/\s+/g, '').toUpperCase();
    if (member.wallet_addr && window.FamilyBankQR && typeof window.FamilyBankQR.deriveFamilyIban === 'function') {
      try {
        const derived = window.FamilyBankQR.deriveFamilyIban(member.wallet_addr, k);
        if (derived) return String(derived).replace(/\s+/g, '').toUpperCase();
      } catch (_) {}
    }
    return '';
  }

  function accountAccentClass(denom) {
    switch (String(denom || '').toLowerCase()) {
      case 'uusd':
        return 'accent-emerald';
      case 'ueur':
        return 'accent-violet';
      case 'ubonus':
        return 'accent-amber';
      default:
        return '';
    }
  }

  function parseAccountHash(rawHash) {
    const clean = String(rawHash || '').replace(/^#/, '');
    const m = clean.match(/^account\/([^/]+)\/([^/?#]+)/i);
    if (!m) return null;
    return {
      memberId: decodeURIComponent(m[1]),
      denom: decodeURIComponent(m[2]).toLowerCase(),
    };
  }

  function getConversionEntry(denom = 'urub') {
    const list = state.dashboard?.conversion_rates || [];
    const found = list.find((r) => r.denom === denom);
    if (found) return found;
    if (denom === 'urub') {
      const cfg = state.dashboard?.contract_config || {};
      return {
        denom: 'urub',
        amount_per_bonus_num: Number(cfg.urub_per_bonus_num || 1000),
        bonus_den: Number(cfg.bonus_den || 1),
        min_convert_ubonus: String(cfg.min_convert_ubonus || '1'),
        redemption_reserve: String(cfg.bonus_redemption_reserve_urub || '0'),
      };
    }
    return { denom, amount_per_bonus_num: 0, bonus_den: 1, min_convert_ubonus: '1', redemption_reserve: '0' };
  }

  function extractInviteFromURL() {
    const qs = new URLSearchParams(window.location.search);
    const fromQuery = (qs.get('invite') || '').trim();
    if (fromQuery) {
      state.inviteCodePrefill = fromQuery;
      return fromQuery;
    }
    const rawHash = (window.location.hash || '').replace(/^#/, '');
    const qIdx = rawHash.indexOf('?');
    if (qIdx !== -1) {
      const hqs = new URLSearchParams(rawHash.slice(qIdx + 1));
      const fromHashQ = (hqs.get('invite') || '').trim();
      if (fromHashQ) {
        state.inviteCodePrefill = fromHashQ;
        return fromHashQ;
      }
    }
    const m = rawHash.match(/(?:^|&)invite=([^&]+)/i);
    if (m && m[1]) {
      const code = decodeURIComponent(m[1]).trim();
      state.inviteCodePrefill = code;
      return code;
    }
    return state.inviteCodePrefill || '';
  }

  function parseDecimalToMinor(raw) {
    const s = String(raw || '').trim().replace(/\s+/g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const parts = s.split('.');
    const whole = BigInt(parts[0]);
    const frac = parts[1] ? BigInt(parts[1].padEnd(2, '0')) : 0n;
    const total = whole * 100n + frac;
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(total);
  }

  function parseRubToUrub(raw) {
    return parseDecimalToMinor(raw);
  }

  function parseAmountToBase(raw, denom) {
    if (denom === 'ubonus') {
      const s = String(raw || '').trim().replace(/\s+/g, '');
      if (!/^\d+$/.test(s)) return null;
      const v = BigInt(s);
      if (v <= 0n || v > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      return Number(v);
    }
    return parseDecimalToMinor(raw);
  }

  function formatDecimalCurrency(minor, symbol) {
    const n = Number(minor || 0);
    const neg = n < 0;
    const abs = Math.abs(Math.trunc(n));
    const whole = Math.floor(abs / 100);
    const frac = abs % 100;
    const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return `${neg ? '−' : ''}${wholeStr}.${String(frac).padStart(2, '0')} ${symbol}`;
  }

  function formatUrub(urub) {
    return formatDecimalCurrency(urub, '₽');
  }

  function formatUbonus(v) {
    const n = Math.trunc(Number(v || 0));
    return `${n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ★`;
  }

  function currencyMeta(denom) {
    const d = String(denom || 'urub').toLowerCase().trim();
    if (d === 'urub') return { denom: 'urub', code: 'RUB', symbol: '₽', decimals: 2, label: 'RUB' };
    if (d === 'ubonus') return { denom: 'ubonus', code: 'BONUS', symbol: '★', decimals: 0, label: 'BONUS' };
    if (d === 'uusd') return { denom: 'uusd', code: 'USD', symbol: '$', decimals: 2, label: 'USD' };
    if (d === 'ueur') return { denom: 'ueur', code: 'EUR', symbol: '€', decimals: 2, label: 'EUR' };
    const base = d.startsWith('u') && d.length >= 4 ? d.slice(1).toUpperCase() : d.toUpperCase();
    const code = base.replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'ACC';
    return { denom: d, code, symbol: code, decimals: 2, label: code };
  }

  function parseAmountForDenom(raw, denom) {
    const meta = currencyMeta(denom);
    const s = String(raw || '').trim().replace(/\s+/g, '').replace(',', '.');
    if (meta.decimals === 0) {
      if (!/^\d+$/.test(s)) return null;
      const v = Number(s);
      if (!Number.isSafeInteger(v) || v <= 0) return null;
      return v;
    }
    return parseRubToUrub(s);
  }

  function normalizeIban(raw) {
    return String(raw || '')
      .replace(/[\s-]+/g, '')
      .toUpperCase();
  }

  function formatIban(raw) {
    const norm = normalizeIban(raw);
    if (!norm) return '';
    const groups = [];
    for (let i = 0; i < norm.length; i += 4) {
      groups.push(norm.slice(i, i + 4));
    }
    return groups.join(' ');
  }

  function ibanMod97(str) {
    let rem = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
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

  function validateIban(raw) {
    const norm = normalizeIban(raw);
    if (!norm) {
      return { valid: false, normalized: '', formatted: '', errorCode: 'empty', error: 'Введите номер IBAN' };
    }
    if (norm.length !== 24) {
      return {
        valid: false,
        normalized: norm,
        formatted: formatIban(norm),
        errorCode: 'format',
        error: `Неверная длина IBAN: требуется 24 символа (введено ${norm.length})`,
      };
    }
    if (!/^FB[0-9]{2}FMBK[A-Z][A-Z0-9]{3}[0-9]{12}$/.test(norm)) {
      return {
        valid: false,
        normalized: norm,
        formatted: formatIban(norm),
        errorCode: 'format',
        error: 'Неверный формат семейного IBAN (ожидается FBkk FMBK CCCC DDDD DDDD DDDD)',
      };
    }
    const kk = parseInt(norm.slice(2, 4), 10);
    if (kk < 2 || kk > 98) {
      return {
        valid: false,
        normalized: norm,
        formatted: formatIban(norm),
        errorCode: 'format',
        error: 'Контрольные цифры IBAN должны быть в диапазоне 02..98',
      };
    }
    const rem = ibanMod97(norm.slice(4) + norm.slice(0, 4));
    if (rem !== 1) {
      return {
        valid: false,
        normalized: norm,
        formatted: formatIban(norm),
        errorCode: 'checksum',
        error: 'Неверная контрольная сумма IBAN (ISO 13616 mod-97). Проверьте введённый номер.',
      };
    }
    return { valid: true, normalized: norm, formatted: formatIban(norm), error: '' };
  }

  function memberDenomList(member) {
    const ibans = member && member.ibans ? member.ibans : {};
    const keys = Object.keys(ibans);
    if (!keys.length) return ['urub'];
    const ordered = [];
    if (ibans.urub) ordered.push('urub');
    if (ibans.ubonus) ordered.push('ubonus');
    for (const k of keys.sort()) {
      if (k !== 'urub' && k !== 'ubonus') ordered.push(k);
    }
    return ordered;
  }

  function selectedMemberIban(member) {
    const denoms = memberDenomList(member);
    const chosen = state.memberIbanDenom[member.id];
    const denom = chosen && denoms.includes(chosen) ? chosen : denoms[0];
    const raw = (member.ibans && member.ibans[denom]) || member.iban || '';
    return {
      denom,
      denoms,
      iban: raw,
      formatted: raw ? formatIban(raw) : '—',
    };
  }

  function getCurrencyMeta(codeOrDenom) {
    const qr = window.FamilyBankQR;
    const raw = String(codeOrDenom || 'RUB').trim();
    if (qr) {
      const norm = qr.normalizeCurrency(raw);
      if (norm && !norm.error) return norm;
    }
    const low = raw.toLowerCase();
    const up = raw.toUpperCase();
    const list = state.dashboard?.currencies || [];
    const fromDash = list.find(
      (c) =>
        (c.code && c.code.toUpperCase() === up) ||
        (c.symbol && c.symbol.toUpperCase() === up) ||
        (c.denom && c.denom.toLowerCase() === low) ||
        (c.token_id && c.token_id.toLowerCase() === low)
    );
    if (fromDash) {
      const denom = (fromDash.denom || fromDash.token_id || low).toLowerCase();
      const code = (fromDash.code || fromDash.symbol || currencyMeta(denom).code).toUpperCase();
      const baseMeta = currencyMeta(denom);
      return {
        code,
        denom,
        iban_tag: fromDash.iban_tag || (code.length >= 4 ? code.slice(0, 4) : code.padEnd(4, '0')),
        decimals: typeof fromDash.decimals === 'number' ? fromDash.decimals : typeof fromDash.decimal === 'number' ? fromDash.decimal : baseMeta.decimals,
        symbol: baseMeta.symbol || code,
        name: fromDash.name || code,
      };
    }
    return { code: 'RUB', denom: 'urub', iban_tag: 'RUB0', decimals: 2, symbol: '₽', name: 'Семейный рубль' };
  }

  function formatDenomAmount(amountRaw, codeOrDenom) {
    const meta = getCurrencyMeta(codeOrDenom);
    const n = Number(amountRaw || 0);
    const neg = n < 0;
    const abs = Math.abs(Math.trunc(n));
    if (meta.decimals === 0) {
      return `${neg ? '−' : ''}${abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${meta.symbol}`;
    }
    const scale = Math.pow(10, meta.decimals);
    const whole = Math.floor(abs / scale);
    const frac = abs % scale;
    const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return `${neg ? '−' : ''}${wholeStr}.${String(frac).padStart(meta.decimals, '0')} ${meta.symbol}`;
  }

  function getMemberCurrencyBalanceRaw(member, codeOrDenom) {
    if (!member) return 0;
    const meta = getCurrencyMeta(codeOrDenom);
    if (member.balances && typeof member.balances[meta.denom] === 'number') {
      return member.balances[meta.denom];
    }
    if (meta.denom === 'urub') return Number(member.rub_balance_urub || 0);
    if (meta.denom === 'ubonus') return Number(member.bonus_balance_ubonus || 0);
    return 0;
  }

  function taskRewardDenom(t) {
    return t.reward_denom || 'ubonus';
  }

  function taskRewardAmount(t) {
    return t.reward_amount || t.reward_ubonus || '0';
  }

  function recurrenceLabel(r) {
    return (
      {
        one_time: 'Разовое',
        daily: 'Ежедневно',
        weekly: 'Еженедельно',
        repeatable: 'Повторяемое',
      }[r || 'one_time'] || 'Разовое'
    );
  }

  function taskStatusLabel(s) {
    return (
      {
        open: 'Доступно',
        in_progress: 'В работе',
        submitted: 'На проверке',
        approved: 'Выполнено',
        cancelled: 'Отменено',
      }[s] || s
    );
  }

  function shortAddr(addr) {
    if (!addr || addr.length < 18) return addr || '—';
    return `${addr.slice(0, 11)}…${addr.slice(-6)}`;
  }

  function resolveWalletHex(bech32Addr, explicitHex) {
    if (explicitHex) return explicitHex;
    if (!bech32Addr) return '';
    if (/^0x[0-9a-fA-F]{40}$/.test(bech32Addr)) return bech32Addr;
    if (window.FamilyBankQR && typeof window.FamilyBankQR.bech32ToEip55 === 'function') {
      return window.FamilyBankQR.bech32ToEip55(bech32Addr) || '';
    }
    return '';
  }

  function primaryAddrDisplay(bech32Addr, explicitHex) {
    const hex = resolveWalletHex(bech32Addr, explicitHex);
    return hex ? shortAddr(hex) : shortAddr(bech32Addr);
  }

  function formatDateTime(tsSec) {
    if (!tsSec) return '—';
    const d = new Date(Number(tsSec) * 1000);
    return d.toLocaleString('ru-RU', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function roleLabel(role) {
    if (role === 'admin') return 'Центробанк';
    if (role === 'parent') return 'Родитель';
    return 'Ребёнок';
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function api(path, opts = {}) {
    const init = {
      method: opts.method || 'GET',
      headers: { Accept: 'application/json', ...(opts.headers || {}) },
      credentials: 'same-origin',
    };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    const resp = await fetch(path, init);
    let data = null;
    try {
      data = await resp.json();
    } catch (_) {
      data = null;
    }
    if (!resp.ok) {
      const err = new Error((data && (data.error || data.message)) || `HTTP ${resp.status}`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function showToast(msg, kind = 'info') {
    const box = document.getElementById('toast-container');
    if (!box) return;
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  async function copyText(text, label = 'Адрес скопирован') {
    const val = String(text || '');
    if (!val) return;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(val);
        copied = true;
      }
    } catch (_) {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = val;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, val.length);
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (_) {
        copied = false;
      }
    }
    showToast(copied ? label : `${label}: ${val}`);
  }

  function stopQrCameraStream() {
    if (activeQrScanTimer) {
      clearInterval(activeQrScanTimer);
      activeQrScanTimer = null;
    }
    if (activeQrStream) {
      try {
        activeQrStream.getTracks().forEach((t) => t.stop());
      } catch (_) {}
      activeQrStream = null;
    }
    const vid = document.querySelector('[data-testid="qr-scan-video"]');
    if (vid && vid.srcObject) {
      try {
        vid.srcObject = null;
      } catch (_) {}
    }
    state.qrScan.cameraActive = false;
  }

  function openModal(html, sizeClass = '') {
    stopQrCameraStream();
    const bd = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    body.className = sizeClass ? `modal-card ${sizeClass}` : 'modal-card';
    body.innerHTML = html;
    bd.hidden = false;
  }

  function closeModal() {
    stopQrCameraStream();
    const bd = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    bd.hidden = true;
    body.className = 'modal-card';
    body.innerHTML = '';
  }

  function savePendingPayUrl(rawUrl) {
    try {
      const key = window.FamilyBankQR ? window.FamilyBankQR.PENDING_PAY_STORAGE_KEY : 'family_bank_pending_pay_url';
      sessionStorage.setItem(key, String(rawUrl || ''));
    } catch (_) {}
  }

  function readPendingPayUrl() {
    try {
      const key = window.FamilyBankQR ? window.FamilyBankQR.PENDING_PAY_STORAGE_KEY : 'family_bank_pending_pay_url';
      return sessionStorage.getItem(key) || '';
    } catch (_) {
      return '';
    }
  }

  function clearPendingPayUrl() {
    try {
      const key = window.FamilyBankQR ? window.FamilyBankQR.PENDING_PAY_STORAGE_KEY : 'family_bank_pending_pay_url';
      sessionStorage.removeItem(key);
    } catch (_) {}
  }

  function detectPayUrlFromLocation() {
    const pathname = window.location.pathname || '';
    const hash = window.location.hash || '';
    if (/\/pay\/?$/i.test(pathname)) {
      return window.location.href;
    }
    if (/^#\/?pay(\?|$)/i.test(hash)) {
      return window.location.href;
    }
    return '';
  }

  function clearPayLocationBar(targetHash = '#dashboard') {
    try {
      const pathname = window.location.pathname || '';
      const hash = window.location.hash || '';
      if (/\/pay\/?$/i.test(pathname) || /^#\/?pay(\?|$)/i.test(hash) || window.location.search) {
        window.history.replaceState(null, '', `/${targetHash}`);
      }
    } catch (_) {}
  }

  async function initApp() {
    bindGlobalEvents();
    window.addEventListener('hashchange', async () => {
      const locPay = detectPayUrlFromLocation();
      if (locPay && state.dashboard?.user) {
        clearPayLocationBar(`#${state.screen || 'dashboard'}`);
        openQrConfirmFromUrl(locPay, false);
        return;
      }
      if (!state.dashboard?.user) return;
      const acc = parseAccountHash(window.location.hash);
      if (acc) {
        if (state.screen !== 'account' || state.accountView.memberId !== acc.memberId || state.accountView.denom !== acc.denom) {
          await openAccountStatement(acc.memberId, acc.denom, { updateHash: false });
        }
        return;
      }
      const h = (window.location.hash || '').replace(/^#/, '');
      if (SCREEN_META[h] && h !== 'account' && state.screen !== h) {
        state.screen = h;
        if (h === 'dashboard' || h === 'family' || h === 'piggy') {
          await refreshDashboard();
        } else if (h === 'reports' && state.dashboard.user.role !== 'child') {
          await refreshDashboard();
        } else if (h === 'transactions') {
          await refreshDashboard();
          await loadFilteredTxs();
        }
        renderChrome();
        renderScreen();
      }
    });
    await loadAuthAndRoute();
  }

  function activeAddressPrefix() {
    return state.addressPrefix || (window.FamilyBankQR && window.FamilyBankQR.getAddressPrefix ? window.FamilyBankQR.getAddressPrefix() : 'fbank');
  }

  function addressPlaceholder() {
    return `${activeAddressPrefix()}1...`;
  }

  function syncAddressPrefix(prefix) {
    if (typeof prefix === 'string' && /^[a-z][a-z0-9]{1,15}$/.test(prefix)) {
      state.addressPrefix = prefix;
      if (window.FamilyBankQR && typeof window.FamilyBankQR.setAddressPrefix === 'function') {
        window.FamilyBankQR.setAddressPrefix(prefix);
      }
    }
  }

  async function loadAuthAndRoute() {
    const prefillInvite = extractInviteFromURL();
    const incomingPayUrl = detectPayUrlFromLocation();
    let invalidIncomingErr = '';
    try {
      state.authStatus = await api('/api/v1/auth/status');
      syncAddressPrefix(state.authStatus?.address_prefix);
    } catch (err) {
      state.authError = `Не удалось подключиться к family-api: ${err.message}`;
      renderAuth();
      return;
    }

    if (incomingPayUrl && window.FamilyBankQR) {
      const parsed = window.FamilyBankQR.parsePaymentUrl(incomingPayUrl);
      if (parsed.ok) {
        savePendingPayUrl(incomingPayUrl);
      } else {
        invalidIncomingErr = parsed.error || 'Некорректная платёжная ссылка.';
        clearPendingPayUrl();
      }
    }

    if (!state.authStatus.initialized) {
      state.authTab = 'setup';
      if (invalidIncomingErr) state.authError = invalidIncomingErr;
      showAuthShell();
      return;
    }

    if (!state.authStatus.user) {
      if (prefillInvite) {
        state.authTab = 'invite';
      } else if (state.authTab === 'setup') {
        state.authTab = 'login';
      }
      if (!state.selectedKidLoginId && state.authStatus.kids && state.authStatus.kids.length > 0) {
        state.selectedKidLoginId = state.authStatus.kids[0].id;
      }
      if (invalidIncomingErr) state.authError = invalidIncomingErr;
      showAuthShell();
      return;
    }

    const rawHash = (window.location.hash || '').replace(/^#/, '');
    const accRoute = parseAccountHash(rawHash);
    if (accRoute) {
      state.screen = 'account';
      state.accountView.memberId = accRoute.memberId;
      state.accountView.denom = accRoute.denom;
      state.accountView.prevScreen = 'dashboard';
    } else if (SCREEN_META[rawHash] && rawHash !== 'account') {
      state.screen = rawHash;
    } else {
      state.screen = 'dashboard';
    }

    await refreshDashboard();
    if (state.screen === 'account') {
      await loadAccountStatementTxs();
    } else if (state.screen === 'transactions') {
      await loadFilteredTxs();
    } else if (state.screen === 'reports' && state.dashboard?.user?.role !== 'child') {
      await loadReport();
    }
    showAppShell();

    if (invalidIncomingErr) {
      clearPayLocationBar(`#${state.screen}`);
      state.qrScan.pasteValue = incomingPayUrl;
      state.qrScan.errorMessage = invalidIncomingErr;
      openQrScanModal(true);
      return;
    }

    const pendingPay = readPendingPayUrl();
    if (pendingPay) {
      clearPendingPayUrl();
      clearPayLocationBar(`#${state.screen}`);
      await openQrConfirmFromUrl(pendingPay, false);
    }
  }

  async function refreshDashboard() {
    state.dashboard = await api('/api/v1/dashboard');
    syncAddressPrefix(state.dashboard?.address_prefix);
    const d = state.dashboard;
    const members = d.members || [];
    const memberIds = new Set(members.map((m) => m.id));
    const kids = members.filter((m) => m.role === 'child');
    if ((!state.selectedKidId || !memberIds.has(state.selectedKidId)) && kids.length > 0) state.selectedKidId = kids[0].id;
    if (!state.selectedVaultId || !(d.vaults || []).some((v) => v.vault_id === state.selectedVaultId)) {
      state.selectedVaultId = d.vaults && d.vaults.length > 0 ? d.vaults[0].vault_id : null;
    }
    if (state.txFilterMemberId && !memberIds.has(state.txFilterMemberId)) {
      state.txFilterMemberId = '';
      state.txFilteredList = null;
    }
    if ((!state.reportMemberId || !memberIds.has(state.reportMemberId)) && members.length > 0) {
      const other = members.find((m) => m.id !== d.user.id) || members[0];
      state.reportMemberId = other ? other.id : '';
    }
    if (state.screen === 'reports' && d.user?.role !== 'child') {
      await loadReport();
    }
  }

  async function loadReport() {
    const params = new URLSearchParams({
      period: state.reportPeriod,
      slice: state.reportSlice,
    });
    if (state.reportSlice === 'relative' && state.reportMemberId) {
      params.set('member_id', state.reportMemberId);
    }
    state.reportData = await api(`/api/v1/reports?${params.toString()}`);
  }

  function showAuthShell() {
    document.getElementById('app-shell').hidden = true;
    document.getElementById('auth-shell').hidden = false;
    window.location.hash = '#auth';
    renderAuth();
  }

  function showAppShell() {
    document.getElementById('auth-shell').hidden = true;
    document.getElementById('app-shell').hidden = false;
    renderChrome();
    renderScreen();
  }

  function renderAuth() {
    const root = document.getElementById('auth-shell');
    const st = state.authStatus || { initialized: false, google_enabled: false, bank_name: 'Семейный банк', kids: [] };
    const kids = st.kids || [];

    const googleBlock = st.google_enabled
      ? `<button type="button" class="google-btn" data-action="google-start" data-testid="auth-google-btn">
           <span>G</span><span>Войти через Google</span>
         </button>
         <div class="lan-notice online">Google OAuth2 активен (Authorization Code + state)</div>`
      : `<button type="button" class="google-btn lan-offline" disabled data-testid="auth-google-btn">
           <span>G</span><span>Google OAuth недоступен в автономном LAN</span>
         </button>
         <div class="lan-notice" data-testid="auth-google-lan-notice">
           Сервер работает автономно в домашней сети без ключей Google OAuth (<code>google_enabled: false</code>). Используйте локальный логин/пароль или быстрый детский PIN.
         </div>`;

    let tabBody = '';
    if (state.authTab === 'setup') {
      tabBody = `
        <h2 style="margin:0 0 6px;">Первичная настройка «Центробанка»</h2>
        <p style="margin:0 0 16px;color:var(--text-muted);font-size:13px;">
          Первый зарегистрированный пользователь становится Родителем-администратором с автоматически созданным кошельком (<span class="mono">${esc(addressPlaceholder())}</span>).
        </p>
        <form id="form-setup">
          <div class="form-field">
            <label>Название семейного банка</label>
            <input class="form-input" name="bank_name" value="${esc(st.bank_name || 'Семейный банк')}" required />
          </div>
          <div class="form-field">
            <label>Ваше имя (Родитель-администратор)</label>
            <input class="form-input" name="display_name" placeholder="Алексей" data-testid="auth-setup-name" required />
          </div>
          <div class="form-field">
            <label>Логин</label>
            <input class="form-input" name="login" placeholder="admin" data-testid="auth-setup-login" required />
          </div>
          <div class="form-field">
            <label>Пароль (минимум 6 символов)</label>
            <input class="form-input" type="password" name="password" minlength="6" data-testid="auth-setup-password" required />
          </div>
          <div class="form-field">
            <label>Стартовая эмиссия в казну, ₽ (необязательно)</label>
            <input class="form-input num" name="initial_mint" placeholder="100000" value="100000" data-testid="auth-setup-mint" />
          </div>
          <button type="submit" class="btn btn-amber" style="width:100%;" data-testid="auth-setup-submit">Создать «Центробанк» и кошелёк</button>
        </form>
        <div class="auth-divider">или через Google</div>
        ${googleBlock}
      `;
    } else if (state.authTab === 'login') {
      tabBody = `
        <h2 style="margin:0 0 6px;">Вход взрослого</h2>
        <p style="margin:0 0 16px;color:var(--text-muted);font-size:13px;">
          Войдите по локальному паролю в LAN или через привязанный аккаунт Google.
        </p>
        <form id="form-login">
          <div class="form-field">
            <label>Логин</label>
            <input class="form-input" name="login" placeholder="admin" data-testid="auth-login-input" required />
          </div>
          <div class="form-field">
            <label>Пароль</label>
            <input class="form-input" type="password" name="password" data-testid="auth-password-input" required />
          </div>
          <button type="submit" class="btn btn-primary" style="width:100%;" data-testid="auth-login-submit">Войти</button>
        </form>
        <div class="auth-divider">или</div>
        ${googleBlock}
      `;
    } else if (state.authTab === 'kid') {
      const subSwitch = `
        <div class="segmented" style="margin-bottom:14px;" data-testid="kid-submode-switcher">
          <button type="button" class="seg-btn ${state.kidSubmode === 'pin' ? 'active' : ''}" data-action="kid-submode" data-submode="pin">Вход по PIN</button>
          <button type="button" class="seg-btn ${state.kidSubmode === 'activate' ? 'active' : ''}" data-action="kid-submode" data-submode="activate" data-testid="kid-activate-invite-toggle">Активация кода</button>
        </div>
      `;
      if (state.kidSubmode === 'pin') {
        const kidCards = kids.length
          ? `<div class="kid-profiles-grid">
              ${kids
                .map(
                  (k) => `
                <button type="button" class="kid-profile-btn ${state.selectedKidLoginId === k.id ? 'active' : ''}"
                  data-action="select-kid-login" data-kid-id="${esc(k.id)}" data-testid="kid-profile-${esc(k.id)}">
                  <span class="avatar-sm" style="background:${esc(k.accent_color || '#059669')};">${esc(k.avatar_key || 'Р')}</span>
                  <strong>${esc(k.display_name)}</strong>
                </button>`
                )
                .join('')}
             </div>`
          : `<div class="auth-alert info">Детские профили ещё не добавлены. Попросите родителя создать профиль или выдать детский инвайт-код.</div>`;

        tabBody = `
          <h2 style="margin:0 0 6px;">Быстрый вход ребёнка</h2>
          ${subSwitch}
          ${kidCards}
          <form id="form-kid-pin" style="margin-top:12px;">
            <div class="form-field">
              <label>PIN (4–6 цифр)</label>
              <input class="form-input num" type="password" inputmode="numeric" maxlength="6" name="pin" value="${esc(state.pinInput)}" data-testid="auth-pin-input" placeholder="••••" required />
            </div>
            <div class="pin-keypad">
              ${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫']
                .map((k) => `<button type="button" class="pin-key" data-action="pin-key" data-key="${k}">${k}</button>`)
                .join('')}
            </div>
            <button type="submit" class="btn btn-emerald" style="width:100%;margin-top:12px;" data-testid="auth-pin-submit" ${kids.length ? '' : 'disabled'}>Войти в детский кабинет</button>
          </form>
        `;
      } else {
        tabBody = `
          <h2 style="margin:0 0 6px;">Активация детского кода</h2>
          ${subSwitch}
          <form id="form-kid-invite">
            <div class="form-field">
              <label>Одноразовый код от родителей</label>
              <input class="form-input mono" name="code" placeholder="FB-XXXX-XXXX" data-testid="auth-invite-code" required />
            </div>
            <div class="form-field">
              <label>Имя ребёнка</label>
              <input class="form-input" name="display_name" placeholder="Дима" data-testid="auth-invite-name" required />
            </div>
            <div class="form-field">
              <label>Придумайте PIN (4–6 цифр)</label>
              <input class="form-input num" type="password" inputmode="numeric" maxlength="6" name="pin" data-testid="auth-pin-input" required />
            </div>
            <button type="submit" class="btn btn-emerald" style="width:100%;" data-testid="auth-invite-submit">Активировать и создать кошелёк</button>
          </form>
        `;
      }
    } else if (state.authTab === 'invite') {
      tabBody = `
        <h2 style="margin:0 0 6px;">Регистрация по инвайт-коду</h2>
        <p style="margin:0 0 14px;color:var(--text-muted);font-size:13px;">
          Введите одноразовый код от Родителю-администратора — система автоматически создаст ваш кошелёк <span class="mono">${esc(addressPlaceholder())}</span>.
        </p>
        <div class="segmented" style="margin-bottom:14px;">
          <button type="button" class="seg-btn ${state.inviteMethod === 'password' ? 'active' : ''}" data-action="invite-method" data-method="password" data-testid="auth-invite-method-password">Локальный пароль / PIN</button>
          <button type="button" class="seg-btn ${state.inviteMethod === 'google' ? 'active' : ''}" data-action="invite-method" data-method="google" data-testid="auth-invite-method-google">Привязать Google</button>
        </div>
        <form id="form-invite">
          <div class="form-field">
            <label>Инвайт-код</label>
            <input class="form-input mono" name="code" value="${esc(state.inviteCodePrefill || '')}" placeholder="FB-XXXX-XXXX" data-testid="auth-invite-code" required />
          </div>
          ${
            state.inviteMethod === 'password'
              ? `
                <div class="form-field">
                  <label>Имя</label>
                  <input class="form-input" name="display_name" placeholder="Мария" data-testid="auth-invite-name" required />
                </div>
                <div class="form-field">
                  <label>Родство</label>
                  <input class="form-input" name="relation" placeholder="Мама / Сын" />
                </div>
                <div class="form-field">
                  <label>Логин (для взрослого)</label>
                  <input class="form-input" name="login" placeholder="maria" data-testid="auth-invite-login" />
                </div>
                <div class="form-field">
                  <label>Пароль (для взрослого, от 6 симв.)</label>
                  <input class="form-input" type="password" name="password" />
                </div>
                <div class="form-field">
                  <label>Или PIN (для ребёнка, 4–6 цифр)</label>
                  <input class="form-input num" type="password" inputmode="numeric" maxlength="6" name="pin" />
                </div>
                <button type="submit" class="btn btn-primary" style="width:100%;" data-testid="auth-invite-submit">Зарегистрироваться</button>
              `
              : `
                <button type="button" class="google-btn ${st.google_enabled ? '' : 'lan-offline'}" data-action="google-invite" ${st.google_enabled ? '' : 'disabled'}>
                  <span>G</span><span>Продолжить с Google по инвайт-коду</span>
                </button>
                ${!st.google_enabled ? '<div class="lan-notice" data-testid="auth-google-lan-notice">Google OAuth отключён в LAN. Выберите локальный пароль/PIN.</div>' : ''}
              `
          }
        </form>
      `;
    }

    const pendingRaw = readPendingPayUrl();
    let pendingNoticeHtml = '';
    if (pendingRaw && window.FamilyBankQR) {
      const parsedPending = window.FamilyBankQR.parsePaymentUrl(pendingRaw);
      if (parsedPending.ok) {
        const amtSummary = parsedPending.amountStr
          ? `на сумму <strong>${esc(formatDenomAmount(Number(parsedPending.amountBase), parsedPending.currency))}</strong>`
          : `с открытой суммой (<strong>${esc(parsedPending.currency)}</strong>)`;
        const memoSummary = parsedPending.memo ? ` • «${esc(parsedPending.memo)}»` : '';
        const toSummary =
          parsedPending.recipientKind === 'iban'
            ? window.FamilyBankQR.formatIbanGroups(parsedPending.to)
            : shortAddr(parsedPending.to);
        pendingNoticeHtml = `
          <div class="auth-pending-pay" data-testid="auth-pending-pay-notice">
            <div style="font-weight:700;margin-bottom:3px;">Ожидает подтверждение перевода по платёжной ссылке</div>
            <div>Получатель: <span class="mono">${esc(toSummary)}</span> • ${amtSummary}${memoSummary}.</div>
            <div style="margin-top:3px;font-size:12px;opacity:0.9;">После входа в свой аккаунт (пароль или детский PIN) сразу откроется окно проверки и подтверждения перевода. Автосписание не выполняется.</div>
          </div>
        `;
      }
    }

    root.innerHTML = `
      <div class="auth-layout">
        <div class="auth-info-panel">
          <div class="brand-box" style="margin-bottom:20px;">
            <div class="brand-logo">СБ</div>
            <div>
              <div class="brand-title">${esc(st.bank_name || 'Семейный банк')}</div>
              <div class="brand-subtitle">Домашний процессинг • FirmaChain</div>
            </div>
          </div>
          <h1 style="margin:0 0 12px;font-size:26px;line-height:1.25;">Финансовый реестр семьи на Raspberry Pi 4B</h1>
          <p style="color:#cbd5e1;font-size:14px;line-height:1.5;margin:0 0 20px;">
            Все счета, эмиссия, детские бонусы и копилки с календарными процентами хранятся в локальном блокчейне FirmaChain, а категории и отчёты — в SQLite WAL.
          </p>
          <div class="auth-feature-list">
            <div class="auth-feature-item"><span class="auth-feature-dot"></span><span>Автоматические кошельки <span class="mono">${esc(addressPlaceholder())}</span> с шифрованием AES-256-GCM</span></div>
            <div class="auth-feature-item"><span class="auth-feature-dot"></span><span>Работает в локальной сети без интернета и внешних CDN</span></div>
            <div class="auth-feature-item"><span class="auth-feature-dot"></span><span>Календарные проценты копилки Actual/365 Fixed, устойчивые к простоям</span></div>
          </div>
        </div>
        <div class="auth-card">
          ${pendingNoticeHtml}
          <div class="auth-tabs" data-testid="auth-tabs">
            ${
              !st.initialized
                ? `<button type="button" class="auth-tab-btn active" data-action="auth-tab" data-tab="setup" data-testid="auth-tab-setup">Первичная настройка</button>`
                : `
                  <button type="button" class="auth-tab-btn ${state.authTab === 'login' ? 'active' : ''}" data-action="auth-tab" data-tab="login" data-testid="auth-tab-login">Вход</button>
                  <button type="button" class="auth-tab-btn ${state.authTab === 'kid' ? 'active' : ''}" data-action="auth-tab" data-tab="kid" data-testid="auth-tab-kid">Детский PIN</button>
                  <button type="button" class="auth-tab-btn ${state.authTab === 'invite' ? 'active' : ''}" data-action="auth-tab" data-tab="invite" data-testid="auth-tab-invite">Инвайт-код</button>
                `
            }
          </div>
          ${state.authError ? `<div class="auth-alert error" data-testid="auth-error-box">${esc(state.authError)}</div>` : ''}
          ${tabBody}
        </div>
      </div>
    `;
  }

  function renderChrome() {
    const d = state.dashboard;
    if (!d) return;
    const u = d.user;
    const isAdmin = u.role === 'admin';
    const isChild = u.role === 'child';

    document.getElementById('sidebar-bank-title').textContent = d.bank_name || 'Семейный банк';
    const navTreasury = document.getElementById('nav-item-treasury');
    if (navTreasury) navTreasury.hidden = !isAdmin;
    const navFamily = document.getElementById('nav-item-family');
    if (navFamily) navFamily.hidden = isChild;
    const navReports = document.getElementById('nav-item-reports');
    if (navReports) navReports.hidden = isChild;

    const lblDash = document.getElementById('nav-label-dashboard');
    if (lblDash) lblDash.textContent = isAdmin ? 'Главная • Балансы' : 'Мой кошелёк';
    const lblTx = document.getElementById('nav-label-transactions');
    if (lblTx) lblTx.textContent = isChild ? 'Мои операции' : 'Лента транзакций';
    const lblKids = document.getElementById('nav-label-kids');
    if (lblKids) lblKids.textContent = isChild ? 'Бонусы и обмен' : 'Детский кабинет';

    document.getElementById('nav-family-badge').textContent = String((d.members || []).length);
    const openTasks = (d.tasks || []).filter((t) => t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted').length;
    const reviewTasks = (d.tasks || []).filter((t) => t.status === 'submitted').length;
    const tasksBadgeEl = document.getElementById('nav-tasks-badge');
    if (tasksBadgeEl) {
      const badgeCount = isChild ? openTasks : reviewTasks > 0 ? reviewTasks : openTasks;
      tasksBadgeEl.textContent = String(badgeCount);
    }
    document.getElementById('nav-kids-badge').textContent = String(openTasks);

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      const activeScreen = state.screen === 'account' ? (state.accountView.prevScreen || 'dashboard') : state.screen;
      btn.classList.toggle('active', btn.dataset.screen === activeScreen);
    });

    let [title, sub] = SCREEN_META[state.screen] || SCREEN_META.dashboard;
    if (state.screen === 'dashboard') {
      if (isAdmin) {
        title = 'Центробанк • Главная';
        sub = 'Управление денежной массой, личные счета и обзор семьи';
      } else if (isChild) {
        title = 'Детский кошелёк';
        sub = 'Мои счета, задания с наградами, бонусы ★ и копилка с %';
      } else {
        title = 'Мой кошелёк';
        sub = 'Личные счета, быстрые операции и обзор счетов семьи';
      }
    } else if (state.screen === 'transactions' && isChild) {
      title = 'Мои операции';
      sub = 'История поступлений, трат, переводов и бонусов по вашим счетам';
    } else if (state.screen === 'kids' && isChild) {
      title = 'Бонусы и обмен';
      sub = 'Баланс бонусов ★ и конвертация в валюту по семейному курсу';
    }
    document.getElementById('page-title').textContent = title;
    document.getElementById('page-subtitle').textContent = sub;

    const av = document.getElementById('active-avatar');
    av.textContent = u.avatar_key || 'СБ';
    av.style.background = u.accent_color || '#2563eb';
    document.getElementById('session-user-name').textContent = u.display_name;
    const roleEl = document.getElementById('session-user-role');
    roleEl.textContent = roleLabel(u.role);
    roleEl.className = `session-role-tag ${u.role}`;
    const activeHex = resolveWalletHex(u.wallet_addr, u.wallet_addr_hex);
    const sessionAddrEl = document.getElementById('session-wallet-addr');
    if (sessionAddrEl) {
      sessionAddrEl.textContent = activeHex ? shortAddr(activeHex) : shortAddr(u.wallet_addr);
      sessionAddrEl.title = activeHex ? `Скопировать 0x-адрес (EIP-55): ${activeHex}` : `Скопировать кошелёк: ${u.wallet_addr || ''}`;
      sessionAddrEl.dataset.fullAddr = activeHex || u.wallet_addr || '';
    }
    const sessionB32El = document.getElementById('session-wallet-bech32');
    if (sessionB32El) {
      sessionB32El.textContent = shortAddr(u.wallet_addr);
      sessionB32El.title = `Скопировать Bech32-адрес: ${u.wallet_addr || ''}`;
      sessionB32El.dataset.fullAddr = u.wallet_addr || '';
    }

    if (d.node) {
      document.getElementById('node-block-height').textContent = `#${d.node.latest_block_height || 0}`;
      const dt = d.node.latest_block_time ? new Date(d.node.latest_block_time) : null;
      document.getElementById('node-clock-label').textContent = dt
        ? dt.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short', year: 'numeric' })
        : '—';
    }
  }

  function renderScreen() {
    const root = document.getElementById('screen-container');
    if (!state.dashboard) {
      root.innerHTML = '<div class="card">Загрузка данных узла…</div>';
      return;
    }
    switch (state.screen) {
      case 'dashboard':
        root.innerHTML = renderDashboard();
        break;
      case 'account':
        root.innerHTML = renderAccountStatement();
        break;
      case 'treasury':
        root.innerHTML = renderTreasury();
        break;
      case 'family':
        root.innerHTML = renderFamily();
        break;
      case 'transactions':
        root.innerHTML = renderTransactions();
        break;
      case 'reports':
        root.innerHTML = renderReports();
        break;
      case 'tasks':
        root.innerHTML = renderTasks();
        break;
      case 'kids':
        root.innerHTML = renderKids();
        break;
      case 'piggy':
        root.innerHTML = renderPiggy();
        break;
      default:
        root.innerHTML = renderDashboard();
    }
  }

  function renderRoleForbiddenCard(sectionTitle) {
    const role = state.dashboard?.user?.role || 'child';
    if (role === 'parent') {
      return `
        <div class="role-forbidden-card" data-testid="role-forbidden-card">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
            <span class="member-role-pill parent">Родитель</span>
            <strong style="font-size:17px;">Доступ ограничен</strong>
          </div>
          <p style="margin:0 0 14px;color:var(--text-secondary);font-size:13.5px;line-height:1.5;">
            Раздел «${esc(sectionTitle)}» скрыт настройками администратора («Центробанка»). Вы можете просматривать свои счета, счета детей и общие переводы.
          </p>
          <button type="button" class="btn btn-primary" data-action="go-screen" data-screen="dashboard">← Вернуться в «Мой кошелёк»</button>
        </div>
      `;
    }
    return `
      <div class="role-forbidden-card" data-testid="role-forbidden-card">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
          <span class="member-role-pill child">Детский кошелёк</span>
          <strong style="font-size:17px;">Доступ ограничен</strong>
        </div>
        <p style="margin:0 0 14px;color:var(--text-secondary);font-size:13.5px;line-height:1.5;">
          Раздел «${esc(sectionTitle)}» доступен только родителям. В детском кошельке вы можете просматривать свои счета, выполнять задания, обменивать бонусы ★ и копить в копилке с %.
        </p>
        <button type="button" class="btn btn-primary" data-action="go-screen" data-screen="dashboard">← Вернуться в «Мой кошелёк»</button>
      </div>
    `;
  }

  function findMemberByAddr(addr) {
    return (state.dashboard?.members || []).find((m) => m.wallet_addr === addr);
  }

  function renderQuickActionsCard(isChild = false) {
    return `
      <div class="card">
        <div class="card-header"><div class="card-title">Быстрые операции</div></div>
        <div class="quick-actions-grid">
          <div class="qa-qr-pair">
            <button type="button" class="qa-btn qa-btn-qr" data-action="open-qr-receive" data-testid="qa-qr-receive">
              <div class="qa-icon" style="background:#e0f2fe;color:#0369a1;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="7" height="7" rx="1"></rect>
                  <rect x="14" y="3" width="7" height="7" rx="1"></rect>
                  <rect x="3" y="14" width="7" height="7" rx="1"></rect>
                  <path d="M14 14h3v3h-3z"></path>
                  <path d="M20 14v7h-6"></path>
                </svg>
              </div>
              <div>
                <div class="qa-title">Получить по QR</div>
                <div class="qa-desc">Счёт и ссылка</div>
              </div>
            </button>
            <button type="button" class="qa-btn qa-btn-qr" data-action="open-qr-scan" data-testid="qa-qr-scan">
              <div class="qa-icon" style="background:#dcfce7;color:#15803d;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 7V5a2 2 0 0 1 2-2h2"></path>
                  <path d="M17 3h2a2 2 0 0 1 2 2v2"></path>
                  <path d="M21 17v2a2 2 0 0 1-2 2h-2"></path>
                  <path d="M7 21H5a2 2 0 0 1-2-2v-2"></path>
                  <line x1="4" y1="12" x2="20" y2="12"></line>
                </svg>
              </div>
              <div>
                <div class="qa-title">Сканировать QR</div>
                <div class="qa-desc">Камера / фото</div>
              </div>
            </button>
          </div>
          <button type="button" class="qa-btn" data-action="open-transfer" data-testid="qa-transfer">
            <div class="qa-icon" style="background:#dbeafe;color:#1d4ed8;">⇄</div>
            <div class="qa-title">Перевод в семье</div>
            <div class="qa-desc">По IBAN или имени</div>
          </button>
          <button type="button" class="qa-btn" data-action="open-expense" data-testid="qa-expense">
            <div class="qa-icon" style="background:#ffe4e6;color:#be123c;">−₽</div>
            <div class="qa-title">Записать трату</div>
            <div class="qa-desc">${isChild ? 'Покупка из карманных' : 'Внешний расход'}</div>
          </button>
          ${
            !isChild
              ? `<button type="button" class="qa-btn" data-action="go-screen" data-screen="tasks">
                   <div class="qa-icon" style="background:#fef3c7;color:#b45309;">★</div>
                   <div class="qa-title">Задания и награды</div>
                   <div class="qa-desc">Бонусы и RUB/USD/EUR</div>
                 </button>
                 <button type="button" class="qa-btn" data-action="go-screen" data-screen="piggy">
                   <div class="qa-icon" style="background:#d1fae5;color:#047857;">%</div>
                   <div class="qa-title">Копилки с %</div>
                   <div class="qa-desc">Actual/365 Fixed</div>
                 </button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  function renderMyAccountsSection(me, isChild = false) {
    if (!me) return '';
    const denoms = getMemberAccountDenoms(me, isChild);
    const issued = getIssuedCurrencyMap();
    return `
      <div style="margin-top:20px;">
        <div class="section-heading-row">
          <div>
            <div class="card-title">Мои счета</div>
            <div class="card-subtitle">Нажмите на любой счёт, чтобы открыть выписку, QR-код и операции по валюте</div>
          </div>
        </div>
        <div class="my-accounts-grid" data-testid="my-accounts-list">
          ${denoms
            .map((dn) => {
              const meta = getDynamicCurrencyMeta(dn);
              const bal = getMemberDenomBalance(me, dn);
              const ibanRaw = getMemberDenomIbanRaw(me, dn);
              const ibanFmt = ibanRaw ? formatIban(ibanRaw) : '—';
              const isIssued = Boolean(issued[dn]);
              const accent = accountAccentClass(dn);
              return `
                <div class="account-card ${accent}" role="button" tabindex="0" data-action="open-account" data-member-id="${esc(me.id)}" data-denom="${esc(dn)}" data-own-account="${esc(dn)}" data-testid="account-card-${esc(me.id)}-${esc(dn)}">
                  <div class="account-card-top">
                    <div class="account-denom-badge">
                      <span class="account-denom-icon">${esc(meta.sign)}</span>
                      <div style="min-width:0;">
                        <div class="account-denom-title">${esc(meta.symbol)} • ${esc(meta.name)}</div>
                        <div class="account-denom-sub">${isIssued ? 'Активный счёт' : 'Не выпущена'}</div>
                      </div>
                    </div>
                    <span class="account-open-hint">Выписка →</span>
                  </div>
                  <div class="account-balance-val num">${formatAmount(bal, dn)}</div>
                  <div class="account-iban-box">
                    <span class="account-iban-text mono">${esc(ibanFmt)}</span>
                    ${
                      ibanRaw
                        ? `<button type="button" class="account-copy-iban-btn" data-action="copy-account-iban" data-iban="${esc(ibanFmt)}" data-testid="account-card-copy-iban-${esc(me.id)}-${esc(dn)}">Копировать</button>`
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  function renderMemberCard(m, currentUser, { includeAccountTestIds = true } = {}) {
    const ib = selectedMemberIban(m);
    const denoms = getMemberAccountDenoms(m, m.role === 'child');
    const isSelf = m.id === currentUser.id;
    const emitCardTestId = includeAccountTestIds && !isSelf;
    const memberHex = resolveWalletHex(m.wallet_addr, m.wallet_addr_hex);
    return `
      <div class="member-card ${isSelf ? 'active-profile' : ''}" data-testid="member-card-${esc(m.id)}">
        <div class="member-top">
          <span class="avatar-lg" style="background:${esc(m.accent_color || '#2563eb')};">${esc(m.avatar_key || 'СБ')}</span>
          <div style="min-width:0;">
            <div class="member-name">${esc(m.display_name)} <span class="member-role-pill ${esc(m.role)}">${roleLabel(m.role)}</span></div>
            <div class="addr-dual-box">
              ${
                memberHex
                  ? `<div class="addr-dual-row">
                       <span class="member-sub mono" data-testid="member-card-hex-${esc(m.id)}" title="${esc(memberHex)}">${esc(shortAddr(memberHex))}</span>
                       <button type="button" class="btn btn-ghost btn-xs" data-action="copy-addr" data-addr="${esc(memberHex)}" title="Копировать 0x (EIP-55)">0x</button>
                     </div>`
                  : ''
              }
              <div class="addr-dual-row">
                <span class="member-sub mono" style="font-size:11px;opacity:0.8;" title="${esc(m.wallet_addr)}">${esc(shortAddr(m.wallet_addr))}</span>
                <button type="button" class="btn btn-ghost btn-xs" data-action="copy-addr" data-addr="${esc(m.wallet_addr)}" title="Копировать Bech32">Bech32</button>
              </div>
            </div>
          </div>
        </div>
        <div class="member-balance-label">Текущий баланс</div>
        <div class="member-balance-val num" data-testid="member-balance-${esc(m.id)}">${formatUrub(m.rub_balance_urub)}</div>
        <div class="iban-box">
          <div class="iban-box-head">
            <span class="iban-box-label">IBAN (${esc(currencyMeta(ib.denom).code)})</span>
            ${
              ib.denoms.length > 1
                ? `<div class="iban-denom-tabs">
                    ${ib.denoms
                      .map(
                        (dn) => `<button type="button" class="iban-denom-btn ${dn === ib.denom ? 'active' : ''}" data-action="select-member-iban-denom" data-member-id="${esc(m.id)}" data-denom="${esc(dn)}" data-testid="member-iban-denom-${esc(m.id)}-${esc(dn)}">${esc(currencyMeta(dn).code)}</button>`
                      )
                      .join('')}
                  </div>`
                : ''
            }
          </div>
          <div class="iban-code mono" data-testid="member-iban-${esc(m.id)}">${esc(ib.formatted)}</div>
          <button type="button" class="btn btn-outline btn-xs iban-copy-btn" data-action="copy-iban" data-iban="${esc(ib.formatted)}" data-testid="copy-iban-${esc(m.id)}">Копировать IBAN</button>
        </div>
        <div class="member-accounts-list">
          ${denoms
            .map((dn) => {
              const meta = getDynamicCurrencyMeta(dn);
              const bal = getMemberDenomBalance(m, dn);
              const ibanRaw = getMemberDenomIbanRaw(m, dn);
              const ibanFmt = ibanRaw ? formatIban(ibanRaw) : '—';
              return `
                <div class="member-account-row" role="button" tabindex="0" data-action="open-account" data-member-id="${esc(m.id)}" data-denom="${esc(dn)}" ${emitCardTestId ? `data-testid="account-card-${esc(m.id)}-${esc(dn)}"` : ''}>
                  <div class="member-account-left">
                    <div class="member-account-top">
                      <span class="member-account-code">${esc(meta.symbol)} (${esc(meta.sign)})</span>
                      <span class="member-account-bal num" ${dn !== 'urub' ? `data-testid="member-bal-${esc(m.id)}-${esc(dn)}"` : ''}>${formatAmount(bal, dn)}</span>
                    </div>
                    <div class="member-account-iban mono">${esc(ibanFmt)}</div>
                  </div>
                  ${
                    ibanRaw
                      ? `<button type="button" class="account-copy-iban-btn" data-action="copy-account-iban" data-iban="${esc(ibanFmt)}" ${emitCardTestId ? `data-testid="account-card-copy-iban-${esc(m.id)}-${esc(dn)}"` : ''} title="Копировать IBAN">IBAN</button>`
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
        </div>
        <div class="member-stats">
          ${m.role === 'child' && m.daily_limit_urub > 0 ? `<div class="member-stat-row"><span>Лимит в день:</span><strong class="num">${formatUrub(m.daily_limit_urub)}</strong></div>` : ''}
          ${isSelf ? `<div style="margin-top:6px;"><button type="button" class="btn btn-sm btn-outline" style="width:100%;" data-action="open-qr-receive" data-testid="member-qr-receive-${esc(m.id)}">Показать мой QR</button></div>` : ''}
        </div>
      </div>
    `;
  }

  function renderDashboard() {
    const d = state.dashboard;
    const u = d.user;
    const members = d.members || [];
    const vaults = d.vaults || [];
    const allTxs = d.transactions || [];
    const cfg = d.contract_config || {};
    const me = members.find((m) => m.id === u.id) || { id: u.id, display_name: u.display_name, role: u.role, wallet_addr: u.wallet_addr, rub_balance_urub: 0, bonus_balance_ubonus: 0, balances: {}, ibans: {} };
    const vaultsTotal = vaults.reduce((acc, v) => acc + Number(v.preview ? v.preview.total_with_interest : v.principal || 0), 0);

    // -------------------------------------------------------------------------
    // Role 3: Child — "Детский кошелёк" (child-wallet-view)
    // -------------------------------------------------------------------------
    if (u.role === 'child') {
      const myTxs = allTxs.filter((tx) => tx.sender_addr === u.wallet_addr || tx.recipient_addr === u.wallet_addr).slice(0, 6);
      const myVaults = vaults.filter((v) => v.owner === u.wallet_addr);
      const myVaultsTotal = myVaults.reduce((acc, v) => acc + Number(v.preview ? v.preview.total_with_interest : v.principal || 0), 0);
      const myVaultsPending = myVaults.reduce((acc, v) => acc + Number(v.preview ? v.preview.total_accrued_unpaid : v.accrued_unpaid || 0), 0);
      const tasks = d.tasks || [];
      const myActiveTasks = tasks.filter(
        (t) => (t.status === 'open' && !t.assignee) || ((t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted') && t.assignee === u.wallet_addr)
      );
      const rubRate = getConversionEntry('urub');
      const bonusNum = Number(rubRate.amount_per_bonus_num || 0);
      const bonusDen = Number(rubRate.bonus_den || 1) || 1;
      const bonusEquiv = bonusNum > 0 ? Math.floor(Number(me.bonus_balance_ubonus || 0) / bonusDen) * bonusNum : 0;

      return `
        <div data-testid="child-wallet-view">
          <div class="hero-grid">
            <div class="child-hero-card" data-testid="child-wallet-hero">
              <div class="hero-label">
                <span>Привет, ${esc(me.display_name)}! Твой детский кошелёк</span>
                <span class="hero-chip">Ребёнок • PIN</span>
              </div>
              <div class="child-hero-balances">
                <div class="child-hero-stat">
                  <div class="child-hero-stat-label">Карманные деньги (₽)</div>
                  <div class="child-hero-stat-val num">${formatUrub(me.rub_balance_urub)}</div>
                </div>
                <div class="child-hero-stat">
                  <div class="child-hero-stat-label">Мои бонусы (★)</div>
                  <div class="child-hero-stat-val num">${formatUbonus(me.bonus_balance_ubonus)}</div>
                  ${bonusEquiv > 0 ? `<div style="font-size:11.5px;color:#d1fae5;margin-top:2px;">≈ ${formatUrub(bonusEquiv)} по курсу</div>` : ''}
                </div>
              </div>
              ${
                me.daily_limit_urub > 0
                  ? `<div class="child-limit-box">Дневной лимит трат: <strong class="num">${formatUrub(me.daily_limit_urub)}</strong></div>`
                  : ''
              }
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.18);color:#fff;border:1px solid rgba(255,255,255,0.32);" data-action="open-qr-receive" data-testid="member-qr-receive-${esc(me.id)}">Показать мой QR</button>
                <button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.12);color:#fff;border:1px solid rgba(255,255,255,0.22);" data-action="copy-addr" data-addr="${esc(resolveWalletHex(u.wallet_addr, u.wallet_addr_hex) || u.wallet_addr)}">Мой 0x: ${esc(primaryAddrDisplay(u.wallet_addr, u.wallet_addr_hex))}</button>
                <button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.08);color:#fff;border:1px solid rgba(255,255,255,0.18);" data-action="copy-addr" data-addr="${esc(u.wallet_addr)}">Bech32: ${esc(shortAddr(u.wallet_addr))}</button>
              </div>
            </div>

            ${renderQuickActionsCard(true)}
          </div>

          ${renderMyAccountsSection(me, true)}

          <div class="child-widgets-grid">
            <div class="child-widget-card tasks-accent" data-testid="child-tasks-widget">
              <div>
                <div class="card-title" style="font-size:15px;">Мои задания с наградами</div>
                <div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;">
                  ${myActiveTasks.length ? `Доступно и в работе: <strong class="num">${myActiveTasks.length}</strong>` : 'Сейчас нет активных заданий'}
                </div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" data-action="go-screen" data-screen="tasks">Открыть задания →</button>
            </div>

            <div class="child-widget-card bonus-accent" data-testid="child-convert-widget">
              <div>
                <div class="card-title" style="font-size:15px;">Конвертация бонусов ★</div>
                <div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;">
                  Доступно <strong class="num">${formatUbonus(me.bonus_balance_ubonus)}</strong>${bonusNum > 0 ? ` • 1 ★ = ${formatUrub(bonusNum)}` : ''}
                </div>
              </div>
              <button type="button" class="btn btn-amber btn-sm" data-action="go-screen" data-screen="kids">Обменять бонусы →</button>
            </div>

            <div class="child-widget-card piggy-accent" data-testid="child-piggy-widget">
              <div>
                <div class="card-title" style="font-size:15px;">Моя копилка с %</div>
                <div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;">
                  ${myVaults.length ? `Накоплено <strong class="num">${formatUrub(myVaultsTotal)}</strong> (+${formatUrub(myVaultsPending)} %)` : 'Копилка ещё не открыта'}
                </div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" data-action="go-screen" data-screen="piggy">Открыть копилку →</button>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div class="card-title">Мои последние операции</div>
              <button type="button" class="btn btn-ghost btn-sm" data-action="go-screen" data-screen="transactions">Все операции →</button>
            </div>
            ${myTxs.length ? myTxs.map((tx) => renderTxMiniRow(tx)).join('') : '<div style="color:var(--text-muted);font-size:13px;">Операций пока нет</div>'}
          </div>
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // Role 2: Parent — "Мой кошелёк" (parent-wallet-view)
    // -------------------------------------------------------------------------
    if (u.role === 'parent') {
      const myTxs = allTxs.filter((tx) => tx.sender_addr === u.wallet_addr || tx.recipient_addr === u.wallet_addr).slice(0, 6);
      const myVaults = vaults.filter((v) => v.owner === u.wallet_addr);
      const myVaultsTotal = myVaults.reduce((acc, v) => acc + Number(v.preview ? v.preview.total_with_interest : v.principal || 0), 0);
      const pendingTasks = (d.tasks || []).filter((t) => t.status === 'submitted').length;

      return `
        <div data-testid="parent-wallet-view">
          <div class="hero-grid">
            <div class="parent-hero-card" data-testid="parent-wallet-hero">
              <div class="hero-label">
                <span>Мой личный кошелёк • ${esc(me.display_name)}</span>
                <span class="hero-chip">Родитель</span>
              </div>
              <div class="hero-total num">${formatUrub(me.rub_balance_urub)}</div>
              <div class="hero-metrics">
                <div><div class="hero-metric-label">USD / EUR</div><div class="hero-metric-val num">${formatAmount(getMemberDenomBalance(me, 'uusd'), 'uusd')} • ${formatAmount(getMemberDenomBalance(me, 'ueur'), 'ueur')}</div></div>
                <div><div class="hero-metric-label">Мои копилки</div><div class="hero-metric-val num">${formatUrub(myVaultsTotal)}</div></div>
                <div><div class="hero-metric-label">Задания на проверке</div><div class="hero-metric-val num">${pendingTasks}</div></div>
              </div>
            </div>

            ${renderQuickActionsCard(false)}
          </div>

          ${renderMyAccountsSection(me, false)}

          <div class="two-col-grid" style="margin-top:20px;">
            <div class="card">
              <div class="card-header">
                <div class="card-title">Мои последние операции</div>
                <button type="button" class="btn btn-ghost btn-sm" data-action="go-screen" data-screen="transactions">Все →</button>
              </div>
              ${myTxs.length ? myTxs.map((tx) => renderTxMiniRow(tx)).join('') : '<div style="color:var(--text-muted);font-size:13px;">Операций пока нет</div>'}
            </div>
            <div class="card">
              <div class="card-header">
                <div class="card-title">Активные копилки и задания</div>
                <button type="button" class="btn btn-ghost btn-sm" data-action="go-screen" data-screen="piggy">Копилки →</button>
              </div>
              ${
                vaults.length
                  ? vaults
                      .map((v) => {
                        const tot = v.preview ? v.preview.total_with_interest : v.principal;
                        const pend = v.preview ? v.preview.total_accrued_unpaid : v.accrued_unpaid;
                        return `<div style="padding:10px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
                          <div><strong>${esc(v.title)}</strong><div style="font-size:12px;color:var(--text-muted);">Ставка ${(v.rate_bps / 100).toFixed(2)}% годовых</div></div>
                          <div style="text-align:right;"><div class="num" style="font-weight:700;">${formatUrub(tot)}</div><div class="num" style="font-size:12px;color:var(--emerald-700);">+${formatUrub(pend)} %</div></div>
                        </div>`;
                      })
                      .join('')
                  : '<div style="color:var(--text-muted);font-size:13px;">Копилки ещё не созданы</div>'
              }
            </div>
          </div>

          <div class="parent-family-overview" data-testid="parent-family-overview">
            <div class="card-header" style="margin-bottom:14px;">
              <div>
                <div class="card-title">Обзор счетов семьи</div>
                <div class="card-subtitle">Нажмите на любой валютный счёт участника, чтобы открыть выписку или перевести средства</div>
              </div>
              <div class="family-total-pill">
                <span>Сводный капитал семьи:</span>
                <strong class="num" data-testid="family-grand-total">${formatUrub(Number(d.grand_total_urub || 0) + vaultsTotal)}</strong>
              </div>
            </div>
            <div class="members-grid">
              ${members.map((m) => renderMemberCard(m, u, { includeAccountTestIds: true })).join('')}
            </div>
          </div>
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // Role 1: Admin — "Центробанк" (admin-wallet-view)
    // -------------------------------------------------------------------------
    const txs = allTxs.slice(0, 6);
    const cbPanel = `
      <div class="card cb-strip-card" data-testid="dashboard-treasury-panel" style="margin-bottom:20px;">
        <div class="card-header" style="margin-bottom:10px;">
          <div>
            <div class="card-title">Центробанк • Управление денежной массой</div>
            <div class="card-subtitle">Эмиссия валют (x/token), распределение семье и пополнение резервов family-core</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-amber btn-sm" data-action="go-screen" data-screen="treasury" data-testid="btn-open-mint">Выпустить ₽</button>
            <button type="button" class="btn btn-outline btn-sm" data-action="go-screen" data-screen="treasury" data-testid="btn-open-distribute">Распределить семье</button>
          </div>
        </div>
        <div class="kpi-grid kpi-grid-3">
          <div class="kpi-card"><div class="kpi-label">Денежная масса (urub)</div><div class="kpi-value num">${formatUrub(d.total_supply_urub)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Резерв % вкладов</div><div class="kpi-value num">${formatUrub(cfg.interest_reserve_urub)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Пул бонусов / Выкуп</div><div class="kpi-value num">${formatUbonus(cfg.bonus_emission_pool_ubonus)} • ${formatUrub(cfg.bonus_redemption_reserve_urub)}</div></div>
        </div>
      </div>`;

    return `
      <div data-testid="admin-wallet-view">
        <div class="role-banner admin-mode">
          <span class="role-banner-badge">${roleLabel(u.role)}</span>
          <span class="role-banner-text">Активный кошелёк: <strong class="mono" data-testid="active-profile-hex">${esc(primaryAddrDisplay(u.wallet_addr, u.wallet_addr_hex))}</strong> <span class="mono" style="font-size:11.5px;opacity:0.8;">(${esc(shortAddr(u.wallet_addr))})</span>${me.iban_formatted ? ` • IBAN: <strong class="mono" data-testid="active-profile-iban">${esc(me.iban_formatted)}</strong> <button type="button" class="btn btn-ghost btn-xs" data-action="copy-iban" data-iban="${esc(me.iban_formatted)}" data-testid="copy-active-iban">Копировать IBAN</button>` : ''} • Ваш баланс: <strong class="num">${formatUrub(me.rub_balance_urub)}</strong></span>
        </div>

        ${cbPanel}

        <div class="hero-grid">
          <div class="hero-balance-card">
            <div class="hero-label">
              <span>Сводный капитал семьи (on-chain)</span>
              <span class="hero-chip">FirmaChain</span>
            </div>
            <div class="hero-total num" data-testid="family-grand-total">${formatUrub(Number(d.grand_total_urub || 0) + vaultsTotal)}</div>
            <div class="hero-metrics">
              <div><div class="hero-metric-label">На счетах семьи</div><div class="hero-metric-val num">${formatUrub(d.grand_total_urub)}</div></div>
              <div><div class="hero-metric-label">В копилках с %</div><div class="hero-metric-val num">${formatUrub(vaultsTotal)}</div></div>
              <div><div class="hero-metric-label">Участников</div><div class="hero-metric-val num">${members.length}</div></div>
            </div>
          </div>

          ${renderQuickActionsCard(false)}
        </div>

        ${renderMyAccountsSection(me, false)}

        <div class="card" style="margin-top:20px;">
          <div class="card-header">
            <div>
              <div class="card-title">Счета членов семьи</div>
              <div class="card-subtitle">Актуальные балансы напрямую из узла FirmaChain • Нажмите на валютный счёт для открытия выписки</div>
            </div>
          </div>
          <div class="members-grid">
            ${members.map((m) => renderMemberCard(m, u, { includeAccountTestIds: true })).join('')}
          </div>
        </div>

        <div class="two-col-grid" style="margin-top:20px;">
          <div class="card">
            <div class="card-header">
              <div class="card-title">Последние операции</div>
              <button type="button" class="btn btn-ghost btn-sm" data-action="go-screen" data-screen="transactions">Все →</button>
            </div>
            ${txs.length ? txs.map((tx) => renderTxMiniRow(tx)).join('') : '<div style="color:var(--text-muted);font-size:13px;">Операций пока нет</div>'}
          </div>
          <div class="card">
            <div class="card-header">
              <div class="card-title">Активные копилки</div>
              <button type="button" class="btn btn-ghost btn-sm" data-action="go-screen" data-screen="piggy">Открыть →</button>
            </div>
            ${
              vaults.length
                ? vaults
                    .map((v) => {
                      const tot = v.preview ? v.preview.total_with_interest : v.principal;
                      const pend = v.preview ? v.preview.total_accrued_unpaid : v.accrued_unpaid;
                      return `<div style="padding:10px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
                        <div><strong>${esc(v.title)}</strong><div style="font-size:12px;color:var(--text-muted);">Ставка ${(v.rate_bps / 100).toFixed(2)}% годовых</div></div>
                        <div style="text-align:right;"><div class="num" style="font-weight:700;">${formatUrub(tot)}</div><div class="num" style="font-size:12px;color:var(--emerald-700);">+${formatUrub(pend)} %</div></div>
                      </div>`;
                    })
                    .join('')
                : '<div style="color:var(--text-muted);font-size:13px;">Копилки ещё не созданы</div>'
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderAccountStatement() {
    const d = state.dashboard;
    const u = d.user;
    const members = d.members || [];
    const targetMemberId = state.accountView.memberId || u.id;
    const targetDenom = String(state.accountView.denom || 'urub').toLowerCase();

    if ((u.role === 'child' && targetMemberId !== u.id) || state.accountView.forbidden) {
      return renderRoleForbiddenCard('Выписка счёта');
    }

    const member = members.find((m) => m.id === targetMemberId);
    if (!member) {
      if (state.accountView.loading) {
        return `
          <div class="card" data-testid="account-statement-screen">
            <div style="padding:18px;color:var(--text-muted);">Загрузка выписки…</div>
          </div>
        `;
      }
      return `
        <div class="card" data-testid="account-statement-screen">
          <h3 style="margin-top:0;">Счёт не найден</h3>
          <button type="button" class="btn btn-primary" data-action="account-back" data-testid="account-back-btn">← Назад</button>
        </div>
      `;
    }

    const meta = getDynamicCurrencyMeta(targetDenom);
    const balanceRaw = getMemberDenomBalance(member, targetDenom);
    const ibanRaw = getMemberDenomIbanRaw(member, targetDenom);
    const ibanFmt = ibanRaw ? formatIban(ibanRaw) : '—';
    const isOwn = member.id === u.id;
    const isAdmin = u.role === 'admin';
    const isBonus = targetDenom === 'ubonus';
    const denoms = getMemberAccountDenoms(member, member.role === 'child');

    const payUrl = `${window.location.origin}/pay?v=1&to=${encodeURIComponent(ibanRaw || member.wallet_addr)}&currency=${encodeURIComponent(meta.symbol)}`;
    const qrSvg =
      window.FamilyBankQR && typeof window.FamilyBankQR.renderQrSvgHtml === 'function'
        ? window.FamilyBankQR.renderQrSvgHtml(payUrl)
        : '';

    const txs = state.accountView.txs || [];
    const cats = d.categories || [];
    const catMap = Object.fromEntries(cats.map((c) => [c.category_id, c]));

    return `
      <div data-testid="account-statement-screen">
        <div class="statement-nav-bar">
          <button type="button" class="btn btn-outline btn-sm" data-action="account-back" data-testid="account-back-btn">← Назад</button>
          <div class="chip-row">
            ${denoms
              .map((dn) => {
                const dm = getDynamicCurrencyMeta(dn);
                return `<button type="button" class="filter-chip ${dn === targetDenom ? 'active' : ''}" data-action="open-account" data-member-id="${esc(member.id)}" data-denom="${esc(dn)}">${esc(dm.symbol)} ${esc(dm.sign)}</button>`;
              })
              .join('')}
          </div>
        </div>

        <div class="statement-top-grid">
          <div class="statement-hero-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                <span class="avatar-lg" style="background:${esc(member.accent_color || '#2563eb')};">${esc(member.avatar_key || 'СБ')}</span>
                <div style="min-width:0;">
                  <div style="font-weight:800;font-size:17px;" data-testid="account-owner-name">${esc(member.display_name)} <span class="member-role-pill ${esc(member.role)}">${roleLabel(member.role)}</span></div>
                  <div style="font-size:12px;color:var(--text-muted);">${isOwn ? 'Ваш личный счёт' : 'Счёт члена семьи'}</div>
                </div>
              </div>
              <span class="member-role-pill ${isBonus ? 'admin' : 'parent'}" data-testid="account-currency-badge">${esc(meta.symbol)} ${esc(meta.sign)} • ${esc(meta.name)}</span>
            </div>

            <div>
              <div style="font-size:12px;color:var(--text-muted);margin-bottom:2px;">Доступный баланс счёта (on-chain)</div>
              <div class="statement-balance-big num" data-testid="account-balance">${formatAmount(balanceRaw, targetDenom)}</div>
            </div>

            <div class="statement-req-grid">
              <div class="statement-req-box">
                <div class="statement-req-label">Семейный IBAN (${esc(meta.symbol)})</div>
                <div class="statement-req-val-row">
                  <span class="statement-req-code mono" data-testid="account-iban">${esc(ibanFmt)}</span>
                  ${
                    ibanRaw
                      ? `<button type="button" class="btn btn-outline btn-xs" data-action="copy-iban" data-iban="${esc(ibanFmt)}" data-testid="account-copy-iban-btn">Копировать</button>`
                      : ''
                  }
                </div>
              </div>
              <div class="statement-req-box">
                <div class="statement-req-label">Кошелёк (0x EIP-55 и Bech32)</div>
                <div class="addr-dual-box">
                  ${
                    resolveWalletHex(member.wallet_addr, member.wallet_addr_hex)
                      ? `<div class="statement-req-val-row">
                           <span class="statement-req-code mono" data-testid="account-wallet-hex" title="${esc(resolveWalletHex(member.wallet_addr, member.wallet_addr_hex))}">${esc(shortAddr(resolveWalletHex(member.wallet_addr, member.wallet_addr_hex)))}</span>
                           <button type="button" class="btn btn-outline btn-xs" data-action="copy-addr" data-addr="${esc(resolveWalletHex(member.wallet_addr, member.wallet_addr_hex))}" data-testid="account-copy-hex-btn">Копировать 0x</button>
                         </div>`
                      : ''
                  }
                  <div class="statement-req-val-row">
                    <span class="statement-req-code mono" style="font-size:11.5px;color:var(--text-muted);" data-testid="account-wallet-addr" title="${esc(member.wallet_addr)}">${esc(shortAddr(member.wallet_addr))}</span>
                    <button type="button" class="btn btn-ghost btn-xs" data-action="copy-addr" data-addr="${esc(member.wallet_addr)}" data-testid="account-copy-bech32-btn">Копировать Bech32</button>
                  </div>
                </div>
              </div>
            </div>

            <div class="account-actions-bar" data-testid="account-actions-bar">
              <button type="button" class="btn btn-primary btn-sm" data-action="account-transfer" data-member-id="${esc(member.id)}" data-denom="${esc(targetDenom)}" data-iban="${esc(ibanFmt)}" data-testid="account-action-transfer">
                ${isOwn ? '⇄ Перевести' : '⇄ Перевести на этот счёт'}
              </button>
              ${
                isBonus
                  ? `<button type="button" class="btn btn-amber btn-sm" data-action="account-convert" data-member-id="${esc(member.id)}" data-testid="account-action-convert">★ Обменять бонусы</button>`
                  : isOwn
                  ? `<button type="button" class="btn btn-outline btn-sm" data-action="account-expense" data-denom="${esc(targetDenom)}" data-testid="account-action-expense">− Записать трату</button>`
                  : ''
              }
              <button type="button" class="btn btn-outline btn-sm" data-action="account-qr" data-member-id="${esc(member.id)}" data-denom="${esc(targetDenom)}" data-testid="account-action-qr">Получить по QR</button>
              ${
                isAdmin
                  ? `<button type="button" class="btn btn-amber btn-sm" data-action="account-mint" data-member-id="${esc(member.id)}" data-denom="${esc(targetDenom)}" data-testid="account-action-mint">+ Пополнить / Эмиссия</button>`
                  : ''
              }
            </div>
          </div>

          <div class="statement-qr-card">
            <div style="font-weight:700;font-size:13.5px;">Офлайн QR-код счёта (${esc(meta.symbol)})</div>
            <div class="statement-qr-frame" data-testid="account-qr-code">${qrSvg}</div>
            <div style="font-size:11.5px;color:var(--text-muted);line-height:1.35;">Отсканируйте камерой телефона для мгновенного перевода на этот счёт</div>
            <button type="button" class="btn btn-outline btn-sm" style="width:100%;" data-action="copy-pay-url" data-url="${esc(payUrl)}" data-testid="account-copy-pay-url-btn">Скопировать ссылку на оплату</button>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Выписка операций по счёту (${esc(meta.symbol)})</div>
              <div class="card-subtitle">Нажмите на категорию или подпись операции, чтобы отредактировать её прямо из выписки</div>
            </div>
            <span class="num" style="font-size:12.5px;color:var(--text-muted);">Операций: ${txs.length}</span>
          </div>
          ${
            state.accountView.loading
              ? '<div style="padding:18px;color:var(--text-muted);">Загрузка выписки…</div>'
              : state.accountView.error
              ? `<div class="auth-alert err">${esc(state.accountView.error)}</div>`
              : `<div class="tx-list" data-testid="account-tx-list">
                  ${
                    txs.length
                      ? txs.map((tx) => renderTxRowHtml(tx, cats, catMap, { accountOwnerAddr: member.wallet_addr, accountDenom: targetDenom })).join('')
                      : `<div class="account-tx-empty" data-testid="account-tx-empty">
                           <div style="font-weight:700;margin-bottom:4px;">По этому счёту пока нет операций</div>
                           <div style="font-size:12.5px;color:var(--text-muted);">Пополните счёт, выполните перевод или примите оплату по QR-коду выше.</div>
                         </div>`
                  }
                </div>`
          }
        </div>
      </div>
    `;
  }

  function renderTxMiniRow(tx) {
    const sender = findMemberByAddr(tx.sender_addr);
    const senderLabel = sender ? sender.display_name : tx.sender_name || shortAddr(tx.sender_addr);
    const label = tx.comment || tx.onchain_memo || opKindLabel(tx.op_kind);
    const isOut = tx.op_kind === 'expense' || tx.op_kind === 'burn';
    return `
      <div style="padding:10px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <div style="min-width:0;">
          <div style="font-weight:600;font-size:13px;overflow-wrap:anywhere;">${esc(label)}</div>
          <div style="font-size:12px;color:var(--text-muted);">${esc(senderLabel)} • ${formatDateTime(tx.block_time_utc)}</div>
        </div>
        <div class="num" style="font-weight:700;white-space:nowrap;color:${isOut ? 'var(--rose-600)' : 'var(--text-main)'};">
          ${(isOut ? '−' : '') + formatAmount(tx.amount_raw, tx.denom)}
        </div>
      </div>
    `;
  }

  function renderCbVisibilitySettingCard(d) {
    const checked = Boolean(d.show_cb_accounts_to_parents);
    return `
      <div class="card cb-visibility-card" data-testid="cb-visibility-settings-card" style="margin-bottom:20px;">
        <div class="cb-visibility-row">
          <div class="cb-visibility-copy">
            <div class="card-title" style="font-size:15px;">Видимость счетов Центробанка для родителей</div>
            <div class="card-subtitle" style="margin-top:3px;">
              По умолчанию счета, балансы, копилки и выписка администратора скрыты от роли «Родитель» (общие переводы остаются видны).
            </div>
          </div>
          <label class="toggle-switch-wrap">
            <input type="checkbox" class="toggle-switch-input" id="toggle-show-cb-accounts" data-action="toggle-show-cb-accounts" data-testid="toggle-show-cb-accounts" ${checked ? 'checked' : ''} />
            <span class="toggle-switch-text">Показывать счета Центробанка родителям</span>
          </label>
        </div>
      </div>
    `;
  }

  function renderTreasury() {
    const d = state.dashboard;
    if (d.user.role === 'child') {
      return renderRoleForbiddenCard('Центробанк • Эмиссия');
    }
    if (d.user.role !== 'admin') {
      return `
        <div class="card" data-testid="treasury-forbidden">
          <h2 style="margin-top:0;">Доступ ограничен (403)</h2>
          <p style="color:var(--text-muted);">Раздел эмиссии «Центробанка» доступен только Родителю-администратору.</p>
        </div>
      `;
    }
    const members = d.members || [];
    const me = members.find((m) => m.id === d.user.id) || { rub_balance_urub: 0, balances: {} };
    const cfg = d.contract_config || {};
    const others = members.filter((m) => m.id !== d.user.id);
    const issuedMap = getIssuedCurrencyMap();
    const availableDenoms = getAvailableDenoms(true);
    const unissuedDenoms = CURRENCY_ORDER.filter((k) => !issuedMap[k]);
    const convRates = d.conversion_rates || [];

    return `
      <div data-testid="treasury-screen">
        ${renderCbVisibilitySettingCard(d)}
        <div class="card cb-hero-card" style="margin-bottom:20px;">
          <div class="kpi-grid kpi-grid-3">
            <div class="kpi-card">
              <div class="kpi-label">Баланс казны (админ)</div>
              <div class="kpi-value num" data-testid="treasury-admin-balance">${formatUrub(me.rub_balance_urub)}</div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:4px;" class="num">
                ${['uusd', 'ueur', 'ubonus'].filter((k) => issuedMap[k]).map((k) => formatAmount((me.balances && me.balances[k]) || 0, k)).join(' • ')}
              </div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Общая денежная масса (urub)</div>
              <div class="kpi-value num" data-testid="treasury-total-supply">${formatUrub(d.total_supply_urub)}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Контракт family-core</div>
              <div class="kpi-value mono" style="font-size:13px;word-break:break-all;">${esc(shortAddr(d.contract_addr))}</div>
            </div>
          </div>
          <div class="reserve-grid" style="margin-top:14px;">
            <div class="kpi-card">
              <div class="kpi-label">Резерв % по вкладам</div>
              <div class="kpi-value num" data-testid="reserve-interest-val">${formatUrub(cfg.interest_reserve_urub)}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Резерв выкупа бонусов</div>
              <div class="kpi-value num" data-testid="reserve-redemption-val">${formatUrub(cfg.bonus_redemption_reserve_urub)}</div>
              <div style="font-size:12px;color:var(--text-muted);margin-top:4px;" class="num">
                ${convRates.filter((r) => r.denom !== 'urub' && Number(r.redemption_reserve || 0) > 0).map((r) => formatAmount(r.redemption_reserve, r.denom)).join(' • ')}
              </div>
            </div>
            <div class="kpi-card">
              <div class="kpi-label">Пул наград (ubonus)</div>
              <div class="kpi-value num" data-testid="reserve-bonus-val">${formatUbonus(cfg.bonus_emission_pool_ubonus)}</div>
            </div>
          </div>
        </div>

        <div class="card" style="margin-bottom:20px;" data-testid="treasury-currencies-card">
          <div class="card-header">
            <div>
              <div class="card-title">Валюты в блокчейне FirmaChain (x/token)</div>
              <div class="card-subtitle">Добавление и выпуск семейных валют RUB, USD, EUR и BONUS напрямую через модуль x/token</div>
            </div>
          </div>
          <div class="currency-list">
            ${CURRENCY_ORDER.map((denom) => {
              const meta = CURRENCY_META[denom];
              const tok = issuedMap[denom];
              return `
                <div class="currency-row" data-testid="currency-row-${esc(denom)}">
                  <div style="min-width:0;">
                    <div><strong>${esc(meta.symbol)}</strong> — ${esc(tok ? tok.name : meta.name)} <span class="mono" style="font-size:12px;color:var(--text-muted);">(${esc(denom)}, decimal=${tok ? tok.decimal : meta.decimal})</span></div>
                    <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                      Статус: <strong data-testid="currency-status-${esc(denom)}">${tok ? 'Выпущена в FirmaChain' : 'Не выпущена'}</strong>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end;">
                    <span class="num" style="font-weight:700;" data-testid="currency-supply-${esc(denom)}">${tok ? `Supply: ${formatAmount(tok.total_supply, denom)}` : '—'}</span>
                    ${
                      tok
                        ? `<span class="status-pill done">Активна</span>`
                        : `<button type="button" class="btn btn-primary btn-sm" data-action="quick-create-currency" data-denom="${esc(denom)}" data-testid="btn-create-currency-${esc(denom)}">Выпустить ${esc(meta.symbol)}</button>`
                    }
                  </div>
                </div>`;
            }).join('')}
          </div>
          ${
            unissuedDenoms.length
              ? `<form id="form-create-currency" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border);display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;">
                   <div class="form-field" style="margin:0;min-width:150px;flex:1;">
                     <label>Новая валюта</label>
                     <select class="form-input" name="denom" data-testid="create-currency-select">
                       ${unissuedDenoms.map((k) => `<option value="${esc(k)}">${esc(CURRENCY_META[k].label)}</option>`).join('')}
                     </select>
                   </div>
                   <div class="form-field" style="margin:0;min-width:150px;flex:1;">
                     <label>Начальный выпуск (0 = только создать)</label>
                     <input class="form-input num" name="initial_supply" value="0" data-testid="create-currency-supply" />
                   </div>
                   <div class="form-field" style="margin:0;min-width:160px;flex:1;">
                     <label>Комментарий</label>
                     <input class="form-input" name="comment" placeholder="Регистрация валюты" data-testid="create-currency-comment" />
                   </div>
                   <button type="submit" class="btn btn-primary" data-testid="create-currency-submit">Создать валюту</button>
                 </form>`
              : ''
          }
        </div>

        <div class="two-col-grid">
          <div class="card">
            <div class="card-header"><div class="card-title">Поступление / эмиссия токенов (MsgMint)</div></div>
            <form id="form-mint">
              <div class="form-field">
                <label>Валюта</label>
                <select class="form-input" name="denom" data-testid="mint-denom-select">
                  ${availableDenoms.map((k) => `<option value="${esc(k)}">${esc(CURRENCY_META[k].label)}</option>`).join('')}
                </select>
              </div>
              <div class="form-field">
                <label>Получатель</label>
                <select class="form-input" name="to_user_id" data-testid="mint-to-select">
                  ${members.map((m) => `<option value="${esc(m.id)}" ${m.id === d.user.id ? 'selected' : ''}>${esc(m.display_name)} (${roleLabel(m.role)})</option>`).join('')}
                </select>
              </div>
              <div class="form-field">
                <label>Сумма выпуска</label>
                <input class="form-input num" name="amount" placeholder="50000" data-testid="mint-amount-input" required />
              </div>
              <div class="form-field">
                <label>Основание / комментарий</label>
                <input class="form-input" name="comment" placeholder="Бюджет на месяц" data-testid="mint-comment-input" />
              </div>
              <button type="submit" class="btn btn-amber" data-testid="mint-submit-btn">Выпустить токены</button>
            </form>
          </div>

          <div class="card" data-testid="burn-card">
            <div class="card-header"><div class="card-title">Списание и сжигание токенов (MsgBurn)</div></div>
            <form id="form-burn">
              <div class="form-field">
                <label>Валюта для сжигания</label>
                <select class="form-input" name="denom" data-testid="burn-denom-select">
                  ${availableDenoms.map((k) => `<option value="${esc(k)}">${esc(CURRENCY_META[k].label)}</option>`).join('')}
                </select>
              </div>
              <div class="form-field">
                <label>Сумма списания</label>
                <input class="form-input num" name="amount" placeholder="1000" data-testid="burn-amount-input" required />
              </div>
              <div class="form-field">
                <label>Причина списания</label>
                <input class="form-input" name="comment" placeholder="Изъятие из оборота" data-testid="burn-comment-input" />
              </div>
              <button type="submit" class="btn btn-outline" style="border-color:var(--rose-600);color:var(--rose-600);" data-testid="burn-submit-btn">Списать и сжечь</button>
            </form>
          </div>
        </div>

        <div class="two-col-grid" style="margin-top:20px;">
          <div class="card">
            <div class="card-header"><div class="card-title">Пополнение резервов family-core</div></div>
            <form id="form-reserve">
              <div class="form-field">
                <label>Резервный пул</label>
                <select class="form-input" name="kind" data-testid="reserve-kind-select">
                  <option value="interest">Резерв процентов по копилкам (₽)</option>
                  <option value="redemption">Резерв выкупа детских бонусов (₽ / $ / €)</option>
                  <option value="bonus">Пул бонусных баллов для заданий (★)</option>
                </select>
              </div>
              <div class="form-field">
                <label>Валюта резерва выкупа</label>
                <select class="form-input" name="denom" data-testid="reserve-denom-select">
                  <option value="urub">Рубли (RUB)</option>
                  <option value="uusd">Доллары (USD)</option>
                  <option value="ueur">Евро (EUR)</option>
                </select>
              </div>
              <div class="form-field">
                <label>Сумма (единицы валюты, для ★ — целое число)</label>
                <input class="form-input num" name="amount" placeholder="5000" data-testid="reserve-amount-input" required />
              </div>
              <button type="submit" class="btn btn-emerald" data-testid="reserve-submit-btn">Пополнить резерв</button>
            </form>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Распределение средств «себе → семье»</div>
                <div class="card-subtitle">Пакетный перевод со счёта администратора членам семьи одной транзакцией</div>
              </div>
            </div>
            <form id="form-distribute">
              <div class="distribute-list">
                ${
                  others.length
                    ? others
                        .map(
                          (m) => `
                    <div class="distribute-row">
                      <div>
                        <strong>${esc(m.display_name)}</strong> <span class="member-role-pill ${esc(m.role)}">${roleLabel(m.role)}</span>
                        <div style="font-size:12px;color:var(--text-muted);" class="num">Сейчас: ${formatUrub(m.rub_balance_urub)}</div>
                      </div>
                      <input class="form-input num" style="max-width:180px;" name="dist_${esc(m.id)}" placeholder="0.00 ₽" data-testid="dist-input-${esc(m.id)}" />
                    </div>`
                        )
                        .join('')
                    : '<div style="color:var(--text-muted);font-size:13px;">Добавьте членов семьи в разделе «Управление семьёй».</div>'
                }
              </div>
              <div class="form-field" style="margin-top:12px;">
                <label>Комментарий к распределению</label>
                <input class="form-input" name="comment" placeholder="Семейный бюджет" data-testid="distribute-comment-input" />
              </div>
              <button type="submit" class="btn btn-primary" data-testid="distribute-submit-btn" ${others.length ? '' : 'disabled'}>Распределить средства</button>
            </form>
          </div>
        </div>
      </div>
    `;
  }

  function renderFamily() {
    const d = state.dashboard;
    if (d.user.role === 'child') {
      return renderRoleForbiddenCard('Управление семьёй');
    }
    const isAdmin = d.user.role === 'admin';
    const members = d.members || [];
    const invites = d.invites || [];

    return `
      ${
        !isAdmin
          ? `<div class="auth-alert info" data-testid="family-readonly-banner" style="margin-bottom:16px;">
               Режим просмотра состава семьи. Добавлять участников, выпускать инвайт-коды и сбрасывать детские PIN может только Родитель-администратор («Центробанк»).
             </div>`
          : `<div style="display:flex;gap:10px;margin-bottom:16px;flex-wrap:wrap;">
               <button type="button" class="btn btn-primary" data-action="open-add-member" data-testid="btn-add-member">+ Добавить участника</button>
               <button type="button" class="btn btn-outline" data-action="open-create-invite" data-testid="btn-create-invite">Выпустить инвайт-код</button>
             </div>
             ${renderCbVisibilitySettingCard(d)}`
      }

      <div class="card">
        <div class="card-header"><div class="card-title">Члены семьи и кошельки FirmaChain</div></div>
        <div class="family-member-list">
          ${members
            .map((m) => {
              const ib = selectedMemberIban(m);
              return `
            <div class="family-member-row" data-testid="family-member-row-${esc(m.id)}">
              <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                <span class="avatar-sm" style="background:${esc(m.accent_color || '#2563eb')};">${esc(m.avatar_key || 'СБ')}</span>
                <div style="min-width:0;">
                  <div><strong>${esc(m.display_name)}</strong> <span class="member-role-pill ${esc(m.role)}">${roleLabel(m.role)}</span></div>
                  <div style="font-size:12px;color:var(--text-muted);">
                    ${[m.has_password ? 'Пароль' : '', m.has_google ? 'Google OAuth' : '', m.has_pin ? 'Детский PIN' : ''].filter(Boolean).join(' • ') || '—'}
                    ${m.role === 'child' ? ` • Дневной лимит: ${m.daily_limit_urub > 0 ? formatUrub(m.daily_limit_urub) : 'без лимита'}` : ''}
                  </div>
                </div>
              </div>
              <div class="family-accounts-col">
                <div class="addr-dual-box">
                  ${
                    resolveWalletHex(m.wallet_addr, m.wallet_addr_hex)
                      ? `<div class="addr-box">
                           <span class="addr-text mono" data-testid="member-address-hex-${esc(m.id)}" title="${esc(resolveWalletHex(m.wallet_addr, m.wallet_addr_hex))}">${esc(shortAddr(resolveWalletHex(m.wallet_addr, m.wallet_addr_hex)))}</span>
                           <button type="button" class="btn btn-outline btn-xs" data-action="copy-addr" data-addr="${esc(resolveWalletHex(m.wallet_addr, m.wallet_addr_hex))}" data-testid="copy-addr-hex-${esc(m.id)}">Копировать 0x</button>
                         </div>`
                      : ''
                  }
                  <div class="addr-box">
                    <span class="addr-text mono" style="font-size:11.5px;color:var(--text-muted);" data-testid="member-address-${esc(m.id)}" title="${esc(m.wallet_addr)}">${esc(shortAddr(m.wallet_addr))}</span>
                    <button type="button" class="btn btn-ghost btn-sm" data-action="copy-addr" data-addr="${esc(m.wallet_addr)}" data-testid="copy-addr-${esc(m.id)}">Копировать Bech32</button>
                  </div>
                </div>
                <div class="iban-inline-box">
                  <div class="iban-box-head">
                    <span class="iban-box-label">IBAN (${esc(currencyMeta(ib.denom).code)})</span>
                    ${
                      ib.denoms.length > 1
                        ? `<div class="iban-denom-tabs">
                            ${ib.denoms
                              .map(
                                (dn) => `<button type="button" class="iban-denom-btn ${dn === ib.denom ? 'active' : ''}" data-action="select-member-iban-denom" data-member-id="${esc(m.id)}" data-denom="${esc(dn)}">${esc(currencyMeta(dn).code)}</button>`
                              )
                              .join('')}
                          </div>`
                        : ''
                    }
                  </div>
                  <div class="iban-inline-row">
                    <span class="iban-code mono" data-testid="member-iban-${esc(m.id)}">${esc(ib.formatted)}</span>
                    <button type="button" class="btn btn-ghost btn-sm" data-action="copy-iban" data-iban="${esc(ib.formatted)}" data-testid="copy-iban-${esc(m.id)}">Копировать IBAN</button>
                  </div>
                </div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
                ${
                  isAdmin && m.role === 'child'
                    ? `<button type="button" class="btn btn-outline btn-sm" data-action="open-reset-pin" data-user-id="${esc(m.id)}" data-name="${esc(m.display_name)}" data-testid="reset-pin-btn-${esc(m.id)}">Сброс PIN</button>
                       <button type="button" class="btn btn-outline btn-sm" data-action="open-edit-limit" data-user-id="${esc(m.id)}" data-name="${esc(m.display_name)}" data-limit="${m.daily_limit_urub}" data-testid="edit-limit-btn-${esc(m.id)}">Лимит</button>`
                    : `<span class="num" style="font-weight:700;">${formatUrub(m.rub_balance_urub)}</span>`
                }
              </div>
              <div class="family-accounts-strip">
                ${getMemberAccountDenoms(m, m.role === 'child')
                  .map((dn) => {
                    const dm = getDynamicCurrencyMeta(dn);
                    const bal = getMemberDenomBalance(m, dn);
                    const ibanRaw = getMemberDenomIbanRaw(m, dn);
                    const ibanFmt = ibanRaw ? formatIban(ibanRaw) : '—';
                    return `
                      <div class="member-account-row" role="button" tabindex="0" data-action="open-account" data-member-id="${esc(m.id)}" data-denom="${esc(dn)}" data-testid="account-card-${esc(m.id)}-${esc(dn)}">
                        <div class="member-account-left">
                          <div class="member-account-top">
                            <span class="member-account-code">${esc(dm.symbol)} ${esc(dm.sign)}</span>
                            <span class="member-account-bal num">${formatAmount(bal, dn)}</span>
                          </div>
                          <div class="member-account-iban mono">${esc(ibanFmt)}</div>
                        </div>
                        ${
                          ibanRaw
                            ? `<button type="button" class="account-copy-iban-btn" data-action="copy-account-iban" data-iban="${esc(ibanFmt)}" data-testid="account-card-copy-iban-${esc(m.id)}-${esc(dn)}" title="Копировать IBAN">IBAN</button>`
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>`;
            })
            .join('')}
        </div>
      </div>

      ${
        isAdmin
          ? `<div class="card" style="margin-top:20px;">
               <div class="card-header"><div class="card-title">Одноразовые инвайт-коды</div></div>
                <div class="invite-card-list" data-testid="family-invites-list">
                  ${
                    invites.length
                      ? invites
                          .map((inv) => {
                            const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(inv.code)}`;
                            return `
                        <div class="invite-row" data-testid="invite-row-${esc(inv.code)}">
                          <div style="min-width:0;">
                            <div>
                              <strong class="mono" data-testid="invite-code-${esc(inv.code)}">${esc(inv.code)}</strong>
                              <span class="member-role-pill ${esc(inv.role)}" style="margin-left:8px;">${roleLabel(inv.role)}</span>
                            </div>
                            ${
                              !inv.used_by
                                ? `<div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:4px;overflow-wrap:anywhere;" data-testid="invite-link-${esc(inv.code)}">${esc(inviteUrl)}</div>`
                                : ''
                            }
                          </div>
                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                            ${
                              inv.used_by
                                ? '<span style="font-size:12px;color:var(--text-muted);">Использован</span>'
                                : `<button type="button" class="btn btn-outline btn-sm" data-action="copy-invite-link" data-code="${esc(inv.code)}" data-testid="copy-invite-link-${esc(inv.code)}">Копировать ссылку</button>
                                   <button type="button" class="btn btn-ghost btn-sm" data-action="copy-invite-code" data-code="${esc(inv.code)}" data-testid="copy-invite-code-${esc(inv.code)}">Копировать код</button>
                                   <span style="font-size:12px;color:var(--text-muted);">до ${formatDateTime(inv.expires_at_utc)}</span>`
                            }
                          </div>
                        </div>`;
                          })
                          .join('')
                      : '<div style="color:var(--text-muted);font-size:13px;">Активных инвайт-кодов нет</div>'
                  }
                </div>
             </div>`
          : ''
      }
    `;
  }

  function renderTxRowHtml(tx, cats, catMap, opts = {}) {
    const evIdx = Number(tx.event_index || 0);
    const key = `${tx.tx_hash}_${tx.msg_index}_${evIdx}`;
    const sender = findMemberByAddr(tx.sender_addr);
    const rec = findMemberByAddr(tx.recipient_addr);
    const signer = tx.updated_by_addr ? findMemberByAddr(tx.updated_by_addr) : null;
    const cat = catMap[tx.category_id];
    const isEditComment = state.editingCommentKey === key;
    const isEditCat = state.editingCatKey === key;

    const ownerAddr = opts.accountOwnerAddr || '';
    const accountDenom = String(opts.accountDenom || '').toLowerCase();
    let signPrefix = '';
    let amtClass = 'transfer';
    let displayAmountRaw = tx.amount_raw;
    let displayDenom = tx.denom;

    if (ownerAddr) {
      if (tx.op_kind === 'bonus_convert' && accountDenom === 'ubonus') {
        signPrefix = '−';
        amtClass = 'expense';
        const m = String(tx.onchain_memo || '').match(/(\d+)\s*★/);
        if (m) {
          displayAmountRaw = m[1];
          displayDenom = 'ubonus';
        }
      } else if (tx.op_kind === 'expense' || tx.op_kind === 'burn' || tx.op_kind === 'vault_deposit') {
        signPrefix = '−';
        amtClass = 'expense';
      } else if (tx.recipient_addr === ownerAddr && tx.sender_addr !== ownerAddr) {
        signPrefix = '+';
        amtClass = 'mint';
      } else if (tx.sender_addr === ownerAddr && tx.recipient_addr !== ownerAddr) {
        signPrefix = '−';
        amtClass = 'expense';
      } else if (tx.op_kind === 'emission' || tx.op_kind === 'bonus_reward' || tx.op_kind === 'task_reward' || tx.op_kind === 'interest_payout' || tx.op_kind === 'vault_withdraw' || tx.op_kind === 'bonus_convert') {
        signPrefix = '+';
        amtClass = 'mint';
      }
    } else {
      const isOut = tx.op_kind === 'expense' || tx.op_kind === 'burn';
      signPrefix = isOut ? '−' : '';
      amtClass = isOut ? 'expense' : tx.op_kind === 'emission' || tx.op_kind === 'currency_create' || tx.op_kind === 'bonus_reward' || tx.op_kind === 'task_reward' ? 'mint' : 'transfer';
    }

    const senderHex = resolveWalletHex(tx.sender_addr, tx.sender_addr_hex);
    const recHex = resolveWalletHex(tx.recipient_addr, tx.recipient_addr_hex);
    const recLabel = rec
      ? rec.display_name
      : tx.recipient_name
      ? tx.recipient_name
      : tx.recipient_addr === 'external'
      ? 'Внешняя трата'
      : tx.recipient_addr === 'burned'
      ? 'Сжигание токенов'
      : recHex
      ? shortAddr(recHex)
      : shortAddr(tx.recipient_addr);
    const senderLabel = sender
      ? sender.display_name
      : tx.sender_name
      ? tx.sender_name
      : tx.sender_addr === 'treasury'
      ? 'Центробанк (Казна)'
      : senderHex
      ? shortAddr(senderHex)
      : shortAddr(tx.sender_addr);
    const txAddrHint = [
      senderHex ? `${shortAddr(senderHex)} (${shortAddr(tx.sender_addr)})` : '',
      recHex ? `${shortAddr(recHex)} (${shortAddr(tx.recipient_addr)})` : '',
    ]
      .filter(Boolean)
      .join(' → ');
    const kindLabel = opKindLabel(tx.op_kind);
    const memoText = String(tx.onchain_memo || '').trim();
    const titleText = !memoText
      ? kindLabel
      : memoText === kindLabel || memoText.startsWith(`${kindLabel}:`)
      ? memoText
      : `${kindLabel}: ${memoText}`;
    const amountDisplay =
      tx.op_kind === 'rate_update'
        ? `1 ★ = ${formatAmount(tx.amount_raw, tx.denom)}`
        : signPrefix + formatAmount(displayAmountRaw, displayDenom);

    return `
      <div class="tx-row" data-testid="tx-row-${esc(key)}" data-op-kind="${esc(tx.op_kind)}">
        <div class="tx-main">
          <div class="tx-title">${esc(titleText)}</div>
          <div class="tx-meta">
            ${esc(senderLabel)} → ${esc(recLabel)}
            • Блок #${tx.height} • ${formatDateTime(tx.block_time_utc)}
          </div>
          ${txAddrHint ? `<div class="tx-addr-sub mono">${esc(txAddrHint)}</div>` : ''}
        </div>

        <div>
          ${
            isEditCat
              ? `<select class="inline-input" data-action="save-cat" data-tx-hash="${esc(tx.tx_hash)}" data-msg-index="${tx.msg_index}" data-event-index="${evIdx}" data-version="${tx.version}" data-comment="${esc(tx.comment)}" data-testid="cat-select-${esc(key)}">
                   <option value="">Без категории</option>
                   ${cats.map((c) => `<option value="${esc(c.category_id)}" ${c.category_id === tx.category_id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}
                 </select>`
              : `<button type="button" class="cat-badge" data-action="edit-cat" data-key="${esc(key)}" data-testid="cat-badge-${esc(key)}">
                   <span class="cat-dot" style="background:${esc(cat ? cat.color : '#94a3b8')};"></span>
                   <span>${esc(cat ? cat.title : 'Без категории')}</span>
                 </button>`
          }
        </div>

        <div class="tx-comment-box">
          ${
            isEditComment
              ? `<div class="inline-edit-group">
                   <input class="inline-input" id="comment-inp-${esc(key)}" value="${esc(tx.comment || '')}" placeholder="Подпись / комментарий..." data-testid="comment-input-${esc(key)}" />
                   <button type="button" class="btn btn-primary btn-sm" data-action="save-comment" data-key="${esc(key)}" data-tx-hash="${esc(tx.tx_hash)}" data-msg-index="${tx.msg_index}" data-event-index="${evIdx}" data-version="${tx.version}" data-cat="${esc(tx.category_id)}" data-testid="comment-save-${esc(key)}">OK</button>
                 </div>`
              : tx.comment
              ? `<div class="tx-comment-wrap">
                   <button type="button" class="tx-comment-text" data-action="edit-comment" data-key="${esc(key)}" data-testid="comment-display-${esc(key)}">${esc(tx.comment)}</button>
                   ${tx.updated_by_addr ? `<div class="tx-signer" data-testid="comment-signer-${esc(key)}">Подписал: ${esc(signer ? signer.display_name : shortAddr(tx.updated_by_addr))}</div>` : ''}
                 </div>`
              : `<button type="button" class="tx-comment-empty" data-action="edit-comment" data-key="${esc(key)}" data-testid="comment-add-${esc(key)}">+ Подписать</button>`
          }
        </div>

        <div class="tx-amount num ${amtClass}">
          ${amountDisplay}
        </div>
      </div>`;
  }

  function renderTransactions() {
    const d = state.dashboard;
    const u = d.user;
    const isChild = u.role === 'child';
    const members = d.members || [];
    const cats = d.categories || [];
    const catMap = Object.fromEntries(cats.map((c) => [c.category_id, c]));

    const effectiveMemberId = isChild ? u.id : state.txFilterMemberId;
    const allDenoms = getMemberAccountDenoms(members.find((m) => m.id === effectiveMemberId) || members[0], false);

    let txs = state.txFilteredList !== null ? state.txFilteredList : d.transactions || [];
    if (state.txFilteredList === null) {
      if (effectiveMemberId) {
        const tm = members.find((m) => m.id === effectiveMemberId);
        if (tm) txs = txs.filter((t) => t.sender_addr === tm.wallet_addr || t.recipient_addr === tm.wallet_addr);
      }
      if (state.txFilterDenom && state.txFilterDenom !== 'all') {
        const td = state.txFilterDenom;
        txs = txs.filter((t) => t.denom === td || (td === 'ubonus' && t.op_kind === 'bonus_convert'));
      }
      if (state.txFilterKind !== 'all') {
        txs = txs.filter((t) => t.op_kind === state.txFilterKind);
      }
      if (state.txSearch.trim()) {
        const q = state.txSearch.trim().toLowerCase();
        txs = txs.filter(
          (t) =>
            (t.comment || '').toLowerCase().includes(q) ||
            (t.onchain_memo || '').toLowerCase().includes(q) ||
            (t.tx_hash || '').toLowerCase().includes(q) ||
            (t.sender_addr || '').toLowerCase().includes(q) ||
            (t.recipient_addr || '').toLowerCase().includes(q) ||
            (t.sender_addr_hex || resolveWalletHex(t.sender_addr, '')).toLowerCase().includes(q) ||
            (t.recipient_addr_hex || resolveWalletHex(t.recipient_addr, '')).toLowerCase().includes(q)
        );
      }
    }

    const selectedMember = effectiveMemberId ? members.find((m) => m.id === effectiveMemberId) : null;
    const showAccountStrip = Boolean(selectedMember && state.txFilterDenom && state.txFilterDenom !== 'all');
    const stripDenom = state.txFilterDenom;
    const stripMeta = showAccountStrip ? getDynamicCurrencyMeta(stripDenom) : null;
    const stripIbanRaw = showAccountStrip ? getMemberDenomIbanRaw(selectedMember, stripDenom) : '';
    const stripIbanFmt = stripIbanRaw ? formatIban(stripIbanRaw) : '—';
    const stripBal = showAccountStrip ? getMemberDenomBalance(selectedMember, stripDenom) : 0;

    return `
      <div class="filters-bar">
        <input class="filter-control filter-search" id="tx-search-input" data-testid="tx-search-input" placeholder="Поиск по комментарию, 0x / Bech32 адресу или tx hash..." value="${esc(state.txSearch)}" />
        ${
          !isChild
            ? `<select class="filter-control" id="tx-member-filter" data-testid="tx-member-filter">
                 <option value="" ${!state.txFilterMemberId ? 'selected' : ''}>Все участники</option>
                 ${members.map((m) => `<option value="${esc(m.id)}" ${state.txFilterMemberId === m.id ? 'selected' : ''}>${esc(m.display_name)} (${roleLabel(m.role)})</option>`).join('')}
               </select>`
            : `<select class="filter-control" id="tx-member-filter" data-testid="tx-member-filter" hidden>
                 <option value="${esc(u.id)}" selected>${esc(u.display_name)}</option>
               </select>`
        }
        <select class="filter-control" id="tx-denom-filter" data-testid="tx-denom-filter">
          <option value="all" ${state.txFilterDenom === 'all' ? 'selected' : ''}>Все счета / валюты</option>
          ${allDenoms
            .map((dn) => {
              const dm = getDynamicCurrencyMeta(dn);
              return `<option value="${esc(dn)}" ${state.txFilterDenom === dn ? 'selected' : ''}>${esc(dm.symbol)} (${esc(dm.sign)})</option>`;
            })
            .join('')}
        </select>
        <select class="filter-control" id="tx-kind-filter" data-testid="tx-kind-filter">
          <option value="all" ${state.txFilterKind === 'all' ? 'selected' : ''}>Все операции</option>
          <option value="currency_create" ${state.txFilterKind === 'currency_create' ? 'selected' : ''}>Выпуск валют</option>
          <option value="emission" ${state.txFilterKind === 'emission' ? 'selected' : ''}>Эмиссия</option>
          <option value="burn" ${state.txFilterKind === 'burn' ? 'selected' : ''}>Списание / сжигание</option>
          <option value="transfer" ${state.txFilterKind === 'transfer' ? 'selected' : ''}>Переводы</option>
          <option value="expense" ${state.txFilterKind === 'expense' ? 'selected' : ''}>Внешние траты</option>
          <option value="bonus_reward" ${state.txFilterKind === 'bonus_reward' ? 'selected' : ''}>Начисление бонусов</option>
          <option value="task_reward" ${state.txFilterKind === 'task_reward' ? 'selected' : ''}>Награды за задания</option>
          <option value="rate_update" ${state.txFilterKind === 'rate_update' ? 'selected' : ''}>Изменение курса</option>
          <option value="bonus_convert" ${state.txFilterKind === 'bonus_convert' ? 'selected' : ''}>Конвертация бонусов</option>
          <option value="vault_deposit" ${state.txFilterKind === 'vault_deposit' ? 'selected' : ''}>Копилка</option>
        </select>
        <button type="button" class="btn btn-ghost btn-sm" data-action="tx-reset-filters" data-testid="tx-reset-filters-btn">Сбросить</button>
        <button type="button" class="btn btn-primary btn-sm" data-action="open-transfer" data-testid="qa-transfer">Перевод</button>
        <button type="button" class="btn btn-amber btn-sm" data-action="open-expense" data-testid="qa-expense">+ Трата</button>
      </div>

      ${
        showAccountStrip
          ? `<div class="tx-account-strip">
               <div>
                 <strong>${esc(selectedMember.display_name)} • Счёт ${esc(stripMeta.symbol)} (${esc(stripMeta.sign)})</strong>
                 <span style="margin-left:8px;">Баланс: <strong class="num">${formatAmount(stripBal, stripDenom)}</strong></span>
                 <div class="mono" style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;">IBAN: ${esc(stripIbanFmt)}</div>
               </div>
               <button type="button" class="btn btn-primary btn-sm" data-action="open-account" data-member-id="${esc(selectedMember.id)}" data-denom="${esc(stripDenom)}" data-testid="tx-open-account-btn">Открыть выписку счёта →</button>
             </div>`
          : ''
      }

      <div class="card">
        <div class="tx-list" data-testid="tx-list">
          ${
            state.txFilterLoading
              ? '<div style="padding:20px;text-align:center;color:var(--text-muted);">Загрузка операций…</div>'
              : txs.length
              ? txs.map((tx) => renderTxRowHtml(tx, cats, catMap, {})).join('')
              : '<div style="padding:20px;text-align:center;color:var(--text-muted);">Операций не найдено</div>'
          }
        </div>
      </div>
    `;
  }

  function renderReports() {
    const d = state.dashboard;
    if (d.user.role === 'child') {
      return renderRoleForbiddenCard('Отчёты и траты');
    }
    const rep = state.reportData || { total_urub: 0, prev_total_urub: 0, excluded_internal_urub: 0, categories: [], members: [] };
    const members = d.members || [];

    const total = Number(rep.total_urub || 0);
    let offset = 0;
    const r = 56;
    const circ = 2 * Math.PI * r;
    const segs = (rep.categories || [])
      .map((c) => {
        const frac = total > 0 ? c.total_urub / total : 0;
        const len = frac * circ;
        const svg = `<circle cx="72" cy="72" r="${r}" fill="none" stroke="${esc(c.color || '#2563eb')}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" />`;
        offset += len;
        return svg;
      })
      .join('');

    return `
      <div style="display:flex;gap:12px;flex-wrap:wrap;justify-content:space-between;margin-bottom:18px;">
        <div class="segmented" data-testid="period-switcher">
          <button type="button" class="seg-btn ${state.reportPeriod === 'week' ? 'active' : ''}" data-action="rep-period" data-period="week">Неделя</button>
          <button type="button" class="seg-btn ${state.reportPeriod === 'month' ? 'active' : ''}" data-action="rep-period" data-period="month">Месяц</button>
          <button type="button" class="seg-btn ${state.reportPeriod === 'year' ? 'active' : ''}" data-action="rep-period" data-period="year">Год</button>
        </div>

        <div class="segmented" data-testid="slice-switcher">
          <button type="button" class="seg-btn ${state.reportSlice === 'self' ? 'active' : ''}" data-action="rep-slice" data-slice="self">Свои траты</button>
          <button type="button" class="seg-btn ${state.reportSlice === 'relative' ? 'active' : ''}" data-action="rep-slice" data-slice="relative">Траты родных</button>
          <button type="button" class="seg-btn ${state.reportSlice === 'family' ? 'active' : ''}" data-action="rep-slice" data-slice="family">Вся семья</button>
        </div>
      </div>

      ${
        state.reportSlice === 'relative'
          ? `<div class="chip-row" data-testid="relatives-subfilter" style="margin-bottom:16px;">
               ${members
                 .map(
                   (m) => `<button type="button" class="filter-chip ${state.reportMemberId === m.id ? 'active' : ''}" data-action="rep-member" data-member-id="${esc(m.id)}">${esc(m.display_name)}</button>`
                 )
                 .join('')}
             </div>`
          : ''
      }

      <div class="kpi-grid kpi-grid-3" style="margin-bottom:20px;">
        <div class="kpi-card">
          <div class="kpi-label">Внешние траты за период</div>
          <div class="kpi-value num" data-testid="report-slice-total">${formatUrub(rep.total_urub)}</div>
          <div class="kpi-note">Часовой пояс: ${esc(rep.timezone || d.family_timezone || 'Europe/Moscow')}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Прошлый период</div>
          <div class="kpi-value num">${formatUrub(rep.prev_total_urub)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Исключено внутренних переводов и копилок</div>
          <div class="kpi-value num">${formatUrub(rep.excluded_internal_urub)}</div>
          <div class="kpi-note">Не искажают общесемейный расход</div>
        </div>
      </div>

      <div class="two-col-grid">
        <div class="card">
          <div class="card-header"><div class="card-title">Структура по категориям</div></div>
          <div class="donut-layout">
            <svg width="144" height="144" viewBox="0 0 144 144" aria-label="Диаграмма категорий">
              <circle cx="72" cy="72" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="18"></circle>
              ${segs}
            </svg>
            <div class="cat-bars" style="flex:1;">
              ${
                (rep.categories || []).length
                  ? rep.categories
                      .map(
                        (c) => `
                    <div class="cat-bar-item">
                      <div class="cat-bar-head">
                        <span>${esc(c.title)}</span>
                        <strong class="num">${formatUrub(c.total_urub)} (${(c.share_bps / 100).toFixed(1)}%)</strong>
                      </div>
                      <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${Math.min(100, c.share_bps / 100)}%;background:${esc(c.color || '#2563eb')};"></div></div>
                    </div>`
                      )
                      .join('')
                  : '<div style="color:var(--text-muted);font-size:13px;">Внешних трат за выбранный период нет</div>'
              }
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><div class="card-title">Сравнение участников семьи</div></div>
          <div class="cat-bars">
            ${(rep.members || [])
              .map((m) => {
                const maxM = Math.max(1, ...(rep.members || []).map((x) => x.total_urub));
                const pct = Math.round((m.total_urub / maxM) * 100);
                return `
                  <div class="cat-bar-item">
                    <div class="cat-bar-head">
                      <span>${esc(m.display_name)}</span>
                      <strong class="num">${formatUrub(m.total_urub)} (${m.tx_count} оп.)</strong>
                    </div>
                    <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${pct}%;background:${esc(m.accent_color || '#2563eb')};"></div></div>
                  </div>`;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderTasks() {
    const d = state.dashboard;
    const u = d.user;
    const isParent = u.role === 'admin' || u.role === 'parent';
    const kids = (d.members || []).filter((m) => m.role === 'child');
    const allTasks = d.tasks || [];
    const nowSec = Math.floor(Date.now() / 1000);

    const visibleForRole = (t) => {
      if (isParent) return true;
      return !t.assignee || t.assignee === u.wallet_addr;
    };

    const baseTasks = allTasks.filter(visibleForRole);
    const countAll = baseTasks.length;
    const countReview = baseTasks.filter((t) => t.status === 'submitted').length;
    const countAvailable = baseTasks.filter((t) => t.status === 'open').length;
    const countMine = baseTasks.filter((t) =>
      u.role === 'child'
        ? t.assignee === u.wallet_addr && (t.status === 'in_progress' || t.status === 'submitted')
        : t.status === 'open' || t.status === 'in_progress'
    ).length;
    const countDone = baseTasks.filter((t) => t.status === 'approved' || t.status === 'cancelled' || (t.completed_count || 0) > 0).length;

    let filtered = baseTasks.slice();
    if (state.taskFilter === 'review') {
      filtered = filtered.filter((t) => t.status === 'submitted');
    } else if (state.taskFilter === 'available') {
      filtered = filtered.filter((t) => t.status === 'open');
    } else if (state.taskFilter === 'mine') {
      filtered = filtered.filter((t) =>
        u.role === 'child'
          ? t.assignee === u.wallet_addr && (t.status === 'in_progress' || t.status === 'submitted')
          : t.status === 'open' || t.status === 'in_progress'
      );
    } else if (state.taskFilter === 'done') {
      filtered = filtered.filter((t) => t.status === 'approved' || t.status === 'cancelled' || (t.completed_count || 0) > 0);
    }

    if (isParent && state.taskChildFilter) {
      if (state.taskChildFilter === '__any__') {
        filtered = filtered.filter((t) => !t.assignee && !t.fixed_assignee);
      } else {
        const kid = kids.find((k) => k.id === state.taskChildFilter);
        if (kid) {
          filtered = filtered.filter((t) => t.assignee === kid.wallet_addr || t.fixed_assignee === kid.wallet_addr);
        }
      }
    }

    // Sort: submitted first, then in_progress, open, approved, cancelled; newest id first within group
    const statusOrder = { submitted: 0, in_progress: 1, open: 2, approved: 3, cancelled: 4 };
    filtered.sort((a, b) => (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) || b.task_id - a.task_id);

    const statusCls = (s) => (s === 'approved' ? 'done' : s === 'submitted' ? 'pending' : 'available');

    return `
      <div data-testid="tasks-screen">
        <div class="tasks-header-bar">
          <div class="tasks-filter-tabs" data-testid="tasks-filter-tabs">
            <button type="button" class="tasks-filter-btn ${state.taskFilter === 'all' ? 'active' : ''}" data-action="task-filter" data-filter="all" data-testid="tasks-filter-all">
              <span>Все</span><span class="tasks-filter-count num">${countAll}</span>
            </button>
            <button type="button" class="tasks-filter-btn ${state.taskFilter === 'review' ? 'active' : ''}" data-action="task-filter" data-filter="review" data-testid="tasks-filter-review">
              <span>На проверке</span><span class="tasks-filter-count num">${countReview}</span>
            </button>
            <button type="button" class="tasks-filter-btn ${state.taskFilter === 'available' ? 'active' : ''}" data-action="task-filter" data-filter="available" data-testid="tasks-filter-available">
              <span>Доступные</span><span class="tasks-filter-count num">${countAvailable}</span>
            </button>
            <button type="button" class="tasks-filter-btn ${state.taskFilter === 'mine' ? 'active' : ''}" data-action="task-filter" data-filter="mine" data-testid="tasks-filter-mine">
              <span>${u.role === 'child' ? 'Мои' : 'В работе'}</span><span class="tasks-filter-count num">${countMine}</span>
            </button>
            <button type="button" class="tasks-filter-btn ${state.taskFilter === 'done' ? 'active' : ''}" data-action="task-filter" data-filter="done" data-testid="tasks-filter-done">
              <span>Выполненные</span><span class="tasks-filter-count num">${countDone}</span>
            </button>
          </div>

          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            ${
              isParent
                ? `<select class="filter-control" id="tasks-child-filter" data-testid="tasks-child-filter">
                     <option value="">Все дети</option>
                     <option value="__any__" ${state.taskChildFilter === '__any__' ? 'selected' : ''}>Любому ребёнку</option>
                     ${kids.map((k) => `<option value="${esc(k.id)}" ${state.taskChildFilter === k.id ? 'selected' : ''}>${esc(k.display_name)}</option>`).join('')}
                   </select>
                   <button type="button" class="btn btn-amber" data-action="open-create-task" data-testid="btn-open-create-task">+ Создать задание</button>`
                : ''
            }
          </div>
        </div>

        ${
          filtered.length
            ? `<div class="tasks-grid">
                ${filtered
                  .map((t) => {
                    const id = t.task_id;
                    const denom = taskRewardDenom(t);
                    const amount = taskRewardAmount(t);
                    const assigneeMember = t.assignee ? findMemberByAddr(t.assignee) : null;
                    const assigneeName = assigneeMember ? assigneeMember.display_name : t.assignee ? shortAddr(t.assignee) : 'Любому ребёнку';
                    const isActive = t.status === 'open' || t.status === 'in_progress' || t.status === 'submitted';
                    const isOverdue = Boolean(t.due_ts && isActive && Number(t.due_ts) < nowSec);
                    const recText = recurrenceLabel(t.recurrence);
                    const completedBadge = (t.completed_count || 0) > 0 ? ` • выполнено ${t.completed_count}×` : '';

                    let actions = '';
                    if (u.role === 'child') {
                      if (t.status === 'open' && !t.assignee) {
                        actions += `<button type="button" class="btn btn-emerald btn-sm" data-action="task-claim" data-id="${id}" data-testid="task-claim-btn-${id}">Взять задание</button>`;
                      }
                      if ((t.status === 'in_progress' && t.assignee === u.wallet_addr) || (t.status === 'open' && t.assignee === u.wallet_addr)) {
                        actions += `<button type="button" class="btn btn-primary btn-sm" data-action="open-submit-task" data-id="${id}" data-testid="task-open-submit-btn-${id}">Выполнено</button>`;
                      }
                    } else if (isParent) {
                      if (t.status === 'submitted') {
                        actions += `<button type="button" class="btn btn-emerald btn-sm" data-action="task-approve" data-id="${id}" data-round="${t.round || 1}" data-testid="task-approve-btn-${id}">Принять и начислить</button>`;
                        actions += `<button type="button" class="btn btn-rose btn-sm" data-action="open-reject-task" data-id="${id}" data-testid="task-open-reject-btn-${id}">Вернуть на доработку</button>`;
                      }
                      if (isActive) {
                        actions += `<button type="button" class="btn btn-outline btn-sm" data-action="task-cancel" data-id="${id}" data-testid="task-cancel-btn-${id}">Отменить</button>`;
                      }
                    }

                    return `
                      <div class="task-card status-${esc(t.status)}" data-testid="task-card-${id}">
                        <div class="task-card-top">
                          <div style="min-width:0;">
                            <div class="task-card-title">${esc(t.title)}</div>
                            ${t.description ? `<div class="task-card-desc">${esc(t.description)}</div>` : ''}
                          </div>
                          <span class="task-reward-pill denom-${esc(denom)} num" data-testid="task-reward-${id}">+${formatDenomAmount(amount, denom)}</span>
                        </div>

                        <div class="task-meta-row">
                          <span class="status-pill ${statusCls(t.status)}" data-testid="task-status-${id}">${taskStatusLabel(t.status)}</span>
                          <span class="task-meta-chip" data-testid="task-assignee-${id}">${esc(assigneeName)}</span>
                          <span class="task-meta-chip" data-testid="task-recurrence-${id}">${esc(recText)}${esc(completedBadge)}</span>
                          ${t.due_ts ? `<span class="task-meta-chip num" data-testid="task-due-${id}">Срок: ${formatDateTime(t.due_ts)}</span>` : ''}
                          ${isOverdue ? `<span class="task-overdue-badge" data-testid="task-overdue-badge-${id}">Просрочено</span>` : ''}
                        </div>

                        ${
                          t.submission_note
                            ? `<div class="task-note-box" data-testid="task-submission-note-${id}">
                                 <strong>Комментарий ребёнка:</strong> ${esc(t.submission_note)}
                               </div>`
                            : ''
                        }

                        ${
                          t.reject_reason
                            ? `<div class="task-reject-box" data-testid="task-reject-reason-${id}">
                                 <strong>Возвращено на доработку:</strong> ${esc(t.reject_reason)}
                               </div>`
                            : ''
                        }

                        ${actions ? `<div class="task-actions">${actions}</div>` : ''}
                      </div>`;
                  })
                  .join('')}
              </div>`
            : `<div class="card" style="text-align:center;padding:28px;color:var(--text-muted);">
                 <div style="font-weight:600;margin-bottom:6px;">Заданий в этом разделе пока нет</div>
                 <div style="font-size:13px;">${isParent ? 'Создайте первое задание с наградой в бонусах ★ или валюте RUB / USD / EUR.' : 'Новые задания появятся здесь, когда родители их добавят.'}</div>
               </div>`
        }
      </div>
    `;
  }

  function renderKids() {
    const d = state.dashboard;
    const u = d.user;
    const isParent = u.role === 'admin' || u.role === 'parent';
    const kids = (d.members || []).filter((m) => m.role === 'child');
    const activeKid = u.role === 'child' ? kids.find((k) => k.id === u.id) : kids.find((k) => k.id === state.selectedKidId) || kids[0];
    const tasks = d.tasks || [];
    const vaults = (d.vaults || []).filter((v) => !v.closed && (!activeKid || v.owner === activeKid.wallet_addr));
    const moneyDenoms = ['urub', 'uusd', 'ueur'];
    const selectedConvertDenom = moneyDenoms.includes(state.convertDenom) ? state.convertDenom : 'urub';
    const convEntry = getConversionEntry(selectedConvertDenom);
    const rateNum = Number(convEntry.amount_per_bonus_num || 0);
    const rateDen = Number(convEntry.bonus_den || 1) || 1;
    const previewOut = rateNum > 0 ? Math.floor(10 / rateDen) * rateNum : 0;

    const statusCls = (s) => (s === 'approved' ? 'done' : s === 'submitted' ? 'pending' : 'available');

    return `
      ${
        kids.length > 0
          ? `<div class="chip-row" data-testid="kids-child-switcher" style="margin-bottom:16px;">
               ${kids
                 .map(
                   (k) => `<button type="button" class="filter-chip ${activeKid && activeKid.id === k.id ? 'active' : ''}" data-action="select-kid" data-kid-id="${esc(k.id)}">${esc(k.display_name)}</button>`
                 )
                 .join('')}
             </div>`
          : ''
      }

      <div class="kids-hero" style="margin-bottom:20px;">
        <div>
          <div style="font-size:13px;opacity:0.9;">Бонусный баланс ${activeKid ? `(${esc(activeKid.display_name)})` : ''}</div>
          <div class="bonus-big num" data-testid="kid-bonus-balance">${formatUbonus(activeKid ? activeKid.bonus_balance_ubonus : 0)}</div>
          <div style="font-size:13px;margin-top:4px;">
            Карманный счёт: <strong class="num" data-testid="kid-rub-balance">${formatUrub(activeKid ? activeKid.rub_balance_urub : 0)}</strong>
            ${activeKid && activeKid.balances ? ['uusd', 'ueur'].filter((k) => activeKid.balances[k] > 0).map((k) => ` • <strong class="num" data-testid="kid-${esc(k)}-balance">${formatAmount(activeKid.balances[k], k)}</strong>`).join('') : ''}
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-outline" style="background:rgba(255,255,255,0.16);color:#fff;border-color:rgba(255,255,255,0.35);" data-action="go-screen" data-screen="tasks">Вкладка «Задания» →</button>
          ${isParent ? `<button type="button" class="btn btn-amber" data-action="open-create-task">+ Создать задание</button>` : ''}
        </div>
      </div>

      ${
        isParent
          ? `<div class="two-col-grid" style="margin-bottom:20px;">
               <div class="card" data-testid="award-bonus-card">
                 <div class="card-header">
                   <div>
                     <div class="card-title">Начислить бонусы ребёнку с поводом</div>
                     <div class="card-subtitle">Прямое поощрение on-chain (ExecuteMsg::AwardBonus)</div>
                   </div>
                 </div>
                 <form id="form-award-bonus">
                   <div class="form-field">
                     <label>Ребёнок</label>
                     <select class="form-input" name="child_id" data-testid="award-child-select" required>
                       ${kids.length ? kids.map((k) => `<option value="${esc(k.id)}" ${activeKid && activeKid.id === k.id ? 'selected' : ''}>${esc(k.display_name)}</option>`).join('') : '<option value="">Сначала добавьте ребёнка</option>'}
                     </select>
                   </div>
                   <div class="form-field">
                     <label>Количество бонусов (★)</label>
                     <input class="form-input num" type="number" min="1" step="1" name="amount_ubonus" value="20" data-testid="award-amount-input" required />
                   </div>
                   <div class="form-field">
                     <label>Повод начисления</label>
                     <input class="form-input" name="reason" id="award-reason-input" placeholder="Например: Хорошее поведение" data-testid="award-reason-input" required />
                     <div class="chip-row" style="margin-top:8px;">
                       <button type="button" class="filter-chip" data-action="fill-bonus-reason" data-reason="Хорошее поведение" data-testid="reason-chip-behavior">Хорошее поведение</button>
                       <button type="button" class="filter-chip" data-action="fill-bonus-reason" data-reason="Мытьё посуды" data-testid="reason-chip-dishes">Мытьё посуды</button>
                       <button type="button" class="filter-chip" data-action="fill-bonus-reason" data-reason="Уборка комнаты">Уборка комнаты</button>
                     </div>
                   </div>
                   <button type="submit" class="btn btn-amber" style="width:100%;" data-testid="award-bonus-submit" ${kids.length ? '' : 'disabled'}>Начислить бонусы ★</button>
                 </form>
               </div>

               <div class="card" data-testid="bonus-rate-card">
                 <div class="card-header">
                   <div>
                     <div class="card-title">Курс конвертации бонусов в валюту</div>
                     <div class="card-subtitle">Настройка курса on-chain по валютам (RUB / USD / EUR)</div>
                   </div>
                 </div>
                 <form id="form-bonus-rate">
                   <div class="form-field">
                     <label>Целевая валюта</label>
                     <select class="form-input" name="denom" id="rate-denom-select" data-testid="rate-denom-select">
                       <option value="urub" ${selectedConvertDenom === 'urub' ? 'selected' : ''}>Рубли (RUB)</option>
                       <option value="uusd" ${selectedConvertDenom === 'uusd' ? 'selected' : ''}>Доллары (USD)</option>
                       <option value="ueur" ${selectedConvertDenom === 'ueur' ? 'selected' : ''}>Евро (EUR)</option>
                     </select>
                   </div>
                   <div class="form-field">
                     <label>Сколько единиц валюты за 1 ★ (например, 15.00 ₽ или 1.50 $)</label>
                     <input class="form-input num" name="amount_per_bonus" value="${rateNum > 0 ? (rateNum / 100).toFixed(2) : '10.00'}" data-testid="rate-amount-input" required />
                   </div>
                   <div class="form-field">
                     <label>Минимальная сумма обмена (★)</label>
                     <input class="form-input num" type="number" min="1" step="1" name="min_convert_ubonus" value="${esc(convEntry.min_convert_ubonus || '1')}" data-testid="rate-min-input" required />
                   </div>
                   <button type="submit" class="btn btn-primary" style="width:100%;" data-testid="rate-submit-btn">Сохранить курс on-chain</button>
                 </form>
               </div>
             </div>`
          : ''
      }

      <div class="two-col-grid">
        <div class="card">
          <div class="card-header">
            <div class="card-title">Сводка заданий</div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="go-screen" data-screen="tasks">Все задания →</button>
          </div>
          <div class="chore-list">
            ${
              tasks.length
                ? tasks
                    .slice(0, 5)
                    .map((t) => {
                      const denom = taskRewardDenom(t);
                      const amt = taskRewardAmount(t);
                      let actions = '';
                      if (u.role === 'child') {
                        if (t.status === 'open') actions = `<button type="button" class="btn btn-emerald btn-sm" data-action="task-claim" data-id="${t.task_id}">Взять</button>`;
                        else if (t.status === 'in_progress' && t.assignee === u.wallet_addr) actions = `<button type="button" class="btn btn-primary btn-sm" data-action="open-submit-task" data-id="${t.task_id}">Выполнено</button>`;
                      } else if (isParent && t.status === 'submitted') {
                        actions = `
                          <button type="button" class="btn btn-emerald btn-sm" data-action="task-approve" data-id="${t.task_id}" data-round="${t.round || 1}" data-testid="approve-chore-${t.task_id}">Принять</button>
                          <button type="button" class="btn btn-outline btn-sm" data-action="open-reject-task" data-id="${t.task_id}">На доработку</button>
                        `;
                      }
                      return `
                        <div class="chore-item ${t.status === 'approved' ? 'completed' : ''}">
                          <div>
                            <div style="font-weight:600;">${esc(t.title)}</div>
                            <div style="font-size:12px;color:var(--text-muted);">${esc(t.description || 'Без описания')}</div>
                            <span class="status-pill ${statusCls(t.status)}" style="margin-top:6px;display:inline-block;">${taskStatusLabel(t.status)}</span>
                          </div>
                          <div style="text-align:right;display:flex;flex-direction:column;gap:6px;align-items:flex-end;">
                            <span class="chore-reward num">+${formatDenomAmount(amt, denom)}</span>
                            <div style="display:flex;gap:6px;">${actions}</div>
                          </div>
                        </div>`;
                    })
                    .join('')
                : '<div style="color:var(--text-muted);font-size:13px;">Заданий пока нет</div>'
            }
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Конвертер бонусов (ubonus → валюта)</div>
              <div class="card-subtitle" data-testid="convert-rate-label">
                Курс: ${rateDen} ★ = ${rateNum > 0 ? formatAmount(rateNum, selectedConvertDenom) : 'не задан'}${d.user.role === 'admin' ? ` • Резерв: ${formatAmount(convEntry.redemption_reserve, selectedConvertDenom)}` : ''}
              </div>
            </div>
          </div>
          <form id="form-convert" class="converter-box">
            <div class="form-field">
              <label>В какую валюту обменять</label>
              <select class="form-input" name="target_denom" id="convert-denom-select" data-testid="convert-denom-select">
                <option value="urub" ${selectedConvertDenom === 'urub' ? 'selected' : ''}>Рубли (RUB)</option>
                <option value="uusd" ${selectedConvertDenom === 'uusd' ? 'selected' : ''}>Доллары (USD)</option>
                <option value="ueur" ${selectedConvertDenom === 'ueur' ? 'selected' : ''}>Евро (EUR)</option>
              </select>
            </div>
            <div class="form-field">
              <label>Сколько бонусов обменять (★)</label>
              <input class="form-input num" type="number" min="1" step="1" name="amount_ubonus" id="convert-bonus-input" value="10" data-testid="convert-bonus-input" required />
            </div>
            <div class="form-field">
              <label>Куда зачислить</label>
              <select class="form-input" name="vault_id" ${selectedConvertDenom !== 'urub' ? 'disabled' : ''}>
                <option value="">На свободный кошелёк</option>
                ${selectedConvertDenom === 'urub' ? vaults.map((v) => `<option value="${v.vault_id}">Сразу в копилку «${esc(v.title)}»</option>`).join('') : ''}
              </select>
            </div>
            <div class="converter-preview">
              <span>К зачислению:</span>
              <strong class="num" id="convert-rub-preview" data-testid="convert-rub-preview">${formatAmount(previewOut, selectedConvertDenom)}</strong>
            </div>
            <button type="submit" class="btn btn-amber" style="width:100%;margin-top:12px;" data-testid="convert-submit-btn">Обменять бонусы</button>
          </form>
        </div>
      </div>
    `;
  }

  function renderPiggy() {
    const d = state.dashboard;
    const vaults = (d.vaults || []).filter((v) => !v.closed);
    const active = vaults.find((v) => v.vault_id === state.selectedVaultId) || vaults[0];

    const vaultDetail = active
      ? (() => {
          const prev = active.preview;
          const principal = Number(active.principal || 0);
          const pending = Number(prev ? prev.total_accrued_unpaid : active.accrued_unpaid || 0);
          const total = principal + pending;
          const goal = Number(active.goal_amount || 0);
          const pct = goal > 0 ? Math.min(100, Math.round((total / goal) * 100)) : 100;
          return `
            <div class="card" style="margin-top:16px;">
              <div class="card-header">
                <div>
                  <div class="card-title">${esc(active.title)}</div>
                  <div class="card-subtitle">Ставка ${(active.rate_bps / 100).toFixed(2)}% годовых • Actual/365 Fixed • Владелец: ${esc((findMemberByAddr(active.owner) || {}).display_name || shortAddr(active.owner))}</div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-primary btn-sm" data-action="open-vault-deposit" data-id="${active.vault_id}">Пополнить</button>
                  <button type="button" class="btn btn-emerald btn-sm" data-action="vault-capitalize" data-id="${active.vault_id}" data-testid="capitalize-btn" ${state.busyText ? 'disabled' : ''}>${state.busyText || 'Капитализировать %'}</button>
                  <button type="button" class="btn btn-outline btn-sm" data-action="open-vault-withdraw" data-id="${active.vault_id}">Вывести</button>
                </div>
              </div>

              <div class="kpi-grid kpi-grid-3" style="margin-bottom:16px;">
                <div class="kpi-card">
                  <div class="kpi-label">Итого с процентами</div>
                  <div class="kpi-value num" data-testid="piggy-total-with-interest">${formatUrub(total)}</div>
                </div>
                <div class="kpi-card">
                  <div class="kpi-label">Тело вклада</div>
                  <div class="kpi-value num">${formatUrub(principal)}</div>
                </div>
                <div class="kpi-card">
                  <div class="kpi-label">Набежавшие % (UTC)</div>
                  <div class="kpi-value num" style="color:var(--emerald-700);" data-testid="piggy-pending-interest">+${formatUrub(pending)}</div>
                </div>
              </div>

              ${
                goal > 0
                  ? `<div style="margin-bottom:16px;">
                       <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px;">
                         <span>Прогресс к цели (${formatUrub(goal)})</span><strong class="num">${pct}%</strong>
                       </div>
                       <div class="progress-track-lg"><div class="progress-fill-lg" style="width:${pct}%;"></div></div>
                     </div>`
                  : ''
              }

              <div class="explain-callout">
                <strong>Устойчивость к простоям Raspberry Pi:</strong> проценты начисляются в контракте <span class="mono">family-core</span> по календарному времени UTC (<code>Actual/365 Fixed</code>, <code>Uint256</code> с переносом субкопеечного остатка <code>remainder_num</code>). Даже если сервер был выключен неделю, при первом обращении <code>ClockGuard</code> синхронизирует часы узла и начислит ровно столько же до копейки.
              </div>
            </div>
          `;
        })()
      : '<div class="card" style="margin-top:16px;">Копилки ещё не созданы. Создайте первую копилку с календарной ставкой.</div>';

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px;">
        <div class="piggy-selector-grid" style="flex:1;">
          ${vaults
            .map(
              (v) => `
            <button type="button" class="piggy-tab-card ${active && active.vault_id === v.vault_id ? 'active' : ''}" data-action="select-vault" data-id="${v.vault_id}">
              <strong>${esc(v.title)}</strong>
              <div class="num" style="font-size:13px;color:var(--emerald-700);margin-top:4px;">${formatUrub(v.preview ? v.preview.total_with_interest : v.principal)}</div>
            </button>`
            )
            .join('')}
        </div>
        <button type="button" class="btn btn-emerald" data-action="open-create-vault">+ Новая копилка</button>
      </div>
      ${vaultDetail}
    `;
  }

  function bindGlobalEvents() {
    document.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action], [data-screen]');
      if (!btn) {
        if (e.target.id === 'modal-backdrop') closeModal();
        return;
      }

      if (btn.classList.contains('nav-btn') && btn.dataset.screen) {
        await navigate(btn.dataset.screen);
        return;
      }

      const action = btn.dataset.action;
      if (!action) return;

      try {
        if (action === 'go-screen') {
          await navigate(btn.dataset.screen);
        } else if (action === 'auth-tab') {
          state.authTab = btn.dataset.tab;
          state.authError = '';
          renderAuth();
        } else if (action === 'kid-submode') {
          state.kidSubmode = btn.dataset.submode;
          state.authError = '';
          renderAuth();
        } else if (action === 'invite-method') {
          state.inviteMethod = btn.dataset.method;
          renderAuth();
        } else if (action === 'select-kid-login') {
          state.selectedKidLoginId = btn.dataset.kidId;
          state.authError = '';
          renderAuth();
        } else if (action === 'pin-key') {
          const k = btn.dataset.key;
          if (k === 'C') state.pinInput = '';
          else if (k === '⌫') state.pinInput = state.pinInput.slice(0, -1);
          else if (state.pinInput.length < 6) state.pinInput += k;
          const inp = document.querySelector('[data-testid="auth-pin-input"]');
          if (inp) inp.value = state.pinInput;
        } else if (action === 'google-start') {
          const purpose = state.authTab === 'setup' ? 'setup' : 'login';
          window.location.href = `/api/v1/auth/google/start?purpose=${purpose}`;
        } else if (action === 'google-invite') {
          const code = document.querySelector('[data-testid="auth-invite-code"]')?.value?.trim() || '';
          window.location.href = `/api/v1/auth/google/start?purpose=invite&invite_code=${encodeURIComponent(code)}`;
        } else if (action === 'logout') {
          await api('/api/v1/auth/logout', { method: 'POST' });
          state.dashboard = null;
          state.authError = '';
          state.taskFilter = 'all';
          state.taskChildFilter = '';
          state.txFilterKind = 'all';
          state.txFilterMemberId = '';
          state.txFilterDenom = 'all';
          state.txFilteredList = null;
          state.txSearch = '';
          state.accountView = { memberId: '', denom: 'urub', prevScreen: 'dashboard', txs: [], loading: false, error: '', forbidden: false };
          state.qrReceive.targetMemberId = '';
          await loadAuthAndRoute();
        } else if (action === 'copy-account-iban') {
          e.stopPropagation();
          await copyText(btn.dataset.iban || '', 'IBAN скопирован');
        } else if (action === 'open-account') {
          await openAccountStatement(btn.dataset.memberId, btn.dataset.denom);
        } else if (action === 'account-back') {
          const prev = state.accountView.prevScreen && state.accountView.prevScreen !== 'account' ? state.accountView.prevScreen : 'dashboard';
          await navigate(prev);
        } else if (action === 'account-transfer') {
          const targetId = btn.dataset.memberId || '';
          const denom = btn.dataset.denom || 'urub';
          const ibanFmt = btn.dataset.iban || '';
          const isOwn = targetId === state.dashboard?.user?.id;
          openTransferModal({
            denom,
            toUserId: isOwn ? '' : targetId,
            toIban: isOwn ? '' : ibanFmt,
          });
        } else if (action === 'account-expense') {
          openExpenseModal({ denom: btn.dataset.denom || 'urub' });
        } else if (action === 'account-convert') {
          if (btn.dataset.memberId) state.selectedKidId = btn.dataset.memberId;
          await navigate('kids');
        } else if (action === 'account-qr') {
          openQrReceiveModal({ denom: btn.dataset.denom || 'urub', memberId: btn.dataset.memberId || '' });
        } else if (action === 'account-mint') {
          const m = (state.dashboard?.members || []).find((x) => x.id === btn.dataset.memberId);
          if (m) openAccountMintModal(m, btn.dataset.denom || 'urub');
        } else if (action === 'copy-pay-url') {
          await copyText(btn.dataset.url || '', 'Ссылка на оплату скопирована');
        } else if (action === 'tx-reset-filters') {
          state.txSearch = '';
          state.txFilterKind = 'all';
          state.txFilterMemberId = '';
          state.txFilterDenom = 'all';
          state.txFilteredList = null;
          await loadFilteredTxs();
          renderScreen();
        } else if (action === 'copy-active-address') {
          const u = state.dashboard?.user;
          const hex = u ? resolveWalletHex(u.wallet_addr, u.wallet_addr_hex) : '';
          if (hex) await copyText(hex, '0x-адрес (EIP-55) скопирован');
          else if (u?.wallet_addr) await copyText(u.wallet_addr);
        } else if (action === 'copy-active-bech32') {
          if (state.dashboard?.user?.wallet_addr) await copyText(state.dashboard.user.wallet_addr, 'Bech32-адрес скопирован');
        } else if (action === 'copy-addr') {
          await copyText(btn.dataset.addr);
        } else if (action === 'copy-invite-link') {
          const url = `${window.location.origin}/?invite=${encodeURIComponent(btn.dataset.code || '')}`;
          await copyText(url, 'Инвайт-ссылка скопирована');
        } else if (action === 'copy-invite-code') {
          await copyText(btn.dataset.code || '', 'Инвайт-код скопирован');
        } else if (action === 'quick-create-currency') {
          const denom = btn.dataset.denom;
          const meta = CURRENCY_META[denom];
          await api('/api/v1/treasury/currencies', {
            method: 'POST',
            body: { denom, symbol: meta?.symbol || denom, name: meta?.name || denom, initial_supply: 0 },
          });
          showToast(`Валюта ${meta ? meta.symbol : denom} выпущена в FirmaChain`);
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (action === 'fill-bonus-reason') {
          const inp = document.getElementById('award-reason-input');
          if (inp) {
            inp.value = btn.dataset.reason || '';
            inp.focus();
          }
        } else if (action === 'copy-iban') {
          await copyText(btn.dataset.iban, 'IBAN скопирован');
        } else if (action === 'select-member-iban-denom') {
          state.memberIbanDenom[btn.dataset.memberId] = btn.dataset.denom;
          renderScreen();
        } else if (action === 'close-modal') {
          closeModal();
        } else if (action === 'open-transfer') {
          openTransferModal();
        } else if (action === 'open-expense') {
          openExpenseModal();
        } else if (action === 'open-add-member') {
          openAddMemberModal();
        } else if (action === 'open-create-invite') {
          openCreateInviteModal();
        } else if (action === 'open-reset-pin') {
          openResetPinModal(btn.dataset.userId, btn.dataset.name);
        } else if (action === 'open-edit-limit') {
          openEditLimitModal(btn.dataset.userId, btn.dataset.name, btn.dataset.limit);
        } else if (action === 'edit-comment') {
          state.editingCommentKey = btn.dataset.key;
          renderScreen();
        } else if (action === 'edit-cat') {
          state.editingCatKey = btn.dataset.key;
          renderScreen();
        } else if (action === 'save-comment') {
          const key = btn.dataset.key;
          const inp = document.getElementById(`comment-inp-${key}`);
          await saveAnnotation(
            btn.dataset.txHash,
            Number(btn.dataset.msgIndex),
            Number(btn.dataset.eventIndex || 0),
            btn.dataset.cat,
            inp ? inp.value : '',
            Number(btn.dataset.version)
          );
        } else if (action === 'rep-period') {
          state.reportPeriod = btn.dataset.period;
          await loadReport();
          renderScreen();
        } else if (action === 'rep-slice') {
          state.reportSlice = btn.dataset.slice;
          await loadReport();
          renderScreen();
        } else if (action === 'rep-member') {
          state.reportMemberId = btn.dataset.memberId;
          await loadReport();
          renderScreen();
        } else if (action === 'select-kid') {
          state.selectedKidId = btn.dataset.kidId;
          renderScreen();
        } else if (action === 'task-filter') {
          state.taskFilter = btn.dataset.filter || 'all';
          renderScreen();
        } else if (action === 'open-create-task') {
          openCreateTaskModal();
        } else if (action === 'open-submit-task') {
          openSubmitTaskModal(btn.dataset.id);
        } else if (action === 'open-reject-task') {
          openRejectTaskModal(btn.dataset.id);
        } else if (action === 'task-claim') {
          await api(`/api/v1/tasks/${btn.dataset.id}/claim`, { method: 'POST' });
          showToast('Задание взято в работу');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (action === 'task-approve') {
          const roundNum = Number(btn.dataset.round || 0);
          await api(`/api/v1/tasks/${btn.dataset.id}/approve`, {
            method: 'POST',
            body: roundNum > 0 ? { expected_round: roundNum } : {},
          });
          showToast('Задание принято, награда начислена!');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (action === 'task-cancel') {
          await api(`/api/v1/tasks/${btn.dataset.id}/cancel`, { method: 'POST' });
          showToast('Задание отменено');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (action === 'select-vault') {
          state.selectedVaultId = Number(btn.dataset.id);
          renderScreen();
        } else if (action === 'open-create-vault') {
          openCreateVaultModal();
        } else if (action === 'open-vault-deposit') {
          openVaultDepositModal(btn.dataset.id);
        } else if (action === 'open-vault-withdraw') {
          openVaultWithdrawModal(btn.dataset.id);
        } else if (action === 'open-qr-receive') {
          openQrReceiveModal({ memberId: '' });
        } else if (action === 'open-qr-scan') {
          openQrScanModal(false);
        } else if (action === 'qr-set-recipient-mode') {
          const m = btn.dataset.mode;
          state.qrReceive.recipientMode = (m === 'address' || m === 'hex') ? m : 'iban';
          openQrReceiveModal();
        } else if (action === 'qr-preset-amount') {
          state.qrReceive.amount = btn.dataset.val || '';
          const amtInp = document.getElementById('qr-receive-amount');
          if (amtInp) amtInp.value = state.qrReceive.amount;
          refreshQrReceiveStageInPlace();
        } else if (action === 'qr-copy-web-url') {
          const model = computeQrReceiveModel();
          if (model.built.ok) await copyText(model.built.webUrl, 'Платёжная ссылка скопирована');
        } else if (action === 'qr-copy-custom-uri') {
          const model = computeQrReceiveModel();
          if (model.built.ok) await copyText(model.built.customUri, 'URI familybank:// скопирован');
        } else if (action === 'qr-download-png') {
          downloadQrReceivePng();
        } else if (action === 'qr-scan-toggle-camera') {
          if (state.qrScan.cameraActive) {
            stopQrCameraStream();
            openQrScanModal(true);
          } else {
            await startQrCameraStream();
          }
        } else if (action === 'qr-confirm-switch-account') {
          const pending = state.qrConfirm.rawUrl;
          closeModal();
          if (pending) savePendingPayUrl(pending);
          await api('/api/v1/auth/logout', { method: 'POST' });
          state.dashboard = null;
          state.authError = '';
          await loadAuthAndRoute();
        } else if (action === 'vault-capitalize') {
          state.busyText = 'Синхронизация календаря узла…';
          renderScreen();
          try {
            await api(`/api/v1/vaults/${btn.dataset.id}/capitalize`, { method: 'POST' });
            showToast('Проценты капитализированы');
            await refreshDashboard();
          } finally {
            state.busyText = '';
            renderChrome();
            renderScreen();
          }
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.addEventListener('change', async (e) => {
      const el = e.target;
      if (el.id === 'tx-kind-filter') {
        state.txFilterKind = el.value;
        await loadFilteredTxs();
        renderScreen();
      } else if (el.id === 'tx-member-filter') {
        state.txFilterMemberId = el.value;
        await loadFilteredTxs();
        renderScreen();
      } else if (el.id === 'tx-denom-filter') {
        state.txFilterDenom = el.value;
        await loadFilteredTxs();
        renderScreen();
      } else if (el.id === 'convert-denom-select' || el.id === 'rate-denom-select') {
        state.convertDenom = el.value;
        renderScreen();
      } else if (el.id === 'tasks-child-filter') {
        state.taskChildFilter = el.value;
        renderScreen();
      } else if (el.id === 'task-reward-denom-select') {
        const lbl = document.getElementById('task-reward-amount-label');
        const inp = document.getElementById('task-reward-amount-input');
        const meta = DENOM_META[el.value] || DENOM_META.ubonus;
        if (lbl) lbl.textContent = el.value === 'ubonus' ? 'Размер награды (целое число ★)' : `Размер награды (${meta.code} ${meta.symbol})`;
        if (inp) inp.placeholder = el.value === 'ubonus' ? '50' : '5.00';
      } else if (el.dataset.action === 'toggle-show-cb-accounts') {
        const nextVal = Boolean(el.checked);
        el.disabled = true;
        try {
          await api('/api/v1/family/settings', {
            method: 'PUT',
            body: { show_cb_accounts_to_parents: nextVal },
          });
          await refreshDashboard();
          showToast(
            nextVal
              ? 'Счета Центробанка теперь видны родителям'
              : 'Счета Центробанка скрыты от родителей',
            'success'
          );
          renderScreen();
        } catch (err) {
          el.checked = !nextVal;
          showToast(err.message || 'Не удалось сохранить настройку', 'error');
        } finally {
          el.disabled = false;
        }
      } else if (el.dataset.action === 'save-cat') {
        await saveAnnotation(
          el.dataset.txHash,
          Number(el.dataset.msgIndex),
          Number(el.dataset.eventIndex || 0),
          el.value,
          el.dataset.comment || '',
          Number(el.dataset.version)
        );
      } else if (el.dataset.testid === 'transfer-to-select') {
        handleTransferSelectChange(el.value);
      } else if (el.dataset.testid === 'transfer-denom-select') {
        handleTransferDenomChange(el.value);
      } else if (el.id === 'qr-receive-currency') {
        state.qrReceive.currency = el.value || 'RUB';
        openQrReceiveModal();
      } else if (el.id === 'qr-scan-file-input') {
        const file = el.files && el.files[0];
        if (file) {
          await decodeUploadedQrFile(file);
        }
      }
    });

    let txSearchTimer = null;
    document.addEventListener('input', (e) => {
      const el = e.target;
      if (el.id === 'tx-search-input') {
        state.txSearch = el.value;
        if (txSearchTimer) clearTimeout(txSearchTimer);
        txSearchTimer = setTimeout(async () => {
          const cursorPos = el.selectionStart;
          await loadFilteredTxs();
          renderScreen();
          const nextInp = document.getElementById('tx-search-input');
          if (nextInp) {
            nextInp.focus();
            if (typeof cursorPos === 'number') {
              try { nextInp.setSelectionRange(cursorPos, cursorPos); } catch (_) {}
            }
          }
        }, 180);
      } else if (el.id === 'convert-bonus-input') {
        const denom = state.convertDenom || 'urub';
        const entry = getConversionEntry(denom);
        const num = Number(entry.amount_per_bonus_num || 0);
        const den = Number(entry.bonus_den || 1) || 1;
        const amt = Math.max(0, parseInt(el.value || '0', 10) || 0);
        const out = num > 0 ? Math.floor(amt / den) * num : 0;
        const prev = document.getElementById('convert-rub-preview');
        if (prev) prev.textContent = formatAmount(out, denom);
      } else if (el.dataset.testid === 'transfer-iban-input') {
        handleTransferIbanInput(el);
      } else if (el.id === 'qr-receive-amount') {
        state.qrReceive.amount = el.value;
        refreshQrReceiveStageInPlace();
      } else if (el.id === 'qr-receive-memo') {
        state.qrReceive.memo = el.value;
        refreshQrReceiveStageInPlace();
      } else if (el.id === 'qr-scan-paste-input') {
        state.qrScan.pasteValue = el.value;
      } else if (el.id === 'qr-confirm-amount-input') {
        state.qrConfirm.amountInput = el.value;
      } else if (el.id === 'qr-confirm-memo-input') {
        state.qrConfirm.memoInput = el.value;
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !document.getElementById('modal-backdrop').hidden) {
        closeModal();
      }
    });

    document.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      const fd = new FormData(form);
      try {
        if (form.id === 'form-setup') {
          const mintUrub = parseRubToUrub(fd.get('initial_mint') || '0') || 0;
          await api('/api/v1/auth/setup', {
            method: 'POST',
            body: {
              bank_name: fd.get('bank_name'),
              display_name: fd.get('display_name'),
              login: fd.get('login'),
              password: fd.get('password'),
              initial_mint_urub: mintUrub,
            },
          });
          state.authError = '';
          await loadAuthAndRoute();
        } else if (form.id === 'form-login') {
          await api('/api/v1/auth/login', {
            method: 'POST',
            body: { login: fd.get('login'), password: fd.get('password') },
          });
          state.authError = '';
          await loadAuthAndRoute();
        } else if (form.id === 'form-kid-pin') {
          await api('/api/v1/auth/kid-login', {
            method: 'POST',
            body: { user_id: state.selectedKidLoginId, pin: fd.get('pin') },
          });
          state.pinInput = '';
          state.authError = '';
          await loadAuthAndRoute();
        } else if (form.id === 'form-kid-invite' || form.id === 'form-invite') {
          await api('/api/v1/auth/invite-register', {
            method: 'POST',
            body: {
              code: fd.get('code'),
              display_name: fd.get('display_name'),
              relation: fd.get('relation') || '',
              login: fd.get('login') || '',
              password: fd.get('password') || '',
              pin: fd.get('pin') || '',
            },
          });
          state.authError = '';
          await loadAuthAndRoute();
        } else if (form.id === 'form-create-currency') {
          const denom = fd.get('denom') || 'urub';
          const meta = CURRENCY_META[denom];
          const rawSup = String(fd.get('initial_supply') || '0').trim();
          const initialSupply = rawSup === '' || rawSup === '0' ? 0 : parseCurrencyAmount(rawSup, denom);
          if (initialSupply === null || initialSupply < 0) throw new Error('Введите корректный начальный выпуск');
          await api('/api/v1/treasury/currencies', {
            method: 'POST',
            body: {
              denom,
              symbol: meta?.symbol || denom,
              name: meta?.name || denom,
              initial_supply: initialSupply,
              comment: fd.get('comment') || '',
            },
          });
          showToast(`Валюта ${meta ? meta.symbol : denom} создана в FirmaChain`);
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-mint') {
          const denom = fd.get('denom') || 'urub';
          const amt = parseCurrencyAmount(fd.get('amount'), denom);
          if (!amt || amt <= 0) throw new Error('Введите корректную сумму');
          await api('/api/v1/treasury/mint', {
            method: 'POST',
            body: {
              denom,
              amount: amt,
              amount_urub: denom === 'urub' ? amt : 0,
              to_user_id: fd.get('to_user_id') || '',
              comment: fd.get('comment') || '',
            },
          });
          showToast(`Выпущено ${formatAmount(amt, denom)}`);
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-burn') {
          const denom = fd.get('denom') || 'urub';
          const amt = parseCurrencyAmount(fd.get('amount'), denom);
          if (!amt || amt <= 0) throw new Error('Введите корректную сумму списания');
          await api('/api/v1/treasury/burn', {
            method: 'POST',
            body: { denom, amount: amt, comment: fd.get('comment') || '' },
          });
          showToast(`Списано и сожжено ${formatAmount(amt, denom)}`);
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-reserve') {
          const kind = fd.get('kind');
          const denom = kind === 'redemption' ? (fd.get('denom') || 'urub') : kind === 'bonus' ? 'ubonus' : 'urub';
          const raw = fd.get('amount');
          const amt = parseCurrencyAmount(raw, denom);
          if (!amt || amt <= 0) throw new Error('Введите корректную сумму');
          await api('/api/v1/treasury/fund-reserve', { method: 'POST', body: { kind, denom, amount: amt } });
          showToast('Резерв пополнен');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-distribute') {
          const transfers = [];
          for (const [k, v] of fd.entries()) {
            if (k.startsWith('dist_') && String(v).trim()) {
              const amt = parseRubToUrub(v);
              if (amt && amt > 0) transfers.push({ to_user_id: k.slice(5), amount_urub: amt });
            }
          }
          if (!transfers.length) throw new Error('Укажите сумму хотя бы одному участнику');
          await api('/api/v1/treasury/distribute', { method: 'POST', body: { transfers, comment: fd.get('comment') || '' } });
          showToast('Средства распределены');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-transfer') {
          const rawTarget = String(fd.get('to_iban') || '').trim();
          const toUserId = String(fd.get('to_user_id') || '').trim();
          let denom = String(fd.get('denom') || 'urub');
          let amt = 0;
          const qr = window.FamilyBankQR;
          const prefix = activeAddressPrefix();
          const isHexInput = /^0[xX]/.test(rawTarget);
          const isBech32Input = rawTarget.toLowerCase().startsWith(`${prefix}1`);
          if (rawTarget && (isHexInput || isBech32Input)) {
            if (isHexInput && (!qr || !qr.isValidEip55Address(rawTarget))) {
              setTransferIbanFeedback({ error: 'Некорректный 0x-адрес (проверьте регистр контрольной суммы EIP-55)', resolved: null, disableSubmit: true });
              return;
            }
            if (isBech32Input && (!qr || !qr.isValidBech32Address(rawTarget, prefix))) {
              setTransferIbanFeedback({ error: `Некорректный Bech32-адрес ${prefix}1...`, resolved: null, disableSubmit: true });
              return;
            }
            amt = parseAmountForDenom(fd.get('amount'), denom);
            if (!amt || amt <= 0) {
              throw new Error(currencyMeta(denom).decimals === 0 ? 'Введите целое число бонусов больше 0' : 'Введите корректную сумму');
            }
            await api('/api/v1/txs/transfer', {
              method: 'POST',
              body: {
                to_addr: rawTarget,
                denom,
                amount: amt,
                amount_raw: amt,
                comment: fd.get('comment') || '',
              },
            });
          } else if (rawTarget) {
            const v = validateIban(rawTarget);
            if (!v.valid) {
              setTransferIbanFeedback({ error: v.error, resolved: null, disableSubmit: true });
              return;
            }
            const resolved = state.transferResolved && state.transferResolved.iban === v.normalized ? state.transferResolved : null;
            denom = resolved ? resolved.denom : denom;
            if (resolved && resolved.user_id === state.dashboard?.user?.id) {
              setTransferIbanFeedback({ error: 'Нельзя перевести средства на собственный счёт', resolved: null, disableSubmit: true });
              return;
            }
            amt = parseAmountForDenom(fd.get('amount'), denom);
            if (!amt || amt <= 0) {
              throw new Error(currencyMeta(denom).decimals === 0 ? 'Введите целое число бонусов больше 0' : 'Введите корректную сумму');
            }
            await api('/api/v1/txs/transfer', {
              method: 'POST',
              body: {
                to_iban: v.normalized,
                denom,
                amount: amt,
                amount_raw: amt,
                comment: fd.get('comment') || '',
              },
            });
          } else {
            if (!toUserId) throw new Error('Выберите получателя или введите IBAN / 0x / Bech32');
            amt = parseCurrencyAmount(fd.get('amount'), denom);
            if (!amt || amt <= 0) throw new Error('Введите корректную сумму');
            await api('/api/v1/txs/transfer', {
              method: 'POST',
              body: {
                to_user_id: toUserId,
                denom,
                amount: amt,
                amount_urub: denom === 'urub' ? amt : 0,
                comment: fd.get('comment') || '',
              },
            });
          }
          closeModal();
          showToast(`Перевод ${formatAmount(amt, denom)} выполнен`);
          await refreshDashboard();
          if (state.screen === 'account') await loadAccountStatementTxs();
          else if (state.screen === 'transactions') await loadFilteredTxs();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-expense') {
          const denom = fd.get('denom') || 'urub';
          const amt = parseCurrencyAmount(fd.get('amount'), denom);
          if (!amt || amt <= 0) throw new Error('Введите корректную сумму');
          await api('/api/v1/txs/expense', {
            method: 'POST',
            body: {
              denom,
              title: fd.get('title') || '',
              category_id: fd.get('category_id') || 'other',
              amount: amt,
              amount_urub: denom === 'urub' ? amt : 0,
              comment: fd.get('comment') || '',
            },
          });
          closeModal();
          showToast(`Трата ${formatAmount(amt, denom)} зафиксирована`);
          await refreshDashboard();
          if (state.screen === 'account') await loadAccountStatementTxs();
          else if (state.screen === 'transactions') await loadFilteredTxs();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-account-mint') {
          const denom = String(fd.get('denom') || 'urub').toLowerCase();
          const toUserId = String(fd.get('to_user_id') || '');
          const amt = parseCurrencyAmount(fd.get('amount'), denom);
          if (!amt || amt <= 0) throw new Error('Введите корректную сумму');
          const issued = getIssuedCurrencyMap();
          if (!issued[denom]) {
            const meta = getDynamicCurrencyMeta(denom);
            await api('/api/v1/treasury/currencies', {
              method: 'POST',
              body: { denom, symbol: meta.symbol, name: meta.name, initial_supply: 0 },
            });
          }
          await api('/api/v1/treasury/mint', {
            method: 'POST',
            body: {
              denom,
              amount: amt,
              amount_urub: denom === 'urub' ? amt : 0,
              to_user_id: toUserId,
              comment: fd.get('comment') || '',
            },
          });
          closeModal();
          showToast(`Начислено ${formatAmount(amt, denom)}`);
          await refreshDashboard();
          if (state.screen === 'account') await loadAccountStatementTxs();
          else if (state.screen === 'transactions') await loadFilteredTxs();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-add-member') {
          const role = fd.get('role');
          const secret = fd.get('secret') || '';
          await api('/api/v1/family/members', {
            method: 'POST',
            body: {
              display_name: fd.get('display_name'),
              relation: fd.get('relation') || '',
              role,
              login: fd.get('login') || '',
              password: role === 'parent' ? secret : '',
              pin: role === 'child' ? secret : '',
              daily_limit_urub: parseRubToUrub(fd.get('daily_limit') || '0') || 0,
            },
          });
          closeModal();
          showToast(`Участник добавлен, кошелёк ${addressPlaceholder()} создан`);
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-create-invite') {
          const res = await api('/api/v1/family/invites', { method: 'POST', body: { role: fd.get('role') } });
          closeModal();
          showToast(`Инвайт-код создан: ${res.invite.code}`);
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-reset-pin') {
          await api(`/api/v1/family/members/${fd.get('user_id')}/reset-pin`, { method: 'POST', body: { pin: fd.get('pin') } });
          closeModal();
          showToast('PIN обновлён');
          await refreshDashboard();
          renderScreen();
        } else if (form.id === 'form-edit-limit') {
          const lim = parseRubToUrub(fd.get('daily_limit') || '0') || 0;
          await api(`/api/v1/family/members/${fd.get('user_id')}/limit`, { method: 'PUT', body: { daily_limit_urub: lim } });
          closeModal();
          showToast('Дневной лимит обновлён');
          await refreshDashboard();
          renderScreen();
        } else if (form.id === 'form-create-task') {
          const denom = fd.get('reward_denom') || 'ubonus';
          const amt = parseAmountToBase(fd.get('reward_amount'), denom);
          if (!amt || amt <= 0) {
            throw new Error(denom === 'ubonus' ? 'Укажите целое положительное число бонусов' : 'Укажите корректную сумму награды (до 2 знаков после запятой)');
          }
          let dueTs = null;
          const dueRaw = String(fd.get('due_at') || '').trim();
          if (dueRaw) {
            const ms = Date.parse(dueRaw);
            if (!Number.isNaN(ms)) dueTs = Math.floor(ms / 1000);
          }
          await api('/api/v1/tasks', {
            method: 'POST',
            body: {
              title: String(fd.get('title') || '').trim(),
              description: String(fd.get('description') || '').trim(),
              reward_denom: denom,
              reward_amount: amt,
              assignee_id: fd.get('assignee_id') || '',
              recurrence: fd.get('recurrence') || 'one_time',
              due_ts: dueTs,
            },
          });
          closeModal();
          showToast('Задание создано');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-award-bonus') {
          const amt = parseInt(fd.get('amount_ubonus'), 10);
          const reason = String(fd.get('reason') || '').trim();
          if (!amt || amt <= 0) throw new Error('Введите положительное количество бонусов');
          if (!reason) throw new Error('Укажите повод начисления бонусов');
          await api('/api/v1/bonuses/award', {
            method: 'POST',
            body: {
              child_id: fd.get('child_id'),
              amount_ubonus: amt,
              reason,
            },
          });
          showToast(`Начислено ${formatUbonus(amt)} (${reason})`);
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-bonus-rate') {
          const denom = fd.get('denom') || 'urub';
          const num = parseCurrencyAmount(fd.get('amount_per_bonus'), denom);
          const minConv = parseInt(fd.get('min_convert_ubonus') || '1', 10) || 1;
          if (!num || num <= 0) throw new Error('Введите корректный курс');
          await api('/api/v1/bonuses/rate', {
            method: 'PUT',
            body: {
              denom,
              amount_per_bonus_num: num,
              bonus_den: 1,
              min_convert_ubonus: minConv,
            },
          });
          state.convertDenom = denom;
          showToast(`Курс обновлён: 1 ★ = ${formatAmount(num, denom)}`);
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-submit-task') {
          const taskId = fd.get('task_id');
          const note = String(fd.get('note') || '').trim();
          await api(`/api/v1/tasks/${taskId}/submit`, {
            method: 'POST',
            body: { note },
          });
          closeModal();
          showToast('Задание отправлено на проверку');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-reject-task') {
          const taskId = fd.get('task_id');
          const reason = String(fd.get('reason') || '').trim();
          if (!reason) throw new Error('Укажите комментарий для возврата на доработку');
          await api(`/api/v1/tasks/${taskId}/reject`, {
            method: 'POST',
            body: { reason },
          });
          closeModal();
          showToast('Задание возвращено на доработку');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-convert') {
          const targetDenom = fd.get('target_denom') || state.convertDenom || 'urub';
          const vid = targetDenom === 'urub' ? fd.get('vault_id') : '';
          await api('/api/v1/bonuses/convert', {
            method: 'POST',
            body: {
              amount_ubonus: parseInt(fd.get('amount_ubonus'), 10),
              target_denom: targetDenom,
              auto_deposit_vault_id: vid ? Number(vid) : null,
            },
          });
          showToast('Бонусы конвертированы');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-create-vault') {
          const goal = String(fd.get('goal_amount') || '').trim() ? parseRubToUrub(fd.get('goal_amount')) : null;
          const ratePct = parseFloat(String(fd.get('rate_pct') || '12').replace(',', '.'));
          const rateBps = Math.max(0, Math.round((isNaN(ratePct) ? 0 : ratePct) * 100));
          await api('/api/v1/vaults', {
            method: 'POST',
            body: {
              owner_id: fd.get('owner_id') || '',
              title: fd.get('title'),
              goal_amount_urub: goal,
              rate_bps: rateBps,
              policy: fd.get('policy') || 'flexible',
            },
          });
          closeModal();
          showToast('Копилка создана');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-vault-deposit') {
          const amt = parseRubToUrub(fd.get('amount'));
          if (!amt || amt <= 0) throw new Error('Введите корректную сумму');
          await api(`/api/v1/vaults/${fd.get('vault_id')}/deposit`, { method: 'POST', body: { amount_urub: amt } });
          closeModal();
          showToast('Копилка пополнена');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        } else if (form.id === 'form-qr-paste') {
          const val = String(fd.get('pay_url') || state.qrScan.pasteValue || '').trim();
          state.qrScan.pasteValue = val;
          await openQrConfirmFromUrl(val, true);
        } else if (form.id === 'form-qr-confirm') {
          await submitQrConfirmTransfer();
        } else if (form.id === 'form-vault-withdraw') {
          const amt = parseRubToUrub(fd.get('amount'));
          if (!amt || amt <= 0) throw new Error('Введите корректную сумму');
          await api(`/api/v1/vaults/${fd.get('vault_id')}/withdraw`, { method: 'POST', body: { amount_urub: amt } });
          closeModal();
          showToast('Средства выведены на счёт');
          await refreshDashboard();
          renderChrome();
          renderScreen();
        }
      } catch (err) {
        if (form.id.startsWith('form-setup') || form.id.startsWith('form-login') || form.id.startsWith('form-kid') || form.id.startsWith('form-invite')) {
          state.authError = err.message;
          renderAuth();
        } else {
          showToast(err.message, 'error');
        }
      }
    });
  }

  async function openAccountStatement(memberId, denom, { updateHash = true } = {}) {
    if (state.dashboard?.user?.role === 'parent' && !(state.dashboard.members || []).some((m) => m.id === memberId)) {
      await refreshDashboard();
    }
    const prev = state.screen !== 'account' ? state.screen : state.accountView.prevScreen || 'dashboard';
    state.screen = 'account';
    state.accountView.prevScreen = prev;
    state.accountView.memberId = memberId;
    state.accountView.denom = String(denom || 'urub').toLowerCase();
    state.accountView.error = '';
    state.accountView.forbidden = false;
    if (updateHash) {
      window.location.hash = `#account/${encodeURIComponent(memberId)}/${encodeURIComponent(state.accountView.denom)}`;
    }
    renderChrome();
    renderScreen();
    await loadAccountStatementTxs();
    renderScreen();
  }

  async function loadAccountStatementTxs() {
    const u = state.dashboard?.user;
    if (!u) return;
    const memberId = state.accountView.memberId || u.id;
    const denom = state.accountView.denom || 'urub';
    state.accountView.forbidden = false;
    if (u.role === 'child' && memberId !== u.id) {
      state.accountView.txs = [];
      state.accountView.loading = false;
      state.accountView.error = '';
      state.accountView.forbidden = true;
      return;
    }
    state.accountView.loading = true;
    state.accountView.error = '';
    try {
      const params = new URLSearchParams({ member_id: memberId, denom });
      const res = await api(`/api/v1/txs?${params.toString()}`);
      state.accountView.txs = res.transactions || [];
    } catch (err) {
      if (err && err.status === 403) {
        state.accountView.forbidden = true;
        state.accountView.error = '';
      } else {
        state.accountView.error = err.message || 'Не удалось загрузить выписку';
      }
      state.accountView.txs = [];
    } finally {
      state.accountView.loading = false;
    }
  }

  async function loadFilteredTxs() {
    const u = state.dashboard?.user;
    if (!u) return;
    const hasFilter =
      Boolean(state.txFilterMemberId) ||
      (state.txFilterDenom && state.txFilterDenom !== 'all') ||
      (state.txFilterKind && state.txFilterKind !== 'all') ||
      Boolean(state.txSearch.trim());
    if (!hasFilter) {
      state.txFilteredList = null;
      return;
    }
    state.txFilterLoading = true;
    try {
      const params = new URLSearchParams();
      if (u.role !== 'child' && state.txFilterMemberId) params.set('member_id', state.txFilterMemberId);
      if (state.txFilterDenom && state.txFilterDenom !== 'all') params.set('denom', state.txFilterDenom);
      if (state.txFilterKind && state.txFilterKind !== 'all') params.set('op_kind', state.txFilterKind);
      if (state.txSearch.trim()) params.set('q', state.txSearch.trim());
      const res = await api(`/api/v1/txs?${params.toString()}`);
      state.txFilteredList = res.transactions || [];
    } catch (err) {
      showToast(err.message || 'Ошибка фильтрации операций', 'error');
    } finally {
      state.txFilterLoading = false;
    }
  }

  async function navigate(screen) {
    if (!SCREEN_META[screen]) return;
    state.screen = screen;
    window.location.hash = `#${screen}`;
    if (screen === 'dashboard' || screen === 'family' || screen === 'piggy') {
      await refreshDashboard();
    } else if (screen === 'reports' && state.dashboard?.user?.role !== 'child') {
      await refreshDashboard();
    } else if (screen === 'transactions') {
      await refreshDashboard();
      await loadFilteredTxs();
    }
    renderChrome();
    renderScreen();
  }

  async function saveAnnotation(txHash, msgIndex, eventIndex, categoryId, comment, expectedVersion) {
    try {
      await api(`/api/v1/txs/${encodeURIComponent(txHash)}/${msgIndex}/${eventIndex}/annotation`, {
        method: 'PUT',
        body: { event_index: eventIndex, category_id: categoryId, comment, expected_version: expectedVersion },
      });
      state.editingCommentKey = null;
      state.editingCatKey = null;
      showToast('Аннотация сохранена в SQLite WAL');
      await refreshDashboard();
      if (state.screen === 'account') await loadAccountStatementTxs();
      else if (state.screen === 'transactions') await loadFilteredTxs();
      renderScreen();
    } catch (err) {
      if (err.status === 409 && err.data && err.data.current) {
        showToast(`Конфликт версий (409): актуальный комментарий «${err.data.current.comment}» (v${err.data.current.version}). Обновите и сохраните снова.`, 'error');
        await refreshDashboard();
        if (state.screen === 'account') await loadAccountStatementTxs();
        else if (state.screen === 'transactions') await loadFilteredTxs();
        renderScreen();
      } else {
        showToast(err.message, 'error');
      }
    }
  }

  function updateTransferAmountCurrency(denom) {
    const meta = currencyMeta(denom || 'urub');
    const lbl = document.getElementById('transfer-amount-label');
    const inp = document.querySelector('[data-testid="transfer-amount-input"]');
    if (lbl) {
      lbl.textContent = meta.decimals === 0 ? `Сумма, ${meta.symbol} (целое число)` : `Сумма, ${meta.symbol} (${meta.code})`;
    }
    if (inp) {
      inp.placeholder = meta.decimals === 0 ? '50' : '1500.00';
    }
  }

  function setTransferIbanFeedback({ error = '', resolved = null, disableSubmit = false }) {
    const errEl = document.querySelector('[data-testid="transfer-iban-error"]');
    const resEl = document.querySelector('[data-testid="transfer-iban-resolved"]');
    const subBtn = document.querySelector('[data-testid="transfer-submit-btn"]');
    if (errEl) {
      errEl.textContent = error;
      errEl.hidden = !error;
    }
    if (resEl) {
      if (resolved) {
        if (resolved._kind === 'address') {
          const who = resolved.is_family_member && resolved.display_name ? `${resolved.display_name} (${roleLabel(resolved.role)})` : 'Внешний кошелёк';
          resEl.textContent = `${who} • ${shortAddr(resolved.wallet_addr_hex)} ↔ ${shortAddr(resolved.wallet_addr)}`;
          resEl.hidden = false;
        } else {
          const meta = currencyMeta(resolved.denom);
          resEl.textContent = `${resolved.display_name} • Счёт ${meta.code} (${meta.symbol})`;
          resEl.hidden = false;
        }
      } else {
        resEl.textContent = '';
        resEl.hidden = true;
      }
    }
    if (subBtn) {
      subBtn.disabled = Boolean(disableSubmit);
    }
    updateTransferAmountCurrency(
      (resolved && resolved.denom) || (document.querySelector('[data-testid="transfer-denom-select"]')?.value || 'urub')
    );
  }

  function lookupLocalIban(normIban) {
    const members = state.dashboard?.members || [];
    for (const m of members) {
      const ibans = m.ibans || {};
      for (const [denom, val] of Object.entries(ibans)) {
        if (val === normIban) {
          return {
            iban: normIban,
            iban_formatted: formatIban(normIban),
            user_id: m.id,
            display_name: m.display_name,
            role: m.role,
            wallet_addr: m.wallet_addr,
            denom,
          };
        }
      }
    }
    return null;
  }

  function applyResolvedIban(resolved) {
    state.transferResolved = resolved;
    const sel = document.querySelector('[data-testid="transfer-to-select"]');
    if (sel && resolved) {
      const hasOpt = Array.from(sel.options).some((o) => o.value === resolved.user_id);
      sel.value = hasOpt ? resolved.user_id : '';
    }
    const denomSel = document.querySelector('[data-testid="transfer-denom-select"]');
    if (denomSel && resolved && resolved.denom) {
      const hasDenom = Array.from(denomSel.options).some((o) => o.value === resolved.denom);
      if (hasDenom) denomSel.value = resolved.denom;
    }
    if (resolved && resolved.user_id === state.dashboard?.user?.id) {
      setTransferIbanFeedback({
        error: 'Нельзя перевести средства на собственный счёт',
        resolved,
        disableSubmit: true,
      });
      return;
    }
    setTransferIbanFeedback({ error: '', resolved, disableSubmit: false });
  }

  async function resolveTransferIbanAsync(normIban) {
    const seq = ++state.transferResolveSeq;
    const localHit = lookupLocalIban(normIban);
    if (localHit) {
      applyResolvedIban(localHit);
    }
    try {
      const res = await api(`/api/v1/iban/resolve?iban=${encodeURIComponent(normIban)}`);
      if (seq !== state.transferResolveSeq) return;
      applyResolvedIban(res);
    } catch (err) {
      if (seq !== state.transferResolveSeq) return;
      state.transferResolved = null;
      setTransferIbanFeedback({
        error: err.message || 'Счёт с указанным IBAN не найден',
        resolved: null,
        disableSubmit: true,
      });
    }
  }

  async function resolveTransferAddressAsync(rawAddr) {
    const seq = ++state.transferResolveSeq;
    try {
      const res = await api(`/api/v1/address/resolve?address=${encodeURIComponent(rawAddr)}`);
      if (seq !== state.transferResolveSeq) return;
      const isSelf = res.wallet_addr && state.dashboard?.user?.wallet_addr && res.wallet_addr.toLowerCase() === state.dashboard.user.wallet_addr.toLowerCase();
      const resolved = { ...res, _kind: 'address' };
      state.transferResolved = resolved;
      const sel = document.querySelector('[data-testid="transfer-to-select"]');
      if (sel) {
        sel.value = res.is_family_member && res.user_id && Array.from(sel.options).some((o) => o.value === res.user_id) ? res.user_id : '';
      }
      if (isSelf) {
        setTransferIbanFeedback({ error: 'Нельзя перевести средства на собственный счёт', resolved, disableSubmit: true });
        return;
      }
      setTransferIbanFeedback({ error: '', resolved, disableSubmit: false });
    } catch (err) {
      if (seq !== state.transferResolveSeq) return;
      state.transferResolved = null;
      setTransferIbanFeedback({
        error: err.message || 'Некорректный адрес получателя',
        resolved: null,
        disableSubmit: true,
      });
    }
  }

  function handleTransferIbanInput(inputEl) {
    const rawTrim = String(inputEl.value || '').trim();
    const qr = window.FamilyBankQR;
    const prefix = activeAddressPrefix();

    if (/^0[xX]/.test(rawTrim)) {
      if (!qr || !qr.isValidEip55Address(rawTrim)) {
        state.transferResolveSeq++;
        state.transferResolved = null;
        setTransferIbanFeedback({
          error: 'Некорректный 0x-адрес: требуется строгий EIP-55 (0x + 40 hex-символов с верным регистром)',
          resolved: null,
          disableSubmit: true,
        });
        return;
      }
      resolveTransferAddressAsync(rawTrim);
      return;
    }

    if (rawTrim.toLowerCase().startsWith(`${prefix}1`)) {
      if (!qr || !qr.isValidBech32Address(rawTrim, prefix)) {
        state.transferResolveSeq++;
        state.transferResolved = null;
        setTransferIbanFeedback({
          error: `Некорректный Bech32-адрес ${prefix}1...`,
          resolved: null,
          disableSubmit: true,
        });
        return;
      }
      resolveTransferAddressAsync(rawTrim);
      return;
    }

    const formatted = formatIban(inputEl.value);
    if (inputEl.value !== formatted) {
      inputEl.value = formatted;
    }
    const norm = normalizeIban(formatted);
    if (!norm) {
      state.transferResolveSeq++;
      state.transferResolved = null;
      const sel = document.querySelector('[data-testid="transfer-to-select"]');
      const hasSel = Boolean(sel && sel.value);
      setTransferIbanFeedback({ error: '', resolved: null, disableSubmit: !hasSel });
      return;
    }
    const v = validateIban(norm);
    if (!v.valid) {
      state.transferResolveSeq++;
      state.transferResolved = null;
      setTransferIbanFeedback({ error: v.error, resolved: null, disableSubmit: true });
      return;
    }
    resolveTransferIbanAsync(v.normalized);
  }

  function handleTransferSelectChange(userId) {
    const inp = document.querySelector('[data-testid="transfer-iban-input"]');
    if (!userId) {
      if (inp) {
        inp.value = '';
        inp.focus();
      }
      state.transferResolveSeq++;
      state.transferResolved = null;
      setTransferIbanFeedback({ error: '', resolved: null, disableSubmit: true });
      return;
    }
    const denomSel = document.querySelector('[data-testid="transfer-denom-select"]');
    const denom = (denomSel && denomSel.value) || 'urub';
    const member = (state.dashboard?.members || []).find((m) => m.id === userId);
    const iban = member ? ((member.ibans && member.ibans[denom]) || member.iban) : '';
    if (iban && inp) {
      inp.value = formatIban(iban);
      handleTransferIbanInput(inp);
    }
  }

  function handleTransferDenomChange(denom) {
    const sel = document.querySelector('[data-testid="transfer-to-select"]');
    const inp = document.querySelector('[data-testid="transfer-iban-input"]');
    const userId = (sel && sel.value) || (state.transferResolved && state.transferResolved.user_id) || '';
    if (userId) {
      const member = (state.dashboard?.members || []).find((m) => m.id === userId);
      const iban = member && member.ibans && member.ibans[denom];
      if (iban && inp) {
        inp.value = formatIban(iban);
        handleTransferIbanInput(inp);
        return;
      }
    }
    updateTransferAmountCurrency(denom);
  }

  function openTransferModal(opts = {}) {
    const others = (state.dashboard?.members || []).filter((m) => m.id !== state.dashboard.user.id);
    const denoms = getAvailableDenoms(true);
    const prefDenom = opts.denom && denoms.includes(opts.denom) ? opts.denom : denoms[0] || 'urub';
    const selectedOther = (opts.toUserId ? others.find((m) => m.id === opts.toUserId) : null) || others[0] || null;
    const initialIban =
      opts.toIban && opts.denom === prefDenom
        ? opts.toIban
        : selectedOther
        ? formatIban((selectedOther.ibans && selectedOther.ibans[prefDenom]) || getMemberDenomIbanRaw(selectedOther, prefDenom) || selectedOther.iban || '')
        : '';
    state.transferResolveSeq++;
    state.transferResolved = null;
    openModal(`
      <h3 style="margin-top:0;">Перевод по 0x, IBAN или члену семьи</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
        <button type="button" class="btn btn-sm btn-outline" data-action="open-qr-receive" data-testid="transfer-qr-receive">Получить по QR</button>
        <button type="button" class="btn btn-sm btn-outline" data-action="open-qr-scan" data-testid="transfer-qr-scan">Сканировать QR</button>
      </div>
      <form id="form-transfer" novalidate>
        <div class="form-field">
          <label>Получатель из семьи (быстрый выбор)</label>
          <select class="form-input" name="to_user_id" data-testid="transfer-to-select">
            <option value="">Ввести IBAN / 0x / Bech32 вручную…</option>
            ${others.map((m) => `<option value="${esc(m.id)}" ${selectedOther && m.id === selectedOther.id ? 'selected' : ''}>${esc(m.display_name)} (${roleLabel(m.role)})</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label>Валюта перевода</label>
          <select class="form-input" name="denom" data-testid="transfer-denom-select">
            ${denoms.map((k) => `<option value="${esc(k)}" ${k === prefDenom ? 'selected' : ''}>${esc(getDynamicCurrencyMeta(k).label)}</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label>Реквизит получателя: 0x... (EIP-55), IBAN (FB...) или ${esc(addressPlaceholder())}</label>
          <input class="form-input mono" name="to_iban" value="${esc(initialIban)}" placeholder="0x5aAeb6... или FB93 FMBK RUB0 ... или ${esc(addressPlaceholder())}" autocomplete="off" spellcheck="false" data-testid="transfer-iban-input" />
          <div class="iban-feedback iban-feedback-ok" data-testid="transfer-iban-resolved" hidden></div>
          <div class="iban-feedback iban-feedback-err" data-testid="transfer-iban-error" hidden></div>
        </div>
        <div class="form-field">
          <label id="transfer-amount-label">Сумма, ₽ (RUB)</label>
          <input class="form-input num" name="amount" placeholder="1500.00" data-testid="transfer-amount-input" required />
        </div>
        <div class="form-field">
          <label>Комментарий</label>
          <input class="form-input" name="comment" placeholder="Карманные на неделю" data-testid="transfer-comment-input" />
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-primary" data-testid="transfer-submit-btn">Отправить</button>
        </div>
      </form>
    `);
    updateTransferAmountCurrency(prefDenom);
    const ibanInput = document.querySelector('[data-testid="transfer-iban-input"]');
    if (ibanInput && initialIban) {
      handleTransferIbanInput(ibanInput);
    } else {
      setTransferIbanFeedback({ error: '', resolved: null, disableSubmit: !selectedOther });
    }
  }

  function openExpenseModal(opts = {}) {
    const cats = (state.dashboard?.categories || []).filter((c) => c.kind === 'expense');
    const denoms = getAvailableDenoms(false);
    const prefDenom = opts.denom && denoms.includes(opts.denom) ? opts.denom : denoms[0] || 'urub';
    openModal(`
      <h3 style="margin-top:0;">Записать внешнюю трату</h3>
      <form id="form-expense">
        <div class="form-field">
          <label>Название покупки</label>
          <input class="form-input" name="title" placeholder="Продукты в магазине" data-testid="expense-title-input" required />
        </div>
        <div class="form-field">
          <label>Валюта</label>
          <select class="form-input" name="denom" data-testid="expense-denom-select">
            ${denoms.map((k) => `<option value="${esc(k)}" ${k === prefDenom ? 'selected' : ''}>${esc(getDynamicCurrencyMeta(k).label)}</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label>Категория</label>
          <select class="form-input" name="category_id" data-testid="expense-category-select">
            ${cats.map((c) => `<option value="${esc(c.category_id)}">${esc(c.title)}</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label>Сумма</label>
          <input class="form-input num" name="amount" placeholder="850.50" data-testid="expense-amount-input" required />
        </div>
        <div class="form-field">
          <label>Комментарий</label>
          <input class="form-input" name="comment" placeholder="Молоко, овощи, хлеб" data-testid="expense-comment-input" />
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-amber" data-testid="expense-submit-btn">Зафиксировать трату</button>
        </div>
      </form>
    `);
  }

  function openAccountMintModal(member, denom) {
    const meta = getDynamicCurrencyMeta(denom);
    const issued = Boolean(getIssuedCurrencyMap()[denom]);
    openModal(`
      <div data-testid="account-mint-modal">
        <h3 style="margin-top:0;">Пополнение / Эмиссия ${esc(meta.symbol)} (${esc(meta.sign)})</h3>
        <p style="font-size:12.5px;color:var(--text-secondary);margin-top:-6px;">
          Получатель: <strong>${esc(member.display_name)}</strong> (${roleLabel(member.role)})
          ${!issued ? `<br><span style="color:var(--amber-700);">Валюта ${esc(meta.symbol)} ещё не выпущена — будет автоматически выпущена в FirmaChain перед зачислением.</span>` : ''}
        </p>
        <form id="form-account-mint">
          <input type="hidden" name="denom" value="${esc(denom)}" />
          <input type="hidden" name="to_user_id" value="${esc(member.id)}" />
          <div class="form-field">
            <label>Сумма (${esc(meta.symbol)} ${esc(meta.sign)})</label>
            <input class="form-input num" name="amount" placeholder="${meta.decimal === 0 ? '50' : '5000.00'}" data-testid="account-mint-amount-input" required />
          </div>
          <div class="form-field">
            <label>Комментарий</label>
            <input class="form-input" name="comment" placeholder="Пополнение счёта ${esc(meta.symbol)}" data-testid="account-mint-comment-input" />
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
            <button type="submit" class="btn btn-amber" data-testid="account-mint-submit-btn">${issued ? 'Выпустить и зачислить' : 'Выпустить валюту и зачислить'}</button>
          </div>
        </form>
      </div>
    `);
  }

  function openAddMemberModal() {
    openModal(`
      <h3 style="margin-top:0;">Добавить участника семьи</h3>
      <form id="form-add-member">
        <div class="form-field">
          <label>Имя</label>
          <input class="form-input" name="display_name" placeholder="Мария" data-testid="add-member-name" required />
        </div>
        <div class="form-field">
          <label>Роль</label>
          <select class="form-input" name="role" data-testid="add-member-role">
            <option value="parent">Член семьи (Родитель)</option>
            <option value="child">Ребёнок (PIN)</option>
          </select>
        </div>
        <div class="form-field">
          <label>Логин (для родителя)</label>
          <input class="form-input" name="login" placeholder="maria" data-testid="add-member-login" />
        </div>
        <div class="form-field">
          <label>Пароль (родитель, от 6 симв.) или PIN (ребёнок, 4–6 цифр)</label>
          <input class="form-input" type="password" name="secret" data-testid="add-member-secret" required />
        </div>
        <div class="form-field">
          <label>Дневной лимит ребёнка, ₽ (0 = без лимита)</label>
          <input class="form-input num" name="daily_limit" value="0" />
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-primary" data-testid="add-member-submit">Создать с кошельком ${esc(addressPlaceholder())}</button>
        </div>
      </form>
    `);
  }

  function openCreateInviteModal() {
    openModal(`
      <h3 style="margin-top:0;">Выпустить одноразовый инвайт-код</h3>
      <form id="form-create-invite">
        <div class="form-field">
          <label>Роль приглашаемого</label>
          <select class="form-input" name="role" data-testid="create-invite-role">
            <option value="parent">Член семьи (Родитель)</option>
            <option value="child">Ребёнок (PIN)</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-primary" data-testid="create-invite-submit">Создать код</button>
        </div>
      </form>
    `);
  }

  function openResetPinModal(userId, name) {
    openModal(`
      <h3 style="margin-top:0;">Сброс PIN: ${esc(name)}</h3>
      <form id="form-reset-pin">
        <input type="hidden" name="user_id" value="${esc(userId)}" />
        <div class="form-field">
          <label>Новый PIN (4–6 цифр)</label>
          <input class="form-input num" name="pin" maxlength="6" data-testid="reset-pin-input" required />
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-primary" data-testid="reset-pin-submit">Сохранить PIN</button>
        </div>
      </form>
    `);
  }

  function openEditLimitModal(userId, name, currentLimit) {
    openModal(`
      <h3 style="margin-top:0;">Дневной лимит: ${esc(name)}</h3>
      <form id="form-edit-limit">
        <input type="hidden" name="user_id" value="${esc(userId)}" />
        <div class="form-field">
          <label>Лимит в день, ₽ (0 = без лимита)</label>
          <input class="form-input num" name="daily_limit" value="${(Number(currentLimit || 0) / 100).toFixed(2)}" required />
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-primary">Обновить лимит</button>
        </div>
      </form>
    `);
  }

  function openCreateTaskModal() {
    const kids = (state.dashboard?.members || []).filter((m) => m.role === 'child');
    openModal(`
      <div data-testid="create-task-modal">
        <h3 style="margin-top:0;">Новое задание</h3>
        <form id="form-create-task">
          <div class="form-field">
            <label>Название задания</label>
            <input class="form-input" name="title" placeholder="Убрать в комнате" data-testid="task-title-input" required />
          </div>
          <div class="form-field">
            <label>Описание</label>
            <textarea class="form-input" name="description" rows="2" placeholder="Сложить игрушки и пропылесосить" data-testid="task-desc-input"></textarea>
          </div>
          <div class="form-grid-2">
            <div class="form-field">
              <label>Валюта награды</label>
              <select class="form-input" name="reward_denom" id="task-reward-denom-select" data-testid="task-reward-denom-select">
                <option value="ubonus">Бонусы (BONUS ★)</option>
                <option value="urub">Рубли (RUB ₽)</option>
                <option value="uusd">Доллары (USD $)</option>
                <option value="ueur">Евро (EUR €)</option>
              </select>
            </div>
            <div class="form-field">
              <label id="task-reward-amount-label">Размер награды (целое число ★)</label>
              <input class="form-input num" name="reward_amount" id="task-reward-amount-input" value="25" placeholder="25" data-testid="task-reward-amount-input" required />
            </div>
          </div>
          <div class="form-grid-2">
            <div class="form-field">
              <label>Исполнитель</label>
              <select class="form-input" name="assignee_id" data-testid="task-assignee-select">
                <option value="">Любому ребёнку</option>
                ${kids.map((k) => `<option value="${esc(k.id)}">${esc(k.display_name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-field">
              <label>Повторяемость</label>
              <select class="form-input" name="recurrence" data-testid="task-recurrence-select">
                <option value="one_time">Разовое</option>
                <option value="daily">Ежедневно</option>
                <option value="weekly">Еженедельно</option>
                <option value="repeatable">Повторяемое (многоразовое)</option>
              </select>
            </div>
          </div>
          <div class="form-field">
            <label>Срок выполнения (необязательно)</label>
            <input class="form-input" type="datetime-local" name="due_at" data-testid="task-due-input" />
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px;">
            <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
            <button type="submit" class="btn btn-amber" data-testid="task-create-submit">Создать задание</button>
          </div>
        </form>
      </div>
    `);
  }

  function openSubmitTaskModal(taskId) {
    const task = (state.dashboard?.tasks || []).find((t) => String(t.task_id) === String(taskId));
    openModal(`
      <div data-testid="submit-task-modal">
        <h3 style="margin-top:0;">Отметить выполнение</h3>
        ${task ? `<p style="margin:0 0 12px;font-size:13px;color:var(--text-muted);">Задание: <strong>${esc(task.title)}</strong></p>` : ''}
        <form id="form-submit-task">
          <input type="hidden" name="task_id" value="${esc(taskId)}" />
          <div class="form-field">
            <label>Комментарий для родителя</label>
            <textarea class="form-input" name="note" rows="3" placeholder="Расскажите, что сделано" data-testid="task-submit-note-input"></textarea>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
            <button type="submit" class="btn btn-primary" data-testid="task-submit-confirm-btn">Отправить на проверку</button>
          </div>
        </form>
      </div>
    `);
  }

  function openRejectTaskModal(taskId) {
    const task = (state.dashboard?.tasks || []).find((t) => String(t.task_id) === String(taskId));
    openModal(`
      <div data-testid="reject-task-modal">
        <h3 style="margin-top:0;">Вернуть на доработку</h3>
        ${task ? `<p style="margin:0 0 12px;font-size:13px;color:var(--text-muted);">Задание: <strong>${esc(task.title)}</strong></p>` : ''}
        <form id="form-reject-task">
          <input type="hidden" name="task_id" value="${esc(taskId)}" />
          <div class="form-field">
            <label>Что нужно доделать (обязательно)</label>
            <textarea class="form-input" name="reason" rows="3" placeholder="Например: убери игрушки со стола" data-testid="task-reject-reason-input" required></textarea>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
            <button type="submit" class="btn btn-rose" data-testid="task-reject-confirm-btn">Вернуть на доработку</button>
          </div>
        </form>
      </div>
    `);
  }

  function openCreateVaultModal() {
    const members = state.dashboard?.members || [];
    const isParent = state.dashboard?.user?.role !== 'child';
    openModal(`
      <h3 style="margin-top:0;">Новая копилка с %</h3>
      <form id="form-create-vault">
        <div class="form-field">
          <label>Название цели</label>
          <input class="form-input" name="title" placeholder="На велосипед" required />
        </div>
        ${
          isParent
            ? `<div class="form-field">
                 <label>Владелец копилки</label>
                 <select class="form-input" name="owner_id">
                   ${members.map((m) => `<option value="${esc(m.id)}">${esc(m.display_name)}</option>`).join('')}
                 </select>
               </div>
               <div class="form-field">
                 <label>Годовая ставка (%)</label>
                 <input class="form-input num" name="rate_pct" value="12" required />
               </div>`
            : `<input type="hidden" name="rate_pct" value="0" />`
        }
        <div class="form-field">
          <label>Целевая сумма, ₽ (необязательно)</label>
          <input class="form-input num" name="goal_amount" placeholder="15000" />
        </div>
        <div class="form-field">
          <label>Режим снятия</label>
          <select class="form-input" name="policy">
            <option value="flexible">Свободный (Flexible)</option>
            <option value="goal_locked">До достижения цели (GoalLocked)</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-emerald">Создать копилку</button>
        </div>
      </form>
    `);
  }

  function openVaultDepositModal(vaultId) {
    openModal(`
      <h3 style="margin-top:0;">Пополнить копилку</h3>
      <form id="form-vault-deposit">
        <input type="hidden" name="vault_id" value="${esc(vaultId)}" />
        <div class="form-field">
          <label>Сумма пополнения, ₽</label>
          <input class="form-input num" name="amount" placeholder="2000" required />
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-primary">Пополнить</button>
        </div>
      </form>
    `);
  }

  function openVaultWithdrawModal(vaultId) {
    openModal(`
      <h3 style="margin-top:0;">Вывести из копилки</h3>
      <form id="form-vault-withdraw">
        <input type="hidden" name="vault_id" value="${esc(vaultId)}" />
        <div class="form-field">
          <label>Сумма вывода, ₽</label>
          <input class="form-input num" name="amount" placeholder="1000" required />
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
          <button type="submit" class="btn btn-amber">Вывести</button>
        </div>
      </form>
    `);
  }

  /* ---------- QR Receive, Scan (Camera + LAN Fallback) & Confirm Transfer ---------- */

  function isBrowserCameraSupported() {
    if (typeof window !== 'undefined' && window.isSecureContext === false) return false;
    return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  }

  function getActiveMemberFull() {
    const d = state.dashboard;
    if (!d || !d.user) return null;
    return (d.members || []).find((m) => m.id === d.user.id) || d.user;
  }

  function computeQrReceiveModel() {
    const qr = window.FamilyBankQR;
    const targetMember =
      state.qrReceive.targetMemberId && state.dashboard?.members
        ? state.dashboard.members.find((m) => m.id === state.qrReceive.targetMemberId)
        : null;
    const active = targetMember || getActiveMemberFull() || { display_name: 'Участник', role: 'parent', wallet_addr: '', login: 'user', accent_color: '#2563eb', avatar_key: 'СБ' };
    const cur = getCurrencyMeta(state.qrReceive.currency || 'RUB');
    const iban = (active.ibans && (active.ibans[cur.denom] || active.ibans[cur.code])) || (qr ? qr.deriveFamilyIban(active.wallet_addr, cur.code) : '');
    const formattedIban = qr ? qr.formatIbanGroups(iban) : iban;
    const hexAddr = resolveWalletHex(active.wallet_addr, active.wallet_addr_hex);
    const recipientVal =
      state.qrReceive.recipientMode === 'hex'
        ? hexAddr || active.wallet_addr
        : state.qrReceive.recipientMode === 'address'
        ? active.wallet_addr
        : iban;
    const built = qr
      ? qr.buildPaymentUrls(recipientVal, cur.code, state.qrReceive.amount, state.qrReceive.memo)
      : { ok: false, error: 'Модуль QR-кода не загружен.' };
    return { active, cur, iban, formattedIban, hexAddr, recipientVal, built };
  }

  function renderQrReceiveStageInner(model) {
    if (!model.built.ok) {
      return `
        <div class="qr-error-box" style="margin:0;width:100%;text-align:left;" data-testid="qr-receive-validation-error">
          <strong>Проверьте параметры QR-счёта:</strong><br/>
          ${esc(model.built.error)}
        </div>
      `;
    }
    const qr = window.FamilyBankQR;
    const amtLabel = model.built.amountCheck.empty
      ? `Открытый счёт • ${model.cur.code} (${model.cur.symbol})`
      : formatDenomAmount(Number(model.built.amountCheck.amountBase), model.cur.code);
    const subLabel = model.built.amountCheck.empty
      ? 'Сумму введёт отправитель при подтверждении'
      : model.built.memo
      ? `«${model.built.memo}»`
      : 'Фиксированная сумма к получению';

    return `
      <div class="qr-code-frame" data-testid="qr-receive-code">
        ${qr.renderQrSvgHtml(model.built.webUrl)}
      </div>
      <div class="qr-stage-amount num">${esc(amtLabel)}</div>
      <div class="qr-stage-meta">${esc(model.active.display_name)} (${esc(roleLabel(model.active.role))}) • ${esc(subLabel)}</div>
      <div style="margin-top:6px;display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--emerald-700);background:var(--emerald-50);border:1px solid var(--emerald-100);padding:2px 9px;border-radius:999px;font-weight:600;">
        ✓ Офлайн ISO/IEC 18004 • открывается камерой телефона в браузере
      </div>
      <output class="qr-url-box mono" data-testid="qr-receive-url">${esc(model.built.webUrl)}</output>
      <div class="qr-actions-grid">
        <button type="button" class="btn btn-sm btn-primary" data-action="qr-copy-web-url" data-testid="qr-receive-copy-url">Копировать ссылку</button>
        <button type="button" class="btn btn-sm btn-outline" data-action="qr-copy-custom-uri" data-testid="qr-receive-copy-uri">URI familybank://</button>
        <button type="button" class="btn btn-sm btn-emerald btn-full" data-action="qr-download-png" data-testid="qr-receive-download-png">↓ Скачать PNG QR-кода</button>
      </div>
    `;
  }

  function openQrReceiveModal(opts = {}) {
    if (opts && Object.prototype.hasOwnProperty.call(opts, 'memberId')) {
      state.qrReceive.targetMemberId = opts.memberId || '';
    }
    if (opts && opts.denom) {
      const dm = getDynamicCurrencyMeta(opts.denom);
      if (dm && dm.symbol) state.qrReceive.currency = dm.symbol;
    }
    const model = computeQrReceiveModel();
    const curList = [];
    const seenCodes = new Set();
    for (const c of Object.values(window.FamilyBankQR ? window.FamilyBankQR.CURRENCIES : {})) {
      if (!seenCodes.has(c.code)) {
        seenCodes.add(c.code);
        curList.push(c);
      }
    }
    for (const rawCur of state.dashboard?.currencies || []) {
      const denom = String(rawCur.denom || rawCur.token_id || '').toLowerCase();
      if (!denom || denom === 'ufct') continue;
      const meta = getCurrencyMeta(denom);
      if (meta && !seenCodes.has(meta.code)) {
        seenCodes.add(meta.code);
        curList.push(meta);
      }
    }
    const curOptionsHtml = curList
      .map((c) => {
        const bal = getMemberCurrencyBalanceRaw(model.active, c.code);
        return `<option value="${esc(c.code)}" ${c.code === model.cur.code ? 'selected' : ''}>${esc(c.code)} (${esc(c.symbol)}) — ${esc(c.name)} (${esc(formatDenomAmount(bal, c.code))})</option>`;
      })
      .join('');

    const presets = model.cur.decimals === 0 ? ['25', '50', '100', ''] : ['250', '750', '1500', ''];
    const presetsHtml = presets
      .map((val) => {
        const isOpen = val === '';
        const activeChip = String(state.qrReceive.amount || '').trim() === val;
        return `<button type="button" class="filter-chip${activeChip ? ' active' : ''}" data-action="qr-preset-amount" data-val="${esc(val)}">${isOpen ? 'Любая сумма' : `+${val} ${esc(model.cur.symbol)}`}</button>`;
      })
      .join('');

    const memoLen = String(state.qrReceive.memo || '').length;

    openModal(`
      <div data-testid="qr-receive-modal">
        <div class="qr-modal-head">
          <div>
            <span class="member-role-pill ${esc(model.active.role)}" style="margin-bottom:4px;display:inline-block;">Платёжный QR-запрос • LAN офлайн</span>
            <h3 class="card-title" style="font-size:18px;margin:0;">Получить перевод по QR-коду</h3>
            <p class="card-subtitle" style="margin:2px 0 0;">Покажите QR-код на экране или отправьте ссылку — штатная камера смартфона откроет форму подтверждения в браузере</p>
          </div>
          <button type="button" class="qr-close-x" data-action="close-modal" aria-label="Закрыть">✕</button>
        </div>
        <div class="qr-receive-grid">
          <div>
            <div class="qr-account-strip">
              <div style="display:flex;align-items:center;gap:9px;min-width:0;">
                <span class="avatar-sm" style="background:${esc(model.active.accent_color || '#2563eb')}">${esc(model.active.avatar_key || 'СБ')}</span>
                <div style="min-width:0;">
                  <div style="font-weight:700;font-size:13px;">Получатель: ${esc(model.active.display_name)}</div>
                  <div style="font-size:11.5px;color:var(--text-muted);">${esc(roleLabel(model.active.role))}</div>
                </div>
              </div>
              <div class="segmented" style="padding:2px;">
                <button type="button" class="seg-btn${state.qrReceive.recipientMode === 'iban' ? ' active' : ''}" style="padding:4px 9px;font-size:11.5px;" data-action="qr-set-recipient-mode" data-mode="iban" data-testid="qr-mode-iban">Семейный IBAN</button>
                <button type="button" class="seg-btn${state.qrReceive.recipientMode === 'hex' ? ' active' : ''}" style="padding:4px 9px;font-size:11.5px;" data-action="qr-set-recipient-mode" data-mode="hex" data-testid="qr-mode-hex">0x (EIP-55)</button>
                <button type="button" class="seg-btn${state.qrReceive.recipientMode === 'address' ? ' active' : ''}" style="padding:4px 9px;font-size:11.5px;" data-action="qr-set-recipient-mode" data-mode="address" data-testid="qr-mode-address">${esc(addressPlaceholder())}</button>
              </div>
            </div>
            <div class="qr-iban-line mono" id="qr-receive-requisite-line">
              ${
                state.qrReceive.recipientMode === 'iban'
                  ? `Счёт IBAN (${esc(model.cur.code)}): <strong>${esc(model.formattedIban)}</strong>`
                  : state.qrReceive.recipientMode === 'hex'
                  ? `Адрес 0x (EIP-55): <strong>${esc(model.hexAddr || model.active.wallet_addr)}</strong><br/><span style="font-size:11px;color:var(--text-muted);">Bech32: ${esc(model.active.wallet_addr)}</span>`
                  : `Кошелёк Bech32: <strong>${esc(model.active.wallet_addr)}</strong>${model.hexAddr ? `<br/><span style="font-size:11px;color:var(--text-muted);">0x (EIP-55): ${esc(model.hexAddr)}</span>` : ''}`
              }
            </div>
            <div class="form-field">
              <label for="qr-receive-currency">Валюта получения</label>
              <select id="qr-receive-currency" class="form-input" data-testid="qr-receive-currency">${curOptionsHtml}</select>
            </div>
            <div class="form-field">
              <label for="qr-receive-amount">Сумма перевода <span style="font-weight:400;color:var(--text-muted);">(необязательно — пусто = сумму введёт отправитель)</span></label>
              <input id="qr-receive-amount" type="text" inputmode="decimal" class="form-input num" data-testid="qr-receive-amount" value="${esc(state.qrReceive.amount)}" placeholder="${model.cur.decimals === 0 ? 'Целое число ★ или оставьте пустым' : 'Например: 750 или 1250.50 (пусто — открытый счёт)'}" />
              <div class="chip-row" style="margin-top:5px;" id="qr-receive-presets">${presetsHtml}</div>
            </div>
            <div class="form-field" style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <label for="qr-receive-memo" style="margin:0;">Подпись / назначение платежа</label>
                <span class="num" id="qr-receive-memo-count" style="font-size:11px;color:var(--text-muted);">${memoLen} / 140</span>
              </div>
              <input id="qr-receive-memo" type="text" maxlength="140" class="form-input" data-testid="qr-receive-memo" value="${esc(state.qrReceive.memo)}" placeholder="Например: Скинуться на подарок маме" />
            </div>
          </div>
          <div class="qr-stage-card" id="qr-receive-stage">
            ${renderQrReceiveStageInner(model)}
          </div>
        </div>
      </div>
    `, 'modal-wide');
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
          ? `Счёт IBAN (${esc(model.cur.code)}): <strong>${esc(model.formattedIban)}</strong>`
          : state.qrReceive.recipientMode === 'hex'
          ? `Адрес 0x (EIP-55): <strong>${esc(model.hexAddr || model.active.wallet_addr)}</strong><br/><span style="font-size:11px;color:var(--text-muted);">Bech32: ${esc(model.active.wallet_addr)}</span>`
          : `Кошелёк Bech32: <strong>${esc(model.active.wallet_addr)}</strong>${model.hexAddr ? `<br/><span style="font-size:11px;color:var(--text-muted);">0x (EIP-55): ${esc(model.hexAddr)}</span>` : ''}`;
    }
    const cnt = document.getElementById('qr-receive-memo-count');
    if (cnt) cnt.textContent = `${String(state.qrReceive.memo || '').length} / 140`;
    const curAmtTrim = String(state.qrReceive.amount || '').trim();
    document.querySelectorAll('#qr-receive-presets [data-action="qr-preset-amount"]').forEach((btn) => {
      btn.classList.toggle('active', (btn.getAttribute('data-val') || '') === curAmtTrim);
    });
  }

  function buildQrPngDataUrl(model) {
    const qrCodec = window.FamilyBankQR;
    if (!qrCodec || !model || !model.built || !model.built.ok) return null;
    const qr = qrCodec.encodeQrMatrix(model.built.webUrl);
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
    ctx.fillText(`Семейный банк • ${model.active.display_name}`, canvas.width / 2, 27);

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
      ? `Открытый счёт (${model.cur.code})`
      : formatDenomAmount(Number(model.built.amountCheck.amountBase), model.cur.code);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(amtLabel, canvas.width / 2, topH + qrBoxPx + 24);
    ctx.fillStyle = '#475569';
    ctx.font = '12px monospace';
    ctx.fillText(model.formattedIban || shortAddr(model.active.wallet_addr), canvas.width / 2, topH + qrBoxPx + 44);
    return canvas.toDataURL('image/png');
  }

  function downloadQrReceivePng() {
    const model = computeQrReceiveModel();
    const dataUrl = buildQrPngDataUrl(model);
    if (!dataUrl) {
      showToast('Исправьте параметры суммы или подписи перед скачиванием QR', 'error');
      return;
    }
    window.__lastQrPngDataUrl = dataUrl;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `family-bank-qr-${model.active.login || 'account'}-${model.cur.code.toLowerCase()}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast(`PNG-файл QR-кода сохранён (${link.download})`);
  }

  function openQrScanModal(keepError = false) {
    if (!keepError) {
      state.qrScan.errorMessage = '';
      state.qrScan.cameraDeniedReason = '';
    }
    const camSupported = isBrowserCameraSupported();
    const showFallbackNotice = !camSupported || Boolean(state.qrScan.cameraDeniedReason);
    const fallbackReason = !camSupported
      ? 'Браузер ограничивает прямой видеопоток камеры (getUserMedia) на незащищённом HTTP в домашней сети или камера отсутствует.'
      : state.qrScan.cameraDeniedReason;

    openModal(`
      <div data-testid="qr-scan-modal">
        <div class="qr-modal-head">
          <div>
            <span class="member-role-pill parent" style="margin-bottom:4px;display:inline-block;">Офлайн-сканер • 0 внешних сервисов</span>
            <h3 class="card-title" style="font-size:18px;margin:0;">Сканировать QR-код платежа</h3>
            <p class="card-subtitle" style="margin:2px 0 0;">Наведите камеру, загрузите/сфотографируйте QR или вставьте платёжную ссылку</p>
          </div>
          <button type="button" class="qr-close-x" data-action="close-modal" aria-label="Закрыть">✕</button>
        </div>

        ${
          showFallbackNotice
            ? `<div class="qr-fallback-notice" data-testid="qr-scan-fallback-notice">
                 <strong>Режим без прямого видеопотока камеры (LAN HTTP / нет камеры):</strong><br/>
                 ${esc(fallbackReason)}<br/>
                 Вы можете <strong>сфотографировать или выбрать изображение QR-кода</strong> ниже (на смартфоне откроется системная камера даже по HTTP) либо <strong>вставить платёжную ссылку</strong> вручную.
               </div>`
            : ''
        }

        <div class="qr-viewfinder-wrap">
          <video class="qr-scan-video" data-testid="qr-scan-video" playsinline muted ${state.qrScan.cameraActive ? '' : 'hidden'}></video>
          ${
            state.qrScan.cameraActive
              ? `<div class="qr-reticle"><div class="qr-scan-beam"></div></div>`
              : `<div style="padding:18px;text-align:center;">
                   <div style="font-size:13px;font-weight:600;color:#e2e8f0;margin-bottom:8px;">${camSupported ? 'Камера готова к запуску' : 'Видеопоток камеры недоступен в текущем контексте'}</div>
                   <button type="button" class="btn btn-sm ${camSupported ? 'btn-primary' : 'btn-outline'}" data-action="qr-scan-toggle-camera" data-testid="qr-scan-camera-btn" ${camSupported ? '' : 'disabled'}>
                     ${camSupported ? 'Включить камеру' : 'Камера недоступна (используйте фото QR ниже)'}
                   </button>
                 </div>`
          }
        </div>

        ${
          state.qrScan.cameraActive
            ? `<div style="display:flex;justify-content:flex-end;margin-bottom:10px;">
                 <button type="button" class="btn btn-sm btn-outline" data-action="qr-scan-toggle-camera" data-testid="qr-scan-camera-btn">Остановить камеру</button>
               </div>`
            : ''
        }

        ${state.qrScan.errorMessage ? `<div class="qr-error-box" data-testid="qr-scan-error">${esc(state.qrScan.errorMessage)}</div>` : ''}

        <div class="qr-upload-box${showFallbackNotice ? ' primary-fallback' : ''}">
          <label for="qr-scan-file-input" style="font-weight:700;font-size:13px;color:var(--text-primary);">Сфотографировать или загрузить изображение QR-кода</label>
          <div style="font-size:12px;color:var(--text-secondary);">Декодирование выполняется локально в браузере (работает по LAN HTTP без HTTPS)</div>
          <input id="qr-scan-file-input" type="file" accept="image/*" class="qr-file-input" data-testid="qr-scan-file-input" />
        </div>

        <form id="form-qr-paste">
          <div class="form-field" style="margin-bottom:8px;">
            <label for="qr-scan-paste-input">Или вставьте платёжную ссылку (http(s)://.../pay?..., /pay?..., #pay?..., familybank://pay?...)</label>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input id="qr-scan-paste-input" name="pay_url" type="text" class="form-input mono" style="flex:1;min-width:180px;" data-testid="qr-scan-paste-input" value="${esc(state.qrScan.pasteValue)}" placeholder="http://192.168.1.50:8080/pay?v=1&to=..." />
              <button type="submit" class="btn btn-primary" data-testid="qr-scan-paste-submit">Проверить</button>
            </div>
          </div>
        </form>
      </div>
    `, 'modal-medium');
  }

  async function startQrCameraStream() {
    if (!isBrowserCameraSupported()) {
      state.qrScan.cameraDeniedReason = 'Камера недоступна в текущем контексте браузера.';
      openQrScanModal(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      activeQrStream = stream;
      state.qrScan.cameraActive = true;
      state.qrScan.cameraDeniedReason = '';
      state.qrScan.errorMessage = '';
      openQrScanModal(true);
      const vid = document.querySelector('[data-testid="qr-scan-video"]');
      if (!vid) {
        stopQrCameraStream();
        return;
      }
      vid.srcObject = stream;
      await vid.play();

      const scanCanvas = document.createElement('canvas');
      let busy = false;
      activeQrScanTimer = setInterval(async () => {
        if (busy || !activeQrStream || vid.readyState < 2 || !vid.videoWidth) return;
        busy = true;
        try {
          scanCanvas.width = vid.videoWidth;
          scanCanvas.height = vid.videoHeight;
          const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(vid, 0, 0, scanCanvas.width, scanCanvas.height);
          const decoded = await window.FamilyBankQR.decodeQrFromCanvas(scanCanvas);
          if (decoded) {
            stopQrCameraStream();
            await openQrConfirmFromUrl(decoded, true);
          }
        } catch (_) {
          // keep scanning
        } finally {
          busy = false;
        }
      }, 320);
    } catch (err) {
      stopQrCameraStream();
      state.qrScan.cameraDeniedReason = `Доступ к камере не получен (${err.name || err.message}).`;
      openQrScanModal(true);
    }
  }

  async function decodeUploadedQrFile(file) {
    state.qrScan.errorMessage = '';
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Не удалось прочитать выбранный файл изображения.'));
        reader.readAsDataURL(file);
      });
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Выбранный файл не является корректным изображением.'));
        el.src = String(dataUrl);
      });
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width || 1, img.naturalHeight || img.height || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const decoded = await window.FamilyBankQR.decodeQrFromCanvas(canvas);
      if (!decoded) {
        state.qrScan.errorMessage = 'QR-код на изображении не найден. Попробуйте более чёткое фото или вставьте платёжную ссылку вручную.';
        openQrScanModal(true);
        return;
      }
      state.qrScan.pasteValue = decoded;
      await openQrConfirmFromUrl(decoded, true);
    } catch (err) {
      state.qrScan.errorMessage = err.message || 'Ошибка при декодировании изображения QR-кода.';
      openQrScanModal(true);
    }
  }

  async function openQrConfirmFromUrl(rawUrl, fromScanner = false) {
    const cleanRaw = String(rawUrl || '').trim();
    const qr = window.FamilyBankQR;
    if (qr) {
      const localCheck = qr.parsePaymentUrl(cleanRaw);
      if (!localCheck.ok) {
        state.qrScan.pasteValue = cleanRaw;
        state.qrScan.errorMessage = localCheck.error || 'Некорректная платёжная ссылка.';
        openQrScanModal(true);
        return;
      }
    }

    try {
      const resolved = await api(`/api/v1/pay/resolve?url=${encodeURIComponent(cleanRaw)}`);
      state.qrConfirm = {
        resolved,
        rawUrl: cleanRaw,
        amountInput: resolved.has_amount ? String(resolved.amount || '') : '',
        memoInput: String(resolved.memo || ''),
        errorMessage: '',
        submitting: false,
      };
      renderQrConfirmModal();
    } catch (err) {
      const msg = (err.data && (err.data.error || err.data.message)) || err.message || 'Платёжная ссылка отклонена сервером.';
      state.qrScan.pasteValue = cleanRaw;
      state.qrScan.errorMessage = msg;
      openQrScanModal(true);
      if (!fromScanner) {
        showToast(msg, 'error');
      }
    }
  }

  function renderQrConfirmModal() {
    const c = state.qrConfirm;
    const r = c.resolved;
    if (!r) return;
    const cur = r.currency || getCurrencyMeta('RUB');
    const rec = r.recipient_member;

    const recHex = resolveWalletHex(r.recipient_addr, r.recipient_addr_hex);
    let recipientHtml = '';
    if (rec) {
      recipientHtml = `
        <div class="qr-recipient-card verified" data-testid="qr-confirm-recipient">
          <span class="avatar-lg" style="background:${esc(rec.accent_color || '#2563eb')}">${esc(rec.avatar_key || 'СБ')}</span>
          <div style="min-width:0;flex:1;">
            <div style="font-weight:700;font-size:14.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span>${esc(rec.display_name)}</span>
              <span class="member-role-pill ${esc(rec.role)}">${esc(roleLabel(rec.role))}</span>
              <span style="font-size:11px;color:var(--emerald-700);font-weight:600;">✓ Участник семьи</span>
            </div>
            ${r.recipient_iban_formatted ? `<div class="mono" style="font-size:11.5px;color:var(--text-secondary);margin-top:3px;">IBAN: ${esc(r.recipient_iban_formatted)}</div>` : ''}
            ${recHex ? `<div class="mono" style="font-size:11.5px;color:var(--text-primary);word-break:break-all;margin-top:2px;" data-testid="qr-confirm-hex">${esc(recHex)}</div>` : ''}
            <div class="mono" style="font-size:11px;color:var(--text-muted);word-break:break-all;margin-top:2px;" data-testid="qr-confirm-bech32">${esc(r.recipient_addr)}</div>
          </div>
        </div>
      `;
    } else {
      recipientHtml = `
        <div class="qr-recipient-card external" data-testid="qr-confirm-recipient">
          <span class="avatar-lg" style="background:#d97706;">↗</span>
          <div style="min-width:0;flex:1;">
            <div style="font-weight:700;font-size:14px;">Внешний кошелёк FirmaChain</div>
            ${recHex ? `<div class="mono" style="font-size:11.5px;color:var(--text-primary);word-break:break-all;margin-top:4px;" data-testid="qr-confirm-hex">${esc(recHex)}</div>` : ''}
            <div class="mono" style="font-size:11px;color:var(--text-muted);word-break:break-all;margin-top:2px;" data-testid="qr-confirm-bech32">${esc(r.recipient_addr)}</div>
          </div>
        </div>
      `;
    }

    let warningHtml = '';
    if (r.is_self) {
      warningHtml = `
        <div class="qr-warning-box blocked" data-testid="qr-confirm-warning">
          <strong>Перевод самому себе невозможен.</strong> Получатель совпадает с текущим активным аккаунтом (${esc(state.dashboard?.user?.display_name || '')}).
          <div style="margin-top:8px;">
            <button type="button" class="btn btn-sm btn-outline" data-action="qr-confirm-switch-account">Сменить аккаунт и оплатить</button>
          </div>
        </div>
      `;
    } else if (r.is_external) {
      warningHtml = `
        <div class="qr-warning-box caution" data-testid="qr-confirm-warning">
          <strong>Внимание: внешний получатель.</strong> Адрес <span class="mono" style="word-break:break-all;">${esc(r.recipient_addr)}</span> не найден среди участников вашей семьи. Проверьте реквизиты перед подтверждением.
        </div>
      `;
    }

    const balFormatted = formatDenomAmount(r.sender_balance_raw, cur.code);
    const submitDisabled = r.is_self || c.submitting;

    openModal(`
      <div data-testid="qr-confirm-modal">
        <div class="qr-modal-head">
          <div>
            <span class="member-role-pill ${r.is_self ? 'admin' : 'child'}" style="margin-bottom:4px;display:inline-block;">Подтверждение перевода • x/bank.MsgSend</span>
            <h3 class="card-title" style="font-size:18px;margin:0;">Подтвердите перевод по ссылке</h3>
            <p class="card-subtitle" style="margin:2px 0 0;">Проверьте получателя, валюту и сумму — транзакция отправляется только после нажатия кнопки ниже</p>
          </div>
          <button type="button" class="qr-close-x" data-action="close-modal" aria-label="Закрыть">✕</button>
        </div>

        ${recipientHtml}
        ${warningHtml}

        <div class="qr-currency-bar" data-testid="qr-confirm-currency">
          <span>Валюта: <strong>${esc(cur.code)} (${esc(cur.symbol)}) — ${esc(cur.name)}</strong></span>
          <span class="num">Доступно: <strong>${esc(balFormatted)}</strong></span>
        </div>

        ${c.errorMessage ? `<div class="qr-error-box" data-testid="qr-confirm-error">${esc(c.errorMessage)}</div>` : ''}

        <form id="form-qr-confirm">
          <div class="form-field">
            <label for="qr-confirm-amount-input">Сумма перевода (${esc(cur.symbol)})${r.has_amount ? ' • из платёжной ссылки' : ' • открытый запрос (введите сумму)'}</label>
            <input id="qr-confirm-amount-input" name="amount" type="text" inputmode="decimal" class="form-input num" data-testid="qr-confirm-amount-input" value="${esc(c.amountInput)}" placeholder="${cur.decimals === 0 ? 'Целое число ★' : 'Например: 250.50'}" ${r.is_self ? 'disabled' : ''} required />
          </div>
          <div class="form-field">
            <label for="qr-confirm-memo-input">Подпись / назначение платежа (tx.body.memo, до 140 симв.)</label>
            <input id="qr-confirm-memo-input" name="memo" type="text" maxlength="140" class="form-input" data-testid="qr-confirm-memo-input" value="${esc(c.memoInput)}" placeholder="Назначение перевода" ${r.is_self ? 'disabled' : ''} />
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
            <button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>
            <button type="submit" class="btn btn-primary" data-testid="qr-confirm-submit-btn" ${submitDisabled ? 'disabled' : ''}>
              ${c.submitting ? 'Отправка в FirmaChain…' : 'Подтвердить и отправить'}
            </button>
          </div>
        </form>
      </div>
    `, 'modal-medium');

    if (!r.has_amount && !r.is_self) {
      const inp = document.getElementById('qr-confirm-amount-input');
      if (inp) inp.focus();
    }
  }

  async function submitQrConfirmTransfer() {
    const c = state.qrConfirm;
    const r = c.resolved;
    if (!r || r.is_self || c.submitting) return;
    const qr = window.FamilyBankQR;
    const cur = r.currency || getCurrencyMeta('RUB');

    const amtCheck = qr.validateAmountForCurrency(c.amountInput, cur);
    if (!amtCheck.ok || amtCheck.empty) {
      c.errorMessage = amtCheck.empty ? 'Укажите положительную сумму перевода.' : amtCheck.error;
      renderQrConfirmModal();
      return;
    }
    const memoCheck = qr.validateMemoText(c.memoInput);
    if (!memoCheck.ok) {
      c.errorMessage = memoCheck.error;
      renderQrConfirmModal();
      return;
    }
    const amountRaw = Number(amtCheck.amountBase);
    if (amountRaw > Number(r.sender_balance_raw || 0)) {
      c.errorMessage = `Недостаточно средств на счёте (доступно ${formatDenomAmount(r.sender_balance_raw, cur.code)}).`;
      renderQrConfirmModal();
      return;
    }

    c.submitting = true;
    c.errorMessage = '';
    renderQrConfirmModal();

    try {
      await api('/api/v1/txs/transfer', {
        method: 'POST',
        body: {
          to_addr: r.recipient_addr,
          denom: cur.denom,
          currency: cur.code,
          amount_raw: amountRaw,
          comment: memoCheck.memo,
        },
      });
      closeModal();
      showToast(`Перевод ${formatDenomAmount(amountRaw, cur.code)} успешно отправлен`);
      await refreshDashboard();
      renderChrome();
      renderScreen();
    } catch (err) {
      c.submitting = false;
      c.errorMessage = (err.data && (err.data.error || err.data.message)) || err.message || 'Ошибка при отправке перевода.';
      renderQrConfirmModal();
    }
  }

  document.addEventListener('DOMContentLoaded', initApp);
})();
