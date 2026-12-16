(function () {
  'use strict';

  const BASE_NOW_ISO = '2026-12-16T12:00:00Z';
  const BASE_NOW_MS = Date.parse(BASE_NOW_ISO);
  const DAY_MS = 86400 * 1000;
  const YEAR_SEC = 365 * 86400;
  const BONUS_RATE_RUB = 5; // 1 бонус = 5 ₽
  const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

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
    income: { id: 'income', name: 'Доходы и поступления', color: '#16a34a' },
    mint: { id: 'mint', name: 'Эмиссия Центробанка', color: '#b45309' }
  };

  const EXPENSE_CATEGORY_IDS = [
    'groceries',
    'home',
    'education',
    'transport',
    'leisure',
    'health',
    'gifts'
  ];

  function makeBech32Address(seedStr) {
    let h1 = 0x811c9dc5;
    const s = String(seedStr || 'family');
    for (let i = 0; i < s.length; i += 1) {
      h1 ^= s.charCodeAt(i);
      h1 = Math.imul(h1, 0x01000193) >>> 0;
    }
    let out = 'firma1';
    let cur = h1 || 1234567;
    for (let j = 0; j < 38; j += 1) {
      cur = (Math.imul(cur ^ ((j + 1) * 0x9e3779b9), 1664525) + 1013904223) >>> 0;
      out += BECH32_CHARSET[(cur >>> 27) & 31];
    }
    return out;
  }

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
        categoryId: 'all',
        type: 'all',
        search: ''
      },
      editingCommentTxId: null,
      editingCategoryTxId: null,

      reportPeriod: 'month',
      reportSlice: 'own',
      reportRelativeTarget: 'all_relatives',

      kidsSelectedChildId: 'timur',
      convertBonusAmount: 100,
      convertDestination: 'wallet',

      selectedPiggyId: 'piggy-timur',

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
          bonuses: 0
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
          bonuses: 0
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
          bonuses: 340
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
          bonuses: 180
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

      chores: [
        {
          id: 'ch-1',
          childId: 'timur',
          title: 'Помочь с закупкой продуктов и разобрать вторсырьё',
          reward: 40,
          status: 'pending',
          note: 'Тимур отметил выполнение сегодня в 11:20'
        },
        {
          id: 'ch-2',
          childId: 'timur',
          title: 'Навести порядок на рабочем столе и полке с учебниками',
          reward: 60,
          status: 'available',
          note: 'До воскресенья'
        },
        {
          id: 'ch-3',
          childId: 'timur',
          title: 'Итоговая контрольная по математике без ошибок',
          reward: 100,
          status: 'done',
          note: 'Начислено Марией 14 дек'
        },
        {
          id: 'ch-4',
          childId: 'timur',
          title: 'Неделя тренировок по плаванию без пропусков',
          reward: 80,
          status: 'done',
          note: 'Начислено Алексеем 11 дек'
        },
        {
          id: 'ch-5',
          childId: 'sofia',
          title: 'Полить домашние цветы и собрать конструкторы в коробки',
          reward: 35,
          status: 'pending',
          note: 'София ждёт проверки'
        },
        {
          id: 'ch-6',
          childId: 'sofia',
          title: 'Прочитать две главы книги вслух вечером',
          reward: 50,
          status: 'available',
          note: 'Еженедельное чтение'
        },
        {
          id: 'ch-7',
          childId: 'sofia',
          title: 'Нарисовать новогоднюю открытку для бабушки',
          reward: 60,
          status: 'done',
          note: 'Начислено Марией 13 дек'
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
          id: 'tx-101',
          txHash: '0x9A4F...E21B',
          blockHeight: 1481,
          dateIso: '2026-12-16T09:15:00Z',
          memberId: 'maria',
          type: 'expense',
          amount: 4680,
          title: 'ВкусВилл — фермерские продукты',
          categoryId: 'groceries',
          comment: 'Закупка к семейному ужину и фрукты детям'
        },
        {
          id: 'tx-102',
          txHash: '0x7C12...44D0',
          blockHeight: 1479,
          dateIso: '2026-12-15T18:40:00Z',
          memberId: 'timur',
          type: 'bonus',
          amount: 400,
          title: 'Конвертация 80 ★ бонусов в рубли',
          categoryId: 'bonus',
          comment: 'На карманные расходы на неделе'
        },
        {
          id: 'tx-103',
          txHash: '0x3B8E...90A4',
          blockHeight: 1476,
          dateIso: '2026-12-15T15:20:00Z',
          memberId: 'timur',
          type: 'expense',
          amount: 650,
          title: 'Книжный «Читай-город»',
          categoryId: 'gifts',
          comment: 'Сборник олимпиадных задач и комикс'
        },
        {
          id: 'tx-104',
          txHash: '0x5D01...B712',
          blockHeight: 1471,
          dateIso: '2026-12-14T13:10:00Z',
          memberId: 'alexey',
          type: 'expense',
          amount: 3200,
          title: 'Семейная пиццерия «Додо»',
          categoryId: 'leisure',
          comment: 'Воскресный обед после прогулки в парке'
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

  function copyTextToClipboard(text, label) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () {});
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

    const alertHtml =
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
    if (active.role !== 'admin') {
      return (
        renderRoleBanner() +
        '<div class="card" data-testid="treasury-forbidden">' +
        '<h2 class="card-title">Доступ ограничен: только Родитель-администратор («Центробанк»)</h2>' +
        '<p class="card-subtitle" style="margin:8px 0 14px;">Выпуск семейной валюты (MsgMint urub), первичное распределение казны и управление резервами смарт-контракта family-core недоступны для роли «' +
        escapeHtml(getRoleTitle(active.role, false)) +
        '».</p>' +
        '<button type="button" class="btn btn-primary" data-action="navigate" data-screen="dashboard">Вернуться на главную</button>' +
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
    treasury: {
      title: 'Панель «Центробанка» и эмиссия',
      subtitle: 'Выпуск семейной валюты urub, распределение «себе → семье» и резервы контракта family-core'
    },
    family: {
      title: 'Управление семьёй и кошельками',
      subtitle: 'Роли участников, автопривязанные счета firma1..., инвайт-коды и детские PIN'
    },
    transactions: {
      title: 'Лента транзакций семьи',
      subtitle: 'Учёт всех операций с интерактивным редактированием категорий и комментариев'
    },
    reports: {
      title: 'Отчёты и статистика трат',
      subtitle: 'Аналитика расходов за неделю, месяц и год — свои траты и траты родных'
    },
    kids: {
      title: 'Детский кабинет: задания и бонусы',
      subtitle: 'Мотивация детей, начисление бонусов от родителей и конвертация в деньги'
    },
    piggy: {
      title: 'Копилка с честными процентами',
      subtitle: 'Начисление процентов по календарному времени без потерь при простое сервера'
    }
  };

  function renderChrome() {
    const activeMember = getActiveMember();
    const meta = SCREEN_META[state.activeScreen] || SCREEN_META.dashboard;

    document.getElementById('page-title').textContent = meta.title;
    document.getElementById('page-subtitle').textContent = meta.subtitle;

    // Hide Central Bank nav item for non-admin roles
    const navTreasuryItem = document.getElementById('nav-item-treasury');
    if (navTreasuryItem) {
      navTreasuryItem.hidden = activeMember.role !== 'admin';
    }

    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      const target = btn.getAttribute('data-screen');
      btn.classList.toggle('active', target === state.activeScreen);
    });

    const familyBadge = document.getElementById('nav-family-badge');
    if (familyBadge) {
      familyBadge.textContent = String(state.members.length);
    }

    const pendingChoresCount = state.chores.filter(function (c) {
      return c.status === 'pending';
    }).length;
    const kidsBadge = document.getElementById('nav-kids-badge');
    if (kidsBadge) {
      kidsBadge.textContent = pendingChoresCount > 0 ? String(pendingChoresCount) : '★';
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

  /* ---------- Screen 1: Dashboard (Главная • Балансы) ---------- */

  function renderDashboard() {
    const summary = computeFamilySummary();
    const activeMember = getActiveMember();
    const isAdmin = activeMember.role === 'admin';
    const isAdult = isAdultMode();
    const res = state.treasuryReserves;

    const centralBankStripHtml = isAdmin
      ? '<div class="cb-strip-card" data-testid="dashboard-treasury-panel">' +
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
        '</div>'
      : '';

    const membersCardsHtml = state.members
      .map(function (m) {
        const piggyInfo = getMemberPiggySummary(m.id);
        const monthSpent = getMemberMonthlyExpense(m.id);
        const isCurrent = m.id === activeMember.id;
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
          '<div class="member-balance-label">Доступно на счёте</div>' +
          '<div class="member-balance-val num" data-testid="member-balance-' +
          escapeHtml(m.id) +
          '">' +
          formatRub(m.balance, false) +
          '</div>' +
          '</div>' +
          '<div class="member-stats num">' +
          '<div class="member-stat-row">' +
          '<span>В копилках с %:</span>' +
          '<strong>' +
          (piggyInfo.count > 0 ? formatRub(piggyInfo.total, true) : 'Общая копилка') +
          '</strong>' +
          '</div>' +
          '<div class="member-stat-row">' +
          '<span>' +
          (m.role === 'child' ? 'Бонусный баланс:' : 'Траты за 30 дней:') +
          '</span>' +
          '<strong>' +
          (m.role === 'child'
            ? m.bonuses + ' ★ (' + formatRub(m.bonuses * BONUS_RATE_RUB, false) + ')'
            : formatRub(monthSpent, false)) +
          '</strong>' +
          '</div>' +
          '</div>' +
          '<div class="member-actions">' +
          '<button type="button" class="btn btn-sm btn-outline" style="flex:1" data-action="member-transactions" data-member-id="' +
          escapeHtml(m.id) +
          '">Операции</button>' +
          (m.role === 'child'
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
      .join('');

    const recentTxHtml = state.transactions
      .slice()
      .sort(function (a, b) { return Date.parse(b.dateIso) - Date.parse(a.dateIso); })
      .slice(0, 5)
      .map(function (tx) {
        const m = getMember(tx.memberId);
        const cat = CATEGORIES[tx.categoryId] || CATEGORIES.groceries;
        const sign =
          tx.type === 'income' || tx.type === 'bonus' || tx.type === 'mint'
            ? '+'
            : tx.type === 'expense'
            ? '−'
            : '⇄ ';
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
          sign +
          formatRub(tx.amount, false) +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    const piggyPreviewHtml = state.piggyBanks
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

    return (
      renderRoleBanner() +
      centralBankStripHtml +
      '<div class="hero-grid">' +
      '<div class="hero-balance-card">' +
      '<div>' +
      '<div class="hero-label">' +
      '<span>Общий семейный капитал (счета + копилки с %)</span>' +
      '<span class="hero-chip">FirmaChain Home Ledger</span>' +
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
      '<div class="card">' +
      '<div class="card-header" style="margin-bottom:10px;">' +
      '<div>' +
      '<h2 class="card-title">Быстрые действия (' +
      escapeHtml(activeMember.name) +
      ')</h2>' +
      '<p class="card-subtitle">Операции сразу отражаются в балансах, ленте и отчётах</p>' +
      '</div>' +
      '</div>' +
      '<div class="quick-actions-grid">' +
      '<button type="button" class="qa-btn" data-action="open-modal" data-modal="transfer" data-testid="qa-transfer">' +
      '<span class="qa-icon" style="background:var(--brand-50);color:var(--brand-700);">⇄</span>' +
      '<div><div class="qa-title">Перевод члену семьи</div><div class="qa-desc">Карманные деньги или перевод на другой firma1...</div></div>' +
      '</button>' +
      '<button type="button" class="qa-btn" data-action="open-modal" data-modal="expense" data-testid="qa-expense">' +
      '<span class="qa-icon" style="background:var(--rose-50);color:var(--rose-700);">−</span>' +
      '<div><div class="qa-title">Зафиксировать внешнюю трату</div><div class="qa-desc">С выбором категории и комментария для отчётов</div></div>' +
      '</button>' +
      (isAdult
        ? '<button type="button" class="qa-btn" data-action="open-modal" data-modal="bonus" data-testid="qa-bonus">' +
          '<span class="qa-icon" style="background:var(--amber-100);color:var(--amber-700);">★</span>' +
          '<div><div class="qa-title">Начислить бонусы ребёнку</div><div class="qa-desc">Поощрение за учёбу, помощь по дому или прогресс</div></div>' +
          '</button>'
        : '<button type="button" class="qa-btn" data-action="navigate" data-screen="kids" data-testid="qa-convert-bonus">' +
          '<span class="qa-icon" style="background:var(--amber-100);color:var(--amber-700);">★</span>' +
          '<div><div class="qa-title">Конвертировать мои бонусы (' +
          activeMember.bonuses +
          ' ★)</div><div class="qa-desc">Обменять заработанные звёзды на рубли по курсу 1 ★ = 5 ₽</div></div>' +
          '</button>') +
      '<button type="button" class="qa-btn" data-action="open-modal" data-modal="piggy" data-testid="qa-piggy">' +
      '<span class="qa-icon" style="background:var(--emerald-50);color:var(--emerald-700);">%</span>' +
      '<div><div class="qa-title">Пополнить копилку с процентами</div><div class="qa-desc">Отложить на цель с календарным начислением дохода</div></div>' +
      '</button>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="card-header" style="margin-bottom:10px;">' +
      '<h2 class="card-title">Счета членов семьи (родители и дети)</h2>' +
      '<span style="font-size:12px;color:var(--text-muted);">У каждого участника собственный адрес firma1... в реестре</span>' +
      '</div>' +
      '<div class="members-grid">' +
      membersCardsHtml +
      '</div>' +
      '<div class="two-col-grid">' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Последние операции семьи</h2><p class="card-subtitle">Живая лента с комментариями и категориями</p></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-action="navigate" data-screen="transactions">Вся лента →</button>' +
      '</div>' +
      '<div>' +
      recentTxHtml +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div><h2 class="card-title">Цели и копилки с %</h2><p class="card-subtitle">Проценты начисляются по календарю 24/7</p></div>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-action="navigate" data-screen="piggy">Подробнее →</button>' +
      '</div>' +
      piggyPreviewHtml +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Screen 2: Transactions Feed (Лента транзакций) ---------- */

  function getFilteredTransactions() {
    const f = state.txFilters;
    const q = f.search.trim().toLowerCase();
    return state.transactions
      .slice()
      .sort(function (a, b) { return Date.parse(b.dateIso) - Date.parse(a.dateIso); })
      .filter(function (tx) {
        if (f.memberId !== 'all' && tx.memberId !== f.memberId && tx.toMemberId !== f.memberId) {
          return false;
        }
        if (f.categoryId !== 'all' && tx.categoryId !== f.categoryId) return false;
        if (f.type !== 'all' && tx.type !== f.type) return false;
        if (q) {
          const catName = (CATEGORIES[tx.categoryId] ? CATEGORIES[tx.categoryId].name : '').toLowerCase();
          const mName = getMember(tx.memberId).name.toLowerCase();
          const hay = (tx.title + ' ' + (tx.comment || '') + ' ' + catName + ' ' + mName).toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });
  }

  function renderTransactions() {
    const f = state.txFilters;
    const filtered = getFilteredTransactions();

    const memberOptions =
      '<option value="all">Все члены семьи</option>' +
      state.members
        .map(function (m) {
          return (
            '<option value="' +
            escapeHtml(m.id) +
            '"' +
            (f.memberId === m.id ? ' selected' : '') +
            '>' +
            escapeHtml(m.name + ' (' + m.relation + ')') +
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

    const rowsHtml =
      filtered.length === 0
        ? '<div style="padding:32px;text-align:center;color:var(--text-muted);">По выбранным фильтрам операций не найдено. Сбросьте фильтр, чтобы увидеть всю ленту семьи.</div>'
        : filtered
            .map(function (tx) {
              const m = getMember(tx.memberId);
              const cat = CATEGORIES[tx.categoryId] || CATEGORIES.groceries;
              const sign =
                tx.type === 'income' || tx.type === 'bonus' || tx.type === 'mint'
                  ? '+'
                  : tx.type === 'expense'
                  ? '−'
                  : '⇄ ';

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
                  '" placeholder="Комментарий для семейного учёта..." autofocus />' +
                  '<button type="submit" class="btn btn-sm btn-primary" data-testid="comment-save-' +
                  escapeHtml(tx.id) +
                  '">ОК</button>' +
                  '<button type="button" class="btn btn-sm btn-outline" data-action="cancel-tx-comment">✕</button>' +
                  '</form>';
              } else if (tx.comment && tx.comment.trim()) {
                commentCellHtml =
                  '<div class="tx-comment-box">' +
                  '<span class="tx-comment-text" title="Нажмите для редактирования комментария" data-testid="comment-display-' +
                  escapeHtml(tx.id) +
                  '" data-action="edit-tx-comment" data-tx-id="' +
                  escapeHtml(tx.id) +
                  '">' +
                  escapeHtml(tx.comment) +
                  ' ✎</span>' +
                  '</div>';
              } else {
                commentCellHtml =
                  '<div class="tx-comment-box">' +
                  '<button type="button" class="tx-comment-empty" data-testid="comment-add-' +
                  escapeHtml(tx.id) +
                  '" data-action="edit-tx-comment" data-tx-id="' +
                  escapeHtml(tx.id) +
                  '">+ Добавить комментарий</button>' +
                  '</div>';
              }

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
                categoryCellHtml +
                '</div>' +
                '<div>' +
                commentCellHtml +
                '</div>' +
                '<div class="tx-amount num ' +
                escapeHtml(tx.type) +
                '">' +
                sign +
                formatRub(tx.amount, false) +
                '</div>' +
                '</div>'
              );
            })
            .join('');

    return (
      renderRoleBanner() +
      '<div class="card">' +
      '<div class="card-header">' +
      '<div>' +
      '<h2 class="card-title">Операции и семейная бухгалтерия (' +
      filtered.length +
      ')</h2>' +
      '<p class="card-subtitle">Суммы зафиксированы в реестре FirmaChain, а категории и комментарии свободно редактируются в локальной БД SQLite WAL</p>' +
      '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button type="button" class="btn btn-outline" data-action="open-modal" data-modal="transfer">⇄ Перевод</button>' +
      '<button type="button" class="btn btn-primary" data-action="open-modal" data-modal="expense" data-testid="btn-add-expense">+ Зафиксировать трату</button>' +
      '</div>' +
      '</div>' +
      '<div class="filters-bar">' +
      '<select class="filter-control" data-testid="filter-member" data-change="tx-filter-member">' +
      memberOptions +
      '</select>' +
      '<select class="filter-control" data-testid="filter-category" data-change="tx-filter-category">' +
      categoryOptions +
      '</select>' +
      '<select class="filter-control" data-testid="filter-type" data-change="tx-filter-type">' +
      '<option value="all"' +
      (f.type === 'all' ? ' selected' : '') +
      '>Все типы операций</option>' +
      '<option value="expense"' +
      (f.type === 'expense' ? ' selected' : '') +
      '>Только траты (расходы)</option>' +
      '<option value="mint"' +
      (f.type === 'mint' ? ' selected' : '') +
      '>Эмиссия Центробанка</option>' +
      '<option value="income"' +
      (f.type === 'income' ? ' selected' : '') +
      '>Поступления и доходы</option>' +
      '<option value="savings"' +
      (f.type === 'savings' ? ' selected' : '') +
      '>Отчисления в копилки</option>' +
      '<option value="bonus"' +
      (f.type === 'bonus' ? ' selected' : '') +
      '>Конвертация бонусов</option>' +
      '<option value="transfer"' +
      (f.type === 'transfer' ? ' selected' : '') +
      '>Внутренние переводы</option>' +
      '</select>' +
      '<input type="search" class="filter-control filter-search" data-testid="filter-search" data-input="tx-filter-search" value="' +
      escapeHtml(f.search) +
      '" placeholder="Поиск по описанию, участнику или комментарию..." />' +
      (f.memberId !== 'all' || f.categoryId !== 'all' || f.type !== 'all' || f.search
        ? '<button type="button" class="btn btn-sm btn-outline" data-action="reset-tx-filters">Сбросить</button>'
        : '') +
      '</div>' +
      '<div class="tx-table-head">' +
      '<div>Операция и участник</div>' +
      '<div>Категория (клик для смены)</div>' +
      '<div>Комментарий (клик для правки)</div>' +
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
    const pMeta = getPeriodMeta(state.reportPeriod);
    const nowMs = getEffectiveNowMs();
    const cutoffMs = nowMs - pMeta.days * DAY_MS;

    // Внешние траты семьи (внутренние переводы transfer и копилки savings автоматически исключены)
    const allPeriodExpenses = state.transactions.filter(function (tx) {
      const ts = Date.parse(tx.dateIso);
      return tx.type === 'expense' && ts >= cutoffMs && ts <= nowMs + DAY_MS;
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

  /* ---------- Screen 4: Kids Cabinet (Детский кабинет) ---------- */

  function renderKidsCabinet() {
    const isAdult = isAdultMode();
    const children = state.members.filter(function (m) { return m.role === 'child'; });
    const child =
      children.find(function (c) { return c.id === state.kidsSelectedChildId; }) ||
      children[0] ||
      getActiveMember();
    const piggyInfo = getMemberPiggySummary(child.id);

    const maxConvert = child.bonuses;
    const clampedAmount = Math.max(0, Math.min(maxConvert, Number(state.convertBonusAmount) || 0));
    const rubPreview = clampedAmount * BONUS_RATE_RUB;

    const childChores = state.chores.filter(function (c) {
      return c.childId === child.id;
    });

    const choresHtml = childChores
      .map(function (ch) {
        let statusBadge = '';
        let actionBtn = '';
        if (ch.status === 'available') {
          statusBadge = '<span class="status-pill available">Доступно</span>';
          actionBtn =
            '<button type="button" class="btn btn-sm btn-outline" data-action="mark-chore-done" data-chore-id="' +
            escapeHtml(ch.id) +
            '">Отметить выполненным</button>';
        } else if (ch.status === 'pending') {
          statusBadge = '<span class="status-pill pending">На проверке у родителей</span>';
          actionBtn = isAdult
            ? '<button type="button" class="btn btn-sm btn-emerald" data-testid="approve-chore-' +
              escapeHtml(ch.id) +
              '" data-action="approve-chore" data-chore-id="' +
              escapeHtml(ch.id) +
              '">Подтвердить (+' +
              ch.reward +
              ' ★)</button>'
            : '<span style="font-size:11.5px;color:var(--amber-700);font-weight:600;">Ожидает родителя</span>';
        } else {
          statusBadge = '<span class="status-pill done">Выполнено ✓</span>';
          actionBtn = '<span style="font-size:12px;color:var(--emerald-700);font-weight:700;">+' + ch.reward + ' ★ зачислено</span>';
        }

        return (
          '<div class="chore-item' +
          (ch.status === 'done' ? ' completed' : '') +
          '">' +
          '<div style="min-width:0;">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:3px;">' +
          '<span style="font-weight:600;font-size:13.5px;">' +
          escapeHtml(ch.title) +
          '</span>' +
          statusBadge +
          '</div>' +
          '<div style="font-size:12px;color:var(--text-muted);">' +
          escapeHtml(ch.note) +
          '</div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
          '<span class="chore-reward num">+' +
          ch.reward +
          ' ★</span>' +
          actionBtn +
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
      renderRoleBanner() +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;">' +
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
      '</div>' +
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
      '<div><h2 class="card-title">Задания от родителей (' +
      childChores.length +
      ')</h2><p class="card-subtitle">За выполненные дела родители начисляют бонусные токены ★ в FirmaChain</p></div>' +
      '</div>' +
      '<div class="chore-list">' +
      choresHtml +
      '</div>' +
      (isAdult
        ? '<form data-submit="add-chore" style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;">' +
          '<input type="text" name="title" class="filter-control" style="flex:1;min-width:160px;" placeholder="Новое задание от родителей..." required />' +
          '<input type="number" name="reward" class="filter-control num" style="width:96px;" min="5" max="500" step="5" value="50" required />' +
          '<button type="submit" class="btn btn-primary">+ Добавить задание</button>' +
          '</form>'
        : '') +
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
    const selected =
      state.piggyBanks.find(function (p) { return p.id === state.selectedPiggyId; }) ||
      state.piggyBanks[0];
    const owner = getMember(selected.ownerId);
    const m = computePiggyMetrics(selected);
    const effNowIso = new Date(getEffectiveNowMs()).toISOString();

    const selectorHtml = state.piggyBanks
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

  function openModal(kind, extraMemberId) {
    const backdrop = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    const active = getActiveMember();
    const isAdult = isAdultMode();
    let html = '';

    if (kind === 'transfer') {
      const fromOpts = state.members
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
      const defaultTarget = state.members.find(function (m) { return m.id !== active.id; });
      const toOpts = state.members
        .map(function (m) {
          const sel = defaultTarget && m.id === defaultTarget.id ? ' selected' : '';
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

      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Перевод между счетами семьи (MsgSend)</h3>' +
        '<form data-submit="modal-transfer">' +
        '<div class="form-field"><label>Со счёта</label><select name="fromId" class="form-input" data-testid="transfer-from-select">' +
        fromOpts +
        '</select></div>' +
        '<div class="form-field"><label>Получатель</label><select name="toId" class="form-input" data-testid="transfer-to-select">' +
        toOpts +
        '</select></div>' +
        '<div class="form-field"><label>Сумма перевода (₽)</label><input type="number" name="amount" class="form-input num" data-testid="transfer-amount-input" min="10" max="500000" value="1000" required /></div>' +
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

      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Фиксация внешней траты (' +
        escapeHtml(active.name) +
        ')</h3>' +
        childLimitHint +
        '<form data-submit="modal-expense">' +
        '<input type="hidden" name="txType" value="expense" />' +
        '<div class="form-field"><label>Описание покупки / расхода</label><input type="text" name="title" class="form-input" data-testid="expense-title-input" placeholder="Например: Покупка фруктов и молока" value="Фермерская лавка — продукты к ужину" required /></div>' +
        '<div class="form-field"><label>Категория семейного учёта</label><select name="categoryId" class="form-input" data-testid="expense-category-select">' +
        catOpts +
        '</select></div>' +
        '<div class="form-field"><label>Сумма (₽, доступно ' +
        formatRub(active.balance, false) +
        ')</label><input type="number" name="amount" class="form-input num" data-testid="expense-amount-input" min="1" max="1000000" value="450" required /></div>' +
        '<div class="form-field"><label>Комментарий (сохраняется в SQLite WAL)</label><input type="text" name="comment" class="form-input" data-testid="expense-comment-input" placeholder="Заметка для отчётов семьи" value="Свежие ягоды и хлеб" /></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary" data-testid="expense-submit-btn">Записать трату</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'mint' && isAdminMode()) {
      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Выпуск валюты «Центробанка» (MsgMint urub)</h3>' +
        '<form data-submit="treasury-mint-form">' +
        '<div class="form-field"><label>Сумма выпуска себе в казну (₽)</label><input type="number" name="amount" class="form-input num" data-testid="modal-mint-amount" min="100" max="10000000" step="100" value="30000" required /></div>' +
        '<div class="form-field"><label>Основание эмиссии</label><input type="text" name="comment" class="form-input" value="Пополнение семейной казны" required /></div>' +
        '<div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;">Средства выпускаются в on-chain модуле <code>x/token</code> на ваш счёт <code>' +
        escapeHtml(shortenAddress(active.address)) +
        '</code>, после чего их можно распределить членам семьи.</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-amber" data-testid="modal-mint-submit">Выпустить ₽</button>' +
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
    }

    if (!html) return;
    body.innerHTML = html;
    backdrop.hidden = false;
  }

  function closeModal() {
    const backdrop = document.getElementById('modal-backdrop');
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
    if (state.activeScreen === 'treasury') {
      container.innerHTML = renderTreasuryScreen();
    } else if (state.activeScreen === 'family') {
      container.innerHTML = renderFamilyManagement();
    } else if (state.activeScreen === 'transactions') {
      container.innerHTML = renderTransactions();
    } else if (state.activeScreen === 'reports') {
      container.innerHTML = renderReports();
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
    }
  }

  function loginAsMember(memberId, toastMsg, targetScreen) {
    state.isAuthenticated = true;
    state.auth.errorMessage = '';
    state.auth.infoMessage = '';
    state.auth.pinBuffer = '';
    setActiveMember(memberId);
    const nextScreen = targetScreen && SCREEN_META[targetScreen] ? targetScreen : 'dashboard';
    state.activeScreen = nextScreen;
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', '#' + nextScreen);
    }
    render();
    if (toastMsg) showToast(toastMsg);
  }

  function logoutToAuth(infoMsg) {
    closeModal();
    state.isAuthenticated = false;
    state.auth.errorMessage = '';
    state.auth.infoMessage = infoMsg || '';
    state.auth.pinBuffer = '';
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', '#auth');
    }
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
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', '#' + screen);
    }
    render();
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
      state = createInitialState();
      state.isAuthenticated = wasAuth;
      render();
      showToast('Демо-данные прототипа восстановлены в исходное состояние');
    } else if (action === 'open-modal') {
      openModal(target.getAttribute('data-modal'));
    } else if (action === 'close-modal') {
      closeModal();
    } else if (action === 'member-transactions') {
      state.txFilters.memberId = target.getAttribute('data-member-id');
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
      state.txFilters = { memberId: 'all', categoryId: 'all', type: 'all', search: '' };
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
    } else if (action === 'mark-chore-done') {
      const ch = state.chores.find(function (c) {
        return c.id === target.getAttribute('data-chore-id');
      });
      if (ch && ch.status === 'available') {
        ch.status = 'pending';
        ch.note = 'Отмечено выполненным — ожидает подтверждения родителя';
        render();
        showToast('Задание отправлено родителям на проверку');
      }
    } else if (action === 'approve-chore') {
      if (!isAdultMode()) {
        showToast('Подтверждать задания могут только родители');
        return;
      }
      const ch = state.chores.find(function (c) {
        return c.id === target.getAttribute('data-chore-id');
      });
      if (ch && ch.status === 'pending') {
        const kid = getMember(ch.childId);
        ch.status = 'done';
        ch.note = 'Подтверждено (' + getActiveMember().name + ')';
        kid.bonuses += ch.reward;
        if (state.treasuryReserves.bonusEmissionPool >= ch.reward) {
          state.treasuryReserves.bonusEmissionPool -= ch.reward;
        }
        state.blockHeight += 1;
        state.bonusLog.unshift({
          id: 'bl-' + Date.now(),
          childId: kid.id,
          dateLabel: 'Только что',
          text: 'Начислено за задание «' + ch.title + '» (' + getActiveMember().name + ')',
          delta: +ch.reward
        });
        render();
        showToast('Начислено +' + ch.reward + ' ★ для ' + kid.name);
      }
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
    } else if (changeKind === 'tx-filter-category') {
      state.txFilters.categoryId = el.value;
      render();
    } else if (changeKind === 'tx-filter-type') {
      state.txFilters.type = el.value;
      render();
    } else if (changeKind === 'save-tx-category') {
      const txId = el.getAttribute('data-tx-id');
      const tx = state.transactions.find(function (t) { return t.id === txId; });
      if (tx && CATEGORIES[el.value]) {
        tx.categoryId = el.value;
        state.editingCategoryTxId = null;
        render();
        showToast('Категория обновлена: ' + CATEGORIES[el.value].name);
      }
    } else if (changeKind === 'convert-dest') {
      state.convertDestination = el.value;
      render();
    }
  });

  document.addEventListener('input', function (e) {
    const el = e.target;
    const inputKind = el.getAttribute('data-input');
    if (!inputKind) return;

    if (inputKind === 'auth-pin-field') {
      state.auth.pinBuffer = String(el.value || '').replace(/[^0-9]/g, '').slice(0, 6);
      el.value = state.auth.pinBuffer;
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
        bonuses: 25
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
        bonuses: isChildRole ? 20 : 0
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
        bonuses: 0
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
      state.chores = [];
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
        bonuses: 0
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
        state.editingCommentTxId = null;
        render();
        showToast(tx.comment ? 'Комментарий к операции сохранён' : 'Комментарий удалён');
      }
    } else if (kind === 'add-chore') {
      const title = (form.elements.title.value || '').trim();
      const reward = Math.max(5, Number(form.elements.reward.value) || 50);
      if (!title) return;
      state.chores.unshift({
        id: 'ch-' + Date.now(),
        childId: state.kidsSelectedChildId,
        title: title,
        reward: reward,
        status: 'available',
        note: 'Назначено родителем (' + getActiveMember().name + ')'
      });
      render();
      showToast('Новое задание (+' + reward + ' ★) добавлено');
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
        amount: rub,
        title:
          'Конвертация ' +
          bonuses +
          ' ★ в рубли' +
          (state.convertDestination === 'piggy' ? ' (в копилку)' : ''),
        categoryId: 'bonus',
        comment: 'Обмен бонусов по курсу 1 ★ = ' + BONUS_RATE_RUB + ' ₽'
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
      const amount = roundCents(Number(form.elements.amount.value) || 0);
      const comment = (form.elements.comment.value || '').trim();
      if (from.id === to.id) {
        showToast('Выберите разных отправителя и получателя');
        return;
      }
      if (amount <= 0 || from.balance < amount) {
        showToast('Недостаточно средств на счёте отправителя');
        return;
      }
      from.balance = roundCents(from.balance - amount);
      to.balance = roundCents(to.balance + amount);
      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: makeTxHash(),
        blockHeight: state.blockHeight,
        dateIso: new Date(getEffectiveNowMs()).toISOString(),
        memberId: from.id,
        toMemberId: to.id,
        type: 'transfer',
        amount: amount,
        title: 'Перевод для ' + to.name + ' (от ' + from.name + ')',
        categoryId: 'transfer',
        comment: comment
      });
      closeModal();
      render();
      showToast('Перевод ' + formatRub(amount, false) + ' для ' + to.name + ' выполнен');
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
      const title = (form.elements.title.value || '').trim();
      const categoryId = form.elements.categoryId.value;
      const amount = roundCents(Number(form.elements.amount.value) || 0);
      const comment = (form.elements.comment.value || '').trim();
      const active = getActiveMember();
      if (!title || amount <= 0) return;
      if (txType === 'expense' && active.balance < amount) {
        showToast('Недостаточно средств на счёте ' + active.name);
        return;
      }
      if (txType === 'expense' && active.role === 'child' && active.dailyLimitRub) {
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
      active.balance = roundCents(
        txType === 'income' ? active.balance + amount : active.balance - amount
      );
      state.transactions.unshift({
        id: 'tx-' + Date.now(),
        txHash: makeTxHash(),
        blockHeight: state.blockHeight,
        dateIso: new Date(getEffectiveNowMs()).toISOString(),
        memberId: active.id,
        type: txType,
        amount: amount,
        title: title,
        categoryId: txType === 'income' ? 'income' : categoryId,
        comment: comment
      });
      closeModal();
      render();
      showToast('Операция «' + title + '» отражена в балансе, ленте и отчётах');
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

  function applyLocationHash() {
    const h = (window.location.hash || '').replace(/^#/, '');
    if (h === 'auth') {
      state.isAuthenticated = false;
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
