// Demo data (Arabic, Lebanon): subscription plans, eight fictional companies across Lebanese cities
// (one place each, with lines, priced services, a map pin and profile details), one newly
// registered company waiting for plan approval, staff, customers, 30 days of simulated history
// (for reports, waiting estimates and the search ranking), live lines for today, and appointments
// in every state. Run on an empty database: `npm run db:reset`.
import { DateTime } from 'luxon';
import bcrypt from 'bcryptjs';
import { sql, and, eq } from 'drizzle-orm';
import { env } from '../../src/config/env.js';
import { db, pool } from '../../src/config/db.js';
import * as s from '../../src/models/schema/index.js';
import { insertOne, rows as rawRows, utcDate } from '../../src/models/db-helpers.js';
import { refreshStats } from '../../src/models/business.model.js';
import { randomToken, appointmentReference, ticketDisplayCode } from '../../src/utils/codes.js';

// The demo accounts have published passwords, so this must never run on a live site.
if (env.isProduction) {
  console.error('Refusing to load demo data in production. Use `npm run create-admin` instead.');
  process.exit(1);
}

/** Inserts one row and returns it as stored. */
const insert = (table, values) => insertOne(table, values);

const TZ = 'Asia/Beirut';
const NOW = DateTime.now().setZone(TZ);
const TODAY = NOW.toISODate();
const PLATFORM_FEE = '1.00'; // the platform's share added to every booking (Admin → Settings)

// ── Deterministic randomness (same data on every run) ─────────────
let state = 20261123;
const rand = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + rand() * (b - a);
const int = (a, b) => Math.floor(between(a, b + 1));
const pick = (list) => list[Math.floor(rand() * list.length)];
const chance = (p) => rand() < p;

const hash = (password) => bcrypt.hashSync(password, 10);
const local = (date, hhmm) => DateTime.fromISO(`${date}T${hhmm}`, { zone: TZ });
const money = (n) => Number(n).toFixed(2);

// ── Safety check ─────────────────────────────────────────────────
const [{ n }] = await rawRows(sql`select count(*) as n from users`);
if (Number(n) > 0) {
  console.error('The database already has data. Run `npm run db:reset` to rebuild it with demo data.');
  await pool.end();
  process.exit(1);
}

// ── Platform ─────────────────────────────────────────────────────
const admin = await insert(s.users, { role: 'platform_admin', name: 'إدارة المنصة', email: 'admin@dawri.test', phone: '+96170000001', passwordHash: hash('Admin@2026') });

await db.insert(s.platformSettings).values({
  id: 1,
  // Placeholder — the platform admin must replace it with the real Whish Money link (Admin → Settings).
  whishPaymentUrl: 'https://example.com/replace-with-platform-whish-link',
  paymentInstructions: 'بعد إتمام التحويل احتفظ بصورة الإيصال. يتم التحقق خلال ساعات العمل (9 صباحاً – 6 مساءً).',
  defaultHoldMinutes: 30,
  platformFee: PLATFORM_FEE,
  updatedById: admin.id,
});

// ── Plans (companies subscribe; the admin approves after checking the Whish transfer) ──
const plansData = {
  trial: { name: 'تجريبية مجانية', description: 'جرّب دوري مجاناً لمدة أسبوعين.', price: '0', currency: 'USD', durationDays: 14, sortOrder: 0 },
  basic: { name: 'الأساسية', description: 'للعيادات والمحلات الصغيرة.', price: '15.00', currency: 'USD', durationDays: 30, sortOrder: 1 },
  growth: { name: 'النمو', description: 'للمراكز التي تدير عدة طوابير وموظفين.', price: '39.00', currency: 'USD', durationDays: 30, sortOrder: 2 },
  enterprise: { name: 'المؤسسات', description: 'للمستشفيات والمراكز الكبيرة.', price: '99.00', currency: 'USD', durationDays: 30, sortOrder: 3 },
};
const plans = {};
for (const [key, data] of Object.entries(plansData)) plans[key] = await insert(s.plans, data);

/** Business row fields for an approved plan that started `daysAgo` days ago. */
const planFields = (plan, daysAgo) => ({
  planId: plan.id,
  planStartedAt: NOW.minus({ days: daysAgo }).toJSDate(),
  planExpiresAt: NOW.minus({ days: daysAgo }).plus({ days: plan.durationDays }).toJSDate(),
});

const weekdays = (from, to, open, close) => Array.from({ length: to - from + 1 }, (_, i) => ({ weekday: from + i, openTime: open, closeTime: close }));

