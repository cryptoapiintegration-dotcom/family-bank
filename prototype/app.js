(function () {
  'use strict';

  const BASE_NOW_ISO = '2026-12-16T12:00:00Z';
  const BASE_NOW_MS = Date.parse(BASE_NOW_ISO);
  const DAY_MS = 86400 * 1000;
  const YEAR_SEC = 365 * 86400;
  const BONUS_RATE_RUB = 5; // 1 бонус = 5 ₽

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
    income: { id: 'income', name: 'Доходы и поступления', color: '#16a34a' }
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

  function createInitialState() {
    return {
      activeScreen: 'dashboard',
      activeMemberId: 'alexey',
      lastParentId: 'alexey',
      lastChildId: 'timur',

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

      reportPeriod: 'month', // 'week' | 'month' | 'year'
      reportSlice: 'own', // 'own' | 'relatives'
      reportRelativeTarget: 'all_relatives', // 'all_relatives' | 'whole_family' | memberId

      kidsSelectedChildId: 'timur',
      convertBonusAmount: 100,
      convertDestination: 'wallet', // 'wallet' | 'piggy'

      selectedPiggyId: 'piggy-timur',

      members: [
        {
          id: 'alexey',
          name: 'Алексей',
          relation: 'Папа',
          role: 'parent',
          subtitle: 'Родитель • Админ домашнего узла',
          avatar: 'АС',
          color: '#2563eb',
          balance: 84500,
          bonuses: 0
        },
        {
          id: 'maria',
          name: 'Мария',
          relation: 'Мама',
          role: 'parent',
          subtitle: 'Родитель • Семейный бюджет',
          avatar: 'МС',
          color: '#7c3aed',
          balance: 62300,
          bonuses: 0
        },
        {
          id: 'timur',
          name: 'Тимур',
          relation: 'Сын, 12 лет',
          role: 'child',
          subtitle: 'Ребёнок • 6 класс',
          avatar: 'ТС',
          color: '#059669',
          balance: 4250,
          bonuses: 340
        },
        {
          id: 'sofia',
          name: 'София',
          relation: 'Дочь, 8 лет',
          role: 'child',
          subtitle: 'Ребёнок • 2 класс',
          avatar: 'СС',
          color: '#d97706',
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
        // Последние 7 дней (Неделя: 10–16 дек 2026)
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

        // Остальные операции текущего месяца (17 ноя – 9 дек 2026)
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
          type: 'income',
          amount: 145000,
          title: 'Поступление зарплаты на семейный счёт',
          categoryId: 'income',
          comment: 'Основное пополнение декабря'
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

        // Годовой срез (январь – октябрь 2026)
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

  /* ---------- Pure Utility & Domain Calculations (Single Source of Truth) ---------- */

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

  function isParentMode() {
    return getActiveMember().role === 'parent';
  }

  function computePiggyMetrics(piggy) {
    const nowMs = getEffectiveNowMs();
    const startMs = Date.parse(piggy.lastAccrualIso);
    const elapsedSec = Math.max(0, (nowMs - startMs) / 1000);
    const elapsedDays = elapsedSec / 86400;

    // Честный расчёт по реальному календарному времени (block.Time - last_accrual_ts)
    const pendingInterest = roundCents(
      piggy.principal * (piggy.annualRatePct / 100) * (elapsedSec / YEAR_SEC)
    );
    const dailyAccrual = roundCents((piggy.principal * (piggy.annualRatePct / 100)) / 365);

    // Сравнение с наивной блокчейн-моделью по числу блоков (при простое RPi блоки = 0)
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
    const cutoff = BASE_NOW_MS - 30 * DAY_MS;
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
    }, 3200);
  }

  function makeTxHash() {
    state.blockHeight += 1;
    const hex = (1000 + state.blockHeight * 37).toString(16).toUpperCase();
    return '0x' + hex + '...F' + (state.blockHeight % 99);
  }

  /* ---------- Header & Shell Rendering ---------- */

  const SCREEN_META = {
    dashboard: {
      title: 'Семейные балансы и обзор',
      subtitle: 'Общий бюджет семьи, счета родителей и детей, быстрые операции в локальной сети'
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

    // Nav active states & badges
    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      const target = btn.getAttribute('data-screen');
      btn.classList.toggle('active', target === state.activeScreen);
    });

    const pendingChoresCount = state.chores.filter(function (c) {
      return c.status === 'pending';
    }).length;
    const kidsBadge = document.getElementById('nav-kids-badge');
    if (kidsBadge) {
      kidsBadge.textContent = pendingChoresCount > 0 ? String(pendingChoresCount) : '★';
    }

    // Role switcher buttons
    document.querySelectorAll('.role-switch-btn').forEach(function (btn) {
      const role = btn.getAttribute('data-role');
      btn.classList.toggle('active', role === activeMember.role);
    });

    // Member avatar + select
    const avatarEl = document.getElementById('active-avatar');
    avatarEl.textContent = activeMember.avatar;
    avatarEl.style.background = activeMember.color;

    const selectEl = document.getElementById('profile-select');
    selectEl.innerHTML = state.members
      .map(function (m) {
        const roleTag = m.role === 'parent' ? 'Родитель' : 'Ребёнок';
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

    // Node status in sidebar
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
    const isParent = member.role === 'parent';
    return (
      '<div class="role-banner ' +
      (isParent ? 'parent-mode' : 'child-mode') +
      '" data-testid="role-banner">' +
      '<div>' +
      '<span class="role-banner-badge">' +
      (isParent ? 'Профиль: Родитель' : 'Профиль: Ребёнок') +
      '</span>' +
      'Вы смотрите интерфейс от лица <strong>' +
      escapeHtml(member.name) +
      ' (' +
      escapeHtml(member.relation) +
      ')</strong>. ' +
      (isParent
        ? 'Доступны переводы по всем счетам, выпуск бонусов ★, подтверждение детских заданий и настройка ставок копилок.'
        : 'Доступны свой счёт, отметка выполненных заданий, конвертация бонусов ★ в рубли, своя копилка и семейная статистика.') +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-shrink:0;">' +
      '<button type="button" class="btn btn-sm btn-outline" data-action="toggle-role">' +
      'Переключить на «' +
      (isParent ? 'Ребёнок' : 'Родитель') +
      '»' +
      '</button>' +
      '</div>' +
      '</div>'
    );
  }

  /* ---------- Screen 1: Dashboard (Семейные балансы) ---------- */

  function renderDashboard() {
    const summary = computeFamilySummary();
    const activeMember = getActiveMember();
    const isParent = activeMember.role === 'parent';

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
          '<div>' +
          '<div class="member-name">' +
          escapeHtml(m.name) +
          '<span class="member-role-pill ' +
          escapeHtml(m.role) +
          '">' +
          (m.role === 'parent' ? 'Родитель' : 'Ребёнок') +
          '</span>' +
          '</div>' +
          '<div class="member-sub">' +
          escapeHtml(m.relation) +
          (isCurrent ? ' • активный профиль' : '') +
          '</div>' +
          '</div>' +
          '</div>' +
          '<div>' +
          '<div class="member-balance-label">Доступно на счёте</div>' +
          '<div class="member-balance-val num">' +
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
        const sign = tx.type === 'income' || tx.type === 'bonus' ? '+' : tx.type === 'expense' ? '−' : '⇄ ';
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
          '<div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:700;">' +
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
      '<div class="hero-metric-label">Текущие счета (4)</div>' +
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
      '<h2 class="card-title">Быстрые действия</h2>' +
      '<p class="card-subtitle">Мгновенные операции внутри семейного реестра</p>' +
      '</div>' +
      '</div>' +
      '<div class="quick-actions-grid">' +
      '<button type="button" class="qa-btn" data-action="open-modal" data-modal="transfer">' +
      '<span class="qa-icon" style="background:var(--brand-50);color:var(--brand-700);">⇄</span>' +
      '<div><div class="qa-title">Перевод члену семьи</div><div class="qa-desc">Карманные деньги или перевод между счетами</div></div>' +
      '</button>' +
      (isParent
        ? '<button type="button" class="qa-btn" data-action="open-modal" data-modal="bonus">' +
          '<span class="qa-icon" style="background:var(--amber-100);color:var(--amber-700);">★</span>' +
          '<div><div class="qa-title">Начислить бонусы ребёнку</div><div class="qa-desc">Поощрение за учёбу, помощь по дому или прогресс</div></div>' +
          '</button>'
        : '<button type="button" class="qa-btn" data-action="navigate" data-screen="kids">' +
          '<span class="qa-icon" style="background:var(--amber-100);color:var(--amber-700);">★</span>' +
          '<div><div class="qa-title">Конвертировать мои бонусы (' +
          activeMember.bonuses +
          ' ★)</div><div class="qa-desc">Обменять заработанные звёзды на рубли по курсу 1 ★ = 5 ₽</div></div>' +
          '</button>') +
      '<button type="button" class="qa-btn" data-action="open-modal" data-modal="piggy">' +
      '<span class="qa-icon" style="background:var(--emerald-50);color:var(--emerald-700);">%</span>' +
      '<div><div class="qa-title">Пополнить копилку с процентами</div><div class="qa-desc">Отложить на цель с календарным начислением дохода</div></div>' +
      '</button>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="card-header" style="margin-bottom:10px;">' +
      '<h2 class="card-title">Счета членов семьи (родители и дети)</h2>' +
      '<span style="font-size:12px;color:var(--text-muted);">Нажмите на профиль вверху или кнопку карточки для фильтрации</span>' +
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
        if (f.memberId !== 'all' && tx.memberId !== f.memberId) return false;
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
                tx.type === 'income' || tx.type === 'bonus'
                  ? '+'
                  : tx.type === 'expense'
                  ? '−'
                  : '⇄ ';

              // Category cell (interactive inline select)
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

              // Comment cell (interactive inline input)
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
      '<p class="card-subtitle">Суммы зафиксированы в реестре FirmaChain, а категории и комментарии свободно редактируются в локальной БД рядом</p>' +
      '</div>' +
      '<button type="button" class="btn btn-primary" data-action="open-modal" data-modal="expense">+ Записать расход / доход</button>' +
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
      return { days: 7, label: 'Неделя (10–16 дек 2026)', shortLabel: '7 дней' };
    }
    if (period === 'year') {
      return { days: 365, label: 'Год (янв – дек 2026)', shortLabel: '365 дней' };
    }
    return { days: 30, label: 'Месяц (17 ноя – 16 дек 2026)', shortLabel: '30 дней' };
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
    if (period === 'week') {
      const labels = ['10 дек', '11 дек', '12 дек', '13 дек', '14 дек', '15 дек', '16 дек'];
      const sums = [0, 0, 0, 0, 0, 0, 0];
      expenses.forEach(function (tx) {
        const diffDays = Math.floor((BASE_NOW_MS - Date.parse(tx.dateIso)) / DAY_MS);
        const idx = 6 - Math.min(6, Math.max(0, diffDays));
        sums[idx] += tx.amount;
      });
      return labels.map(function (l, i) { return { label: l, value: sums[i] }; });
    }
    if (period === 'month') {
      const labels = ['Нед 1', 'Нед 2', 'Нед 3', 'Нед 4'];
      const sums = [0, 0, 0, 0];
      expenses.forEach(function (tx) {
        const diffDays = Math.floor((BASE_NOW_MS - Date.parse(tx.dateIso)) / DAY_MS);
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
    const cutoffMs = BASE_NOW_MS - pMeta.days * DAY_MS;

    const allPeriodExpenses = state.transactions.filter(function (tx) {
      return tx.type === 'expense' && Date.parse(tx.dateIso) >= cutoffMs;
    });

    const familyTotalPeriod = allPeriodExpenses.reduce(function (acc, tx) {
      return acc + tx.amount;
    }, 0);

    // Filter according to slice ('own' vs 'relatives')
    let sliceLabel = '';
    const sliceExpenses = allPeriodExpenses.filter(function (tx) {
      if (state.reportSlice === 'own') {
        sliceLabel = 'Свои траты (' + activeMember.name + ')';
        return tx.memberId === activeMember.id;
      }
      const target = state.reportRelativeTarget;
      if (target === 'all_relatives') {
        sliceLabel = 'Траты родных (без ' + activeMember.name + ')';
        return tx.memberId !== activeMember.id;
      }
      if (target === 'whole_family') {
        sliceLabel = 'Вся семья (все 4 участника)';
        return true;
      }
      const tm = getMember(target);
      sliceLabel = 'Траты: ' + tm.name + ' (' + tm.relation + ')';
      return tx.memberId === tm.id;
    });

    const sliceTotal = sliceExpenses.reduce(function (acc, tx) { return acc + tx.amount; }, 0);
    const avgPerDay = roundCents(sliceTotal / pMeta.days);
    const shareOfFamily =
      familyTotalPeriod > 0 ? Math.round((sliceTotal / familyTotalPeriod) * 1000) / 10 : 0;

    // Group by category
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

    // Member comparison across period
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
                escapeHtml(m.name + ' (' + (m.role === 'parent' ? m.relation : 'ребёнок') + ')') +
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
      '<div class="kpi-note">Вся семья за период: ' +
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
      '</h2><p class="card-subtitle">Изменение категории в Ленте сразу пересчитывает диаграмму</p></div>' +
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
      '<div><h2 class="card-title">Сравнение по членам семьи</h2><p class="card-subtitle">Все расходы семьи за ' +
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
    const activeMember = getActiveMember();
    const isParent = activeMember.role === 'parent';
    const children = state.members.filter(function (m) { return m.role === 'child'; });
    const child = getMember(state.kidsSelectedChildId);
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
          actionBtn = isParent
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
          '<div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">' +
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
      '<div style="display:flex;align-items:center;gap:10px;">' +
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
      (isParent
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
      (isParent
        ? '<form data-submit="add-chore" style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;">' +
          '<input type="text" name="title" class="filter-control" style="flex:1;min-width:180px;" placeholder="Новое задание от родителей..." required />' +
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
      '<div style="display:flex;gap:12px;font-size:12.5px;font-weight:600;color:var(--text-secondary);">' +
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
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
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
      '<strong>Честный календарный расчёт (Wall-Clock Time):</strong> домашний узел Raspberry Pi 4B работает с настройкой <code>create_empty_blocks = false</code> (не изнашивает SD-карту пустыми блоками ночью) и может быть выключен из розетки на день или на время отпуска. Проценты в «Семейном банке» считаются <strong>по разнице реальных календарных дат</strong> между операциями, а не по числу выпущенных блоков:' +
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

  function openModal(kind) {
    const backdrop = document.getElementById('modal-backdrop');
    const body = document.getElementById('modal-body');
    const active = getActiveMember();
    let html = '';

    if (kind === 'transfer') {
      const fromOpts = state.members
        .filter(function (m) { return active.role === 'parent' || m.id === active.id; })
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
      const toOpts = state.members
        .map(function (m) {
          const sel = m.id !== active.id && m.id === 'timur' ? ' selected' : '';
          return (
            '<option value="' +
            escapeHtml(m.id) +
            '"' +
            sel +
            '>' +
            escapeHtml(m.name + ' (' + m.relation + ')') +
            '</option>'
          );
        })
        .join('');

      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Перевод между счетами семьи</h3>' +
        '<form data-submit="modal-transfer">' +
        '<div class="form-field"><label>Со счёта</label><select name="fromId" class="form-input">' +
        fromOpts +
        '</select></div>' +
        '<div class="form-field"><label>Получатель</label><select name="toId" class="form-input">' +
        toOpts +
        '</select></div>' +
        '<div class="form-field"><label>Сумма перевода (₽)</label><input type="number" name="amount" class="form-input num" min="10" max="500000" value="1000" required /></div>' +
        '<div class="form-field"><label>Комментарий</label><input type="text" name="comment" class="form-input" placeholder="Например: Карманные деньги на неделю" value="Карманные деньги на неделю" /></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary">Отправить перевод</button>' +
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
        .filter(function (m) { return active.role === 'parent' || m.id === active.id; })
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
        '<div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;">Перед пополнением уже накопленные календарные проценты автоматически фиксируются и капитализируются в тело копилки.</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-emerald">Пополнить копилку</button>' +
        '</div>' +
        '</form>';
    } else if (kind === 'expense') {
      const catOpts = EXPENSE_CATEGORY_IDS.concat(['income'])
        .map(function (cid) {
          const c = CATEGORIES[cid];
          return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.name) + '</option>';
        })
        .join('');

      html =
        '<h3 class="card-title" style="font-size:17px;margin-bottom:14px;">Новая запись в семейный учёт</h3>' +
        '<form data-submit="modal-expense">' +
        '<div class="form-field"><label>Тип операции</label><select name="txType" class="form-input"><option value="expense">Расход (трата)</option><option value="income">Доход (пополнение)</option></select></div>' +
        '<div class="form-field"><label>Описание</label><input type="text" name="title" class="form-input" placeholder="Например: Покупка фруктов на рынке" required /></div>' +
        '<div class="form-field"><label>Категория</label><select name="categoryId" class="form-input">' +
        catOpts +
        '</select></div>' +
        '<div class="form-field"><label>Сумма (₽)</label><input type="number" name="amount" class="form-input num" min="1" max="1000000" value="850" required /></div>' +
        '<div class="form-field"><label>Комментарий</label><input type="text" name="comment" class="form-input" placeholder="Необязательная заметка для семьи" /></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">' +
        '<button type="button" class="btn btn-outline" data-action="close-modal">Отмена</button>' +
        '<button type="submit" class="btn btn-primary">Сохранить операцию</button>' +
        '</div>' +
        '</form>';
    }

    body.innerHTML = html;
    backdrop.hidden = false;
  }

  function closeModal() {
    const backdrop = document.getElementById('modal-backdrop');
    if (backdrop) backdrop.hidden = true;
  }

  /* ---------- Main Render Dispatcher ---------- */

  function render() {
    renderChrome();
    const container = document.getElementById('screen-container');
    if (state.activeScreen === 'transactions') {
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
    if (m.role === 'parent') {
      state.lastParentId = m.id;
    } else {
      state.lastChildId = m.id;
      state.kidsSelectedChildId = m.id;
      const childPiggy = state.piggyBanks.find(function (p) { return p.ownerId === m.id; });
      if (childPiggy) state.selectedPiggyId = childPiggy.id;
    }
  }

  function navigateTo(screen) {
    if (!SCREEN_META[screen]) return;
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
      setActiveMember(role === 'parent' ? state.lastParentId : state.lastChildId);
      render();
      showToast(
        'Включён профиль: ' +
          getActiveMember().name +
          ' (' +
          (role === 'parent' ? 'Родитель' : 'Ребёнок') +
          ')'
      );
      return;
    }

    const action = target.getAttribute('data-action');
    if (!action) return;

    if (action === 'navigate') {
      navigateTo(target.getAttribute('data-screen'));
    } else if (action === 'toggle-role') {
      const nextId = isParentMode() ? state.lastChildId : state.lastParentId;
      setActiveMember(nextId);
      render();
      showToast('Профиль переключён на: ' + getActiveMember().name);
    } else if (action === 'reset-demo') {
      state = createInitialState();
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
      if (!isParentMode()) {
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
        // Сервер был выключен всё время простоя — 0 пустых блоков, затем 1 новый блок при старте!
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

    if (inputKind === 'tx-filter-search') {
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

    if (kind === 'save-tx-comment') {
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
      const txType = form.elements.txType.value === 'income' ? 'income' : 'expense';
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
      showToast('Операция «' + title + '» добавлена в семейный учёт');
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

  // Boot
  const initialHash = (window.location.hash || '').replace(/^#/, '');
  if (SCREEN_META[initialHash]) {
    state.activeScreen = initialHash;
  }
  render();
})();
