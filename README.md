# دوري — Live lines & paid appointments

An Arabic-first (RTL), mobile-first web app built around **two features**:

1. **Live lines ("take a number").** Anyone takes a number in one of a company's lines (for example a hospital clinic), with no account needed unless the owner made that line login-only. They see how many people are ahead, the pace of the line and an estimated wait and call time, so they can leave and come back. **One reminder** reaches their phone about 15 minutes before their turn as a **push notification** (Firebase), with **SMS as the fallback**, then a "your turn" alert. The tracker page rings and vibrates when they are called. Taking a number is free.
2. **Paid date-and-time appointments for a service.** Each company lists its **services with a price** (USD). The customer picks a service and a free time, and the slot is **held** while they pay **the service price + the platform's booking fee ($1 by default)** through the **platform's Whish Money link**. The **platform admin** checks the Whish account and confirms (or rejects) the payment manually. Only then is the appointment confirmed. A reminder goes out 15 minutes before it starts.

**Booked dates always come first.** A booked time is reserved for its customer, and the line is served in the free time around the bookings:
- a walk-in's estimated wait skips the booked times;
- a free slot today can't be booked while the people already in the line are projected to still be served then. Example: 10 people × 5 minutes on one counter means nobody can book the next 50 minutes.

**The main page is a search engine for companies.** `/` searches every live company by name, category, city, service or line, ranks them by **most booked**, **top rated** or **nearest**, and shows them all on a **map**. Each company has an Instagram-style **profile page** at `site.com/<company>`: logo, cover, description, contact links, opening hours, photos, map pin, its live lines, its services with prices, and reviews.

**A company is one place.** There are no branches: a company has one address, one set of opening hours and one or more lines. (Internally the place is still a `branches` row, one per company; customers and owners never see the word "branch".)

**Companies sign up themselves.**
1. `/business` explains the service to companies and lists the plans.
2. A company registers at `/register`, chooses a plan and pays through the platform's Whish link.
3. The platform admin checks the money arrived and approves the plan. The company dashboard opens and the company's link goes live (and it appears in search).

Everything else (operator console, waiting-room display, notes, reviews, reports, settlement, admin tools) supports these flows.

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

> The demo data is time-sensitive: it creates *today's* live queues and a hold that expires in 25 minutes. Run `npm run db:reset` again (with the app stopped) whenever you want a fresh demo.

