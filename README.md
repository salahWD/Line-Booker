# دوري — Appointment booking for clinics and health centres

An Arabic-first (RTL), mobile-first web app (with an English version) where patients **book a visit at a clinic or health centre** and pay before they arrive. The whole app serves one flow:

**Booking is a process of three steps:**
1. **Service.** The patient picks one of the company's services (each has a USD price and belongs to one department). A company with a single service skips this step.
2. **Day and time.** The patient picks a free day, then a free time of that service's department, and can add a note. A visitor is asked to log in here (phone + SMS code) and comes back with the same day and time selected.
3. **Pay.** The time is **held** for a few minutes while the patient pays **the service price + the platform's booking fee ($1 by default)** to the **platform's Whish Money account** (link + QR code), then enters the transfer number. The **platform admin** checks the Whish account and approves (or rejects) the booking. Only then is it confirmed. Companies can see the payment status but never confirm it.

A total of 0 confirms at once. One reminder reaches the patient **15 minutes before** the visit as a **push notification** (Firebase), with **SMS as the fallback**. After the start time the owner marks the visit **attended** or **no-show**.

**Payment gateway.** The pay step goes through a payment-provider slot (`src/integrations/payment`). Today the only provider is `manual`: the Whish transfer + admin approval above. Whish Pay (Whish's merchant gateway, with a hosted checkout) needs merchant credentials and API documentation that Whish gives merchants on sign-up; once the platform has them, a gateway provider plugs into the same slot (see [Payments](#payments)).

**Departments hold the free times.** A company has one or more departments (for example "عيادة الأطفال", "المختبر"). The owner opens free times per department; every service belongs to one department, and booking a service books a time of its department. A new company gets one department automatically.

**The main page is a search engine for companies.** `/` searches every live company by name, category, city, service or department, ranks them by **most booked**, **top rated** or **nearest**, and shows them all on a **map**. Each company has an Instagram-style **profile page** at `site.com/<company>`: logo, cover, description, contact links, opening hours, photos, map pin, its services by department with prices, and reviews.

**A company is one place.** There are no branches: a company has one address and one set of opening hours. (Internally the place is still a `branches` row, one per company; nobody ever sees the word "branch".)

**Companies sign up themselves.**
1. `/business` explains the service to clinics and centres and lists the plans.
2. A company registers at `/register`, chooses a plan and pays through the platform's Whish link.
3. The platform admin checks the money arrived and approves the plan. The company dashboard opens and the company's link goes live (and it appears in search).

**After the visit.** A first visit is a **consultation** (the services patients book themselves). After it, the doctor can set a **procedure** for that patient (from the company's private list, or typed in), with its details and price; the patient accepts and books a time (paying the procedure price + the fee), or declines. Procedures never appear on public pages.

**Cancelling or moving a paid booking needs the company.** An unpaid hold can be cancelled or moved at once. A confirmed booking needs a request the company approves or rejects; a reschedule request already holds the new time. An approved (or company) cancellation of a paid booking is **refunded in full** (fee included): the admin sends it back through Whish and records the transfer number.

**Arabic and English.** Every page has an "English / العربية" switch. The choice is kept in a cookie and on the account, so messages reach each person in their language. What companies write (names, descriptions) is shown as written.

Only owners manage their company: there are no staff accounts. Everything else (notes, reviews, reports, settlement, admin tools) supports the booking flow.

---

## Quick start (development)

Requirements: **Node.js 20+** and **MariaDB 10.6+ or MySQL 8**.

**Database on Windows without installing anything:** extract the MariaDB Windows ZIP from [mariadb.org/download](https://mariadb.org/download/) into `.local/mariadb` (gitignored), so that `.local/mariadb/bin/mariadbd.exe` exists, and use a local `DATABASE_URL` such as `mysql://root:root@127.0.0.1:3307/booking`.
- `npm run db:start` starts it in the background. On the first run it creates `.local/mariadb-data` with that user, password and port, and creates the database.
- `npm run dev` and `npm run db:reset` run `db:start` first, so after a reboot `npm run dev` is enough. `npm run db:stop` stops it.
- If something already listens on that port (XAMPP, Laragon, Docker, an installed MariaDB), the script only creates the database.

```bash
npm install
cp .env.example .env        # set DATABASE_URL, SESSION_SECRET and OTP_SECRET
npm run db:reset            # starts the local DB, empties it, applies migrations, loads Arabic demo data
npm run css:build           # builds src/public/css/app.css (Tailwind)
npm run dev                 # web server + jobs + CSS watcher → http://localhost:3000
```

> The demo data is time-sensitive: it creates *today's* agenda, free times for the next 21 days and a hold that expires in 25 minutes. Run `npm run db:reset` again (with the app stopped) whenever you want a fresh demo.

Deploying to Hostinger (or any Node host with MySQL): see **[Deploying to Hostinger](#deploying-to-hostinger)** below.

### Demo accounts

| Role | Login (`/staff/login`) | Password |
|---|---|---|
| Platform admin | `admin@dawri.test` | `Admin@2026` |
| Owner — fictional hospital in Beirut (`/arz-hospital`: pediatrics, cardiology, lab) | `owner@arz.test` | `Owner@2026` |
| Owner — medical centre in Tripoli (`/hikma-center`: internal medicine, eye care) | `owner@hikma.test` | `Owner@2026` |
| Owner — dental clinic in Achrafieh (`/dr-samir`, one department) | `owner@samir.test` | `Owner@2026` |
| Owner — dermatology clinic in Byblos on the free trial, no history yet (`/rita-derma`) | `owner@rita.test` | `Owner@2026` |
| Owner — nutrition clinic that just registered, plan request waiting | `owner@zahra.test` | `Owner@2026` |
| Other owners: lab in Jounieh, physiotherapy in Saida, imaging in Zahle, clinics in Nabatieh | `owner@shifa.test`, `owner@saida.test`, `owner@zahle.test`, `owner@janoub.test` | `Owner@2026` |

**Customers** log in at `/login` with a phone number and an SMS code. In development, SMS is mocked: the code appears in the server console and on **`/dev/notifications`**, which refreshes itself. The demo customer is **70 123 401** (محمد عيتاني). They have a procedure (an echocardiogram) set by the cardiologist after a past consultation and waiting for them, a confirmed cardiology appointment (with notes and a pending change request), a pediatrics booking waiting for the admin's payment check, an unpaid dentist booking on the pay step, and a lab booking whose payment was rejected.

### Things to try

- **Search:** `/` → type "أسنان", "مستشفى" or "جونية", switch between "الأكثر حجزاً", "الأعلى تقييماً" and "الأقرب إليك" (asks for the location), filter by category, and point at a row to light its pin on the map. On a phone the map is behind the "الخريطة" button.
- **Company page:** `/arz-hospital` → services grouped by department, photos, reviews and info (hours, map, directions). "احجز موعداً" starts the booking.
- **Book a visit:** `/book/dr-samir` → step 1 "تبييض الأسنان" → step 2 a day and a time → "تابع إلى الدفع" (log in with any Lebanese number; the time stays selected) → step 3 shows the total ("service price + $1 booking fee"), the countdown, the Whish button and QR → enter a transfer number → "أرسل للتحقق". Then as admin `/admin/payments` → confirm.
- **Departments and times:** Owner → "الأقسام والأوقات" → a department → "أنشئ الأوقات" for a date range, weekdays and hours; close a single time or a whole day. "قسم جديد" adds a department.
- **Services:** Owner → "الخدمات" → add a service with its price and department; the side card shows what the patient pays.
- **Today's agenda:** Owner (`owner@arz.test`) → the dashboard lists today's visits. Open one whose time has passed → "حضر" or "لم يحضر" (it can be corrected), or "إلغاء الموعد" with a reason for a future one.
- **Owner profile:** Owner → "صفحة الشركة": description, category, contact links, logo, cover, up to 12 photos, and the map pin (click or drag; "استخدم موقعي الحالي").
- **New company:** `/register` → choose "العيادة" → pay panel → transfer number. The dashboard stays on the plan page until the admin approves at `/admin/plan-requests`. The free trial plan activates at once.
- **Settlement:** Admin → "تسوية الشركات": per company, what customers paid, the platform's fees and the company's share, with CSV export.
- **Procedure after a consultation:** Owner (`owner@arz.test`) → today's agenda → the visit already marked "حضر" → "العملية بعد الكشف": pick "تخطيط صدى القلب (Echo)" or type one, see what the patient pays, "أرسل للمريض". As the patient (70 123 401) → "حجوزاتي" → the procedure card → pick a time → "أوافق، احجز هذا الوقت" → step 3, or "لا أريد هذه العملية".
- **Cancel and change requests:** Owner → "طلبات الإلغاء والتغيير" (the badge counts them) → approve or reject with a reason. As the patient, a confirmed booking shows "اطلب الإلغاء" / "اطلب تغيير الموعد"; an unpaid hold is cancelled at once (after a confirmation dialog).
- **Refunds:** Admin → "مبالغ للإرجاع": cancelled paid bookings, the full amount to send back through Whish, then the transfer number.
- **English:** the globe button in any header switches the whole site (`/lang/en`, `/lang/ar`).

---

## Tech stack

| Concern | Choice |
|---|---|
| Server | Node.js 20, **Express 5** (async errors are handled without wrappers), ES modules |
| Views | **EJS** + `express-ejs-layouts` (layouts: `main`, `staff`, `landing`) and partials |
| Frontend | Tailwind CSS v4 (CLI), **Alpine.js CSP build**, GSAP (subtle), Chart.js (reports), vanilla ES modules — **no bundler** |
| Database | **MariaDB / MySQL** (`mysql2`) + **Drizzle ORM** (schema in JS, SQL migrations generated by drizzle-kit) |
| Validation | **Zod 4** with its built-in Arabic error messages |
| Jobs | Small MySQL-backed job runner (`src/jobs`): every 15 s in the app, or from a hosting cron URL |
| Sessions | `express-session` stored in MySQL (`src/config/sessionStore.js`) |
| Payments | Replaceable provider (`src/integrations/payment`): `manual` = Whish transfer + admin approval |
| Push | **Firebase Cloud Messaging** (firebase-admin + web SDK from gstatic) |
| Maps | **Leaflet 1.9** (served from `node_modules`) with OpenStreetMap tiles, darkened in CSS; the tile URL is configurable (`MAP_TILE_URL`) |
| SMS | Replaceable adapter: development **mock** and **Twilio** |

Vite is not used: the Tailwind CLI builds the CSS, and the browser loads native ES modules. Alpine, GSAP, Chart.js, Leaflet and the fonts are served directly from `node_modules` (`/vendor/*`, `/fonts`).

---

## Architecture

MVC with a **service layer**. Controllers are thin, all business rules live in services, and all SQL lives in models.

```
src/
  server.js / worker.js     entry points (web + jobs, or jobs only)
  app.js                    express wiring: helmet CSP, static, sessions, CSRF, routes, errors
  config/                   env (zod-validated), db (pool + drizzle + transaction helper), constants
  routes/                   URL → controller, plus role checks per router
  controllers/              parse input → call a service → render HTML or return JSON
  services/                 business rules (see below)
  models/                   persistence only; schema/ holds the Drizzle table definitions
  middleware/               auth, CSRF, validation, rate limits, uploads, id params, errors, view locals
  validators/               zod schemas for every form / JSON body
  jobs/                     job runner: sweeps (notifications, holds, reminders), day close, cleanup
  integrations/             payment, sms and push provider adapters (+ clearly labelled development mocks)
  locales/                  ar.js + en.js (same keys), index.js picks the request's language
  views/                    layouts / partials / pages per area
  public/                   css (Tailwind input + build), js (Alpine components), images, manifest
database/migrations/        generated SQL migrations (commit them)
database/seeds/seed.js      Arabic demo data
scripts/                    migrate, reset, create-admin, check-critical-flows
```

**Request flow example** (step 2 → hold): `routes/customer.routes.js` → `controllers/booking.controller.js#hold` → `services/appointment.service.js#hold`. In one transaction, the service reserves the time with one conditional update (`reserved_count < capacity`), inserts the appointment with its price snapshot and hold expiry, and queues the "held" SMS. After commit the SMS is sent and the patient is redirected to step 3.

### Key services

| Service | Responsibility |
|---|---|
| `access.service` | Company isolation: admin = all, owner = own company. Anything else is answered with **404**. |
| `site.service` | The company's one place (opening hours, holidays, booking rules) and its departments. A new company gets both. |
| `catalog.service` | Services and their prices (what patients book, each in one department). |
| `availability.service` | Slot generator, the owner's day view, and the bookable days and times. |
| `appointment.service` | Hold (with the price snapshot), expiry, cancel, reschedule, attendance, day close, the 15-minute reminder. |
| `offer.service` | Procedures the doctor sets after a consultation: propose, withdraw, the patient's book / decline. |
| `change-request.service` | Cancel and reschedule requests on confirmed bookings: request, withdraw, approve, reject, expiry at the start time. |
| `payment.service` | The pay step (through the payment provider), transfer submission (a transaction number is used once), admin confirm/reject, the refund queue. |
| `business.service` | Sign-up, the public profile (details, logo, cover, photos, map pin), admin company management. |
| `plan.service` | Plans, plan requests, admin approval. |
| `notification.service` | Outbox, push → SMS fallback, delivery tracking. |
| `note.service`, `review.service`, `report.service`, `audit.service` | Notes with visibility rules, reviews, reports, audit log. |

---

## The booking steps

| Step | URL | What happens |
|---|---|---|
| 1. Service | `/book/<company>` | Services grouped by department, each with its duration and total (price + fee). Skipped when there is one service. |
| 2. Day and time | `/book/<company>/<serviceId>?date=` | Free days as chips, then free times grouped into morning / afternoon / evening, an optional note, and a bar with the total and "تابع إلى الدفع". Posting it holds the time. A visitor goes to `/login?next=…` and comes back with `&slot=` preselected. |
| 3. Pay | `/me/appointments/<ref>/pay` | The total and its breakdown, the hold countdown, and the payment provider's panel. After the transfer number is sent, the page closes and the booking waits for the admin. |

A stepper on top shows where the patient is; done steps link back. "حجوزاتي" (`/me`) shows the next visit as a large card (with "ادفع الآن" while it is unpaid), the other upcoming bookings, and the past ones folded away.

## Appointments

```
step 2 ──hold()──▶ held + unpaid ──(hold minutes pass)──▶ expired (time released)
                      │ patient sends the transfer number (+ optional receipt)
                      ▼
                   held + awaiting_verification   (time stays reserved, no expiry)
                      │ platform admin confirms ─▶ confirmed + payment confirmed (who/when recorded)
                      │ platform admin rejects  ─▶ cancelled + payment rejected (time released)
confirmed ─after the start, owner marks─▶ completed (attended) ─▶ 1 review
                                       ─▶ no_show          (the owner can correct either)
held + unpaid ─patient cancels or moves it (after a confirmation)─▶ cancelled / moved
confirmed ─patient asks─▶ pending request ─owner approves─▶ cancelled (refund_due) / moved
                                         ─owner rejects, patient withdraws, or the start passes─▶ unchanged
held/confirmed ─owner cancels with a reason─▶ cancelled (refund_due when it was paid)
past days ─day close─▶ unmarked confirmed visits count as completed
```

- **No overbooking.** `UPDATE appointment_slots SET reserved_count = reserved_count + 1 WHERE id = ? AND is_open AND reserved_count < capacity` is a single atomic statement (0 rows matched = full), and a CHECK constraint backs it up. Every release decrements the count in the same transaction as the status change.
- **One booking per patient per department per day** (a unique index on a generated "active" column, since MySQL has no partial indexes).
- **Free times** are open, future, not full, and at least the company's minimum notice away; times of an inactive department or a hidden service are never offered.
- **Reschedule** moves the reservation to another free time of the same department atomically and keeps the payment. On a confirmed booking it goes through a request: the new time is reserved when the request is sent and released if it is not approved.
- **While the admin checks a transfer** the booking can be neither cancelled nor moved.
- **Procedures.** `procedure_offers` (one open offer per consultation, after the visit is completed) snapshot the name, price and fee; booking one uses the same hold and pay steps as a consultation, in the department the doctor chose. If the hold expires, the offer stays open.
- **Attendance** can only be marked after the start time; a hold that was never paid can't be marked.
- **Reminder.** One reminder, `REMINDER_MINUTES_BEFORE` (15) minutes before the appointment, claimed with a conditional update so it is sent once. A booking confirmed inside that window gets none.

## Payments

- **Price** = the service price + the platform fee (`platform_settings.platform_fee`, $1 by default, set in Admin → Settings). Both are **snapshotted on the appointment** (`service_name`, `service_price`, `platform_fee`, `amount_due`), so later price changes never touch a booking. A total of 0 confirms at once.
- **The manual provider** (`PAYMENT_PROVIDER=manual`, the default) shows the **platform's Whish link exactly as saved**, as a button and a QR code, the exact amount, and the admin's extra instructions. The URL is never modified and the amount is never assumed to be pre-filled.
  - Clicking the link or sending a receipt **never** marks anything as paid: only the platform admin does, at `/admin/payments`.
  - Receipts are checked by their bytes (jpeg/png/webp/pdf, ≤ 5 MB), stored outside `public/` with random names, and visible only to the admin and the uploader.
- **Connecting a gateway (Whish Pay).** We found no public developer documentation from Whish; its merchant gateway ("Whish Pay", a hosted checkout with a payment-status check) is set up with Whish as a merchant, which gives the credentials and the API details. Third-party plugins show it exists: a [Whish Pay app for Shopify](https://apps.shopify.com/whishpay) published by WHISH SAL, an [Odoo payment module](https://apps.odoo.com/apps/modules/19.0/payment_whish) that redirects to a Whish checkout and verifies each payment's status, and a [WooCommerce plugin](https://wordpress.org/plugins/codnloc-payment-gateway-for-whish-money/) that goes through a third-party service. With credentials in hand: add `src/integrations/payment/<name>.provider.js` whose `checkout()` returns `{ kind: 'redirect', url }`, add a return/callback route that verifies the payment with Whish and then confirms the booking, and register the provider in `integrations/payment/index.js` and `PAYMENT_PROVIDER`.
- **A transaction number is accepted once** (across bookings and plan requests, unless the earlier one was rejected). The receipt image is optional; the admin page flags payments without one.
- **Refunds.** Cancelling a paid booking (approved request or the company's own cancel) sets `refund_due`; Admin → "مبالغ للإرجاع" lists them, the admin sends the whole amount (fee included) through Whish and records the transfer number (`refunded`). A booking cancelled while its transfer was being checked becomes `refund_due` if the admin then confirms the money. Refunded bookings are left out of the settlement.
- **No wallet, balances or automatic transfers.** Refunds and the payouts to companies are done by hand.
- **Settlement** (Admin → "تسوية الشركات"): per company, the number of paid bookings, what customers paid, the platform's fees and the company's share (paid − fees), with CSV export.

## Search, map and company pages

- **Search (`/`).** One query (`business.model.searchPublic`) returns the live companies for both the list and the map: words match the name, description, city, address, a service or a department name, and category words ("مستشفى", "أسنان"…) match the category. Filter by category chips.
- **Ranking.** "الأكثر حجزاً" sorts by paid bookings. "الأعلى تقييماً" uses a **Bayesian average** (prior 3.5, weight 5), so two 5-star reviews don't outrank eighty 4.6s; companies without reviews come last and show "جديد". "الأقرب إليك" asks the browser for the location (rounded to ~100 m in the URL) and sorts by distance; companies without a map pin come last.
- **Stats** (`bookings_count`, `rating_avg`, `rating_count` on `businesses`) are refreshed by the job sweep and right after a review is written.
- **Map.** Leaflet with pins drawn in CSS. Pointing at a result lights its pin, and the popup links to the company. On a phone the map is a toggle ("الخريطة").
- **Company page (`/<company>`).** Cover, logo, name, category, city, open/closed now, today's hours, description, links (directions, Instagram, Facebook, website; the phone is for the platform only, patients book through the site), stats (bookings, rating, next free time), the "احجز موعداً" button, then tabs: services by department with prices and the next free day, photos, reviews, and info (weekly hours, cancellation policy, map, Google Maps link).
- **Owner profile editor** (`/owner/profile`): details and category, contact links, the map pin (click or drag; "use my location"), logo, cover and up to 12 photos (jpeg/png/webp, checked by their bytes, random names, served from `/media`).

## Companies, plans and company links

```
/register ──▶ company + owner account + its place + one department
   │          (no plan yet: nothing public, the dashboard shows only "خطتي")
   │ choose a plan → Whish link + QR → transfer reference (+ optional proof)
   ▼
plan request: pending (one per business at a time)
   │ platform admin checks the Whish account ─▶ approve → plan active until its expiry date,
   │                                             company pages and bookings go live
   │                                          ─▶ reject (reason shown to the owner)
   ▼
renewing the same plan early extends it from its current end date. Price 0 = activated at once.
```

- **Plans** are managed by the admin (`/admin/plans`): name, price, currency and duration in days (empty = never expires).
- **Live company** = active (not suspended) + approved plan that has not expired. Search, public pages and bookings require it. When a plan expires, the company link stops and the owner is asked to renew.
- **Company links** live at the site root. Words the site uses (`login`, `admin`, `register`…) are reserved. Old `/b/<place>` and `/<company>/<anything>` links redirect (301) to the company link; the old take-a-number pages (`/t/…`, `/display/…`, `/operator`) answer 404.
- The admin can still create a company directly and give it a plan (no payment request).

## Notes, reviews, reports

- **Notes** have three kinds:
  - `customer`: written by the patient.
  - `internal`: the company only. Never returned by any customer-facing query.
  - `shared`: written by the company and visible to the patient.

  Visibility is enforced in `note.service` / `appointment.service.customerView`.
- **Reviews.** One per completed appointment (unique constraint), with an owner reply. They are shown on the company page and feed its rating in search.
- **Reports** (owner): appointments per service, attended, no-shows, cancellations and expiries, attendance rate, and expected and admin-confirmed income per service (the platform fee is not the company's income). Filters are date range and department, with Chart.js charts and CSV exports. The CSVs have a UTF-8 BOM so Excel shows Arabic correctly, and formula injection is neutralised.

## Notifications

- **Outbox pattern.** Notification rows are written inside the business transaction and sent right after commit. A failed attempt is retried by the job sweep with backoff (15 s, 30 s, 1 min, 2 min; 5 tries). Statuses are `queued → sending → sent → delivered/failed`. A row stuck in `sending` (e.g. the app restarted mid-send) is retried after 10 minutes.
- **What is sent:** the hold (with the pay link), transfer received, confirmed, rejected, expired, cancelled by the company, a procedure set by the doctor, the decision on a cancel or change request, a refund sent, and the 15-minute reminder. Each goes out in the recipient's language.
- **OTP.** 6 digits, HMAC-hashed, 5-minute validity, 5 attempts, 60 s resend cooldown, 5 per hour per phone, plus a per-IP rate limit. The SMS text is redacted in the log, and the plaintext is wiped once sent.
- **SMS providers** (`SMS_PROVIDER`):
  - `mock` (**development only — nothing is sent**; see the console and `/dev/notifications`).
  - `twilio` (REST API). Delivery callbacks go to `POST /webhooks/sms/twilio?secret=SMS_WEBHOOK_SECRET`.
  - To add a provider, create `integrations/sms/<name>.provider.js` with `send({ to, body })` and register it in `integrations/sms/index.js`.
- **Push (Firebase).** The appointment page offers "enable notifications" for a confirmed visit.
  1. Create a Firebase project.
  2. Add a web app.
  3. Generate a Web Push key pair (Cloud Messaging).
  4. Create a service-account key.
  5. Fill in the `FIREBASE_*` variables.

  Without them the push **mock** is used. In mock mode "enable notifications" registers a fake device, so the push → SMS fallback logic still runs. On iPhone, web push only works after "Add to Home Screen" (iOS 16.4+); the app ships a manifest and shows this hint.

## Security

- **Server-side checks.** Every input is validated with Zod. Every owner query is scoped through `access.service`, and `business_id` always comes from the session. Numeric route ids are checked, so anything else gets a 404.
- **Sessions** are stored in MySQL: httpOnly, SameSite=Lax, secure in production, regenerated at login. Staff sessions last 12 h, customer sessions 30 days.
- **CSRF** uses a synchronizer token (hidden `_csrf` field or the `X-CSRF-Token` header). Multipart uploads are verified right after parsing.
- **Rate limits** apply to login, OTP, sign-up, booking, uploads and the JSON APIs. They are kept in memory; use a shared store if you run several instances.
- **Strict CSP** via helmet: no inline scripts and no `eval` (that is why the Alpine **CSP build** is used); page data is passed in escaped `data-*` attributes.
- **Passwords** are hashed with bcrypt; there are no stack traces in production responses.
- **Audit log** covers platform settings, companies, profile and hours changes, departments, services, slot bulk actions, payment decisions, plans, company cancellations and review replies.

## Scripts

| Command | What it does |
|---|---|
| `npm run db:start` / `db:stop` | Start (in the background) / stop the portable local MariaDB in `.local/` |
| `npm run db:generate` | Generate a new SQL migration after editing `src/models/schema/*` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:seed` | Load demo data (empty DB only) |
| `npm run db:reset` | Drop everything → migrate → seed (refuses in production) |
| `npm run create-admin -- --email … --password …` | Create (or reset the password of) the platform admin on a real site |
| `npm run build` / `css:build` / `css:watch` | Build the Tailwind CSS |
| `npm run dev` | CSS watcher + server with auto-restart |
| `npm start` | Production server (`RUN_JOBS=false` + `npm run worker` to split jobs out) |
| `npm run check` | Critical-workflow checks (see below) |

## Critical-workflow checks

`npm run check` (`scripts/check-critical-flows.js`) creates its own isolated companies, departments, services, times and users, runs **71 checks** through the same services the routes use (plus a real HTTP run on a random local port), and deletes everything afterwards:

- **Company isolation:** another company's owner gets 404 on a department, its times, an appointment (view, cancel, attendance) and its notes; an owner reaches only their company's one place and departments; a patient can't open someone else's booking.
- **Simultaneous bookings:** 20 parallel bookings on a capacity-1 time → exactly 1 succeeds; on capacity 3 → exactly 3. Expired holds, rejected payments and cancellations (by the patient or the company) release the time.
- **Booking rules:** one booking per patient per department per day; a time of another department or company is refused; closed times and times inside the minimum notice are refused; an inactive department hides its services; rescheduling moves the reservation and keeps the payment; customers are offered only open, future, not-full times.
- **Attendance:** not before the start time; attended ↔ no-show can be corrected; an unpaid hold can't be marked; the day close completes unmarked past visits, not today's.
- **Note privacy:** patients never receive internal notes and cannot write internal or shared ones.
- **Payment permissions:** sending a transfer only sets "awaiting verification" and stops the hold's expiry; patient and owner cannot confirm; the admin confirms once, and who and when are recorded and audited; the pay step offers the Whish transfer with the exact amount.
- **Plans, places, departments:** a new company is not public until its plan is approved, and only one request can wait; owners can't approve; approval sets the expiry; a new company gets exactly one place (named like it) with one department, even on parallel first visits; reserved words can't be company links.
- **Booking steps over HTTP:** the company page lists services by department; step 1 and step 2 render with the stepper and the free time; one service skips step 1; a visitor is sent to the login with the day and time kept; after the SMS code the time is still selected and the hold leads to step 3; sending the transfer leaves the booking awaiting the admin and closes step 3; old links redirect (301) and take-a-number pages are 404; search finds a company by a service or department name.
- **Services and prices:** a booking keeps service price + platform fee after the price changes; another company's owner can't open or edit a service or sell in someone else's department; a hidden service can't be booked; settlement's company share + platform fees = what customers paid, and only the admin sees it; the owner's report counts attendance and never another company's data.
- **Search ranking:** stats count paid bookings and ratings; "most booked", "top rated" (Bayesian, unrated last) and "nearest" (no pin last) order correctly; companies without a live plan never show.
- **Reminder:** a confirmed appointment gets one reminder inside the 15-minute window, never twice, and none before it.
- **Login keeps the booking:** a wrong code keeps the visitor on the code page; the right code holds the chosen time and lands on step 3.
- **Transaction numbers:** a number already used is refused; a transfer without a receipt image is accepted for review; nothing is confirmed without the admin.
- **Procedures:** not bookable from public pages (direct link → 404); an offer only after a completed visit, invisible to other patients and companies, with the price kept.
- **Requests and refunds:** approve, reject and withdraw; two requests on the same last time; times released exactly once; a request expires at the start; refunds stay out of settlement and only the admin records them.
- **Translations:** `en.js` has exactly the keys of `ar.js`.

## Assumptions & limitations

- **Region:** Lebanon. The default timezone is `Asia/Beirut` (configurable per company), service prices are in USD (plans may be USD or LBP), phones are normalised to E.164 (default country LB), and Western digits are used.
- **Languages:** Arabic (default) and English. All strings are in `src/locales/ar.js` and `en.js`; what companies write is not translated.
- **Appointments** are always a date and a time. The take-a-number lines of the first version were removed.
- **Ownership:** one company per owner, one place per company (no branches), no staff accounts.
- **Categories** are a fixed list, healthcare first (`COMPANY_CATEGORIES` in `config/constants.js`, names in the locale file).
- **Map tiles** come from OpenStreetMap's public servers by default, which are meant for light use only and block requests without a Referer (the tiles send the site's origin; pages send none). Before real traffic, set `MAP_TILE_URL` to a tile provider you have an account with.
- **Whish Money** is a manual transfer + admin approval until the platform gets Whish Pay merchant credentials (see [Payments](#payments)). The seed uses a **placeholder link**, so set the real one in Admin → Settings.
- **Mocked or untested:** SMS is mocked in development. Twilio is implemented from its REST docs but **not tested against a live account**. Push runs as a mock until the Firebase credentials are set.
- **Rate limiting** is in memory, which suits one Node process (how shared hosting runs it).
- **No automated test suite**, as requested; `npm run check` covers the critical flows.

## Deploying to Hostinger

Hostinger's web hosting and Cloud plans run [Node.js web apps](https://docs.hostinger.com/node.js/creating-an-app) with a MariaDB database (no VPS needed). Vercel does not fit this app: it needs a disk that keeps uploads, jobs that run every few seconds, and a MySQL database.

**How Hostinger runs the app** (seen on the server):
- hPanel clones the GitHub branch, runs `npm install` (our `postinstall` script builds the CSS), and keeps each build in `~/domains/DOMAIN/hbuilds/versions/<id>/nodejs`. `hbuilds/current` points at the live one.
- **Pushing to the connected branch redeploys automatically.**
- LiteSpeed loads the entry file with `require()`, so `src/server.js` and everything it imports must not use top-level `await`. The app must call `listen()` within about 3 seconds: `src/server.js` listens first and answers 503 until migrations and jobs are ready (a first migration takes several seconds).
- Console output goes to `hbuilds/current/nodejs/console.log`. `touch hbuilds/current/nodejs/tmp/restart.txt` restarts the app.
- Each build gets a fresh folder, so anything written inside the app folder is lost on the next deploy. Uploads and settings live outside it.

### One-time setup
1. **Database.** hPanel → Databases → Management: create a database and user (host `localhost` for the app).
2. **Private settings file.** Settings live in `~/dawri/.env` (chmod 600, outside the app folder), with payment proofs in `~/dawri/uploads`. The app reads that file by itself (or the path in `ENV_FILE`), so it survives redeploys and can be edited over SSH. It needs:
   - `NODE_ENV=production`, `APP_URL=https://your-domain`, `TRUST_PROXY=1`;
   - `DATABASE_URL=mysql://USER:PASSWORD@localhost:3306/DATABASE` (URL-encode special characters);
   - `RUN_MIGRATIONS=true`, `RUN_JOBS=true`, `DB_POOL_SIZE=5`;
   - random `SESSION_SECRET`, `OTP_SECRET`, `CRON_SECRET`, `SMS_WEBHOOK_SECRET`;
   - `UPLOAD_DIR=/home/USER/dawri/uploads`;
   - `SMS_PROVIDER=twilio` + `TWILIO_*` (customers cannot sign in without real SMS), and optionally `FIREBASE_*`.
3. **App.** hPanel → Websites → Add Website → **Push your code, we host it** → Connect with GitHub (this repository, branch `main`), or **Upload your files** with a ZIP made by `git archive --format=zip -o dawri.zip main` (no automatic redeploys):
   - application type **Express** (not Next.js: that one fails with "No output directory found after build"), Node **22**, package manager npm;
   - entry file `src/server.js` (hPanel suggests `src/app.js`, which never starts the server); build command and output directory empty;
   - no environment variables are needed (the app reads `~/dawri/.env`). Hostinger lists every key of `.env.example` with an empty value: leave them empty (the app ignores empty variables) or delete them.
4. **First admin**, over SSH from the live build folder:
   ```
   cd ~/domains/DOMAIN/hbuilds/current/nodejs
   /opt/alt/alt-nodejs22/root/usr/bin/node scripts/create-admin.js --email you@example.com --password 'a-long-password'
   ```
   Then sign in at `/staff/login` and set the real Whish link in Admin → Settings.
5. **Cron job** (hPanel → Advanced → Cron Jobs; there is no `crontab` over SSH), every minute:
   `curl -s "https://your-domain/internal/tick?key=CRON_SECRET" > /dev/null`
   This keeps alerts, hold expiry and retries running even when the host pauses an idle app.
6. **Never** run `npm run db:seed` / `db:reset` on the live site: they refuse in production anyway.

### Client preview (demo data, no SMS account)
To show the app before the SMS account is ready, use the same setup with its own database and `NODE_ENV=development` in the settings file. Login codes then appear at `/dev/notifications`, and the demo data can be loaded. After the first start (it creates the tables), from the live build folder:
```
NODE=/opt/alt/alt-nodejs22/root/usr/bin/node
$NODE database/seeds/seed.js
$NODE scripts/create-admin.js --email admin@dawri.test --password 'a-new-long-password'
```
The second command matters: the demo passwords are published in this README. Anyone with the address can read the login codes, so never put real patients or payments on a preview.

**Going live:** create a new empty database, then set `DATABASE_URL`, `NODE_ENV=production` and the `TWILIO_*` values in the settings file, restart, and create the real admin (step 4).

### Later deploys
Push (or merge) to `main`: Hostinger rebuilds and restarts, and pending migrations run on start. Check `console.log` and `/healthz` afterwards.