// ── Companies: one place each, with its lines and the services booked on them ──
// `mood` sets how customers rate the company (so the ranking has a spread); `walkIns` is the daily
// range of people taking a number; `history: false` makes a brand-new company (no past activity).
const companiesData = [
  {
    plan: 'enterprise',
    planDaysAgo: 20,
    mood: 'good',
    business: {
      name: 'مستشفى الأرز التخصصي', slug: 'arz-hospital', category: 'hospital', phone: '+9611350000', whatsapp: '+96171350000',
      website: 'https://example.com/arz-hospital', instagram: 'arz.hospital', facebook: 'https://facebook.com/arz.hospital',
      description: 'مستشفى خاص متعدد الاختصاصات في قلب الحمرا. عيادات الأطفال والقلب بمواعيد مسبقة، والمختبر يستقبل دون موعد على مدار الساعة. خذ رقمك من البيت وتعال قبل دورك بربع ساعة.',
    },
    owner: { name: 'سامي حداد', email: 'owner@arz.test', phone: '+96171000001' },
    site: {
      city: 'بيروت', address: 'شارع الحمرا، بناية الأرز، الطابق الثاني', phone: '+9611350001', latitude: '33.896600', longitude: '35.482300',
      cancellationPolicyText: 'يمكن الإلغاء مجاناً قبل 24 ساعة. المبلغ غير مسترد عند الإلغاء المتأخر أو عدم الحضور.',
      hours: weekdays(1, 7, '00:00', '23:59'), // a hospital: open 24/7
    },
    lines: [
      {
        name: 'عيادة الأطفال', codePrefix: 'A', description: 'د. ريما سليمان — طب الأطفال', avgMinutesPerCustomer: 12, countersCount: 1, queuePolicy: 'interleave',
        slots: { minutes: 20, from: '09:00', to: '13:00', capacity: 1 },
        services: [
          { name: 'معاينة طب أطفال', price: '25.00', durationMinutes: 20, description: 'فحص عام، متابعة النمو والوزن، ووصفة إن لزم.' },
          { name: 'لقاحات الأطفال', price: '15.00', durationMinutes: 15, description: 'حسب الرزنامة الوطنية للقاحات. أحضر دفتر اللقاحات.' },
        ],
      },
      {
        name: 'عيادة القلب', codePrefix: 'C', description: 'د. وليد عساف — أمراض القلب', avgMinutesPerCustomer: 15, countersCount: 1, queuePolicy: 'booked_first',
        slots: { minutes: 30, from: '10:00', to: '14:00', capacity: 1 },
        services: [
          { name: 'استشارة أمراض القلب', price: '40.00', durationMinutes: 30 },
          { name: 'تخطيط القلب (ECG)', price: '30.00', durationMinutes: 20, description: 'مع قراءة الطبيب للنتيجة في اليوم نفسه.' },
        ],
      },
      { name: 'المختبر', codePrefix: 'L', description: 'فحوصات الدم والتحاليل — دون موعد', avgMinutesPerCustomer: 6, countersCount: 2, queuePolicy: 'fifo', slots: null, services: [] },
    ],
    operators: [
      { name: 'ريم خوري', email: 'reem@arz.test', phone: '+96171000002' },
      { name: 'جاد نصر', email: 'jad@arz.test', phone: '+96171000003' },
    ],
  },
  {
    plan: 'growth',
    planDaysAgo: 20,
    mood: 'mixed',
    business: {
      name: 'مركز النخبة لخدمات المعاملات', slug: 'nokhba-center', category: 'government', phone: '+9616430000', whatsapp: '+96176430000',
      description: 'ننجز معاملاتك الرسمية من الألف إلى الياء: جوازات السفر، إخراجات القيد، وتصديق المستندات لدى الوزارات.',
    },
    owner: { name: 'ليلى منصور', email: 'owner@nokhba.test', phone: '+96176000001' },
    site: {
      city: 'طرابلس', address: 'ساحة التل، قرب برج الساعة', phone: '+9616430001', latitude: '34.436700', longitude: '35.836200',
      allowReschedule: false,
      hours: weekdays(1, 5, '08:00', '15:00').concat([{ weekday: 6, openTime: '08:00', closeTime: '13:00' }]),
    },
    lines: [
      {
        name: 'المعاملات العامة', codePrefix: 'T', avgMinutesPerCustomer: 8, countersCount: 2, queuePolicy: 'interleave', walkIns: [16, 30],
        slots: { minutes: 15, from: '08:30', to: '13:30', capacity: 2 },
        services: [
          { name: 'تجديد جواز السفر', price: '10.00', durationMinutes: 15, description: 'نملأ الطلب ونتابعه حتى الاستلام. أحضر الهوية وصورتين.' },
          { name: 'إخراج قيد فردي', price: '5.00', durationMinutes: 10 },
        ],
      },
      {
        name: 'تصديق المستندات', codePrefix: 'D', avgMinutesPerCustomer: 6, countersCount: 1, queuePolicy: 'fifo', requireLogin: true,
        slots: { minutes: 15, from: '09:00', to: '12:00', capacity: 1 },
        services: [{ name: 'تصديق مستند لدى الخارجية', price: '7.00', durationMinutes: 15 }],
      },
    ],
    operators: [{ name: 'عمر الحسن', email: 'omar@nokhba.test', phone: '+96176000002' }],
  },
  {
    plan: 'basic',
    planDaysAgo: 20,
    mood: 'great',
    business: {
      name: 'عيادة د. سمير نصر لطب الأسنان', slug: 'dr-samir', category: 'dental', phone: '+9611200300', instagram: 'dr.samir.smile',
      description: 'طب وتجميل الأسنان للكبار والصغار. تنظيف، حشوات، تبييض وتقويم، بمعدات حديثة وتعقيم كامل.',
    },
    owner: { name: 'سمير نصر', email: 'owner@samir.test', phone: '+96178000001' },
    site: {
      city: 'بيروت', address: 'الأشرفية، شارع مونو، بناية الياسمين', phone: '+9611200301', latitude: '33.892000', longitude: '35.510500',
      cancellationPolicyText: 'الإلغاء مجاني قبل 12 ساعة.', cancellationCutoffHours: 12,
      hours: weekdays(1, 5, '09:00', '18:00').concat([{ weekday: 6, openTime: '09:00', closeTime: '14:00' }]),
    },
    lines: [
      {
        name: 'طب الأسنان', codePrefix: 'D', description: 'د. سمير نصر', avgMinutesPerCustomer: 20, countersCount: 1, queuePolicy: 'booked_first', walkIns: [4, 9],
        slots: { minutes: 30, from: '09:00', to: '17:00', capacity: 1 },
        services: [
          { name: 'فحص وتشخيص', price: '20.00', durationMinutes: 20 },
          { name: 'تنظيف وتلميع', price: '35.00', durationMinutes: 30 },
          { name: 'تبييض الأسنان', price: '120.00', durationMinutes: 60, description: 'جلسة تبييض بالضوء مع واقي للّثة.' },
        ],
      },
    ],
    operators: [],
  },
  {
    plan: 'growth',
    planDaysAgo: 25,
    mood: 'great',
    business: {
      name: 'مختبرات الشفاء', slug: 'shifa-lab', category: 'lab', phone: '+9619640000', whatsapp: '+96179640000', website: 'https://example.com/shifa',
      description: 'تحاليل طبية دقيقة ونتائج على هاتفك. احجز فحصك الصباحي واحضر صائماً في موعدك.',
    },
    owner: { name: 'رولا عازار', email: 'owner@shifa.test', phone: '+96179000001' },
    site: {
      city: 'جونية', address: 'الأوتوستراد البحري، مقابل الملعب البلدي', phone: '+9619640001', latitude: '33.980800', longitude: '35.617800',
      hours: weekdays(1, 5, '07:00', '16:00').concat([{ weekday: 6, openTime: '07:00', closeTime: '13:00' }]),
      holiday: { offsetDays: 9, reason: 'عطلة رسمية' },
    },
    lines: [
      {
        name: 'سحب الدم', codePrefix: 'S', avgMinutesPerCustomer: 5, countersCount: 2, queuePolicy: 'booked_first', walkIns: [18, 34],
        slots: { minutes: 15, from: '07:30', to: '11:30', capacity: 2 },
        services: [
          { name: 'فحص دم شامل', price: '45.00', durationMinutes: 10, description: 'تعداد دم، سكري، دهون، كلى وكبد. يتطلب صياماً 10 ساعات.' },
          { name: 'السكري التراكمي (HbA1c)', price: '12.00', durationMinutes: 5 },
          { name: 'فيتامين د', price: '18.00', durationMinutes: 5 },
        ],
      },
    ],
    operators: [{ name: 'إيلي حداد', email: 'elie@shifa.test', phone: '+96179000002' }],
  },
  {
    plan: 'basic',
    planDaysAgo: 18,
    mood: 'good',
    business: {
      name: 'صالون لمسة للحلاقة', slug: 'lamsa-barber', category: 'barber', phone: '+9617720000', instagram: 'lamsa.barber',
      description: 'حلاقة رجالية كلاسيكية وعصرية في صيدا. احجز كرسيك واختصر الانتظار.',
    },
    owner: { name: 'خالد البزري', email: 'owner@lamsa.test', phone: '+96170720001' },
    site: {
      city: 'صيدا', address: 'شارع رياض الصلح، قرب ساحة النجمة', phone: '+9617720001', latitude: '33.560600', longitude: '35.375600',
      cancellationCutoffHours: 2,
      hours: weekdays(1, 6, '10:00', '21:00'),
    },
    lines: [
      {
        name: 'الحلاقة', codePrefix: 'H', avgMinutesPerCustomer: 25, countersCount: 2, queuePolicy: 'interleave', walkIns: [6, 14],
        slots: { minutes: 30, from: '11:00', to: '20:00', capacity: 1 },
        services: [
          { name: 'قص شعر', price: '8.00', durationMinutes: 30 },
          { name: 'حلاقة ذقن', price: '5.00', durationMinutes: 15 },
          { name: 'قص شعر وذقن', price: '12.00', durationMinutes: 45 },
        ],
      },
    ],
    operators: [],
  },
  {
    plan: 'basic',
    planDaysAgo: 22,
    mood: 'mixed',
    business: {
      name: 'مركز زحلة لصيانة السيارات', slug: 'zahle-auto', category: 'car', phone: '+9618810000', whatsapp: '+96171810000',
      description: 'صيانة دورية وفحص كمبيوتر لكل أنواع السيارات. احجز موعدك وننجز السيارة وأنت تشرب قهوتك.',
    },
    owner: { name: 'طوني معلوف', email: 'owner@zahle.test', phone: '+96171810001' },
    site: {
      city: 'زحلة', address: 'طريق الشتورة، قرب جسر البردوني', phone: '+9618810001', latitude: '33.846300', longitude: '35.902000',
      hours: weekdays(1, 5, '08:00', '17:00').concat([{ weekday: 6, openTime: '08:00', closeTime: '14:00' }]),
    },
    lines: [
      {
        name: 'الصيانة السريعة', codePrefix: 'M', avgMinutesPerCustomer: 30, countersCount: 3, queuePolicy: 'booked_first', walkIns: [3, 8],
        slots: { minutes: 60, from: '08:00', to: '15:00', capacity: 2 },
        services: [
          { name: 'تغيير زيت وفلتر', price: '35.00', durationMinutes: 30 },
          { name: 'فحص كمبيوتر', price: '20.00', durationMinutes: 30 },
          { name: 'فحص الفرامل', price: '15.00', durationMinutes: 45 },
        ],
      },
    ],
    operators: [],
  },
  {
    // Just joined: no reviews or bookings yet, so search shows it as "new".
    plan: 'trial',
    planDaysAgo: 1,
    history: false,
    business: {
      name: 'صالون ريتا للتجميل', slug: 'rita-beauty', category: 'beauty', phone: '+9619540000', instagram: 'rita.beauty.jbeil',
      description: 'تصفيف، صبغة وعناية بالأظافر في جبيل القديمة.',
    },
    owner: { name: 'ريتا شديد', email: 'owner@rita.test', phone: '+96170540001' },
    site: {
      city: 'جبيل', address: 'السوق القديم، قرب القلعة', phone: '+9619540001', latitude: '34.120900', longitude: '35.646800',
      hours: weekdays(2, 6, '10:00', '19:00'),
    },
    lines: [
      {
        name: 'الصالون', codePrefix: 'R', avgMinutesPerCustomer: 40, countersCount: 2, queuePolicy: 'booked_first',
        slots: { minutes: 45, from: '10:00', to: '18:00', capacity: 1 },
        services: [
          { name: 'قص وتصفيف', price: '25.00', durationMinutes: 45 },
          { name: 'سشوار', price: '12.00', durationMinutes: 30 },
          { name: 'مانيكير', price: '15.00', durationMinutes: 45 },
        ],
      },
    ],
    operators: [],
  },
  {
    plan: 'growth',
    planDaysAgo: 28,
    mood: 'good',
    business: {
      name: 'عيادات الجنوب الطبية', slug: 'janoub-clinics', category: 'clinic', phone: '+9617340000',
      description: 'طب عام وطب نسائي في النبطية، مع مواعيد مسائية للعاملين.',
    },
    owner: { name: 'حسين فقيه', email: 'owner@janoub.test', phone: '+96170340001' },
    site: {
      city: 'النبطية', address: 'الشارع العام، بناية الصحة', phone: '+9617340001', latitude: '33.377800', longitude: '35.483600',
      hours: weekdays(1, 5, '08:00', '20:00').concat([{ weekday: 6, openTime: '08:00', closeTime: '14:00' }]),
    },
    lines: [
      {
        name: 'الطب العام', codePrefix: 'G', avgMinutesPerCustomer: 10, countersCount: 2, queuePolicy: 'interleave', walkIns: [12, 24],
        slots: { minutes: 15, from: '08:30', to: '12:30', capacity: 2 },
        services: [{ name: 'معاينة طب عام', price: '15.00', durationMinutes: 15 }],
      },
      {
        name: 'الطب النسائي', codePrefix: 'W', description: 'د. منى صبرا', avgMinutesPerCustomer: 20, countersCount: 1, queuePolicy: 'booked_first', walkIns: [3, 7],
        slots: { minutes: 30, from: '15:00', to: '19:00', capacity: 1 },
        services: [
          { name: 'معاينة نسائية', price: '30.00', durationMinutes: 30 },
          { name: 'صورة صوتية (Echo)', price: '35.00', durationMinutes: 30 },
        ],
      },
    ],
    operators: [{ name: 'زينب شرف الدين', email: 'zeinab@janoub.test', phone: '+96170340002' }],
  },
];