Deploying to Hostinger (or any Node host with MySQL): see **[Deploying to Hostinger](#deploying-to-hostinger)** below.

### Demo accounts

| Role | Login (`/staff/login`) | Password |
|---|---|---|
| Platform admin | `admin@dawri.test` | `Admin@2026` |
| Owner — fictional hospital in Beirut (`/arz-hospital`, 3 lines) | `owner@arz.test` | `Owner@2026` |
| Owner — fictional paperwork center in Tripoli (`/nokhba-center`) | `owner@nokhba.test` | `Owner@2026` |
| Owner — dental clinic in Achrafieh (`/dr-samir`) | `owner@samir.test` | `Owner@2026` |
| Owner — salon that joined yesterday, no history yet (`/rita-beauty`) | `owner@rita.test` | `Owner@2026` |
| Owner — salon that just registered, plan request waiting | `owner@zahra.test` | `Owner@2026` |
| Other owners: lab in Jounieh, barber in Saida, garage in Zahle, clinics in Nabatieh | `owner@shifa.test`, `owner@lamsa.test`, `owner@zahle.test`, `owner@janoub.test` | `Owner@2026` |
| Operator (hospital) | `reem@arz.test`, `jad@arz.test` | `Operator@2026` |
| Operator (paperwork center) | `omar@nokhba.test` | `Operator@2026` |

**Customers** log in at `/login` with a phone number and an SMS code. In development, SMS is mocked: the code appears in the server console and on **`/dev/notifications`**, which refreshes itself. The demo customer is **70 123 401** (محمد عيتاني). They already have a live ticket in the pediatrics line, a confirmed cardiology appointment (with notes) and an appointment waiting for the admin's payment check.

The hospital is open 24/7 in the demo, so its lines are always live. The other companies follow normal opening hours; their lines get live numbers only when the demo is loaded during those hours.

### Things to try

- **Search:** `/` → type "أسنان", "مستشفى" or "جونية", switch between "الأكثر حجزاً", "الأعلى تقييماً" and "الأقرب إليك" (asks for the location), filter by category, and point at a row to light its pin on the map. On a phone the map is behind the "الخريطة" button.
- **Company page:** `/arz-hospital` → tabs for lines, services, photos, reviews and info (hours, map, directions). "خذ رقماً" takes a number at once when the company has one line; "احجز موعداً" opens the service list.
- **Book a service:** `/book/dr-samir` → pick "تبييض الأسنان" → a date and a time → the pay panel shows the total, "service price + $1 booking fee", the Whish button and QR → "قمت بالتحويل" → as admin `/admin/payments` → confirm.
- **Owner profile:** Owner → "صفحة الشركة": description, category, contact links, logo, cover, up to 12 photos, and the map pin (click or drag; "استخدم موقعي الحالي").
- **Services:** Owner → "الخدمات" → add a service with its price and line; the side card shows what the customer pays.
- **New company:** `/register` → choose "الأساسية" → pay panel → "قمت بالتحويل". The dashboard stays on the plan page until the admin approves at `/admin/plan-requests`. The free trial plan activates at once.
- **Booked time vs. line:** add walk-ins on a line (operator console → "إضافة زبون حاضر"). Today's slots inside the line's projected busy time then show as "للدور" on the booking page and can't be booked.
- **Guest:** in a private window, `/arz-hospital` → "خذ رقماً" on a line (no login) → the tracker page `/t/…`. Enable notifications. Open the same link in another browser: it shows the number read-only. Back on the company page the button now says "رقمك L-00x". Log in from the tracker ("سجّل دخولك برقم هاتفك") and the number moves to the account (حجوزاتي).
- **Login-only line:** "تصديق المستندات" at `/nokhba-center` requires a login before taking a number (Owner → line settings → "يتطلب تسجيل الدخول لأخذ رقم").
- **Operator** (`reem@arz.test`): `/operator` → pediatrics console. Press "call next" and watch the tracker ring and the display update.
- **Display:** Owner → "الإعدادات" → "رابط شاشة الانتظار" (`/display/<token>`). Click "تفعيل الصوت" once to allow the chime.
- **Settlement:** Admin → "تسوية الشركات": per company, what customers paid, the platform's fees and the company's share, with CSV export.

---

## Tech stack

| Concern | Choice |
|---|---|
| Server | Node.js 20, **Express 5** (async errors are handled without wrappers), ES modules |
| Views | **EJS** + `express-ejs-layouts` (layouts: `main`, `staff`, `display`) and partials |
| Frontend | Tailwind CSS v4 (CLI), **Alpine.js CSP build**, GSAP (subtle), Chart.js (reports), vanilla ES modules — **no bundler** |
| Database | **MariaDB / MySQL** (`mysql2`) + **Drizzle ORM** (schema in JS, SQL migrations generated by drizzle-kit) |
| Validation | **Zod 4** with its built-in Arabic error messages |
| Realtime | **Server-Sent Events**, broadcast after each transaction commits (30 s polling fallback) |
| Jobs | Small MySQL-backed job runner (`src/jobs`): every 15 s in the app, or from a hosting cron URL |
| Sessions | `express-session` stored in MySQL (`src/config/sessionStore.js`) |
| Push | **Firebase Cloud Messaging** (firebase-admin + web SDK from gstatic) |
| Maps | **Leaflet 1.9** (served from `node_modules`) with OpenStreetMap tiles, darkened in CSS; the tile URL is configurable (`MAP_TILE_URL`) |
| SMS | Replaceable adapter: development **mock** and **Twilio** |

Vite is not used: the Tailwind CLI builds the CSS, and the browser loads native ES modules. Alpine, GSAP, Chart.js and the IBM Plex Sans Arabic font are served directly from `node_modules` (`/vendor/*`, `/fonts`).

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
  jobs/                     job runner: sweeps (notifications, holds, alerts, reminders), day close, cleanup
  integrations/sms|push/    provider adapters (+ clearly labelled development mocks)
  locales/ar.js             every UI string (add another file to support another language)
  views/                    layouts / partials / pages per area
  public/                   css (Tailwind input + build), js (Alpine components), images, manifest
database/migrations/        generated SQL migrations (commit them)
database/seeds/seed.js      Arabic demo data
scripts/                    migrate, reset, create-admin, check-critical-flows
```

**Request flow example** ("call next"): `routes/operator.routes.js` → `controllers/operator.controller.js#callNext` → `services/line.service.js#callNext`. In one transaction, the service locks the line, picks the next ticket with `queueOrder.service`, updates the ticket only if it is still `waiting`, and queues the "your turn" notification. After commit, the notification is sent and every open screen gets an SSE event and re-fetches its own state.

### Key services

| Service | Responsibility |
|---|---|
| `access.service` | Company isolation: admin = all, owner = own company, operator = the company they work for. Anything else is answered with **404**. |
| `site.service` | The company's one place: opening hours, holidays, booking rules, display link, lines. Created with the company. |
| `catalog.service` | Services and their prices (what customers book, each served in one line). |
| `business.service` | Sign-up, the public profile (details, logo, cover, photos, map pin), admin company management. |
| `line.service` | Take a number, check-in, call/recall/complete/skip/restore/cancel, pause/open, and the read models for the tracker, operator console and display. |
| `queueOrder.service` | The ordering policy (pure function, easy to test). |
| `estimate.service` | Waiting-time estimate and range. |
| `alert.service` | The one "approaching" reminder and the "your turn" alert. |
| `availability.service` | Slot generator, the owner's calendar, and bookable dates/times. |
| `appointment.service` | Hold (with the price snapshot), expiry, cancel, reschedule, no-show, the 15-minute reminder. |
| `payment.service` | Whish panel + QR, transfer submission, admin confirm/reject. |
| `notification.service` | Outbox, push → SMS fallback, delivery tracking. |
| `note.service`, `review.service`, `report.service`, `audit.service` | Notes with visibility rules, reviews, reports, audit log. |

---

## Feature 1 — live lines

- **Lines.** A company has one or more named lines (e.g. "عيادة الأطفال"). Each line has its own numbering (`A-012`), average minutes per customer, number of counters, ordering policy and display.
- **Taking a number** needs no account. A logged-in customer's ticket belongs to their account; anyone else is a **guest**, known by their device:
  - The first time, the browser gets a random 256-bit key in an httpOnly cookie (`did`, one year). The ticket stores only its SHA-256 (`device_hash`). The ticket number or a user id is never trusted from the browser.
  - Only the account or the device that took a number may change it (push, cancel). Anyone else who opens the `/t/…` link sees it **read-only** (no alarm, no controls); their change requests get 404.
  - One active ticket per device and line (a unique index, like the one per customer). Taking a number again returns the same ticket, and the company page shows "رقمك A-012".
  - Guests get push on that device and the in-page alarm, **never SMS** (no verified phone). Logging in with OTP moves the device's numbers and push tokens to the account, which adds the SMS fallback.
  - Owners can make a line **login-only** ("يتطلب تسجيل الدخول لأخذ رقم"). Booking a date always needs a login.
  - Guest joins are rate-limited per IP (customers per account).
  - From the company page this works only if the line allows remote joining and the company is open.
  - The QR poster link `/join/<line token>` always works.
  - Operators can add walk-ins without a phone.
  - If the customer (or guest device) already has an active ticket in that line, they get the same ticket back.
  - If a logged-in customer has an appointment today on that line, taking a number becomes a **check-in**. A walk-in ticket taken earlier is upgraded instead of creating a second one. Unique indexes on an "active" generated column guarantee this at database level too.
- **Ordering policy** (per line, explained to customers on the page):
  - `fifo`: everyone by arrival time.
  - `booked_first`: on-time appointment holders by appointment time, then walk-ins.
  - `interleave` (default): N appointment holders, then 1 walk-in (N = `interleave_ratio`).
  - Appointment holders arriving later than slot + `late_grace_minutes` are treated as walk-ins.
- **Ticket states:** `waiting → called → completed`. Recall keeps the ticket called and alerts again. Tickets can also go `called/waiting → skipped → waiting` (restore) or `→ cancelled`. Leftovers become `expired` at day close, and a linked appointment becomes completed / cancelled / no-show accordingly.
- **Concurrency.** Every queue action runs in a READ COMMITTED transaction that first locks the line's row in `line_locks` (held until commit) and uses conditional updates (`… WHERE status IN (…)`). Two operators pressing "call next" together always get different tickets. The second operator to act on the same ticket gets a clear "already handled" message.
- **Estimate** (`estimate.service`):
  - The pace ("one number every X minutes") comes from, in order of preference:
    - today's calls in the last 2 hours, with paused time excluded (at least 5 gaps);
    - the same weekday ±1 h over the last 4 weeks (at least 8 gaps);
    - the owner's average minutes ÷ number of counters.
  - People ahead are reduced by today's skip rate.
  - wait ≈ ahead × pace + pace/2.
  - It is shown as a range (wider when the data is weaker) together with the expected call times and an "updated at" time.
  - The first estimate is stored on each ticket and the real wait is recorded on the first call. Reports compare the two (% within range, mean error).
- **Alerts** (`alert.service`), checked after every queue change and by the job sweep every 15 s:
  - **Approaching** is the one reminder: sent once, when the earliest estimated call time is `REMINDER_MINUTES_BEFORE` minutes away (15 by default).
  - **Your turn** is sent on call and again on recall.
  - Delivery is FCM web push to all of the customer's devices (high urgency, requireInteraction, vibration). It falls back to SMS when there is no device or the push fails. A guest gets push on their device only; their approaching alert waits until they turn push on.
- **Live screens.** The tracker, operator console, company page and display use SSE. They reconnect with backoff, re-fetch after every reconnection, show a "disconnected" banner, and poll every 30 s as a safety net.

## Search, map and company pages

- **Search (`/`).** One query (`business.model.searchPublic`) returns the live companies for both the list and the map: words match the name, description, city, address, a service or a line name, and category words ("مستشفى", "أسنان"…) match the category. Filter by category chips.
- **Ranking.** "الأكثر حجزاً" sorts by bookings (paid appointments + numbers served). "الأعلى تقييماً" uses a **Bayesian average** (prior 3.5, weight 5), so two 5-star reviews don't outrank eighty 4.6s; companies without reviews come last and show "جديد". "الأقرب إليك" asks the browser for the location (rounded to ~100 m in the URL) and sorts by distance; companies without a map pin come last.
- **Stats** (`bookings_count`, `rating_avg`, `rating_count` on `businesses`) are refreshed by the job sweep and right after a review is written.
- **Map.** Leaflet with pins drawn in CSS. Pointing at a result lights its pin, and the popup links to the company. On a phone the map is a toggle ("الخريطة").
- **Company page (`/<company>`).** Cover, logo, name, category, city, open/closed now, today's hours, description, contact links (call, WhatsApp, directions, Instagram, Facebook, website), stats (bookings, rating, waiting now), then tabs: live lines (take a number), services with prices and the next free date, photos, reviews, and info (weekly hours, cancellation policy, map, Google Maps link).
- **Owner profile editor** (`/owner/profile`): details and category, contact links, the map pin (click or drag; "use my location"), logo, cover and up to 12 photos (jpeg/png/webp, checked by their bytes, random names, served from `/media`).

## Services and prices

- Each company lists **services** (name, description, price in USD, optional duration), each served in one of its lines. The line holds the free times; booking a service books a time of its line.
- The customer pays **service price + the platform fee** (`platform_settings.platform_fee`, $1 by default, set in Admin → Settings). Both are **snapshotted on the appointment** (`service_name`, `service_price`, `platform_fee`, `amount_due`), so later price changes never touch a booking. A total of 0 confirms at once.
- A service that was booked can't be deleted, only hidden (its bookings keep pointing at it).
- **Settlement** (Admin → "تسوية الشركات"): per company, the number of paid bookings, what customers paid, the platform's fees and the company's share (paid − fees), with CSV export. Payouts themselves are manual.

## Companies, plans and company links

```
/register ──▶ company + owner account + its place (no plan: nothing public, dashboard shows only "خطتي")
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
- **Live company** = active (not suspended) + approved plan that has not expired. Search, public pages, "take a number" and bookings require it. When a plan expires, the company link stops and the owner is asked to renew.
- **Company links** live at the site root. Words the site uses (`login`, `admin`, `register`…) are reserved. Old `/b/<place>` and `/<company>/<branch>` links redirect (301) to the company link.
- The admin can still create a company directly and give it a plan (no payment request).

## Booked dates vs. the live line

[src/services/timeline.service.js](src/services/timeline.service.js) projects today's line. Each appointment still to be served reserves one counter for its slot. Walk-ins fill the time around the bookings, in call order, at the line's pace (live pace, else history, else the configured average). Missing people are discounted by the no-show rate.
- **Estimates** (tracker, company page, operator console, the "approaching" reminder) come from this projection, so a walk-in behind a booking sees the later time.
- **Booking today:** a slot that starts before the projected end of the walk-in line is shown disabled ("للدور") and refused by `hold()` / `reschedule()`. The check runs under the line lock (line first, then the appointment), so a booking and a new ticket can't race.
- An appointment holder who hasn't arrived only keeps the rest of their slot. A late holder joins the line as a walk-in.
- The per-line call order (first-come / booked-first / interleave) is still the owner's choice. Only the estimates and the booking block follow the projection.

## Feature 2 — paid appointments

```
pick service + slot ──hold()──▶ held + unpaid ──(hold minutes pass)──▶ expired (slot released)
                         │ customer: "قمت بالتحويل" (+ ref, optional proof)
                         ▼
                      held + awaiting_verification   (slot stays reserved)
                         │ platform admin confirms ─▶ confirmed + payment confirmed (who/when recorded)
                         │ platform admin rejects  ─▶ cancelled + payment rejected (slot released)
confirmed ─check-in on the day─▶ checked_in (ticket in the line) ─▶ completed ─▶ 1 review
          ─never came─▶ no_show        held/confirmed ─cancel (before cutoff)─▶ cancelled
```

- **No overbooking.** `UPDATE appointment_slots SET reserved_count = reserved_count + 1 WHERE id = ? AND is_open AND reserved_count < capacity` is a single atomic statement (0 rows matched = full), and a CHECK constraint backs it up. Every release decrements the count in the same transaction as the status change.
- **Price** = the service price + the platform fee, snapshotted on the appointment (see [Services and prices](#services-and-prices)). A total of 0 confirms instantly.
- **Payment page.** It shows the company, reference, the exact total with its breakdown ("service price + booking fee"), the steps, and the **platform's Whish link exactly as saved**, as a button and a QR code. The URL is never modified and the amount is never assumed to be pre-filled.
  - Clicking the link or submitting proof **never** marks anything as paid.
  - Proof files are checked by their bytes (jpeg/png/webp/pdf, ≤ 5 MB), stored outside `public/` with random names, and visible only to the admin and the uploader.
- **No wallet, balances, automatic transfers or refunds.** Refunds and the payouts to companies are done manually from the settlement report.
- **Reminder.** One reminder, `REMINDER_MINUTES_BEFORE` (15) minutes before the appointment, claimed with a conditional update so it is sent once. A booking confirmed inside that window gets none.

## Notes, reviews, reports

- **Notes** have three kinds:
  - `customer`: written by the customer.
  - `internal`: staff only. Never returned by any customer-facing query.
  - `shared`: written by staff and visible to the customer.

  Visibility is enforced in `note.service` / `appointment.service.customerView`.
- **Reviews.** One per completed appointment (unique constraint), with an owner reply. They are shown on the company page and feed its rating in search.
- **Reports** (owner): appointments, attendance, cancellations/expiries, ticket volume (walk-in vs. appointment), real waiting time (average and p90), estimate accuracy, expected and admin-confirmed income per service (the platform fee is not the company's income). Filters are date and line, with Chart.js charts and CSV exports. The CSVs have a UTF-8 BOM so Excel shows Arabic correctly, and formula injection is neutralised.

## Notifications

- **Outbox pattern.** Notification rows are written inside the business transaction and sent right after commit. A failed attempt is retried by the job sweep with backoff (15 s, 30 s, 1 min, 2 min; 5 tries). Statuses are `queued → sending → sent → delivered/failed`. A row stuck in `sending` (e.g. the app restarted mid-send) is retried after 10 minutes.
- **OTP.** 6 digits, HMAC-hashed, 5-minute validity, 5 attempts, 60 s resend cooldown, 5 per hour per phone, plus a per-IP rate limit. The SMS text is redacted in the log, and the plaintext is wiped once sent.
- **SMS providers** (`SMS_PROVIDER`):
  - `mock` (**development only — nothing is sent**; see the console and `/dev/notifications`).
  - `twilio` (REST API). Delivery callbacks go to `POST /webhooks/sms/twilio?secret=SMS_WEBHOOK_SECRET`.
  - To add a provider, create `integrations/sms/<name>.provider.js` with `send({ to, body })` and register it in `integrations/sms/index.js`.
- **Push (Firebase).**
  1. Create a Firebase project.
  2. Add a web app.
  3. Generate a Web Push key pair (Cloud Messaging).
  4. Create a service-account key.
  5. Fill in the `FIREBASE_*` variables.

  Without them the push **mock** is used. In mock mode "enable notifications" registers a fake device, so the push → SMS fallback logic still runs. On iPhone, web push only works after "Add to Home Screen" (iOS 16.4+); the app ships a manifest and shows this hint.

## Security

- **Server-side checks.** Every input is validated with Zod. Every staff query is scoped through `access.service`, and `business_id` always comes from the session. Numeric route ids are checked, so anything else gets a 404.
- **Sessions** are stored in MySQL: httpOnly, SameSite=Lax, secure in production, regenerated at login. Staff sessions last 12 h, customer sessions 30 days.
- **CSRF** uses a synchronizer token (hidden `_csrf` field or the `X-CSRF-Token` header). Multipart uploads are verified right after parsing.
- **Rate limits** apply to login, OTP, booking, joining, uploads and the JSON APIs. They are kept in memory; use a shared store if you run several instances.
- **Strict CSP** via helmet: no inline scripts and no `eval` (that is why the Alpine **CSP build** is used); page data is passed in escaped `data-*` attributes.
- **Passwords** are hashed with bcrypt; there are no stack traces in production responses.
- **Audit log** covers platform settings, companies, profile changes, services, lines, slot bulk actions, operators, payment decisions, display tokens, staff cancellations and review replies.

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

`npm run check` (`scripts/check-critical-flows.js`) creates its own isolated companies, users and lines, runs **66 checks** through the same services the routes use (plus a real HTTP run on a random local port), and deletes everything afterwards:

- **Company isolation:** another company's owner or operator gets 404 on its place, lines, tickets, appointments and notes; an owner reaches only their company's one place.
- **Simultaneous bookings:** 20 parallel bookings on a capacity-1 slot → exactly 1 succeeds; on capacity 3 → exactly 3. Expired holds and rejected payments release the slot.
- **Queue transitions:**
  - The policies order tickets correctly, including on a real line.
  - Two parallel "call next" presses get different tickets.
  - Invalid moves are rejected with 409.
  - Check-in never creates a duplicate ticket.
  - A staff cancellation of a checked-in appointment also removes its ticket.
  - The "approaching" reminder is sent once even with parallel checks.
- **Guests:**
  - A guest takes a number with no account; the same device gets the same ticket back.
  - Another device or account with the link can watch but gets 404 on cancel.
  - A login-only line refuses guests (401). A guest's "your turn" goes by push, never SMS.
  - Logging in moves the guest's number and push tokens to the account (unless the account already holds a number in that line).
  - Over HTTP: the company page lists its services, the device cookie is set, the owner sees the controls, another browser sees none, the owner can cancel, booking sends a guest to the login page, old place links redirect (301), and search finds a company by a service name.
- **Note privacy:** customers never receive internal notes and cannot write internal or shared ones.
- **Payment permissions:**
  - Submitting proof only sets "awaiting verification".
  - Customer, owner and operator cannot confirm.
  - The admin can confirm once, and who and when are recorded and audited.
- **Plans and places:**
  - A new company is not public until its plan is approved, and only one request can wait at a time.
  - Owners can't approve; the admin's approval sets the expiry.
  - A new company gets exactly one place (named like it) with one line; parallel first visits never create a second place.
  - Reserved words can't be company links.
- **Booked dates vs. the line:**
  - With 10 walk-ins × 5 minutes, today's slots in the next 50 minutes are blocked and later ones can be booked.
  - Walk-ins who join afterwards are projected around the booked time.
- **Services and prices:** a booking keeps service price + platform fee even after the price changes; another company's owner can't open, edit or sell on someone else's line; a hidden service can't be booked; the settlement's company share + platform fees = what customers paid, and only the admin sees it.
- **Search ranking:** stats count paid bookings, served numbers and ratings; "most booked", "top rated" (Bayesian, unrated last) and "nearest" (no pin last) order correctly; companies without a live plan never show.
- **Reminder:** a confirmed appointment gets one reminder inside the 15-minute window, never twice, and none before it.

## Assumptions & limitations

- **Region:** Lebanon. The default timezone is `Asia/Beirut` (configurable per company), service prices are in USD (plans may be USD or LBP), phones are normalised to E.164 (default country LB), and Western digits are used.
- **Language:** the UI is Arabic only. All strings are in `src/locales/ar.js`.
- **Appointments** are always date + time; date-only bookings were dropped in favour of the take-a-number line.
- **Ownership:** one company per owner, and one place per company (no branches). Operators belong to one company and are never chosen by customers.
- **Categories** are a fixed list (`COMPANY_CATEGORIES` in `config/constants.js`, names in the locale file).
- **Map tiles** come from OpenStreetMap's public servers by default, which are meant for light use only and block requests without a Referer (the tiles send the site's origin; pages send none). Before real traffic, set `MAP_TILE_URL` to a tile provider you have an account with.
- **Whish Money** is a manual link by design: there is no API integration. The seed uses a **placeholder link**, so set the real one in Admin → Settings.
- **Mocked or untested:** SMS is mocked in development. Twilio is implemented from its REST docs but **not tested against a live account**. Push runs as a mock until the Firebase credentials are set.
- **Phone "ringing"** means a high-priority push with vibration plus a looping alarm on the open tracker page. Placing a real phone call (e.g. a voice API) is not implemented.
- **Rate limiting** and **live-update broadcasts** are in memory, which suits one Node process (how shared hosting runs it). With several processes, screens still update through their 30 s polling fallback.
- **No automated test suite**, as requested; `npm run check` covers the critical flows.

## Deploying to Hostinger

Hostinger's **Business / Unlimited** web hosting (and Cloud plans) run Node.js web apps with a MariaDB database. Premium does not run Node.js.

**How Hostinger runs the app** (seen on the server):
- hPanel clones the GitHub branch, runs `npm install` and `npm run build`, and keeps each build in `~/domains/DOMAIN/hbuilds/versions/<id>/nodejs`. `hbuilds/current` points at the live one.
- **Pushing to the connected branch redeploys automatically.**
- LiteSpeed runs the entry file through Passenger. The app must call `listen()` within about 3 seconds: `src/server.js` listens first and answers 503 until migrations and jobs are ready (a first migration takes several seconds).
- Console output goes to `hbuilds/current/nodejs/console.log`. `touch hbuilds/current/nodejs/tmp/restart.txt` restarts the app.
- Each build gets a fresh folder, so anything written inside the app folder is lost on the next deploy. Uploads and settings live outside it.

### One-time setup
1. **Database.** hPanel → Databases → Management: create a database and user (host `localhost` for the app).
2. **Private settings file.** Settings live in `~/dawri/.env` (chmod 600, outside the app folder), with payment proofs in `~/dawri/uploads`. The app loads the file through `ENV_FILE`, so it survives redeploys and can be edited over SSH. It needs:
   - `NODE_ENV=production`, `APP_URL=https://your-domain`, `TRUST_PROXY=1`;
   - `DATABASE_URL=mysql://USER:PASSWORD@localhost:3306/DATABASE` (URL-encode special characters);
   - `RUN_MIGRATIONS=true`, `RUN_JOBS=true`, `DB_POOL_SIZE=5`;
   - random `SESSION_SECRET`, `OTP_SECRET`, `CRON_SECRET`, `SMS_WEBHOOK_SECRET`;
   - `UPLOAD_DIR=/home/USER/dawri/uploads`;
   - `SMS_PROVIDER=twilio` + `TWILIO_*` (customers cannot sign in without real SMS), and optionally `FIREBASE_*`.
3. **App.** hPanel → Websites → Add website → **Node.js web app** → import from GitHub (this repository, branch `main`):
   - Framework **Express** (or Other), Node **22**, package manager npm;
   - build command `npm run build`, entry file `src/server.js`;
   - one environment variable: `ENV_FILE=/home/USER/dawri/.env`.
4. **First admin**, over SSH from the live build folder:
   ```
   cd ~/domains/DOMAIN/hbuilds/current/nodejs
   ENV_FILE=~/dawri/.env /opt/alt/alt-nodejs22/root/usr/bin/node scripts/create-admin.js --email you@example.com --password 'a-long-password'
   ```
   Then sign in at `/staff/login` and set the real Whish link in Admin → Settings.
5. **Cron job** (hPanel → Advanced → Cron Jobs; there is no `crontab` over SSH), every minute:
   `curl -s "https://your-domain/internal/tick?key=CRON_SECRET" > /dev/null`
   This keeps alerts, hold expiry and retries running even when the host pauses an idle app.
6. **Never** run `npm run db:seed` / `db:reset` on the live site: they refuse in production anyway.

### Later deploys
Push (or merge) to `main`: Hostinger rebuilds and restarts, and pending migrations run on start. Check `console.log` and `/healthz` afterwards.
