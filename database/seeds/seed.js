// Demo data (Arabic, Lebanon): eight fictional clinics and medical centers across Lebanese cities
// (one place each, departments with a consultation fee, private services, free times, a map pin and
// profile details), one newly registered clinic waiting for the admin's approval, customers, 30 days
// of past bookings (cash and online, for reports and the settlement), today's agenda at the
// hospital, new bookings waiting for the clinic, and bookings in every state.
// Run on an empty database: `npm run db:reset`.
import { DateTime } from 'luxon';
import bcrypt from 'bcryptjs';
import { sql, and, eq } from 'drizzle-orm';
import { env } from '../../src/config/env.js';
import { db, pool } from '../../src/config/db.js';
import * as s from '../../src/models/schema/index.js';
import { insertOne, rows as rawRows, utcDate } from '../../src/models/db-helpers.js';
import { refreshStats } from '../../src/models/business.model.js';
import { appointmentReference } from '../../src/utils/codes.js';
import fs from 'node:fs';
import path from 'node:path';
import { mediaDir } from '../../src/middleware/media.js';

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
const PLATFORM_FEE = '0.50'; // the platform's commission on every kept booking, paid by the clinic (Admin → Settings)

// ── Deterministic randomness (same data on every run) ─────────────
let state = 20261206;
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

/** A demo cover photo (database/seeds/media/<slug>.jpg, free Unsplash stand-ins) copied into the media folder. */
function coverFor(slug) {
  const source = path.resolve(import.meta.dirname, 'media', `${slug}.jpg`);
  if (!fs.existsSync(source)) return null;
  const name = `seed-cover-${slug}.jpg`;
  fs.copyFileSync(source, path.join(mediaDir, name));
  return name;
}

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
  defaultHoldMinutes: 30,
  platformFee: PLATFORM_FEE,
  updatedById: admin.id,
});

const weekdays = (from, to, open, close) => Array.from({ length: to - from + 1 }, (_, i) => ({ weekday: from + i, openTime: open, closeTime: close }));