const customersData = [
  ['محمد عيتاني', '+96170123401'],
  ['فاطمة الزين', '+96170123402'],
  ['علي حمود', '+96170123403'],
  ['نور الهدى قاسم', '+96170123404'],
  ['كريم شمس', '+96170123405'],
  ['مايا سعادة', '+96170123406'],
  ['حسن بزي', '+96170123407'],
  ['لينا عبود', '+96170123408'],
  ['طارق ضاهر', '+96170123409'],
  ['رنا فرحات', '+96170123410'],
  ['جورج معلوف', '+96170123411'],
  ['سارة يموت', '+96170123412'],
];
const customers = [];
for (const [name, phone] of customersData) {
  customers.push(await insert(s.users, { role: 'customer', name, phone, phoneVerifiedAt: NOW.minus({ days: 40 }).toJSDate() }));
}
const demoCustomer = customers[0];

const guestNames = ['أبو أحمد', 'أم خليل', 'زياد', 'هالة', 'منى', 'يوسف', 'سمير', 'ديانا', 'إيلي', 'رامي', 'خديجة', 'وسام', 'ميشال', 'بلال', 'جنى'];

const allLines = []; // { line, branch, business, hours, slots, services, walkIns, company }
const owners = {};
for (const data of companiesData) {
  const plan = plans[data.plan];
  const business = await insert(s.businesses, { ...data.business, ...planFields(plan, data.planDaysAgo) });
  const owner = await insert(s.users, { role: 'business_owner', ...data.owner, passwordHash: hash('Owner@2026'), businessId: business.id });
  owners[business.slug] = owner;
  // The request that the admin approved when the plan started (shown in the owner's plan history).
  await db.insert(s.planRequests).values({
    businessId: business.id,
    planId: plan.id,
    requestedById: owner.id,
    amount: plan.price,
    currency: plan.currency,
    status: 'approved',
    transactionRef: Number(plan.price) > 0 ? `WH-${business.id}${plan.id}2026` : null,
    reviewedById: Number(plan.price) > 0 ? admin.id : null,
    reviewedAt: NOW.minus({ days: data.planDaysAgo }).toJSDate(),
    createdAt: NOW.minus({ days: data.planDaysAgo, hours: 3 }).toJSDate(),
  });

  // The company's one place of business (named like the company; customers never see "branch").
  const { hours, holiday, ...siteFields } = data.site;
  const branch = await insert(s.branches, { ...siteFields, businessId: business.id, name: business.name, slug: business.slug, timezone: TZ, displayToken: randomToken() });
  await db.insert(s.branchHours).values(hours.map((h) => ({ ...h, branchId: branch.id })));
  if (holiday) await db.insert(s.branchHolidays).values({ branchId: branch.id, date: NOW.plus({ days: holiday.offsetDays }).toISODate(), reason: holiday.reason });

  let serviceOrder = 0;
  for (const [index, l] of data.lines.entries()) {
    const { slots, services: servicesData, walkIns, ...lineFields } = l;
    const line = await insert(s.lines, { ...lineFields, businessId: business.id, branchId: branch.id, sortOrder: index, displayToken: randomToken() });
    const services = [];
    for (const svc of servicesData) {
      services.push(await insert(s.services, { ...svc, businessId: business.id, branchId: branch.id, lineId: line.id, sortOrder: serviceOrder++ }));
    }
    allLines.push({ line, branch, business, hours, slots, services, walkIns: walkIns ?? [10, 26], company: data });
  }

  for (const op of data.operators) {
    const operator = await insert(s.users, { role: 'branch_operator', ...op, passwordHash: hash('Operator@2026'), businessId: business.id });
    await db.insert(s.operatorBranches).values({ userId: operator.id, branchId: branch.id });
  }
}

