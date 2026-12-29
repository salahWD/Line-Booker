# دوري — Appointment booking for clinics and health centres

An Arabic-first (RTL), mobile-first web app (with an English version) where patients **book a diagnostic consultation at a clinic or health centre**. The whole app serves one flow:

**Booking is a process of three steps:**
1. **Department.** The patient picks a department of the clinic (for example "عيادة الأطفال"). Each department has its own **consultation price** (USD, 0 = free). A clinic with one department skips this step.
2. **Day and time.** The patient picks a free day, then a free time of that department, and can add a note. A visitor is asked to log in here (phone + SMS code) and comes back with the same day and time selected.
3. **Pay.** The time is **held** for a few minutes while the patient chooses how to pay the consultation price (the patient pays **the price only**, no site fee):
   - **Cash at the clinic** (a per-clinic setting, on by default): the booking goes straight to the clinic.
   - **Online, through the Whish Pay gateway:** "ادفع عبر Whish" sends the patient to Whish's payment page (Whish app or account + OTP); the money goes to the **platform's** Whish merchant account. When Whish's status API says the payment succeeded, the booking goes to the clinic. Nobody confirms payments by hand.

**The clinic accepts each booking.** A new booking waits on the clinic's overview ("بانتظار قبولك", with a badge in the menu) until the clinic **accepts** it (confirmed) or **declines** it (cancelled; refunded in full if it was paid online). A booking nobody decided on is cancelled at its start time. A free consultation goes straight to the clinic.

One reminder reaches the patient **15 minutes before** the visit as a **push notification** (Firebase), with **SMS as the fallback** (the pay page says so). After the start time the owner marks the visit **attended** or **no-show**.

**The platform's commission.** The clinic, never the patient, pays the platform **$0.50 per kept booking** (confirmed, completed or no-show; set in Admin → Settings and snapshotted on each booking). It is deducted from what the platform collected online for the clinic; for cash bookings the clinic owes it. Settlement shows the net per clinic.