// ── Companies: one place each, with its departments, their free times and services ──
// `mood` sets how customers rate the company (so the ranking has a spread); `perDay` is the range
// of bookings per department per day in the history; `history: false` makes a brand-new company.
const companiesData = [
  {
    approvedDaysAgo: 20,
    mood: 'good',
    business: {
      name: 'مستشفى الأرز التخصصي', slug: 'arz-hospital', category: 'hospital', phone: '+9611350000', whatsapp: '+96171350000',
      website: 'https://example.com/arz-hospital', instagram: 'arz.hospital', facebook: 'https://facebook.com/arz.hospital',
      description: 'مستشفى خاص متعدد الاختصاصات في قلب الحمرا. احجز موعدك في عيادة الأطفال أو القلب أو المختبر، وادفع من هاتفك، وتعال في وقتك.',
    },
    owner: { name: 'سامي حداد', email: 'owner@arz.test', phone: '+96171000001' },
    site: {
      city: 'بيروت', address: 'شارع الحمرا، بناية الأرز، الطابق الثاني', phone: '+9611350001', latitude: '33.896600', longitude: '35.482300',
      cancellationPolicyText: 'لإلغاء موعد مؤكد أو تغييره أرسل طلباً من صفحة الحجز، ونرد عليه في اليوم نفسه. عند الموافقة على الإلغاء يُعاد المبلغ كاملاً.',
      hours: weekdays(1, 7, '00:00', '23:59'), // a hospital: open 24/7
    },
    departments: [
      {
        name: 'عيادة الأطفال', description: 'د. ريما سليمان، طب الأطفال', perDay: [3, 6],
        slots: { minutes: 20, from: '09:00', to: '13:00', capacity: 1 },
        services: [
          { name: 'معاينة طب أطفال', price: '25.00', durationMinutes: 20, description: 'فحص عام، متابعة النمو والوزن، ووصفة إن لزم.' },
          { name: 'لقاحات الأطفال', price: '15.00', durationMinutes: 15, description: 'حسب الرزنامة الوطنية للقاحات. أحضر دفتر اللقاحات.' },
        ],
      },
      {
        name: 'عيادة القلب', description: 'د. وليد عساف، أمراض القلب', perDay: [2, 5],
        slots: { minutes: 30, from: '10:00', to: '14:00', capacity: 1 },
        services: [
          { name: 'استشارة أمراض القلب', price: '40.00', durationMinutes: 30 },
          { name: 'تخطيط القلب (ECG)', price: '30.00', durationMinutes: 20, description: 'مع قراءة الطبيب للنتيجة في اليوم نفسه.' },
        ],
        procedures: [
          { name: 'تخطيط صدى القلب (Echo)', price: '80.00', durationMinutes: 30, description: 'تصوير القلب بالموجات الصوتية لتقييم الصمامات وقوة العضلة.' },
          { name: 'جهاز هولتر 24 ساعة', price: '120.00', durationMinutes: 20, description: 'تركيب الجهاز في العيادة، ونزعه في اليوم التالي.' },
        ],
      },
      {
        name: 'المختبر', description: 'فحوصات الدم والتحاليل', perDay: [4, 8],
        slots: { minutes: 15, from: '07:30', to: '11:00', capacity: 2 },
        services: [
          { name: 'فحص دم شامل', price: '45.00', durationMinutes: 10, description: 'تعداد دم، سكري، دهون، كلى وكبد. يتطلب صياماً 10 ساعات.' },
          { name: 'فحص الغدة الدرقية', price: '20.00', durationMinutes: 10 },
        ],
      },
    ],
  },
  {
    approvedDaysAgo: 20,
    mood: 'mixed',
    business: {
      name: 'مركز الحكمة الطبي', slug: 'hikma-center', category: 'medical_center', phone: '+9616430000', whatsapp: '+96176430000',
      description: 'طب داخلي وطب عيون في طرابلس، بمواعيد صباحية ومسائية وأسعار واضحة قبل الحجز.',
    },
    owner: { name: 'ليلى منصور', email: 'owner@hikma.test', phone: '+96176000001' },
    site: {
      city: 'طرابلس', address: 'ساحة التل، قرب برج الساعة', phone: '+9616430001', latitude: '34.436700', longitude: '35.836200',
      allowReschedule: false,
      hours: weekdays(1, 5, '08:00', '18:00').concat([{ weekday: 6, openTime: '08:00', closeTime: '13:00' }]),
    },
    departments: [
      {
        name: 'الطب الداخلي', description: 'د. باسل كبارة', perDay: [3, 7],
        slots: { minutes: 15, from: '08:30', to: '13:30', capacity: 2 },
        services: [
          { name: 'معاينة طب داخلي', price: '20.00', durationMinutes: 15 },
          { name: 'متابعة الضغط والسكري', price: '15.00', durationMinutes: 15, description: 'أحضر آخر نتائج التحاليل وقائمة الأدوية.' },
        ],
      },
      {
        name: 'طب العيون', description: 'د. هلا المصري', perDay: [2, 4],
        slots: { minutes: 20, from: '14:00', to: '17:40', capacity: 1 },
        services: [
          { name: 'فحص نظر شامل', price: '25.00', durationMinutes: 20 },
          { name: 'قياس ضغط العين', price: '15.00', durationMinutes: 15 },
        ],
        procedures: [
          { name: 'تصحيح النظر بالليزر (للعينين)', price: '900.00', durationMinutes: 40, description: 'بعد فحص سماكة القرنية. يحتاج المريض مرافقاً يوم العملية.' },
        ],
      },
    ],
  },
  {
    approvedDaysAgo: 20,
    mood: 'great',
    business: {
      name: 'عيادة د. سمير نصر لطب الأسنان', slug: 'dr-samir', category: 'dental', phone: '+9611200300', instagram: 'dr.samir.smile',
      description: 'طب وتجميل الأسنان للكبار والصغار. تنظيف، حشوات، تبييض وتقويم، بمعدات حديثة وتعقيم كامل.',
    },
    owner: { name: 'سمير نصر', email: 'owner@samir.test', phone: '+96178000001' },
    site: {
      city: 'بيروت', address: 'الأشرفية، شارع مونو، بناية الياسمين', phone: '+9611200301', latitude: '33.892000', longitude: '35.510500',
      cancellationPolicyText: 'نرد على طلبات الإلغاء والتغيير خلال ساعات العمل.',
      hours: weekdays(1, 5, '09:00', '18:00').concat([{ weekday: 6, openTime: '09:00', closeTime: '14:00' }]),
    },
    departments: [
      {
        name: 'طب الأسنان', description: 'د. سمير نصر', perDay: [3, 6],
        slots: { minutes: 30, from: '09:00', to: '17:00', capacity: 1 },
        services: [
          { name: 'فحص وتشخيص', price: '20.00', durationMinutes: 20 },
          { name: 'تنظيف وتلميع', price: '35.00', durationMinutes: 30 },
          { name: 'تبييض الأسنان', price: '120.00', durationMinutes: 60, description: 'جلسة تبييض بالضوء مع واقي للّثة.' },
        ],
        procedures: [
          { name: 'علاج عصب (سحب العصب)', price: '150.00', durationMinutes: 60, description: 'جلستان عادةً، مع صورة أشعة قبل العلاج وبعده.' },
          { name: 'قلع ضرس العقل', price: '90.00', durationMinutes: 45 },
          { name: 'تاج خزفي', price: '250.00', durationMinutes: 60, description: 'جلسة لتحضير السن وأخذ القياس، ثم جلسة لتركيب التاج.' },
        ],
      },
    ],
  },
  {
    approvedDaysAgo: 25,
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
    departments: [
      {
        name: 'سحب الدم', perDay: [5, 10],
        slots: { minutes: 15, from: '07:30', to: '11:30', capacity: 2 },
        services: [
          { name: 'فحص دم شامل', price: '45.00', durationMinutes: 10, description: 'تعداد دم، سكري، دهون، كلى وكبد. يتطلب صياماً 10 ساعات.' },
          { name: 'السكري التراكمي (HbA1c)', price: '12.00', durationMinutes: 5 },
          { name: 'فيتامين د', price: '18.00', durationMinutes: 5 },
        ],
      },
    ],
  },
  {
    approvedDaysAgo: 18,
    mood: 'good',
    business: {
      name: 'مركز صيدا للعلاج الفيزيائي', slug: 'saida-physio', category: 'physiotherapy', phone: '+9617720000', instagram: 'saida.physio',
      description: 'جلسات علاج فيزيائي وتأهيل بعد الإصابات والعمليات، لآلام الظهر والرقبة والمفاصل.',
    },
    owner: { name: 'خالد البزري', email: 'owner@saida.test', phone: '+96170720001' },
    site: {
      city: 'صيدا', address: 'شارع رياض الصلح، قرب ساحة النجمة', phone: '+9617720001', latitude: '33.560600', longitude: '35.375600',
      hours: weekdays(1, 6, '09:00', '19:00'),
    },
    departments: [
      {
        name: 'العلاج الفيزيائي', perDay: [3, 6],
        slots: { minutes: 45, from: '09:00', to: '18:00', capacity: 2 },
        services: [
          { name: 'جلسة علاج فيزيائي', price: '20.00', durationMinutes: 45 },
          { name: 'تقييم أولي', price: '25.00', durationMinutes: 45, description: 'فحص الحركة ووضع خطة علاج. أحضر الصور والتقارير السابقة.' },
        ],
      },
    ],
  },
  {
    approvedDaysAgo: 22,
    mood: 'mixed',
    business: {
      name: 'مركز زحلة للأشعة', slug: 'zahle-imaging', category: 'radiology', phone: '+9618810000', whatsapp: '+96171810000',
      description: 'صور صوتية ورنين مغناطيسي بأجهزة حديثة، والتقرير جاهز في اليوم نفسه.',
    },
    owner: { name: 'طوني معلوف', email: 'owner@zahle.test', phone: '+96171810001' },
    site: {
      city: 'زحلة', address: 'طريق الشتورة، قرب جسر البردوني', phone: '+9618810001', latitude: '33.846300', longitude: '35.902000',
      hours: weekdays(1, 5, '08:00', '17:00').concat([{ weekday: 6, openTime: '08:00', closeTime: '14:00' }]),
    },
    departments: [
      {
        name: 'الصور الصوتية', perDay: [2, 5],
        slots: { minutes: 30, from: '08:00', to: '15:00', capacity: 1 },
        services: [
          { name: 'صورة صوتية للبطن', price: '40.00', durationMinutes: 30, description: 'يتطلب صياماً 6 ساعات.' },
          { name: 'صورة صوتية للغدة', price: '35.00', durationMinutes: 20 },
        ],
      },
      {
        name: 'الرنين المغناطيسي', perDay: [1, 3],
        slots: { minutes: 60, from: '09:00', to: '16:00', capacity: 1 },
        services: [{ name: 'رنين مغناطيسي (MRI)', price: '180.00', durationMinutes: 45, description: 'أخبرنا إن كان لديك أي جهاز معدني في الجسم.' }],
      },
    ],
  },
  {
    // Just joined: no reviews or bookings yet, so search shows it as "new".
    approvedDaysAgo: 1,
    history: false,
    business: {
      name: 'عيادة ريتا للجلدية', slug: 'rita-derma', category: 'dermatology', phone: '+9619540000', instagram: 'rita.derma.jbeil',
      description: 'استشارات جلدية، علاج حب الشباب، وجلسات ليزر في جبيل القديمة.',
    },
    owner: { name: 'ريتا شديد', email: 'owner@rita.test', phone: '+96170540001' },
    site: {
      city: 'جبيل', address: 'السوق القديم، قرب القلعة', phone: '+9619540001', latitude: '34.120900', longitude: '35.646800',
      hours: weekdays(2, 6, '10:00', '19:00'),
    },
    departments: [
      {
        name: 'الجلدية', perDay: [0, 0],
        slots: { minutes: 30, from: '10:00', to: '18:00', capacity: 1 },
        services: [
          { name: 'استشارة جلدية', price: '30.00', durationMinutes: 30 },
          { name: 'جلسة ليزر', price: '60.00', durationMinutes: 30 },
        ],
      },
    ],
  },
  {
    approvedDaysAgo: 28,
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
    departments: [
      {
        name: 'الطب العام', perDay: [4, 8],
        slots: { minutes: 15, from: '08:30', to: '12:30', capacity: 2 },
        services: [{ name: 'معاينة طب عام', price: '15.00', durationMinutes: 15 }],
      },
      {
        name: 'الطب النسائي', description: 'د. منى صبرا', perDay: [2, 4],
        slots: { minutes: 30, from: '15:00', to: '19:00', capacity: 1 },
        services: [
          { name: 'معاينة نسائية', price: '30.00', durationMinutes: 30 },
          { name: 'صورة صوتية (Echo)', price: '35.00', durationMinutes: 30 },
        ],
      },
    ],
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

const allDepartments = []; // { department, branch, business, owner, hours, slots, services, perDay, company }
const owners = {};
for (const data of companiesData) {
  const business = await insert(s.businesses, { ...data.business, coverPath: coverFor(data.business.slug), approvedAt: NOW.minus({ days: data.approvedDaysAgo }).toJSDate(), createdAt: NOW.minus({ days: data.approvedDaysAgo, hours: 3 }).toJSDate() });
  const owner = await insert(s.users, { role: 'business_owner', ...data.owner, passwordHash: hash('Owner@2026'), businessId: business.id });
  owners[business.slug] = owner;
  // The company's one place of business (named like the company; customers never see "branch").
  const { hours, holiday, ...siteFields } = data.site;
  const branch = await insert(s.branches, { ...siteFields, businessId: business.id, name: business.name, slug: business.slug, timezone: TZ });
  await db.insert(s.branchHours).values(hours.map((h) => ({ ...h, branchId: branch.id })));
  if (holiday) await db.insert(s.branchHolidays).values({ branchId: branch.id, date: NOW.plus({ days: holiday.offsetDays }).toISODate(), reason: holiday.reason });

  let serviceOrder = 0;
  for (const [index, d] of data.departments.entries()) {
    const { slots, services: servicesData, procedures: proceduresData = [], perDay, ...fields } = d;
    // Patients book a consultation in the department (its fee = the first listed service's price).
    // Every other service is private: the doctor picks one for a patient after the consultation.
    const [consultation, ...extra] = servicesData;
    const department = await insert(s.departments, { ...fields, consultationPrice: consultation.price, businessId: business.id, branchId: branch.id, sortOrder: index });
    const procedures = [];
    for (const svc of [...extra, ...proceduresData]) {
      procedures.push(await insert(s.services, { ...svc, kind: 'procedure', businessId: business.id, branchId: branch.id, departmentId: department.id, sortOrder: serviceOrder++ }));
    }
    allDepartments.push({ department, branch, business, owner, hours, slots, procedures, perDay, company: data });
  }
}

// A clinic that registered today and waits for the admin's approval (not in search yet).
{
  const business = await insert(s.businesses, { name: 'عيادة زهرة للتغذية', slug: 'zahra-nutrition', category: 'nutrition', phone: '+9613555000' });
  const owner = await insert(s.users, { role: 'business_owner', name: 'زهرة خليل', email: 'owner@zahra.test', phone: '+9613555001', passwordHash: hash('Owner@2026'), businessId: business.id });
  const branch = await insert(s.branches, { businessId: business.id, name: business.name, slug: business.slug, city: 'بيروت', timezone: TZ });
  await db.insert(s.branchHours).values(weekdays(1, 6, '09:00', '17:00').map((h) => ({ ...h, branchId: branch.id })));
  await insert(s.departments, { businessId: business.id, branchId: branch.id, name: 'القسم الرئيسي', consultationPrice: '20.00' });
  await db.update(s.businesses).set({ createdAt: NOW.minus({ minutes: 40 }).toJSDate() }).where(eq(s.businesses.id, business.id));
  void owner;
}

// ── Helpers to create rows ───────────────────────────────────────
const slotCache = new Map(); // `${departmentId}|${iso}` → slot row
async function ensureSlot(entry, startsAt, minutes, capacity = 1) {
  const key = `${entry.department.id}|${startsAt.toISO()}`;
  if (slotCache.has(key)) return slotCache.get(key);
  await db
    .insert(s.appointmentSlots)
    .ignore()
    .values({
      businessId: entry.department.businessId,
      branchId: entry.department.branchId,
      departmentId: entry.department.id,
      startsAt: startsAt.toJSDate(),
      localDate: startsAt.toISODate(),
      localTime: startsAt.toFormat('HH:mm'),
      durationMinutes: minutes,
      capacity,
    });
  const [slot] = await db
    .select()
    .from(s.appointmentSlots)
    .where(and(eq(s.appointmentSlots.departmentId, entry.department.id), eq(s.appointmentSlots.startsAt, startsAt.toJSDate())));
  slotCache.set(key, slot);
  return slot;
}

async function reserve(slot) {
  await db.execute(sql`update appointment_slots set reserved_count = reserved_count + 1 where id = ${slot.id}`);
}

/**
 * An appointment with the price snapshot taken at booking: a consultation (the department's fee)
 * or, with `service`, a service the doctor picked. The patient pays the price as is; the commission
 * (platform_fee) is the clinic's. Paid statuses record how: online (Whish) unless given.
 */
async function createAppointment(entry, slot, customer, fields, service = null) {
  const price = service ? service.price : entry.department.consultationPrice;
  const paidOnline = ['confirmed', 'refund_due', 'refunded'].includes(fields.paymentStatus);
  return insert(s.appointments, {
    reference: appointmentReference(),
    slotId: slot.id,
    businessId: entry.department.businessId,
    branchId: entry.department.branchId,
    departmentId: entry.department.id,
    customerId: customer.id,
    startsAt: slot.startsAt,
    localDate: slot.localDate,
    localTime: slot.localTime,
    serviceId: service?.id ?? null,
    serviceName: service?.name ?? null,
    servicePrice: price,
    platformFee: PLATFORM_FEE,
    amountDue: money(price),
    currency: 'USD',
    feeType: 'full',
    paymentMethod: paidOnline ? 'online' : fields.paymentStatus === 'at_clinic' ? 'cash' : null,
    ...fields,
  });
}

const txRef = () => `WH${int(10000000, 99999999)}`;

async function addEvents(appointmentId, events) {
  if (events.length) await db.insert(s.appointmentEvents).values(events.map((e) => ({ appointmentId, ...e })));
}

// Online payments through Whish Pay: one row per attempt. External ids are made up (time-based like
// the app's, far below today's so they never meet a real one). status: confirmed → success.
let seedExternalId = 1_000_000_000_000;
async function addPayment(appointment, customer, { status, reviewedAt, createdAt }) {
  const result = { confirmed: 'success', rejected: 'failed', failed: 'failed' }[status] ?? 'pending';
  await db.insert(s.payments).values({
    appointmentId: appointment.id,
    customerId: customer.id,
    provider: 'whish',
    externalId: (seedExternalId += int(1, 999)),
    amount: appointment.amountDue,
    currency: appointment.currency,
    status: result,
    gatewayStatus: result,
    payerPhone: result === 'success' ? customer.phone.replace('+', '') : null,
    checkedAt: reviewedAt ?? null,
    resolvedAt: result === 'pending' ? null : (reviewedAt ?? createdAt),
    createdAt,
  });
}

const reviewComments = {
  5: ['الحجز من الهاتف سهل جداً، ودخلت في موعدي تماماً', 'التذكير وصلني قبل الموعد بربع ساعة، شكراً', 'منظم جداً، أنصح به', 'الطاقم لطيف والطبيب التزم بالوقت'],
  4: ['تجربة جيدة، تأخير بسيط عن الموعد', 'جيد جداً لكن المكان كان مزدحماً', 'سهل الحجز والدفع'],
  3: ['مقبول، انتظرت ربع ساعة بعد موعدي', 'الخدمة جيدة لكن الموقف صعب'],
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

const isOpenDay = (entry, date) => entry.hours.some((h) => h.weekday === DateTime.fromISO(date).weekday);

// ── 30 days of past bookings ─────────────────────────────────────
console.log('Simulating 30 days of bookings…');
let reviewsCount = 0;
for (let back = 30; back >= 1; back -= 1) {
  const date = NOW.minus({ days: back }).toISODate();
  for (const entry of allDepartments) {
    if (entry.company.history === false || !isOpenDay(entry, date)) continue;
    const cfg = entry.slots;
    const steps = Math.floor((local(date, cfg.to).diff(local(date, cfg.from), 'minutes').minutes - cfg.minutes) / cfg.minutes) + 1;
    const count = int(...entry.perDay);
    const used = new Map(); // slot start → bookings on it
    for (let i = 0; i < count; i += 1) {
      const startsAt = local(date, cfg.from).plus({ minutes: int(0, steps - 1) * cfg.minutes });
      const key = startsAt.toISO();
      if ((used.get(key) ?? 0) >= cfg.capacity) continue;
      used.set(key, (used.get(key) ?? 0) + 1);
      const slot = await ensureSlot(entry, startsAt, cfg.minutes, cfg.capacity);
      const customer = pick(customers);
      const roll = rand();
      const status = roll < 0.74 ? 'completed' : roll < 0.82 ? 'no_show' : roll < 0.93 ? 'cancelled' : 'expired';
      // About 40% of kept visits were paid cash at the clinic (no transfer, no admin check).
      const cash = (status === 'completed' || status === 'no_show') && chance(0.4);
      const paid = !cash && (status === 'completed' || status === 'no_show' || (status === 'cancelled' && chance(0.5)));
      const bookedAt = startsAt.minus({ days: int(1, 6), hours: int(0, 8) });
      const confirmedAt = bookedAt.plus({ hours: int(1, 6) });
      const doneAt = startsAt.plus({ minutes: cfg.minutes });
      // Owners mark most visits themselves; the rest are closed by the day-close job (no actor).
      const markedBy = chance(0.6) ? entry.owner.id : null;
      const a = await createAppointment(entry, slot, customer, {
        status,
        paymentStatus: cash ? 'at_clinic' : paid ? 'confirmed' : 'unpaid',
        paymentConfirmedById: paid ? admin.id : null,
        paymentConfirmedAt: paid ? confirmedAt.toJSDate() : null,
        confirmedAt: paid || cash ? confirmedAt.toJSDate() : null,
        completedAt: status === 'completed' ? doneAt.toJSDate() : null,
        cancelledAt: status === 'cancelled' ? confirmedAt.plus({ hours: 5 }).toJSDate() : null,
        cancelledById: status === 'cancelled' ? customer.id : null,
        expiredAt: status === 'expired' ? bookedAt.plus({ minutes: 30 }).toJSDate() : null,
        noShowAt: status === 'no_show' ? doneAt.plus({ minutes: 20 }).toJSDate() : null,
        reminderSentAt: (paid || cash) && status !== 'cancelled' ? startsAt.minus({ minutes: 15 }).toJSDate() : null,
        createdAt: bookedAt.toJSDate(),
      });
      if (status === 'completed' || status === 'no_show') await reserve(slot);
      if (paid) await addPayment(a, customer, { status: 'confirmed', reviewedAt: confirmedAt.toJSDate(), createdAt: bookedAt.plus({ minutes: 12 }).toJSDate() });
      const events = [{ type: 'held', actorUserId: customer.id, createdAt: bookedAt.toJSDate() }];
      if (paid) {
        events.push({ type: 'payment_started', actorUserId: customer.id, createdAt: bookedAt.plus({ minutes: 12 }).toJSDate() });
        events.push({ type: 'payment_confirmed', actorUserId: null, createdAt: confirmedAt.toJSDate() });
      }
      if (cash) events.push({ type: 'cash_chosen', actorUserId: customer.id, createdAt: bookedAt.plus({ minutes: 3 }).toJSDate() });
      if (paid || cash) events.push({ type: 'accepted', actorUserId: entry.owner.id, createdAt: confirmedAt.plus({ minutes: 20 }).toJSDate() });
      if (status === 'expired') events.push({ type: 'expired', createdAt: bookedAt.plus({ minutes: 30 }).toJSDate() });
      if (status === 'cancelled') events.push({ type: 'cancelled', actorUserId: customer.id, createdAt: confirmedAt.plus({ hours: 5 }).toJSDate() });
      if (status === 'no_show') events.push({ type: 'no_show', actorUserId: entry.owner.id, createdAt: doneAt.plus({ minutes: 20 }).toJSDate() });
      if (status === 'completed') events.push({ type: 'completed', actorUserId: markedBy, createdAt: (markedBy ? doneAt : local(date, '23:59')).toJSDate() });
      await addEvents(a.id, events);

      if (status === 'completed' && chance(0.4)) {
        const rating = ratingFor(entry.company.mood);
        const replied = chance(0.4);
        await db.insert(s.reviews).values({
          appointmentId: a.id,
          businessId: a.businessId,
          branchId: a.branchId,
          departmentId: a.departmentId,
          customerId: customer.id,
          rating,
          comment: pick(reviewComments[rating]),
          ownerReply: replied ? pick(ownerReplies) : null,
          repliedById: replied ? entry.owner.id : null,
          repliedAt: replied ? doneAt.plus({ hours: 6 }).toJSDate() : null,
          createdAt: doneAt.plus({ hours: 3 }).toJSDate(),
        });
        reviewsCount += 1;
      }
    }
  }
}

const byName = (companySlug, departmentName) => allDepartments.find((e) => e.business.slug === companySlug && e.department.name === departmentName);
const pediatrics = byName('arz-hospital', 'عيادة الأطفال');
const cardiology = byName('arz-hospital', 'عيادة القلب');
const hospitalLab = byName('arz-hospital', 'المختبر');
const internal = byName('hikma-center', 'الطب الداخلي');
const eyes = byName('hikma-center', 'طب العيون');
const dental = byName('dr-samir', 'طب الأسنان');
const shifa = byName('shifa-lab', 'سحب الدم');
const physio = byName('saida-physio', 'العلاج الفيزيائي');
const ultrasound = byName('zahle-imaging', 'الصور الصوتية');
const general = byName('janoub-clinics', 'الطب العام');
const women = byName('janoub-clinics', 'الطب النسائي');

// ── Today's agenda at the hospital (open 24/7) ───────────────────
// Visits earlier today wait for the owner to mark attendance; later ones are still to come.
console.log('Filling today\'s agenda…');
async function todayVisit(entry, minutesFromNow, customer, { status = 'confirmed', service } = {}) {
  let at = NOW.plus({ minutes: minutesFromNow }).startOf('minute');
  at = at.set({ minute: Math.floor(at.minute / 10) * 10 });
  if (at.toISODate() !== TODAY) return null;
  const slot = await ensureSlot(entry, at, entry.slots.minutes, 1);
  if (slot.reservedCount >= slot.capacity) return null;
  const bookedAt = NOW.minus({ days: int(1, 3), hours: int(1, 6) });
  const confirmedAt = bookedAt.plus({ hours: 1 });
  const a = await createAppointment(entry, slot, customer, {
    status,
    paymentStatus: 'confirmed',
    paymentConfirmedById: admin.id,
    paymentConfirmedAt: confirmedAt.toJSDate(),
    confirmedAt: confirmedAt.toJSDate(),
    completedAt: status === 'completed' ? at.plus({ minutes: 20 }).toJSDate() : null,
    reminderSentAt: minutesFromNow < 15 ? at.minus({ minutes: 15 }).toJSDate() : null,
    createdAt: bookedAt.toJSDate(),
  }, service);
  await reserve(slot);
  await addPayment(a, customer, { status: 'confirmed', reviewedAt: confirmedAt.toJSDate(), createdAt: bookedAt.plus({ minutes: 10 }).toJSDate() });
  const events = [
    { type: 'held', actorUserId: customer.id, createdAt: bookedAt.toJSDate() },
    { type: 'payment_started', actorUserId: customer.id, createdAt: bookedAt.plus({ minutes: 10 }).toJSDate() },
    { type: 'payment_confirmed', actorUserId: null, createdAt: confirmedAt.toJSDate() },
  ];
  if (status === 'completed') events.push({ type: 'completed', actorUserId: entry.owner.id, createdAt: at.plus({ minutes: 20 }).toJSDate() });
  await addEvents(a.id, events);
  return a;
}
await todayVisit(pediatrics, -150, customers[6], { status: 'completed' });
await todayVisit(pediatrics, -50, customers[7]); // started: the owner can mark "attended" or "no-show"
await todayVisit(cardiology, -30, customers[8]);
await todayVisit(pediatrics, 70, customers[9]);
await todayVisit(cardiology, 130, customers[10]);
await todayVisit(hospitalLab, 200, customers[11]);

// ── Future free times (next 21 days) ─────────────────────────────
console.log('Publishing free times…');
for (const entry of allDepartments) {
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
        businessId: entry.department.businessId,
        branchId: entry.department.branchId,
        departmentId: entry.department.id,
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

/** n-th free time of a department, `daysAhead` days from now. */
async function futureSlot(entry, daysAhead, nth = 0) {
  const date = NOW.plus({ days: daysAhead }).toISODate();
  const [row] = await rawRows(sql`
    select * from appointment_slots
    where department_id = ${entry.department.id} and local_date >= ${date} and is_open and reserved_count < capacity and starts_at > now()
    order by starts_at limit 1 offset ${nth}`);
  // Raw queries return timestamps as UTC strings: convert for the typed insert.
  return row && { id: row.id, startsAt: utcDate(row.starts_at), localDate: row.local_date, localTime: row.local_time };
}

// ── Upcoming bookings in every state ─────────────────────────────
console.log('Creating upcoming bookings…');
async function upcoming(entry, customer, daysAhead, nth, kind, service) {
  const slot = await futureSlot(entry, daysAhead, nth);
  if (!slot) return null;
  const bookedAt = NOW.minus({ hours: int(2, 30) });
  const base = { createdAt: bookedAt.toJSDate() };
  let fields;
  if (kind === 'confirmed') {
    fields = { ...base, status: 'confirmed', paymentStatus: 'confirmed', paymentConfirmedAt: bookedAt.plus({ hours: 1 }).toJSDate(), confirmedAt: bookedAt.plus({ hours: 1 }).toJSDate() };
  } else if (kind === 'pendingCash') {
    fields = { ...base, status: 'pending', paymentStatus: 'at_clinic' };
  } else if (kind === 'pendingPaid') {
    fields = { ...base, status: 'pending', paymentStatus: 'confirmed', paymentConfirmedAt: bookedAt.plus({ hours: 1 }).toJSDate() };
  } else if (kind === 'unpaidExpired') {
    // Opened Whish's page but never paid: the hold ran out.
    fields = { ...base, status: 'expired', paymentStatus: 'unpaid', expiredAt: bookedAt.plus({ minutes: 30 }).toJSDate() };
  } else {
    fields = { ...base, createdAt: NOW.minus({ minutes: 5 }).toJSDate(), status: 'held', paymentStatus: 'unpaid', holdExpiresAt: NOW.plus({ minutes: 25 }).toJSDate() };
  }
  const a = await createAppointment(entry, slot, customer, fields, service);
  if (kind !== 'unpaidExpired') await reserve(slot);
  const events = [{ type: 'held', actorUserId: customer.id, createdAt: fields.createdAt }];
  if (kind === 'pendingCash') events.push({ type: 'cash_chosen', actorUserId: customer.id, createdAt: bookedAt.plus({ minutes: 4 }).toJSDate() });
  if (kind !== 'held' && kind !== 'pendingCash') {
    const startedAt = bookedAt.plus({ minutes: 3 });
    const answeredAt = bookedAt.plus({ minutes: 5 });
    await addPayment(a, customer, { status: kind === 'unpaidExpired' ? 'failed' : 'confirmed', reviewedAt: answeredAt.toJSDate(), createdAt: startedAt.toJSDate() });
    events.push({ type: 'payment_started', actorUserId: customer.id, createdAt: startedAt.toJSDate() });
    if (kind === 'unpaidExpired') events.push({ type: 'expired', actorUserId: null, createdAt: fields.expiredAt });
    else events.push({ type: 'payment_confirmed', actorUserId: null, createdAt: answeredAt.toJSDate() });
  }
  if (kind === 'confirmed') events.push({ type: 'accepted', actorUserId: entry.owner.id, createdAt: bookedAt.plus({ hours: 2 }).toJSDate() });
  await addEvents(a.id, events);
  return a;
}

// Demo customer (محمد): a confirmed heart consultation, one paid through Whish and waiting for the
// clinic, a fresh unpaid hold at the dentist (step 3 of booking: cash or Whish), a lab booking whose
// Whish payment was never finished, and a cash booking the medical centre has not accepted yet.
const demoConfirmed = await upcoming(cardiology, demoCustomer, 2, 0, 'confirmed');
await upcoming(pediatrics, demoCustomer, 4, 1, 'pendingPaid');
await upcoming(dental, demoCustomer, 3, 2, 'held');
await upcoming(shifa, demoCustomer, 5, 0, 'unpaidExpired');
await upcoming(internal, demoCustomer, 6, 1, 'pendingCash');
// New bookings waiting for the hospital to accept or decline (its overview and the menu badge).
await upcoming(pediatrics, customers[2], 1, 1, 'pendingCash');
await upcoming(cardiology, customers[3], 2, 2, 'pendingPaid');
await upcoming(hospitalLab, customers[6], 1, 0, 'pendingCash');
// Others: more holds, Whish payments and an unfinished one.
await upcoming(internal, customers[1], 1, 0, 'held');
await upcoming(internal, customers[2], 3, 2, 'pendingPaid');
await upcoming(shifa, customers[3], 2, 3, 'held');
await upcoming(dental, customers[4], 3, 0, 'unpaidExpired');
await upcoming(physio, customers[4], 1, 1, 'confirmed');
for (const [i, entry] of [pediatrics, cardiology, hospitalLab, shifa, internal, eyes, dental, ultrasound, general, women].entries()) {
  for (let k = 0; k < 3; k += 1) await upcoming(entry, customers[5 + ((i + k) % 7)], 1 + k, 4 + k, 'confirmed');
}

const hospitalOwner = owners['arz-hospital'];

// Notes with different visibility on the demo customer's confirmed appointment.
if (demoConfirmed) {
  await db.insert(s.notes).values([
    { businessId: demoConfirmed.businessId, branchId: demoConfirmed.branchId, appointmentId: demoConfirmed.id, authorId: demoCustomer.id, kind: 'customer', body: 'هل أحضر نتائج تخطيط القلب السابق؟' },
    { businessId: demoConfirmed.businessId, branchId: demoConfirmed.branchId, appointmentId: demoConfirmed.id, authorId: hospitalOwner.id, kind: 'shared', body: 'نعم، يرجى إحضار التخطيط السابق وقائمة الأدوية الحالية. الحضور قبل الموعد بـ 15 دقيقة.' },
    { businessId: demoConfirmed.businessId, branchId: demoConfirmed.branchId, appointmentId: demoConfirmed.id, authorId: hospitalOwner.id, kind: 'internal', body: 'ملاحظة داخلية: المريض لديه حساسية من البنسلين، لا تظهر للزبون.' },
  ]);
}

// ── Procedure after a consultation, cancel / change requests, refunds ──
console.log('Adding procedures, requests and refunds…');

/** A consultation the customer attended `daysAgo` days ago (outside the generated times, so it never collides). */
async function pastVisit(entry, customer, daysAgo, hhmm, service) {
  const at = local(NOW.minus({ days: daysAgo }).toISODate(), hhmm);
  const slot = await ensureSlot(entry, at, entry.slots.minutes, 1);
  await reserve(slot);
  const bookedAt = at.minus({ days: 2 });
  const a = await createAppointment(entry, slot, customer, {
    status: 'completed', paymentStatus: 'confirmed', paymentConfirmedById: admin.id,
    paymentConfirmedAt: bookedAt.plus({ hours: 1 }).toJSDate(), confirmedAt: bookedAt.plus({ hours: 1 }).toJSDate(),
    completedAt: at.plus({ minutes: 30 }).toJSDate(), reminderSentAt: at.minus({ minutes: 15 }).toJSDate(), createdAt: bookedAt.toJSDate(),
  }, service);
  await addPayment(a, customer, { status: 'confirmed', reviewedAt: bookedAt.plus({ hours: 1 }).toJSDate(), createdAt: bookedAt.plus({ minutes: 10 }).toJSDate() });
  await addEvents(a.id, [
    { type: 'held', actorUserId: customer.id, createdAt: bookedAt.toJSDate() },
    { type: 'payment_started', actorUserId: customer.id, createdAt: bookedAt.plus({ minutes: 10 }).toJSDate() },
    { type: 'payment_confirmed', actorUserId: null, createdAt: bookedAt.plus({ hours: 1 }).toJSDate() },
    { type: 'completed', actorUserId: entry.owner.id, createdAt: at.plus({ minutes: 30 }).toJSDate() },
  ]);
  return a;
}

async function offerFor(consultation, entry, procedure, customer, { status = 'proposed', daysAgo = 1, declineReason = null } = {}) {
  const createdAt = NOW.minus({ days: daysAgo, hours: 2 });
  const offer = await insert(s.procedureOffers, {
    businessId: entry.department.businessId, branchId: entry.department.branchId, departmentId: entry.department.id,
    consultationId: consultation.id, customerId: customer.id, serviceId: procedure.id,
    name: procedure.name, details: procedure.description, price: procedure.price, platformFee: PLATFORM_FEE,
    durationMinutes: procedure.durationMinutes, status, createdById: entry.owner.id, declineReason,
    decidedAt: status === 'declined' ? NOW.minus({ hours: 5 }).toJSDate() : null, createdAt: createdAt.toJSDate(),
  });
  const events = [{ type: 'offer_proposed', actorUserId: entry.owner.id, data: { offerId: offer.id, name: procedure.name }, createdAt: createdAt.toJSDate() }];
  if (status === 'declined') events.push({ type: 'offer_declined', actorUserId: customer.id, data: { offerId: offer.id }, createdAt: NOW.minus({ hours: 5 }).toJSDate() });
  await addEvents(consultation.id, events);
  return offer;
}

// The demo patient saw the cardiologist 3 days ago; the doctor then set an echo. It waits for them.
const heartVisit = await pastVisit(cardiology, demoCustomer, 3, '15:00');
const heartOffer = await offerFor(heartVisit, cardiology, cardiology.procedures[0], demoCustomer, { daysAgo: 2 });
// At the dentist: a root canal set after a check-up, waiting for the patient.
const toothVisit = await pastVisit(dental, customers[3], 4, '17:00');
await offerFor(toothVisit, dental, dental.procedures[0], customers[3], { daysAgo: 3 });
// A patient who declined a Holter at the hospital.
const declinedVisit = await pastVisit(cardiology, customers[5], 6, '15:30');
await offerFor(declinedVisit, cardiology, cardiology.procedures[1], customers[5], { status: 'declined', daysAgo: 5, declineReason: 'سأجريه قرب منزلي.' });

/** A pending request from the customer of a confirmed booking (a reschedule holds its new time). */
async function pendingRequest(appointment, type, reason, newSlot = null) {
  if (!appointment) return;
  if (newSlot) await reserve(newSlot);
  const createdAt = NOW.minus({ hours: 3 });
  const request = await insert(s.changeRequests, {
    appointmentId: appointment.id, businessId: appointment.businessId, customerId: appointment.customerId,
    type, newSlotId: newSlot?.id ?? null, reason, createdAt: createdAt.toJSDate(),
  });
  await addEvents(appointment.id, [{ type: `${type}_requested`, actorUserId: appointment.customerId, data: { requestId: request.id }, createdAt: createdAt.toJSDate() }]);
}
// The demo patient asks to move their heart consultation; another patient asks to cancel at the paediatrics clinic.
await pendingRequest(demoConfirmed, 'reschedule', 'عندي امتحان في هذا اليوم.', await futureSlot(cardiology, 6, 1));
await pendingRequest(await upcoming(pediatrics, customers[10], 5, 2, 'confirmed'), 'cancel', 'تحسّن ابني ولم يعد بحاجة للمعاينة.');

/** A paid booking the company cancelled: the platform owes the customer the whole amount (or has sent it). */
async function cancelledPaid(entry, customer, daysAhead, nth, { refunded = false } = {}) {
  const a = await upcoming(entry, customer, daysAhead, nth, 'confirmed');
  if (!a) return;
  const cancelledAt = NOW.minus({ hours: 20 });
  await db.update(s.appointments).set({
    status: 'cancelled', paymentStatus: refunded ? 'refunded' : 'refund_due', cancelledAt: cancelledAt.toJSDate(),
    cancelledById: entry.owner.id, cancelReason: 'اعتذر الطبيب عن الدوام في هذا اليوم.',
    refundRef: refunded ? txRef() : null, refundedById: refunded ? admin.id : null, refundedAt: refunded ? NOW.minus({ hours: 4 }).toJSDate() : null,
  }).where(eq(s.appointments.id, a.id));
  await db.execute(sql`update appointment_slots set reserved_count = reserved_count - 1 where id = ${a.slotId}`);
  const events = [{ type: 'cancelled', actorUserId: entry.owner.id, createdAt: cancelledAt.toJSDate() }];
  if (refunded) events.push({ type: 'refunded', actorUserId: admin.id, createdAt: NOW.minus({ hours: 4 }).toJSDate() });
  await addEvents(a.id, events);
}
await cancelledPaid(cardiology, customers[2], 3, 3);
await cancelledPaid(internal, customers[11], 2, 5);
await cancelledPaid(eyes, customers[4], 4, 1, { refunded: true });

// ── The demo patient's inbox (the tab bar's "Notifications"): what the site sent them lately ──
{
  const sent = (kind, body, hoursAgo, extra = {}) => {
    const at = NOW.minus({ hours: hoursAgo }).toJSDate();
    return { channel: 'sms', kind, userId: demoCustomer.id, toPhone: demoCustomer.phone, body, status: 'sent', provider: 'mock', sentAt: at, createdAt: at, ...extra };
  };
  await db.insert(s.notifications).values([
    sent('appointment_confirmed', `دوري: أكّد ${cardiology.business.name} موعدك في ${cardiology.department.name}.`, 76, { appointmentId: heartVisit.id }),
    sent('reminder', `دوري: تذكير: موعدك في ${cardiology.department.name} بعد 15 دقيقة.`, 72.3, { appointmentId: heartVisit.id }),
    sent('offer_created', `دوري: اقترح طبيبك «${cardiology.procedures[0].name}». افتح الاقتراح لتوافق وتختار موعداً.`, 46, { link: `/me/offers/${heartOffer.id}` }),
  ]);
}

// The search ranking reads these numbers (the job sweep keeps them fresh afterwards).
await refreshStats();

// ── A few audit entries so the log is not empty ──────────────────
await db.insert(s.auditLogs).values([
  { actorUserId: admin.id, action: 'platform.settings.update', entityType: 'platform_settings', entityId: 1, after: { defaultHoldMinutes: 30, platformFee: PLATFORM_FEE } },
  { actorUserId: owners['arz-hospital'].id, businessId: owners['arz-hospital'].businessId, action: 'slots.generate', entityType: 'department', entityId: pediatrics.department.id, after: { weekdays: [1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '13:00', slotMinutes: 20 } },
]);

console.log(`
✅ Demo data ready (${companiesData.length} companies, ${allDepartments.length} departments, ${reviewsCount} reviews, 30 days of history).

Staff logins (/staff/login):
  Platform admin    admin@dawri.test    / Admin@2026
  Owner (hospital)  owner@arz.test      / Owner@2026   → new bookings to accept, today's agenda, a cancel and a change request
  Owner (center)    owner@hikma.test    / Owner@2026
  Owner (dentist)   owner@samir.test    / Owner@2026   → one department
  Owner (new)       owner@rita.test     / Owner@2026   → just joined, no history yet
  Owner (pending)   owner@zahra.test    / Owner@2026   → waiting for approval in Admin → الشركات
  Other owners: owner@shifa.test, owner@saida.test, owner@zahle.test, owner@janoub.test (same password)

Search + map: /     Company pages: /arz-hospital · /dr-samir · /shifa-lab · /hikma-center …
Book: /book/arz-hospital     For businesses: /business     New company sign-up: /register
Customer login (/login): phone 70 123 401 → the code appears on /dev/notifications
  (a service from the cardiologist waits for them in حجوزاتي; their heart consultation has a change request)
Admin: Refunds lists two cancelled paid bookings to send back.
`);
await pool.end();