// A company that registered today, paid, and waits for the admin to approve its plan.
{
  const business = await insert(s.businesses, { name: 'صالون زهرة للتجميل', slug: 'zahra-salon', category: 'beauty', phone: '+9613555000' });
  const owner = await insert(s.users, { role: 'business_owner', name: 'زهرة خليل', email: 'owner@zahra.test', phone: '+9613555001', passwordHash: hash('Owner@2026'), businessId: business.id });
  const branch = await insert(s.branches, { businessId: business.id, name: business.name, slug: business.slug, city: 'بيروت', timezone: TZ, displayToken: randomToken() });
  await db.insert(s.branchHours).values(weekdays(1, 6, '09:00', '17:00').map((h) => ({ ...h, branchId: branch.id })));
  await insert(s.lines, { businessId: business.id, branchId: branch.id, name: 'الدور العام', codePrefix: 'A', displayToken: randomToken() });
  await db.insert(s.planRequests).values({
    businessId: business.id,
    planId: plans.basic.id,
    requestedById: owner.id,
    amount: plans.basic.price,
    currency: plans.basic.currency,
    transactionRef: 'WH-55120934',
    createdAt: NOW.minus({ minutes: 40 }).toJSDate(),
  });
}

// ── Helpers to create rows ───────────────────────────────────────
const counters = new Map(); // `${lineId}|${date}` → last number
function nextNumber(lineId, date) {
  const key = `${lineId}|${date}`;
  const value = (counters.get(key) ?? 0) + 1;
  counters.set(key, value);
  return value;
}

const slotCache = new Map(); // `${lineId}|${iso}` → slot row
async function ensureSlot(entry, startsAt, minutes, capacity = 1) {
  const key = `${entry.line.id}|${startsAt.toISO()}`;
  if (slotCache.has(key)) return slotCache.get(key);
  await db
    .insert(s.appointmentSlots)
    .ignore()
    .values({
      businessId: entry.line.businessId,
      branchId: entry.line.branchId,
      lineId: entry.line.id,
      startsAt: startsAt.toJSDate(),
      localDate: startsAt.toISODate(),
      localTime: startsAt.toFormat('HH:mm'),
      durationMinutes: minutes,
      capacity,
    });
  const [slot] = await db
    .select()
    .from(s.appointmentSlots)
    .where(and(eq(s.appointmentSlots.lineId, entry.line.id), eq(s.appointmentSlots.startsAt, startsAt.toJSDate())));
  slotCache.set(key, slot);
  return slot;
}

async function reserve(slot) {
  await db.execute(sql`update appointment_slots set reserved_count = reserved_count + 1 where id = ${slot.id}`);
}

/** Estimate range exactly like estimate.service ("configured" method). */
function estimateAtJoin(ahead, line) {
  const pace = line.avgMinutesPerCustomer / line.countersCount;
  const mid = ahead * pace + pace / 2;
  let low = mid * 0.6;
  let high = mid * 1.7;
  if (high > 15) return [Math.floor(low / 5) * 5, Math.ceil(high / 5) * 5];
  return [Math.floor(low), Math.max(Math.ceil(high), Math.floor(low) + 1)];
}