**Payment gateway.** The pay step goes through a payment-provider slot (`src/integrations/payment`): `whish` (Whish Pay: the sandbox first, then the live API, set by `WHISH_*`) or `mock` (a local stand-in for Whish's page, development only). See [Payments](#payments).

**Departments hold the free times and the consultation price.** A company has one or more departments (for example "عيادة الأطفال", "المختبر"). The owner opens free times per department. A new company gets one department automatically.

**The main page is a search engine for companies** (and the patient's home page). `/` searches every live company by name, category, city or department, ranks them by **most booked**, **top rated** or **nearest**, and shows them all on a **map** with a "my location" button that shows the patient's position and the clinics around it. The map is **Google Maps** when `GOOGLE_MAPS_API_KEY` is set, otherwise Leaflet + OpenStreetMap. Each company has an Instagram-style **profile page** at `site.com/<company>`: logo, cover, description, contact links, opening hours, photos, map pin, its departments with their consultation prices, and reviews.

**A company is one place.** There are no branches: a company has one address and one set of opening hours. (Internally the place is still a `branches` row, one per company; nobody ever sees the word "branch".)

**Companies sign up themselves, for free.** There are no plans: every clinic gets every feature.
1. `/business` explains the service to clinics and centres and the $0.50 commission.
2. A company registers at `/register` (company, owner, its place and one department).
3. The platform admin reviews it and **approves** it (Admin → الشركات). The company's link goes live and it appears in search. Until then the owner can set up the clinic but nothing is public.

**After the consultation.** From the appointment page the doctor picks a **service** for that patient (from the clinic's private list, or typed in), with its details and price. The patient accepts and books a new appointment for it (paying the service price, cash or online), or declines. Services never appear on public pages.

**Cancelling or moving a confirmed booking needs the company.** An unpaid hold can be cancelled or moved at once. A confirmed booking needs a request the company approves or rejects; a reschedule request already holds the new time. An approved (or company) cancellation of a booking paid online is **refunded in full**: the admin sends it back through Whish and records the transfer number.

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
| Owner — dermatology clinic in Byblos, new, no history yet (`/rita-derma`) | `owner@rita.test` | `Owner@2026` |
| Owner — nutrition clinic that just registered, waiting for the admin's approval | `owner@zahra.test` | `Owner@2026` |
| Other owners: lab in Jounieh, physiotherapy in Saida, imaging in Zahle, clinics in Nabatieh | `owner@shifa.test`, `owner@saida.test`, `owner@zahle.test`, `owner@janoub.test` | `Owner@2026` |

**Customers** log in at `/login` with a phone number and an SMS code. In development, SMS is mocked: the code appears in the server console and on **`/dev/notifications`**, which refreshes itself. The demo customer is **70 123 401** (محمد عيتاني). They have a service (an echocardiogram) set by the cardiologist after a past consultation and waiting for them, a confirmed cardiology appointment (with notes and a pending change request), a pediatrics booking paid through Whish and waiting for the clinic, an unpaid dentist booking on the pay step (cash or Whish), a cash booking the medical centre has not accepted yet, and a lab booking that expired after an unfinished Whish payment.

### Things to try

- **Search:** `/` → type "أسنان", "مستشفى" or "جونية", switch between "الأعلى تقييماً", "الأكثر حجزاً" and "الأقرب إليك" (asks for the location), filter by category or by city (the "لبنان" pill in the header), tap a heart to save a clinic (kept in the browser; the "المفضلة" chip lists them), and point at a card to light its pin on the map. "موقعي" on the map shows where you are and the nearest clinics. On a phone the map is behind the "الخريطة" button.
- **Company page:** `/arz-hospital` → departments with their consultation prices, photos, reviews and info (hours, map, directions). "احجز موعداً" starts the booking.
- **Book a visit:** `/book/arz-hospital` → step 1 a department → step 2 a day, then drag the clock's hour hand to a lit dot (or tap a time under the clock) → "تابع إلى الدفع" (log in with any Lebanese number; the time stays selected) → step 3: "سأدفع في العيادة" (cash), or "ادفع عبر Whish" (Whish's page; locally the test page). Either way the booking then waits for the clinic.
- **The clinic accepts:** Owner (`owner@arz.test`) → the overview lists "بانتظار قبولك" (the menu badge counts them; a toast appears when a new one arrives) → "قبول" or "رفض".
- **Departments and times:** Owner → "الأقسام والأوقات" → a department → its consultation price, and "أنشئ الأوقات" for a date range, weekdays and hours; close a single time or a whole day. "قسم جديد" adds a department.
- **Services:** Owner → "الخدمات": the clinic's private list the doctor picks from after a consultation.
- **Today's agenda:** the overview also lists today's visits. One whose time has passed → "حضر" or "لم يحضر" (it can be corrected); open a future one for "إلغاء الموعد" with a reason.
- **Cash or not:** Owner → "الإعدادات" → "قبول الدفع نقداً في العيادة".
- **Owner profile:** Owner → "ملف العيادة": description, category, contact links, logo, cover, up to 12 photos, and the map pin (click or drag; "استخدم موقعي الحالي").
- **New company:** `/register` → the dashboard opens with a "waiting for approval" notice; as admin → "الشركات" → "موافقة" (`owner@zahra.test` is waiting already).
- **Settlement:** Admin → "تسوية الشركات": per company, kept bookings, what was collected online, cash bookings, the commission and the net (negative = the clinic owes the platform), with CSV export.
- **Service after a consultation:** Owner (`owner@arz.test`) → open a confirmed or attended visit → pick "تخطيط صدى القلب (Echo)" or type one, see the price, "أرسل للمريض". As the patient (70 123 401) → "حجوزاتي" → the service card → pick a time → accept → step 3, or decline.
- **Reports:** Owner → "التقارير": per department, consultations and services done, online and cash income, the commission and the clinic's share.
- **Cancel and change requests:** Owner → "طلبات الإلغاء والتغيير" (the badge counts them) → approve or reject with a reason. As the patient, a confirmed booking shows "اطلب الإلغاء" / "اطلب تغيير الموعد"; an unpaid hold is cancelled at once (after a confirmation dialog).
- **Pay with Whish (test mode):** on step 3 → "ادفع عبر Whish" → the local Whish page → "ادفع (نجاح)" → back on the booking, paid and waiting for the clinic. Admin → "المدفوعات" lists it.
- **Refunds:** Admin → "مبالغ للإرجاع": cancelled paid bookings, the full amount to send back through Whish, then the transfer number.
- **Notifications and account (patient, on a phone the bottom tab bar):** "الإشعارات" lists the messages the patient received (the count shows what is new since the last visit); "حسابي" changes the name and the language.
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
| Payments | **Whish Pay** gateway (`src/integrations/payment/whish.provider.js`; sandbox, then live), or a local `mock` in development |
| Push | **Firebase Cloud Messaging** (firebase-admin + web SDK from gstatic) |
| Maps | **Google Maps** (Maps JavaScript API) when `GOOGLE_MAPS_API_KEY` is set; otherwise **Leaflet 1.9** (served from `node_modules`) with OpenStreetMap tiles (`MAP_TILE_URL`). One interface in `public/js/maps.js` |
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
| `catalog.service` | The clinic's private services and their prices (what the doctor offers after a consultation). |
| `availability.service` | Slot generator, the owner's day view, and the bookable days and times. |
| `appointment.service` | Hold (with the price snapshot), cash choice, the clinic's accept / decline, expiry, cancel, reschedule, attendance, day close, the 15-minute reminder. |
| `offer.service` | Services the doctor sets after a consultation: propose, withdraw, the patient's book / decline. |
| `change-request.service` | Cancel and reschedule requests on confirmed bookings: request, withdraw, approve, reject, expiry at the start time. |
| `payment.service` | Whish Pay attempts (start, verify with Whish's status API, callback, job sweep), late and duplicate payments, the refund queue. |
| `business.service` | Sign-up, the admin's approval, the public profile (details, logo, cover, photos, map pin), admin company management. |
| `notification.service` | Outbox, push → SMS fallback, delivery tracking. |
| `note.service`, `review.service`, `report.service`, `audit.service` | Notes with visibility rules, reviews, reports, audit log. |

---

## The booking steps

| Step | URL | What happens |
|---|---|---|
| 1. Department | `/book/<company>` | The departments with their consultation prices and next free day. Skipped when there is one department. |
| 2. Day and time | `/book/<company>/<departmentId>?date=` | Free days as chips, then the free times on a clock (drag the hour hand to a lit dot; a صباحاً / مساءً switch when both have times; the same times as buttons under it), an optional note, and a bar with the total and "تابع إلى الدفع". Posting it holds the time. A visitor goes to `/login?next=…` and comes back with `&slot=` preselected. |
| 3. Pay | `/me/appointments/<ref>/pay` | The price, the hold countdown, "pay cash at the clinic" (when the clinic accepts cash) and the payment provider's panel, plus the 15-minute reminder note. After either choice the page closes and the booking waits (for the admin's payment check, then the clinic). |

A stepper on top shows where the patient is; done steps link back. "حجوزاتي" (`/me`) shows the next visit as a large card (with "ادفع الآن" while it is unpaid), the other upcoming bookings, and the past ones folded away.

## Appointments

```
step 2 ──hold()──▶ held + unpaid ──(hold minutes pass)──▶ expired (time released)
                      │ patient chooses cash ─────────────────────────▶ pending + at_clinic (cash)
                      │ "Pay with Whish" → Whish's page (the hold is stretched to 15 min)
                      │ Whish's status API: success ─▶ pending + payment confirmed (online)
                      │                     failed  ─▶ still held + unpaid (pay again)
                      │ paid after the hold ended / after a cancel ─▶ refund_due
pending ─clinic accepts─▶ confirmed
        ─clinic declines─▶ cancelled (refund_due when paid online)
        ─start time passes undecided─▶ cancelled (refund_due when paid online)
(a free consultation goes straight to pending; a booking for a service the patient accepted skips pending)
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
- **Services after a consultation.** `procedure_offers` (one per consultation, once it is confirmed or completed) snapshot the name and price; booking one uses the same hold and pay steps as a consultation, in the department the doctor chose, and is confirmed without a second acceptance. If the hold expires, the offer stays open.
- **Attendance** can only be marked after the start time; a hold that was never paid can't be marked.
- **Reminder.** One reminder, `REMINDER_MINUTES_BEFORE` (15) minutes before the appointment, claimed with a conditional update so it is sent once. A booking confirmed inside that window gets none.

## Payments

- **Price** = the department's consultation price (or the service price for a service the doctor offered). The patient pays exactly that. The **commission** (`platform_settings.platform_fee`, $0.50 by default, Admin → Settings) is the clinic's cost. Both are **snapshotted on the appointment** (`service_name`, `service_price`, `platform_fee` = the commission, `amount_due` = the price, `payment_method` = cash or online), so later changes never touch a booking.
- **Whish Pay (`PAYMENT_PROVIDER=whish`).** Each "ادفع عبر Whish" is a row in `payments` with a new numeric `external_id` (time-based, unique across databases, never reused). The server calls `POST {WHISH_BASE_URL}/payment/whish` with the headers `channel`, `secret`, `websiteUrl` and `{ amount, currency, invoice, externalId, success/failure callback and redirect URLs }`, gets `collectUrl` (Whish's page) and **shows it inside the pay page**, in a frame of the payment panel (like PayPal or Paddle checkouts: the patient never leaves the site, and types nothing into our own fields). The page asks `/me/appointments/<ref>/pay/status` every 4 seconds (Whish's status API at most once per 3 s) and opens the booking once paid. When Whish sends its frame back to the site, `/pay/done` (public, since the frame may carry no session) hands the whole window to `/pay/return`. The CSP allows Whish in frames (`frame-src`: `WHISH_FRAME_ORIGINS`, default whish.money and the gateway's host); "open it in a new window" is offered in case Whish refuses to be framed. Without JavaScript the form still works: a hand-over page sends the browser to Whish and back.
  - **Only Whish's status API pays a booking** (`POST /payment/collect/status` → `collectStatus` `success | failed | pending`). Three things ask it: Whish's callback (`GET /webhooks/payment/whish?ref=<externalId>&token=<HMAC>`, sent once), the patient's return (`/me/appointments/<ref>/pay/return`, or "تحقّق من الدفع"), and the job sweep (every minute for attempts without an answer; an attempt unanswered for an hour has failed). Applying an answer is idempotent.
  - A Whish link allows one try and expires after about 5 minutes, so while one is open (7 minutes) "pay" shows the same Whish page again (no second try) and cash is refused. Starting a payment stretches the hold to 15 minutes so Whish's answer arrives before the time is released.
  - **Late or duplicate money.** Paid after the hold ended (or after the patient cancelled): the booking becomes `refund_due` and the attempt is marked `late`. Paid twice: the second attempt is marked `duplicate` (Admin → المدفوعات, counted in the menu) for the admin to refund.
  - **Where the API comes from.** Whish publishes no public API documentation. The calls follow two independent integrations (an unofficial Whish Pay SDK and a project built on an older Whish spec) that agree on the endpoints, headers and fields; they disagree on the sandbox host (`partner.api.sbx.whish.money`, the default, vs `lb.sandbox.whish.money`). **Check them against the documents Whish gives with the merchant credentials** and set `WHISH_BASE_URL` accordingly. Whish refuses callback URLs on localhost, so the sandbox can only be tested from a public address (the preview).
  - **Going live** = the live `WHISH_BASE_URL` and the live `WHISH_CHANNEL` / `WHISH_SECRET` (and `WHISH_WEBSITE_URL` if the registered site differs from `APP_URL`).
- **Local test mode (`PAYMENT_PROVIDER=mock`, the default in development without credentials).** "ادفع عبر Whish" opens `/dev/whish/<externalId>` on this site with "pay" and "fail" buttons; it behaves like the gateway (one callback, then back to the site). Refused in production. `npm run check` always uses it.
- **Admin → المدفوعات** lists the online payments of the last 30 days (read-only) and shows which gateway is in use and whether it is configured.
- **Refunds.** Cancelling a booking paid online (approved request, the company's own cancel or decline, a booking left undecided, or money that arrived after the hold ended) sets `refund_due`; Admin → "مبالغ للإرجاع" lists them, the admin sends the whole amount through Whish and records the refund's transaction number (`refunded`). Whish's refund API is not used (it is experimental and needs server IPs registered with Whish). Refunded bookings are left out of the settlement.
- **No wallet, balances or automatic transfers.** Refunds and the payouts to companies are done by hand.
- **Settlement** (Admin → "تسوية الشركات"): per company over a period, the kept bookings (confirmed, completed, no-show), what the platform collected online, the cash bookings, the commission ($0.50 × kept bookings) and the **net** = online − commission. A negative net is what the clinic owes the platform. CSV export.

## Search, map and company pages

- **Search (`/`).** One query (`business.model.searchPublic`) returns the live companies for both the list and the map: words match the name, description, city, address or a department name (never the private services), and category words ("مستشفى", "أسنان"…) match the category. Filter by category chips.
- **Ranking.** "الأكثر حجزاً" sorts by paid bookings. "الأعلى تقييماً" uses a **Bayesian average** (prior 3.5, weight 5), so two 5-star reviews don't outrank eighty 4.6s; companies without reviews come last and show "جديد". "الأقرب إليك" asks the browser for the location (rounded to ~100 m in the URL) and sorts by distance; companies without a map pin come last.
- **Stats** (`bookings_count`, `rating_avg`, `rating_count` on `businesses`) are refreshed by the job sweep and right after a review is written.
- **Map.** Google Maps when `GOOGLE_MAPS_API_KEY` is set (`public/js/maps-google.js`), otherwise Leaflet with pins drawn in CSS (`maps-leaflet.js`); `maps.js` drives both through one interface, and falls back to Leaflet if Google refuses the key. Pointing at a result lights its pin, and the popup links to the company. "موقعي" asks for the location and shows the patient's dot with the nearest clinics. On a phone the map is a toggle ("الخريطة").
- **Getting a Google Maps key.** In the Google Cloud console: create a project, enable billing and the **Maps JavaScript API**, create an API key, and restrict it to **HTTP referrers** (`https://your-domain/*`) and to the Maps JavaScript API only. Put it in `GOOGLE_MAPS_API_KEY` (both hPanel and `~/dawri/.env` on Hostinger). The map pages (and only they) then allow Google's scripts, styles and images in the CSP.
- **Company page (`/<company>`).** Cover, logo, name, category, city, open/closed now, today's hours, description, links (directions, Instagram, Facebook, website; the phone is for the platform only, patients book through the site), stats (bookings, rating, next free time), the "احجز موعداً" button, then tabs: departments with their consultation prices and the next free day, photos, reviews, and info (weekly hours, cancellation policy, map, Google Maps link).
- **Owner profile editor** (`/owner/profile`): details and category, contact links, the map pin (click or drag; "use my location"), logo, cover and up to 12 photos (jpeg/png/webp, checked by their bytes, random names, served from `/media`).

## Companies, approval and company links

```
/register ──▶ company + owner account + its place + one department
   │          (not approved yet: nothing public; the owner can set everything up)
   │ platform admin → "الشركات" → approve (audited)
   ▼
approved: the company link and bookings go live and it appears in search
```

- **No plans.** Every clinic has every feature; the platform earns the per-booking commission. Migration `0008` marks the companies that had a plan as approved; `0009_remove_plans` then drops the plan tables.
- **Live company** = active (not suspended) + approved (`businesses.approved_at`). Search, public pages and bookings require it.
- **Company links** live at the site root. Words the site uses (`login`, `admin`, `register`…) are reserved. Old `/b/<place>` and `/<company>/<anything>` links redirect (301) to the company link; the old take-a-number pages (`/t/…`, `/display/…`, `/operator`) answer 404.
- A company the admin creates directly is approved at once.

## Notes, reviews, reports

- **Notes** have three kinds:
  - `customer`: written by the patient.
  - `internal`: the company only. Never returned by any customer-facing query.
  - `shared`: written by the company and visible to the patient.

  Visibility is enforced in `note.service` / `appointment.service.customerView`.
- **Reviews.** One per completed appointment (unique constraint), with an owner reply. They are shown on the company page and feed its rating in search.
- **Reports** (owner): per department, appointments, attended, no-shows, cancellations and expiries, attendance rate, the work done (consultations and services completed), and income online and in cash, the commission and the clinic's share. Filters are date range and department, with Chart.js charts and CSV exports. The CSVs have a UTF-8 BOM so Excel shows Arabic correctly, and formula injection is neutralised.

## Notifications

- **Outbox pattern.** Notification rows are written inside the business transaction and sent right after commit. A failed attempt is retried by the job sweep with backoff (15 s, 30 s, 1 min, 2 min; 5 tries). Statuses are `queued → sending → sent → delivered/failed`. A row stuck in `sending` (e.g. the app restarted mid-send) is retried after 10 minutes.
- **What is sent:** the hold (with the pay link), transfer received, accepted or declined by the clinic, rejected, expired, cancelled by the company, a procedure set by the doctor, the decision on a cancel or change request, a refund sent, and the 15-minute reminder. Each goes out in the recipient's language.
- **OTP.** 6 digits, HMAC-hashed, 5-minute validity, 5 attempts, 60 s resend cooldown, 5 per hour per phone, plus a per-IP rate limit. The SMS text is redacted in the log, and the plaintext is wiped once sent.
- **SMS providers** (`SMS_PROVIDER`):
  - `mock` (**development only — nothing is sent**; see the console and `/dev/notifications`).
  - `twilio` (REST API; the default when `TWILIO_ACCOUNT_SID` is set and `SMS_PROVIDER` is empty). Delivery callbacks go to `POST /webhooks/sms/twilio?secret=SMS_WEBHOOK_SECRET`. With real SMS, `/dev/notifications` answers 404 even in development, the login pages stop pointing to it, and without Firebase every alert goes by SMS (the push mock is off).
  - **Setting up Twilio:** create an account, then in the Twilio console enable Lebanon under Messaging → Settings → Geo permissions, and get a sender: a Twilio number, or an alphanumeric sender name where Lebanon allows it (check Twilio's SMS guidelines for Lebanon). A trial account only sends to numbers verified in the console. Put `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM` in the settings (on Hostinger: the hPanel variables and `~/dawri/.env`), and set `SMS_PROVIDER=twilio` or leave it empty.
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
- **Strict CSP** via helmet: no inline scripts and no `eval` (that is why the Alpine **CSP build** is used); page data is passed in escaped `data-*` attributes. With a Google Maps key, the map pages alone get Google's additions (its scripts, inline styles, images and fonts).
- **Passwords** are hashed with bcrypt; there are no stack traces in production responses.
- **Audit log** covers platform settings, companies, profile and hours changes, departments, services, slot bulk actions, payment decisions, company approvals, the clinic's accept / decline, company cancellations and review replies.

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

`npm run check` (`scripts/check-critical-flows.js`) creates its own isolated companies, departments, services, times and users, runs **85 checks** through the same services the routes use (plus a real HTTP run on a random local port), and deletes everything afterwards:

- **Company isolation:** another company's owner gets 404 on a department, its times, an appointment (view, cancel, attendance) and its notes; an owner reaches only their company's one place and departments; a patient can't open someone else's booking.
- **Simultaneous bookings:** 20 parallel bookings on a capacity-1 time → exactly 1 succeeds; on capacity 3 → exactly 3. Expired holds, rejected payments and cancellations (by the patient or the company) release the time.
- **Booking rules:** one booking per patient per department per day; a time of another department or company is refused; closed times and times inside the minimum notice are refused; an inactive department hides its services; rescheduling moves the reservation and keeps the payment; customers are offered only open, future, not-full times.
- **Attendance:** not before the start time; attended ↔ no-show can be corrected; an unpaid hold can't be marked; the day close completes unmarked past visits, not today's.
- **Note privacy:** patients never receive internal notes and cannot write internal or shared ones.
- **Online payment (Whish Pay, local test mode):** starting a payment only opens Whish's page (unpaid, hold stretched); nothing is paid while Whish has not answered; a callback with a wrong token is 404; while a link is open, "pay" reopens the same page and cash is refused; over HTTP the page opens Whish in its frame (JSON start, status polling, the public hand-over page in the frame, CSP frame rules); another customer gets 404; "success" from Whish pays once (parallel callbacks) and the booking waits for the clinic; a failed try leaves the time held and paying again works; money after the hold ended is refund_due; a second payment is marked duplicate; the job sweep settles payments whose callback never came.
- **Approval, places, departments:** a new company is not public until the admin approves it; owners can't approve, approving twice is refused, and it is audited; unapproved and suspended companies are hidden; a new company gets exactly one place (named like it) with one department, even on parallel first visits; reserved words can't be company links.
- **Booking steps over HTTP:** the company page lists departments; step 1 and step 2 render with the stepper and the free time; one department skips step 1; the pay page offers cash; a visitor is sent to the login with the day and time kept; after the SMS code the time is still selected and the hold leads to step 3; paying on the (mock) Whish page and coming back sends the booking to the clinic and closes step 3; the callback URL answers OK with the right token and 404 otherwise; old links redirect (301) and take-a-number pages are 404; search finds a company by a department name, never by a private service.
- **Prices and commission:** the patient pays the price only; a booking keeps its price and commission after changes; a free consultation goes to the clinic without payment; another company's owner can't open or edit a service or use someone else's department; settlement net = online − commission on kept bookings, and only the admin sees it; the owner's report is per department and never shows another company's data.
- **The clinic's decision:** accept and decline (404 for another clinic's owner, 409 twice); declining a paid booking makes it refund_due; cash is refused when the clinic turned it off; an undecided booking is cancelled at its start; `/owner/live` is for owners only.
- **Search ranking:** stats count paid bookings and ratings; "most booked", "top rated" (Bayesian, unrated last) and "nearest" (no pin last) order correctly; unapproved companies never show; the city filter and the saved-clinics filter (an empty list finds nothing); each card's first free time skips times that are too soon, closed or full.
- **Notifications inbox:** newest first, never login codes, an SMS that only repeated a push is hidden, links leave the text and become the row's link; the count of new ones drops to 0 once the page is seen.
- **Reminder:** a confirmed appointment gets one reminder inside the 15-minute window, never twice, and none before it.
- **Login keeps the booking:** a wrong code keeps the visitor on the code page; the right code holds the chosen time and lands on step 3.
- **The Whish Pay adapter:** requests carry `channel` / `secret` / `websiteUrl` headers and exactly the payment fields to the two endpoints; answers map to success / failed / pending (anything unknown never pays); a refusal becomes an error; without credentials it never calls out.
- **Services after a consultation:** not bookable from public pages (direct link → 404); an offer only after a confirmed or completed visit, once, invisible to other patients and companies, with the price kept; booking it in cash confirms it.
- **Requests and refunds:** approve, reject and withdraw; two requests on the same last time; times released exactly once; a request expires at the start; refunds stay out of settlement and only the admin records them.
- **Translations:** `en.js` has exactly the keys of `ar.js`.

## Assumptions & limitations

- **Region:** Lebanon. The default timezone is `Asia/Beirut` (configurable per company), prices are in USD, phones are normalised to E.164 (default country LB), and Western digits are used.
- **Languages:** Arabic (default) and English. All strings are in `src/locales/ar.js` and `en.js`; what companies write is not translated.
- **Appointments** are always a date and a time. The take-a-number lines of the first version were removed.
- **Ownership:** one company per owner, one place per company (no branches), no staff accounts.
- **Categories** are a fixed list, healthcare first (`COMPANY_CATEGORIES` in `config/constants.js`, names in the locale file).
- **Map tiles** (without a Google key) come from OpenStreetMap's public servers by default, which are meant for light use only and block requests without a Referer (the tiles send the site's origin; pages send none). Before real traffic, set `MAP_TILE_URL` to a tile provider you have an account with.
- **Whish Pay** is built from community integrations (no public Whish docs) and has not yet been run against Whish's sandbox: check the base URL and fields against Whish's merchant documents (see [Payments](#payments)).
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
   Then sign in at `/staff/login`. Online payments need the `WHISH_*` values in the settings file (see [Payments](#payments)).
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