/** An appointment for one of the line's services, with the price snapshot taken at booking. */
async function createAppointment(entry, slot, customer, fields, service = pick(entry.services)) {
  return insert(s.appointments, {
    reference: appointmentReference(),
    slotId: slot.id,
    businessId: entry.line.businessId,
    branchId: entry.line.branchId,
    lineId: entry.line.id,
    customerId: customer.id,
    startsAt: slot.startsAt,
    localDate: slot.localDate,
    localTime: slot.localTime,
    serviceId: service.id,
    serviceName: service.name,
    servicePrice: service.price,
    platformFee: PLATFORM_FEE,
    amountDue: money(Number(service.price) + Number(PLATFORM_FEE)),
    currency: 'USD',
    feeType: 'full',
    ...fields,
  });
}

const txRef = () => `WH${int(10000000, 99999999)}`;

async function addEvents(appointmentId, events) {
  if (events.length) await db.insert(s.appointmentEvents).values(events.map((e) => ({ appointmentId, ...e })));
}

const reviewComments = {
  5: ['خدمة ممتازة والانتظار كان أقل من المتوقع', 'التنبيه على الهاتف وصلني في الوقت المناسب، شكراً', 'منظم جداً، أنصح به', 'الطاقم لطيف والموعد التزم بالوقت'],
  4: ['تجربة جيدة، تأخير بسيط عن الموعد', 'جيد جداً لكن المكان كان مزدحماً', 'سهل الحجز والدفع'],
  3: ['مقبول، الانتظار كان أطول من التقدير', 'الخدمة جيدة لكن الموقف صعب'],
  2: ['تأخروا كثيراً عن موعدي'],
  1: ['لم يتم الالتزام بالموعد إطلاقاً'],
};
const ownerReplies = ['شكراً لملاحظتك، نسعد بخدمتك دائماً', 'نعتذر عن التأخير وسنعمل على تحسين التنظيم.', 'شكراً لثقتكم بنا!'];
// Cumulative chances of 5, 4, 3 and 2 stars (the rest is 1 star).
const moods = { great: [0.72, 0.94, 0.99, 1], good: [0.5, 0.8, 0.92, 0.97], mixed: [0.28, 0.55, 0.78, 0.9] };
const ratingFor = (mood) => {
  const r = rand();
  const [p5, p4, p3, p2] = moods[mood] ?? moods.good;
  return r < p5 ? 5 : r < p4 ? 4 : r < p3 ? 3 : r < p2 ? 2 : 1;
};

// ── 30 days of history ───────────────────────────────────────────
console.log('Simulating 30 days of activity…');
const isOpenDay = (entry, date) => entry.hours.some((h) => h.weekday === DateTime.fromISO(date).weekday);
const hoursOf = (entry, date) => {
  const h = entry.hours.find((x) => x.weekday === DateTime.fromISO(date).weekday);
  // The 24/7 hospital still has a realistic "busy window" for clinics.
  return h.openTime === '00:00' ? { open: '08:00', close: '15:00' } : { open: h.openTime, close: h.closeTime };
};

let reviewsCount = 0;
for (let back = 30; back >= 1; back -= 1) {
  const date = NOW.minus({ days: back }).toISODate();
  for (const entry of allLines) {
    if (entry.company.history === false || !isOpenDay(entry, date)) continue;
    const { line } = entry;
    const { open, close } = hoursOf(entry, date);
    const openAt = local(date, open);
    const lastJoin = local(date, close).minus({ minutes: 50 });
    const arrivals = [];

    // Appointments of that day (from slots).
    if (entry.slots && entry.services.length) {
      const count = int(2, 5);
      const used = new Set();
      for (let i = 0; i < count; i += 1) {
        const startMin = int(0, Math.floor((local(date, entry.slots.to).diff(local(date, entry.slots.from), 'minutes').minutes - entry.slots.minutes) / entry.slots.minutes)) * entry.slots.minutes;
        const startsAt = local(date, entry.slots.from).plus({ minutes: startMin });
        if (used.has(startsAt.toISO())) continue;
        used.add(startsAt.toISO());
        const slot = await ensureSlot(entry, startsAt, entry.slots.minutes, entry.slots.capacity);
        const customer = pick(customers);
        const roll = rand();
        const status = roll < 0.72 ? 'completed' : roll < 0.82 ? 'no_show' : roll < 0.93 ? 'cancelled' : 'expired';
        const paid = status === 'completed' || status === 'no_show' || (status === 'cancelled' && chance(0.5));
        const bookedAt = startsAt.minus({ days: int(1, 6), hours: int(0, 8) });
        const confirmedAt = bookedAt.plus({ hours: int(1, 6) });
        const a = await createAppointment(entry, slot, customer, {
          status,
          paymentStatus: paid ? 'confirmed' : 'unpaid',
          paymentConfirmedById: paid ? admin.id : null,
          paymentConfirmedAt: paid ? confirmedAt.toJSDate() : null,
          confirmedAt: paid ? confirmedAt.toJSDate() : null,
          cancelledAt: status === 'cancelled' ? confirmedAt.plus({ hours: 5 }).toJSDate() : null,
          cancelledById: status === 'cancelled' ? customer.id : null,
          expiredAt: status === 'expired' ? bookedAt.plus({ minutes: 30 }).toJSDate() : null,
          noShowAt: status === 'no_show' ? startsAt.plus({ hours: 8 }).toJSDate() : null,
          reminderSentAt: paid && status !== 'cancelled' ? startsAt.minus({ minutes: 15 }).toJSDate() : null,
          createdAt: bookedAt.toJSDate(),
        });
        if (status !== 'expired') await reserve(slot);
        if (paid) {
          await db.insert(s.paymentSubmissions).values({
            appointmentId: a.id,
            customerId: customer.id,
            transactionRef: txRef(),
            status: 'confirmed',
            reviewedById: admin.id,
            reviewedAt: confirmedAt.toJSDate(),
            createdAt: bookedAt.plus({ minutes: 12 }).toJSDate(),
          });
        }
        const events = [{ type: 'held', actorUserId: customer.id, createdAt: bookedAt.toJSDate() }];
        if (paid) {
          events.push({ type: 'payment_submitted', actorUserId: customer.id, createdAt: bookedAt.plus({ minutes: 12 }).toJSDate() });
          events.push({ type: 'payment_confirmed', actorUserId: admin.id, createdAt: confirmedAt.toJSDate() });
        }
        if (status === 'expired') events.push({ type: 'expired', createdAt: bookedAt.plus({ minutes: 30 }).toJSDate() });
        if (status === 'cancelled') events.push({ type: 'cancelled', actorUserId: customer.id, createdAt: confirmedAt.plus({ hours: 5 }).toJSDate() });
        if (status === 'no_show') events.push({ type: 'no_show', createdAt: startsAt.plus({ hours: 8 }).toJSDate() });
        await addEvents(a.id, events);

        if (status === 'completed') {
          arrivals.push({ appointment: a, customer, joinedAt: startsAt.minus({ minutes: int(5, 20) }), priorityGroup: 'appointment', sortAt: startsAt });
          if (chance(0.4)) {
            const rating = ratingFor(entry.company.mood);
            await db.insert(s.reviews).values({
              appointmentId: a.id,
              businessId: a.businessId,
              branchId: a.branchId,
              lineId: a.lineId,
              customerId: customer.id,
              rating,
              comment: pick(reviewComments[rating]),
              ownerReply: chance(0.4) ? pick(ownerReplies) : null,
              repliedAt: null,
              createdAt: startsAt.plus({ hours: 3 }).toJSDate(),
            });
            reviewsCount += 1;
          }
        }
      }
    }

    // Walk-ins
    const walkIns = int(...entry.walkIns);
    const windowMinutes = lastJoin.diff(openAt, 'minutes').minutes;
    for (let i = 0; i < walkIns; i += 1) {
      const joinedAt = openAt.plus({ minutes: between(0, windowMinutes) });
      const customer = chance(0.4) ? pick(customers) : null;
      arrivals.push({ customer, guestName: customer ? null : pick(guestNames), joinedAt, priorityGroup: 'walk_in', sortAt: joinedAt });
    }
    arrivals.sort((x, y) => x.joinedAt - y.joinedAt);

    // Serve them with N counters (first come, first served is close enough for history).
    const free = Array.from({ length: line.countersCount }, () => openAt.plus({ minutes: 5 }));
    for (const arrival of arrivals) {
      free.sort((x, y) => x - y);
      const start = DateTime.max(arrival.joinedAt.plus({ minutes: 1 }), free[0]);
      const skipped = !arrival.appointment && chance(0.07);
      const duration = skipped ? 2 : line.avgMinutesPerCustomer * between(0.6, 1.45);
      arrival.calledAt = start;
      arrival.doneAt = start.plus({ minutes: duration });
      arrival.skipped = skipped;
      free[0] = arrival.doneAt;
    }
    const rows = arrivals.map((arrival) => {
      const ahead = arrivals.filter((o) => o.joinedAt < arrival.joinedAt && o.calledAt > arrival.joinedAt).length;
      const [low, high] = estimateAtJoin(ahead, line);
      const number = nextNumber(line.id, date);
      return {
        businessId: line.businessId,
        branchId: line.branchId,
        lineId: line.id,
        serviceDate: date,
        number,
        displayCode: ticketDisplayCode(line.codePrefix, number),
        source: arrival.appointment ? 'appointment' : 'walk_in',
        appointmentId: arrival.appointment?.id ?? null,
        customerId: arrival.customer?.id ?? null,
        guestName: arrival.guestName ?? null,
        phone: arrival.customer?.phone ?? null,
        priorityGroup: arrival.priorityGroup,
        sortAt: arrival.sortAt.toJSDate(),
        status: arrival.skipped ? 'skipped' : 'completed',
        joinedAt: arrival.joinedAt.toJSDate(),
        firstCalledAt: arrival.calledAt.toJSDate(),
        lastCalledAt: arrival.calledAt.toJSDate(),
        counterLabel: line.countersCount > 1 ? `شباك ${int(1, line.countersCount)}` : 'العيادة',
        completedAt: arrival.skipped ? null : arrival.doneAt.toJSDate(),
        closedAt: arrival.skipped ? arrival.doneAt.toJSDate() : null,
        trackingToken: randomToken(),
        approachAlertedAt: arrival.customer ? arrival.calledAt.minus({ minutes: 15 }).toJSDate() : null,
        estimateLowMin: low,
        estimateHighMin: high,
        estimateMethod: 'configured',
        actualWaitSeconds: Math.round(arrival.calledAt.diff(arrival.joinedAt, 'seconds').seconds),
      };
    });
    if (rows.length) await db.insert(s.queueTickets).values(rows);
    // Completed appointments were checked in through the line.
    for (const arrival of arrivals.filter((x) => x.appointment)) {
      await db
        .update(s.appointments)
        .set({ checkedInAt: arrival.joinedAt.toJSDate(), completedAt: arrival.doneAt.toJSDate() })
        .where(sql`id = ${arrival.appointment.id}`);
      await addEvents(arrival.appointment.id, [
        { type: 'checked_in', actorUserId: arrival.customer.id, createdAt: arrival.joinedAt.toJSDate() },
        { type: 'completed', createdAt: arrival.doneAt.toJSDate() },
      ]);
    }
  }
}

// ── Future free slots (next 21 days) ─────────────────────────────
console.log('Publishing free appointment slots…');
for (const entry of allLines) {
  if (!entry.slots) continue; // the lab works without appointments (shows the "no dates" state)
  const { slots: cfg } = entry;
  const holiday = entry.company.site.holiday;
  const rows = [];
  for (let ahead = 0; ahead <= 21; ahead += 1) {
    const date = NOW.plus({ days: ahead }).toISODate();
    if (!isOpenDay(entry, date)) continue;
    if (holiday && ahead === holiday.offsetDays) continue;
    for (let at = local(date, cfg.from); at.plus({ minutes: cfg.minutes }) <= local(date, cfg.to); at = at.plus({ minutes: cfg.minutes })) {
      if (at <= NOW.plus({ minutes: 60 })) continue;
      rows.push({
        businessId: entry.line.businessId,
        branchId: entry.line.branchId,
        lineId: entry.line.id,
        startsAt: at.toJSDate(),
        localDate: date,
        localTime: at.toFormat('HH:mm'),
        durationMinutes: cfg.minutes,
        capacity: cfg.capacity,
      });
    }
  }
  if (rows.length) await db.insert(s.appointmentSlots).ignore().values(rows);
}

/** n-th free slot of a line, `daysAhead` days from now. */
async function futureSlot(entry, daysAhead, nth = 0) {
  const date = NOW.plus({ days: daysAhead }).toISODate();
  const [row] = await rawRows(sql`
    select * from appointment_slots
    where line_id = ${entry.line.id} and local_date >= ${date} and is_open and reserved_count < capacity and starts_at > now()
    order by starts_at limit 1 offset ${nth}`);
  // Raw queries return timestamps as UTC strings — convert for the typed insert.
  return row && { id: row.id, startsAt: utcDate(row.starts_at), localDate: row.local_date, localTime: row.local_time };
}

const byName = (companySlug, lineName) => allLines.find((e) => e.business.slug === companySlug && e.line.name === lineName);
const pediatrics = byName('arz-hospital', 'عيادة الأطفال');
const cardiology = byName('arz-hospital', 'عيادة القلب');
const lab = byName('arz-hospital', 'المختبر');
const tripoli = byName('nokhba-center', 'المعاملات العامة');
const dental = byName('dr-samir', 'طب الأسنان');
const shifa = byName('shifa-lab', 'سحب الدم');
const barber = byName('lamsa-barber', 'الحلاقة');
const garage = byName('zahle-auto', 'الصيانة السريعة');
const general = byName('janoub-clinics', 'الطب العام');

// ── Upcoming appointments in every state ─────────────────────────
console.log('Creating upcoming appointments…');
async function upcoming(entry, customer, daysAhead, nth, kind, service) {
  const slot = await futureSlot(entry, daysAhead, nth);
  if (!slot) return null;
  const bookedAt = NOW.minus({ hours: int(2, 30) });
  const base = { createdAt: bookedAt.toJSDate() };
  let fields;
  if (kind === 'confirmed') {
    fields = { ...base, status: 'confirmed', paymentStatus: 'confirmed', paymentConfirmedById: admin.id, paymentConfirmedAt: bookedAt.plus({ hours: 1 }).toJSDate(), confirmedAt: bookedAt.plus({ hours: 1 }).toJSDate() };
  } else if (kind === 'awaiting') {
    fields = { ...base, status: 'held', paymentStatus: 'awaiting_verification', holdExpiresAt: null };
  } else {
    fields = { ...base, createdAt: NOW.minus({ minutes: 5 }).toJSDate(), status: 'held', paymentStatus: 'unpaid', holdExpiresAt: NOW.plus({ minutes: 25 }).toJSDate() };
  }
  const a = await createAppointment(entry, slot, customer, fields, service);
  await reserve(slot);
  const events = [{ type: 'held', actorUserId: customer.id, createdAt: fields.createdAt }];
  if (kind !== 'held') {
    const submittedAt = bookedAt.plus({ minutes: 10 });
    await db.insert(s.paymentSubmissions).values({
      appointmentId: a.id,
      customerId: customer.id,
      transactionRef: txRef(),
      status: kind === 'confirmed' ? 'confirmed' : 'pending',
      reviewedById: kind === 'confirmed' ? admin.id : null,
      reviewedAt: kind === 'confirmed' ? bookedAt.plus({ hours: 1 }).toJSDate() : null,
      createdAt: submittedAt.toJSDate(),
    });
    events.push({ type: 'payment_submitted', actorUserId: customer.id, createdAt: submittedAt.toJSDate() });
    if (kind === 'confirmed') events.push({ type: 'payment_confirmed', actorUserId: admin.id, createdAt: bookedAt.plus({ hours: 1 }).toJSDate() });
  }
  await addEvents(a.id, events);
  return a;
}

// Demo customer (محمد): one confirmed heart consultation, one waiting for the admin's verification.
const demoConfirmed = await upcoming(cardiology, demoCustomer, 2, 0, 'confirmed', cardiology.services[0]);
await upcoming(pediatrics, demoCustomer, 4, 1, 'awaiting', pediatrics.services[0]);
// Others: a fresh unpaid hold and more submissions for the admin queue.
await upcoming(tripoli, customers[1], 1, 0, 'held');
await upcoming(tripoli, customers[2], 3, 2, 'awaiting');
await upcoming(shifa, customers[3], 2, 3, 'awaiting');
await upcoming(dental, customers[4], 3, 0, 'awaiting', dental.services[2]);
await upcoming(barber, customers[4], 1, 1, 'confirmed');
for (const [i, entry] of [pediatrics, cardiology, shifa, tripoli, dental, garage, general].entries()) {
  for (let k = 0; k < 3; k += 1) await upcoming(entry, customers[5 + ((i + k) % 7)], 1 + k, 4 + k, 'confirmed');
}

// Notes with different visibility on the demo customer's confirmed appointment.
if (demoConfirmed) {
  const [hamraOperator] = await rawRows(sql`select id from users where email = 'reem@arz.test'`);
  await db.insert(s.notes).values([
    { businessId: demoConfirmed.businessId, branchId: demoConfirmed.branchId, appointmentId: demoConfirmed.id, authorId: demoCustomer.id, kind: 'customer', body: 'أرجو إحضار نتائج تخطيط القلب السابق إن لزم.' },
    { businessId: demoConfirmed.businessId, branchId: demoConfirmed.branchId, appointmentId: demoConfirmed.id, authorId: hamraOperator.id, kind: 'shared', body: 'نعم، يرجى إحضار التخطيط السابق وقائمة الأدوية الحالية. الحضور قبل الموعد بـ 15 دقيقة.' },
    { businessId: demoConfirmed.businessId, branchId: demoConfirmed.branchId, appointmentId: demoConfirmed.id, authorId: hamraOperator.id, kind: 'internal', body: 'ملاحظة داخلية: المريض لديه حساسية من البنسلين — لا تظهر للزبون.' },
  ]);
}

// ── Today's live lines (the hospital is open 24/7) ───────────────
console.log('Filling today\'s live lines…');
async function liveLine(entry, { served, called, waiting, includeDemo = false, appointmentHolder = null }) {
  const { line } = entry;
  const pace = line.avgMinutesPerCustomer / line.countersCount;
  const rows = [];
  let clock = NOW.minus({ minutes: Math.round(served * pace + 20) });
  // Served earlier today (gives the "live" estimate real data).
  for (let i = 0; i < served; i += 1) {
    const calledAt = clock.plus({ minutes: pace * between(0.7, 1.3) });
    const joinedAt = calledAt.minus({ minutes: int(8, 35) });
    clock = calledAt;
    rows.push({ status: 'completed', joinedAt, calledAt, doneAt: calledAt.plus({ minutes: line.avgMinutesPerCustomer * between(0.7, 1.2) }), guestName: pick(guestNames) });
  }
  for (let i = 0; i < called; i += 1) {
    rows.push({ status: 'called', joinedAt: NOW.minus({ minutes: int(20, 40) }), calledAt: NOW.minus({ minutes: int(1, 5) }), guestName: pick(guestNames), counter: line.countersCount > 1 ? `شباك ${i + 1}` : 'العيادة' });
  }
  // Random customers in the line (never the demo customer or the appointment holder —
  // one person can only hold one active ticket per line).
  const waitingCustomers = customers.slice(1).filter((c) => c.id !== appointmentHolder?.customer?.id && chance(0.5));
  for (let i = 0; i < waiting; i += 1) {
    const joinedAt = NOW.minus({ minutes: (waiting - i) * int(4, 8) });
    const isDemo = includeDemo && i === Math.min(3, waiting - 1);
    const customer = isDemo ? demoCustomer : chance(0.5) ? waitingCustomers.shift() ?? null : null;
    rows.push({ status: 'waiting', joinedAt, customer, guestName: customer ? null : pick(guestNames) });
  }
  if (appointmentHolder) rows.push({ status: 'waiting', ...appointmentHolder });

  rows.sort((a, b) => a.joinedAt - b.joinedAt);
  const inserted = [];
  for (const r of rows) {
    const number = nextNumber(line.id, TODAY);
    const ahead = rows.filter((o) => o.joinedAt < r.joinedAt && (!o.calledAt || o.calledAt > r.joinedAt)).length;
    const [low, high] = estimateAtJoin(ahead, line);
    const ticket = await insert(s.queueTickets, {
      businessId: line.businessId,
      branchId: line.branchId,
      lineId: line.id,
      serviceDate: TODAY,
      number,
      displayCode: ticketDisplayCode(line.codePrefix, number),
      source: r.appointment ? 'appointment' : 'walk_in',
      appointmentId: r.appointment?.id ?? null,
      customerId: r.customer?.id ?? null,
      guestName: r.customer ? null : r.guestName,
      phone: r.customer?.phone ?? null,
      priorityGroup: r.appointment ? 'appointment' : 'walk_in',
      sortAt: (r.appointment ? DateTime.fromJSDate(r.appointment.startsAt) : r.joinedAt).toJSDate(),
      status: r.status,
      joinedAt: r.joinedAt.toJSDate(),
      firstCalledAt: r.calledAt?.toJSDate() ?? null,
      lastCalledAt: r.calledAt?.toJSDate() ?? null,
      counterLabel: r.counter ?? (r.calledAt ? 'العيادة' : null),
      completedAt: r.doneAt?.toJSDate() ?? null,
      trackingToken: randomToken(),
      estimateLowMin: low,
      estimateHighMin: high,
      estimateMethod: 'configured',
      actualWaitSeconds: r.calledAt ? Math.round(r.calledAt.diff(r.joinedAt, 'seconds').seconds) : null,
    });
    inserted.push(ticket);
  }
  return inserted;
}

// An appointment holder who already checked in for pediatrics today.
let checkedIn = null;
const todaySlotStart = NOW.plus({ minutes: 10 }).startOf('minute');
const todaySlot = await ensureSlot(pediatrics, todaySlotStart, 20, 1);
if (todaySlot) {
  await reserve(todaySlot);
  checkedIn = await createAppointment(pediatrics, todaySlot, customers[6], {
    status: 'checked_in',
    paymentStatus: 'confirmed',
    paymentConfirmedById: admin.id,
    paymentConfirmedAt: NOW.minus({ days: 1 }).toJSDate(),
    confirmedAt: NOW.minus({ days: 1 }).toJSDate(),
    checkedInAt: NOW.minus({ minutes: 6 }).toJSDate(),
    createdAt: NOW.minus({ days: 2 }).toJSDate(),
  }, pediatrics.services[1]);
  await addEvents(checkedIn.id, [
    { type: 'held', actorUserId: customers[6].id, createdAt: NOW.minus({ days: 2 }).toJSDate() },
    { type: 'payment_confirmed', actorUserId: admin.id, createdAt: NOW.minus({ days: 1 }).toJSDate() },
    { type: 'checked_in', actorUserId: customers[6].id, createdAt: NOW.minus({ minutes: 6 }).toJSDate() },
  ]);
}

const pediatricsTickets = await liveLine(pediatrics, {
  served: 9,
  called: 1,
  waiting: 6,
  includeDemo: true,
  appointmentHolder: checkedIn ? { appointment: { ...checkedIn, startsAt: todaySlotStart.toJSDate() }, customer: customers[6], joinedAt: NOW.minus({ minutes: 6 }) } : null,
});
await liveLine(cardiology, { served: 5, called: 1, waiting: 3 });
await liveLine(lab, { served: 14, called: 2, waiting: 5 });
// The other companies' lines are live too during their opening hours, so search shows waiting counts.
const openNow = (entry) => entry.hours.some((h) => h.weekday === NOW.weekday && NOW.toFormat('HH:mm') >= h.openTime && NOW.toFormat('HH:mm') < h.closeTime);
for (const [entry, load] of [[shifa, { served: 12, called: 2, waiting: 7 }], [tripoli, { served: 10, called: 2, waiting: 9 }], [barber, { served: 4, called: 2, waiting: 3 }], [general, { served: 8, called: 1, waiting: 4 }]]) {
  if (openNow(entry)) await liveLine(entry, load);
}

// Keep the database's ticket counters in step with the numbers we used.
for (const [key, lastNumber] of counters) {
  const [lineId, serviceDate] = key.split('|');
  await db.insert(s.queueCounters).values({ lineId: Number(lineId), serviceDate, lastNumber }).onDuplicateKeyUpdate({ set: { lastNumber } });
}

// The search ranking reads these numbers (the job sweep keeps them fresh afterwards).
await refreshStats();

// ── A few audit entries so the log is not empty ──────────────────
await db.insert(s.auditLogs).values([
  { actorUserId: admin.id, action: 'platform.settings.update', entityType: 'platform_settings', entityId: 1, after: { defaultHoldMinutes: 30, platformFee: PLATFORM_FEE } },
  { actorUserId: owners['arz-hospital'].id, businessId: owners['arz-hospital'].businessId, action: 'slots.generate', entityType: 'line', entityId: pediatrics.line.id, after: { weekdays: [1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '13:00', slotMinutes: 20 } },
]);

const demoTicket = pediatricsTickets.find((tk) => tk.customerId === demoCustomer.id);
console.log(`
✅ Demo data ready (${companiesData.length} companies, ${reviewsCount} reviews, 30 days of history).

Staff logins (/staff/login):
  Platform admin   admin@dawri.test    / Admin@2026
  Owner (hospital) owner@arz.test      / Owner@2026
  Owner (center)   owner@nokhba.test   / Owner@2026
  Owner (dentist)  owner@samir.test    / Owner@2026
  Owner (new)      owner@rita.test     / Owner@2026   → just joined, no history yet
  Owner (pending)  owner@zahra.test    / Owner@2026   → plan request waiting in Admin → طلبات الخطط
  Operator         reem@arz.test       / Operator@2026   (hospital)
  Operator         omar@nokhba.test    / Operator@2026   (center)
  Other owners: owner@shifa.test, owner@lamsa.test, owner@zahle.test, owner@janoub.test (same password)

Search + map: /     Company pages: /arz-hospital · /dr-samir · /shifa-lab · /lamsa-barber …
For businesses: /business     New company sign-up: /register
Customer login (/login): phone 70 123 401 → the code appears on /dev/notifications
Demo customer's live ticket: /t/${demoTicket?.trackingToken ?? '—'}
`);
await pool.end();
