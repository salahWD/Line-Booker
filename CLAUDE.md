# CLAUDE.md

Context for Claude Code sessions in this repo. Human-facing docs (demo accounts, things to try, Firebase setup) are in [README.md](README.md).

## What this app is
An Arabic-first (RTL, with English), mobile-first booking app called **دوري** (Dawri) for **clinics and health centres** (any company can use it, but the copy, categories and demo data are healthcare first). The whole app serves one flow: **booking a date and time with a company, in three steps.**

1. **Department** (`/book/<company>`): the patient books a **diagnostic consultation** in a department. Each department has a `consultation_price` (USD, 0 = free). One department → the step is skipped.
2. **Day and time** (`/book/<company>/<departmentId>`): free days, then free times of that department, plus a note. Posting holds the time. A visitor is sent to the phone login (`/login?next=…&slot=`) and comes back with the time selected.
3. **Pay** (`/me/appointments/<ref>/pay`): the time is held while the patient chooses **cash at the clinic** (`branches.accept_cash`, on by default) or **online through the Whish Pay gateway** (the patient pays on Whish's page into the **platform's** merchant account; only Whish's status API marks a booking paid, nobody confirms by hand). The patient pays **the price only**.

Then **the clinic accepts** (status `pending` → `confirmed`) or declines (cancelled; `refund_due` if paid online); undecided bookings are cancelled at their start time (`expireUndecided`). The owner's overview and a menu badge (polling `/owner/live`) show them. After the start time the owner marks the visit attended (completed) or no-show. One push (SMS fallback) reminds the patient 15 minutes before (the pay page says so).

**Commission (client feedback round 2, 2026-12-24).** The clinic pays the platform **$0.50 per kept booking** (confirmed/completed/no_show), never the patient: `platform_settings.platform_fee`, snapshotted in `appointments.platform_fee`. Settlement net = online collected − commission; negative = the clinic owes it (cash bookings).

**Services after the consultation.** Services are the clinic's **private** list (`kind: 'procedure'`; never on public pages or in search). From the appointment page of a **confirmed or completed** consultation the doctor proposes a service (`procedure_offers`, one per consultation; from the list or typed; price snapshotted); the patient accepts → picks a time in the chosen department → the usual pay step → confirmed without a second clinic acceptance; or declines. Locale wording says "الخدمة", not "العملية".

**Cancel / change.** Held + unpaid: the patient cancels or moves at once (confirmation dialog). Confirmed: a `change_requests` row the owner approves or rejects (a reschedule reserves the new slot up front; requests expire at the start time). The old 24-hour cutoff is gone. A cancelled **paid** booking gets `payment_status = refund_due`; the admin refunds the full amount (fee included) at `/admin/refunds` and records the Whish transfer number (`refunded`).

**Departments hold the free times.** A company has one or more departments (`departments` table); slots, services and appointments carry `department_id`. A new company gets one department ("القسم الرئيسي").

**`/` is a search engine for companies** and the patient's home (name, category, city, department; never private services), ranked by most booked / top rated / nearest, with every result on a map ("موقعي" shows the patient and the clinics around). Each company has an Instagram-like profile at `site.com/<company>` (logo, cover, description, contacts, hours, photos, map pin, departments with consultation prices, reviews).

**A company is one place: there are no branches.** Internally the place is still a `branches` row, exactly one per company (`site.service`), and tables keep their `branch_id`. Never show the word "branch" (فرع) to anyone.

**Companies sign up themselves, free, with every feature (no plans since round 2):** `/business` (the landing page) explains the service and the commission → `/register` creates the company, its owner, its place (default hours) and one department → the platform admin **approves** it (Admin → الشركات; `businesses.approved_at`); then the link goes live and the company appears in search.

Roles (DB values): `platform_admin`, `business_owner` (one company), `customer` (phone + SMS OTP). **There are no staff accounts**: only owners manage their company.

## Decisions already made with the user (don't revisit)
- Stack: Express 5 + EJS (express-ejs-layouts), **MariaDB/MySQL** (`mysql2`), **Drizzle ORM** (not Knex), Zod 4, Tailwind v4, Alpine.js (**CSP build**), GSAP (subtle), Chart.js. No React/Vue/Angular/Svelte/Next/Nuxt. **No Vite**: browsers load native ES modules.
- **Hosting target: Hostinger Node.js web app (Unlimited/Business shared plan) with MariaDB.** That is why the app moved from PostgreSQL to MySQL. The user asked about Next.js; Hostinger runs Express apps directly, so the app stays Express unless the user insists.
- No pg-boss / Redis: jobs run in-process (`src/jobs`) plus an optional cron URL.
- **Arabic + English (user decision, 2026-12-14).** Strings live in [src/locales/ar.js](src/locales/ar.js) and [src/locales/en.js](src/locales/en.js) with identical keys (`npm run check` enforces it). Import `t` from [src/locales/index.js](src/locales/index.js): it follows the request language (AsyncLocalStorage). Language = `lang` cookie → `users.language` → ar; switch at `/lang/:lang`. Messages to someone else go through `notifications.asRecipient(lang, fn)`. Validators use locale keys as messages (`'validation.invalidDate'`), translated in `parse()`. Browser scripts get the `client` subset. Content companies write is never translated.
- **Booking-only app (user decision, 2026-12-06).** The take-a-number lines, tickets, guest devices, the operator console, the waiting-room display and staff (operator) accounts were **removed**. Old `/t/…`, `/display/…`, `/operator` URLs answer 404. Migration `0006_booking_only` drops their tables and deletes operator accounts (their notes/actions move to the owner).
  - Times belong to **departments** (user's choice), not to services or staff. No employee selection.
  - Booking is the 3-step process above, with a stepper.
- **Round 2 (user decisions, 2026-12-24):** pay first, then the clinic accepts; a service after the consultation is a new appointment; the admin approves new clinics; commission on every kept booking; Google Maps with an API key (Leaflet fallback); light blue/white theme; a consultation price per department; plans removed; no site fee for patients; cash at the clinic as a per-clinic option.
- **Payment (user decision, 2026-12-26): the Whish Pay gateway replaced the manual transfer** (no Whish link, receipt or transaction number, no admin approval; cash at the clinic stays). Provider slot [src/integrations/payment](src/integrations/payment): `whish` (sandbox now, live later: `WHISH_BASE_URL`, `WHISH_CHANNEL`, `WHISH_SECRET`, `WHISH_WEBSITE_URL`) or `mock` (local stand-in at `/dev/whish/<id>`, development only; `npm run check` always uses it). Whish has no public API docs: the adapter follows two independent community integrations (`POST /payment/whish` → `collectUrl`, `POST /payment/collect/status` → `collectStatus`; headers `channel`/`secret`/`websiteUrl`). **Never invent a Whish API**: anything beyond these calls needs Whish's merchant documents (the user has sandbox credentials; check the base URL and fields against what Whish sent).
- Online payments go to the platform's Whish account. The patient pays the price only; `platform_fee` is now the clinic's commission (Admin → Settings, $0.50). A free consultation skips payment and goes to the clinic. Settlement: online − commission per clinic.
- Slot hold: held for N minutes (`branches.hold_minutes`, else `platform_settings.default_hold_minutes`). Starting a Whish payment stretches the hold to 15 minutes; money that arrives after it ended makes the booking `refund_due`.
- Alerts: FCM web push first, SMS fallback. **One reminder** `REMINDER_MINUTES_BEFORE` (15) minutes before an appointment.
- Appointments are always a date and a time (date-only bookings were dropped).
- Company links live at the **site root** (`/<company>`), registered last in `routes/index.js`. `RESERVED_SLUGS` in `config/constants.js` blocks names the site uses (old ones like `t`, `operator`, `display` stay reserved), so add any new top-level route there. Old `/b/<place>` and `/<company>/<anything>` links 301-redirect to `/<company>`.
- No plans (removed in round 2, migration `0009_remove_plans`; `0008` marked companies with a plan as approved). Old `/owner/plan` 301-redirects to `/owner`.
- Maps: Google Maps when `GOOGLE_MAPS_API_KEY` is set (`maps-google.js`; the map pages alone get Google's CSP additions and `strict-origin-when-cross-origin` referrers, in `app.js`), else Leaflet + OpenStreetMap (`maps-leaflet.js`, `MAP_TILE_URL`); `maps.js` drives both through one interface and falls back to Leaflet if Google fails. Ranking: denormalized stats on `businesses` with a Bayesian rating. Fixed category list (`COMPANY_CATEGORIES`, healthcare first). "Nearest" uses browser geolocation. At most 12 profile photos.
- **Font: Cairo** (user decision, 2026-12-14) for everything; smallest text 14px.
- The public profile shows no phone, WhatsApp or call button (patients book through the site).
- The spec says "no tests needed". [scripts/check-critical-flows.js](scripts/check-critical-flows.js) (`npm run check`) is the safety net and must stay green (82 checks).

## Commands
```
npm install
# needs a local MariaDB 10.6+/MySQL 8 and an empty utf8mb4 database named in DATABASE_URL
npm run db:reset      # drop everything, migrate, seed Arabic demo data
npm run css:build     # src/public/css/input.css -> app.css (app.css is gitignored)
npm run dev           # css watch + node --watch, http://localhost:3000
npm run check         # critical-flow checks against the dev DB
npm run db:generate   # after editing src/models/schema/*, generates SQL in database/migrations
npm run db:migrate
npm run worker        # jobs only (set RUN_JOBS=false on web processes)
npm run create-admin -- --email … --password …   # real admin on a live site (seed refuses in production)
```
- Deployment steps for Hostinger are in README → "Deploying to Hostinger". The user fills in the gitignored `.env.production` with what they have (SSH, DB, domain, Twilio).
- **Server:** `ssh -i ~/.ssh/dawri_hostinger -p $SSH_PORT $SSH_USER@$SSH_HOST`, with the values from `.env.production`.
  - **This repo is public:** never commit the host, user, paths with the account name, or any secret.
  - The account also hosts the user's **other live sites** under `~/domains`. Touch nothing outside `~/dawri` and this app's own domain folder.
  - Hostinger throttles rapid SSH connections (banner timeouts), so batch commands into one session.
  - A Hostinger "website" connected to GitHub just copies the repo into `public_html` (a static site that publicly serves the source). The app needs a **Node.js web app** instead, which builds into `hbuilds/` and runs through Passenger.
  - **Settings, two places:** the hPanel environment variables (imported from the gitignored `.local/hostinger.env`) win over `~/dawri/.env` (chmod 600, outside the build folders; the app reads it by itself, or `ENV_FILE`). Both hold the same `DATABASE_URL` and `APP_URL`: change a value in both (or delete it from hPanel). Node binaries: `/opt/alt/alt-nodejs22/root/usr/bin/node`.
  - **hPanel settings that work:** application type **Express**, Node 22, entry file `src/server.js`, build command and output directory empty. `postinstall` builds the CSS. A push to `main` redeploys by itself; build logs are in `~/domains/<app domain>/hbuilds/logs/*/…_deploy.log`, app output in `hbuilds/current/nodejs/console.log`.
  - Scripts on the server run from `hbuilds/current/nodejs` with that node (they read `~/dawri/.env`). Over SSH, Tailwind needs `RAYON_NUM_THREADS=1` (thread limit); Hostinger's own build doesn't.
  - The **Hostinger MCP connector** (`hostinger-hosting`, `hostinger-dns`, … in `~/.claude.json`) was added on 2026-12-10; it loads in sessions started after that.
- **Local DB:** a portable MariaDB 11.8 in `.local/mariadb` (gitignored), with data in `.local/mariadb-data` and port 3307 (root/root, matching `.env`).
  - [scripts/db-local.js](scripts/db-local.js) starts it detached (`npm run db:start`, also run before `dev` and `db:reset`) and stops it (`npm run db:stop`). The log is `.local/mariadb.log`.
  - It keeps running after the dev server stops. After a reboot, `npm run dev` starts it again.
- `.env` is not in git. Copy `.env.example` and set random `SESSION_SECRET` and `OTP_SECRET`.
- The seed is tied to today's date (today's agenda, free times for 21 days, a 25-minute hold). Run `npm run db:reset` again before a demo.
- With the mock SMS/push providers, OTP codes and messages appear at `/dev/notifications` and in the console.

## Architecture (MVC + service layer)
- `src/routes` → thin `src/controllers` (parse with Zod, call a service, render or JSON) → `src/services` (all business rules) → `src/models` (queries only).
- Model functions take an optional `tx` as the last argument. Services own the transactions.
- Use `transaction(work)` from [src/config/db.js](src/config/db.js), never `db.transaction` directly: it retries deadlocks and runs `tx.afterCommit(fn)` callbacks (notifications) only after commit.
- **MySQL has no `RETURNING`.** Use `insertOne` / `updateOne` from [src/models/db-helpers.js](src/models/db-helpers.js) (they read the row back by id). A guarded update returns null when its WHERE matched nothing (mysql2 reports *matched* rows).
- Errors: throw `badRequest` / `forbidden` / `notFound` / `conflict` / `validationError` from [src/utils/errors.js](src/utils/errors.js) with Arabic messages. [src/middleware/errorHandler.js](src/middleware/errorHandler.js) answers JSON for API calls. For form posts it redirects back with a flash message and the old input. Express 5 forwards async errors, so controllers have no try/catch.
- **Isolation:** go through [src/services/access.service.js](src/services/access.service.js) (`accessibleBranchIds`, `getDepartmentForOwner`, `assertRecordAccess`, `assertOwnerOf`, `assertPlatformAdmin`). `business_id` always comes from the session, never the request. An out-of-scope record returns **404, not 403**, so IDs can't be probed.
- Route params named `id`, `departmentId`, `slotId`, `holidayId`, `planId`, `serviceId`, `photoId` (`ID_PARAMS` in [src/middleware/params.js](src/middleware/params.js)) are checked as numeric. Add new id param names there.
- Connections run **READ COMMITTED** in UTC (set in `config/db.js`). Don't switch to REPEATABLE READ: guarded updates rely on each statement seeing the latest commits.

### Booking (the one flow)
- Controllers: [src/controllers/booking.controller.js](src/controllers/booking.controller.js) (steps 1–2, hold) and [src/controllers/customer.controller.js](src/controllers/customer.controller.js) (step 3 `payPage`, cash, `/me`, appointment page, cancel, reschedule, Whish pay/return/check). Views: `pages/customer/book-department.ejs`, `book-slot.ejs`, `pay.ejs`, with `partials/book-steps.ejs` and `partials/book-company.ejs`.
- [src/services/availability.service.js](src/services/availability.service.js): `generateSlots(user, departmentId, …)`, `daySlots`, `setSlotOpen`, `closeDay`, and the customer side `bookableDates(department, branch)` / `bookableSlots(department, branch, date)` (open, future, not full, past the minimum notice).
- Slot reservation is one atomic `UPDATE … WHERE is_open AND reserved_count < capacity`. Every release (expiry, rejection, cancellation, reschedule) decrements `reserved_count` in the **same transaction** as the status change.
- `hold(customer, departmentId, { slotId, note })` checks the slot belongs to that (active) department, then snapshots `service_name`, `service_price` (the consultation price), `platform_fee` (the commission) and `amount_due` (= the price, via `settings.priceOf`). Never recompute a booking's price.
- `chooseCash` (held + unpaid → `pending` + `at_clinic`, `payment_method = cash`; 400 when the clinic turned cash off), `acceptByClinic` / `declineByClinic` (owner, 404 across companies, 409 when not pending), `expireUndecided` (job), `countAwaitingClinic` (badge). An offer booking skips `pending`.
- "One active row" rules (one active appointment per customer/department/day, one pending payment per appointment) use a generated `active_flag` column (1 or NULL) inside a unique index, because MySQL has no partial indexes.
- Appointment status (`held|pending|confirmed|completed|cancelled|no_show|expired`) and payment status (`not_required|unpaid|awaiting_verification|confirmed|rejected|at_clinic|refund_due|refunded`) are separate fields, plus `payment_method` (`online|cash`). Status changes use conditional updates; an invalid transition returns 409.
- `markAttendance(user, id, 'attended'|'no_show')`: only after the start time (400 before); attended from confirmed/no_show, no-show from confirmed/completed (so either can be corrected); anything else 409. `closePastDays(branch)` (day-close job) completes unmarked confirmed visits of past days.
- `cancelByStaff(user, id, reason)` is the owner's cancel (audited, notifies the customer, `refund_due` when paid, closes open requests). `cancelByCustomer` / `reschedule` only work on held + unpaid; confirmed bookings go through [src/services/change-request.service.js](src/services/change-request.service.js).
- `holdSlot(customer, {...})` is the shared hold used by `hold` (consultations) and `offer.service.book` (procedures, with a guard that locks the offer).
- A visitor's choice survives the login: `requireCustomerToBook` stores `session.pendingBooking`, `loginSession` carries it across `session.regenerate`, and `resumePendingBooking` holds it after the code (or the welcome step).

### Payments
- [src/services/payment.service.js](src/services/payment.service.js): `startOnlinePayment` adds a `payments` row (new time-based numeric `external_id`, never reused), stretches the hold to 15 min and returns Whish's `collectUrl`; the controller answers with a hand-over page (`pages/customer/pay-redirect`, `data-go-to` in app.js) because the CSP's `form-action 'self'` blocks a form redirecting to another site.
- `verify(payment)` asks the status API and applies the answer idempotently (`paymentModel.resolve` is a guarded pending→success/failed). Callers: Whish's callback (`/webhooks/payment/whish?ref=&token=`, HMAC of the external id with SESSION_SECRET), the patient's return (`/me/appointments/<ref>/pay/return?pid=`) or "check again", and the job sweep (`checkPendingPayments`, before hold expiry). Success: held+unpaid → `pending` (offer bookings → `confirmed`), `payment_status = confirmed`, `payment_method = online`. Paid after expiry/cancel → `refund_due` + note `late`; already paid → note `duplicate` (admin refunds).
- While a Whish link may be open (`PAYMENT_LINK_TTL_MS`, 7 min) no new try and no cash. Admin → المدفوعات is read-only. Refunds stay manual (`markRefunded`, from cancelled or expired).
- Settlement (`report.model.settlement`): per company over kept bookings (confirmed/completed/no_show): online count/total, cash count, commission = sum of `platform_fee`, net = online − commission. Owner reports are per department (`appointmentSummary`, `feeSummary`).

### Approval and live businesses
- A company is **live** when `is_active` and `approved_at` is set: `liveCondition()` / `isLive()` in [src/models/business.model.js](src/models/business.model.js).
  - Everything customer-facing requires it (`searchPublic`, `findLiveBySlug`, the booking steps).
  - Owners can log in and set up the clinic before approval (the overview shows a notice).
- `business.service.approve` is platform-admin only, audited, 409 when already approved. Admin-created companies are approved at once.
- [src/services/site.service.js](src/services/site.service.js): `createSite(tx, business)` (place + default department) runs inside sign-up / admin creation; `siteFor(user)` returns the place and creates it (under a business-row lock) for a company that has none; `listDepartments`, `createDepartment`, `updateDepartment`.

### Search, profile, services
- `businessModel.searchPublic()` is one raw query for the list and the map. Sort orders: `popular` (bookings_count = confirmed/completed/no-show appointments), `rating` (Bayesian: prior 3.5, weight 5; unrated last), `near` (needs lat/lng; no pin last). Stats are refreshed by `refreshStats()` (the `stats` job, every 10 min) and after each review.
- Profile images live in `UPLOAD_DIR/media` and are served publicly at `/media/<file>` ([src/middleware/media.js](src/middleware/media.js)).
- [src/services/catalog.service.js](src/services/catalog.service.js) manages the private services (owner-only, 404 across companies; another company's department → 400). A booked service is hidden, never deleted. Consultation prices live on departments (`site.service`).

### Notifications
- Outbox pattern: notification rows are inserted inside the business transaction and sent right after commit; failures get `next_attempt_at` (backoff) and the job sweep retries them. Push falls back to SMS.
- Jobs ([src/jobs/index.js](src/jobs/index.js)): `tick()` runs every 15 s in-process (RUN_JOBS) and via `GET /internal/tick?key=CRON_SECRET` (Hostinger cron). Tasks: sweep (notifications, hold expiry, reminders), day-close, cleanup, stats. A `job_runs` row per task acts as a lock.
- Providers are replaceable: [src/integrations/sms](src/integrations/sms) (mock, twilio), [src/integrations/push](src/integrations/push) (mock, fcm) and [src/integrations/payment](src/integrations/payment) (manual). Push uses FCM when `FIREBASE_PROJECT_ID` is set, otherwise the mock.
- OTP codes are stored as an HMAC hash. The plain code is only kept in `secretBody` until sent, then cleared.

### Notes privacy
Note kinds are `customer`, `internal` and `shared`. Customers may only write `customer` notes. Customer-facing queries return only `customer` + `shared`. Never leak `internal`.

## Design
- Every screen shares one **light medical world** since round 2 (cool white ground, primary blue actions held in the `gold*` tokens, teal = success, Cairo). The `/business` page plays it loud (`layouts/landing`, `css/landing.css`, `js/landing.js`: the hero phone plays the booking steps, the pinned moment walks a department's day); search (`/`), company profiles, the booking steps, customer and staff screens play it quietly (`css/pages.css`: `.x-*` search, `.p-*` profile, `.o-*` owner editor, `.map-*` maps; `.stepper` in `input.css`). Tokens, components, motion rules and the reasoning are in [DESIGN.md](DESIGN.md); keep new work inside them.
- Colours come from the theme tokens in `input.css` (`bg-surface`, `text-muted`, `border-line`, `bg-gold` = blue…), never Tailwind's stock palette. Headers: `partials/site-nav.ejs` (public, ☰ under 768px) and `partials/staff-nav.ejs` (grouped, ☰ under 1024px); a header wider than 390px made phones zoom out. Icons come from `icon(name)` ([src/utils/icons.js](src/utils/icons.js)), never emoji or glyphs; the empty-state partial takes `iconName`.
- The user wants design work done with the `impeccable`, `design-taste-frontend` and `ui-ux-pro-max` skills (installed in `~/.claude/skills`). Their binaries/scripts are blocked by the permission classifier, so read their references and apply them by hand; `ui-ux-pro-max`'s search works with `py -3 -I <skill>/scripts/search.py`.

## Gotchas (each one has bitten before)
- **Alpine CSP build:** no inline expressions that need `eval`. Register components with `Alpine.data(...)` in [src/public/js/app.js](src/public/js/app.js). Templates can use simple property access, literals, ternaries, `===`, method calls with arguments and assignments, nothing fancier.
- **Tailwind v4:** configured with `@source` / `@theme` in `input.css`. `@apply` of your own custom classes fails, so spell the utilities out.
- **Luxon:** the default locale is `en-GB` with Western (`latn`) digits on purpose. Use the Arabic locale (`ar-LB`, latn) only for human-readable dates via helpers in [src/utils/dates.js](src/utils/dates.js). Arabic-Indic digits in machine formats broke SQL before.
- **Drizzle (MySQL):** `casing: 'snake_case'`. Raw SQL (`rows(sql…)`) returns snake_case keys, **DATETIME as UTC strings** (convert with `utcDate()`), and SUM/AVG as decimal strings (convert with `numbers()`). JSON columns use the custom `json` type in `schema/columns.js` (MariaDB returns JSON as text).
- MariaDB has no time-zone tables on shared hosting: never use `CONVERT_TZ` with zone names; do company-local time math in JS (Luxon).
- **CSRF:** synchronizer token (hidden `_csrf` field or `X-CSRF-Token` header). For multipart forms it is checked after multer runs. Webhooks are mounted before CSRF.
- **Leaflet CSS:** `leaflet.css` is linked per page and is **unlayered**, so it beats anything inside Tailwind's `@layer components`. Leaflet overrides live at the end of `pages.css`, outside the layer, anchored on `.map-frame.leaflet-container`.
- **Referrer:** helmet sends `Referrer-Policy: same-origin`. It was `no-referrer`, which made `backUrl()` send every failed form to `/` (the "booking lost after login" bug).
- **Map tiles:** cross-origin requests carry no Referer, and OpenStreetMap answers tile requests without a Referer with "Access blocked" images. The tile layer sets `referrerPolicy: 'strict-origin'` (origin only, never the page path).
- **English pages:** arrows/chevrons from `icon()` flip by themselves (`is-directional`). Wrap text people wrote in `dir="auto"` (or `<bdi>` after a label), or its punctuation and truncation go wrong in the other direction.
- **Language context:** `t()` outside a request (jobs, scripts) is Arabic. Multer callbacks and the error handler re-enter `runWithLang`; anything sent to another person uses `asRecipient`.
- **Money inside Arabic sentences:** use `moneyInText()` / `fmt.moneyInText` (bidi isolates), or "$1" renders as "1$". Plain `formatMoney` is for amounts in their own element. A sentence ending in a number + full stop can wrap so the stop jumps to the line start: drop the stop.
- **CSP (helmet):** scripts load from `'self'` + gstatic only. Vendor libraries are served from `node_modules` under `/vendor/*`. No inline scripts or `style=""`; pass data through `data-*` attributes or JSON script tags.
- **Line endings:** working-tree files are CRLF (`core.autocrlf=true`). Scripts that rewrite files must normalise to LF on read and write CRLF back; `sed -i` can leave a file LF.
- **Hostinger start:** it loads `src/server.js` with `require()`: no top-level `await` in that file or anything it imports (`ERR_REQUIRE_ASYNC_MODULE`, a 503). The Express type runs no build command, so `postinstall` builds `app.css`.
- **Hostinger env vars:** it adds every `.env.example` key as an **empty** variable. `config/env.js` deletes empty variables before loading `~/dawri/.env`, or they would win over the file and stop the app.
- **Windows:** Git Bash mangles Arabic in curl arguments (`?????`), so test Arabic input with Node `fetch` instead. Very long shell commands are refused: write a script file first. Stopping a dev server from a tool can leave orphan `node` / `mariadbd` processes: check the port and stop them by PID (after checking their command line).

## Status
- `main` holds everything (`business-plans` was merged into it on 2026-12-08) and is deployed as the client preview: landing + sign-up + plans, the search/map home, company profiles, services with prices + platform fee, settlement.
- **Booking-only rework (2026-12-06):** take-a-number, guests, operators and the display removed; departments; the 3-step booking with a stepper; owner attendance and cancel; the payment-provider slot; the `/business` page rewritten around booking; new healthcare seed. Migrations `0005_departments` (every line becomes a department with the same id) and `0006_booking_only` (data steps, then drops). `npm run check` 56/56, an HTTP smoke test of every page per role, and screenshots of `/business` at 1440 / 390 (and reduced motion).
- **Client feedback round 1 (2026-12-14):** procedures after the consultation, price lines (fee / site fee / total), Cairo + English, procedures hidden from public pages, no phone/WhatsApp on profiles, the booking kept after login, one-time transaction numbers, cancel/change by request with refunds, a confirmation dialog. Migration `0007_procedures_requests_lang`. Checks 71/71, HTTP smoke of every page per role in AR and EN, screenshots at 390/1440. The seed has procedures, a pending offer for the demo patient, a cancel and a change request at the hospital, and refunds for the admin.
- **Client feedback round 2 (2026-12-24, commit 8d13fc7, deployed to the preview on 2026-12-26 without reseeding; migrations 0008/0009 ran there after a backup in `~/dawri/backups`):** mobile zoom (header overflow) fixed; search is the patient home; ☰ menus; Google Maps + "my location"; reminder note; owner overview = pending decisions + today; grouped owner menu with a live badge; plans removed + admin approval; $0.50 clinic commission; consultation price per department, services offered after it; cash at the clinic; clinic accepts after payment; reports per department; light blue/white theme. Migrations `0008_clinic_accept_cash_commission`, `0009_remove_plans`. Checks 77/77, HTTP smoke 140 pages AR+EN, screenshots 390/1440 with an overflow probe. The PNG app icons are still the old teal.
- **Whish Pay gateway (2026-12-26, commits c213915 + f4ef93a, deployed to the preview the same day without reseeding; backup `~/dawri/backups/before-whish-20261226-1923.sql.gz`, then the app ran 0010/0011 itself on start because the preview has `RUN_MIGRATIONS=true`):** manual transfer removed (table `payment_submissions` and the settings' Whish link/instructions dropped in migration `0010_remove_manual_payment`, which turns held + awaiting_verification bookings back into 30-minute unpaid holds); `payments` table in `0011_whish_payments`. Checks 82/82, HTTP smoke 146 pages, a headless-Chrome run of pay → local Whish page → back. **Never run against Whish's sandbox yet**: until then the preview uses the mock (`/dev/whish`). The old `PAYMENT_PROVIDER=manual` in its settings is read as "choose". The user will put the sandbox credentials in the gitignored settings (local `.env`, and `~/dawri/.env` + hPanel for the preview, which is the only place callbacks can reach).
- Next step: the client tries round 2 on the preview and sends feedback. Preview data was kept (not reseeded): 3 of its 16 departments had no consultation service, so their consultation price is 0 (free) until the owner sets one. After a deploy, the first request can answer 503 while Passenger starts the app. **Going live** (README → "Client preview", then "Going live"): a new empty database, `NODE_ENV=production`, the `TWILIO_*` values (customers cannot sign in without real SMS), then `create-admin` for the real admin. The admin sets the commission (Admin → Settings), the server gets the live `WHISH_*` values, approves clinics, and optionally sets `GOOGLE_MAPS_API_KEY`; owners add departments (with consultation prices), services, free times and their map pin.
- **Deploy state (2026-12-10):** the client preview runs on a Hostinger **Node.js web app** (the `dawrii` subdomain; the address is `APP_URL` in `.local/hostinger.env`). It uses `NODE_ENV=development` (login codes on `/dev/notifications`, so demo data only) and its own database, with the demo data loaded on 2026-12-10. The demo admin's password was changed (the published one is rejected); it is in the gitignored `.local/preview-admin.txt`. Owner and patient demo logins are the README ones. The seed follows the date it ran: before a demo, reload it on the server (empty the database with `scripts/reset.js`, then `scripts/migrate.js` and the seed, then reset the admin password).
  - An older **static** Hostinger site for the `dawri` subdomain (one "i") still holds a copy of the source and a `.env` in its `public_html`; the user should delete that `.env` (Hostinger answers 403 for it) and the site. Deleting a Hostinger website also deletes the databases attached to it.
- **Mocked or untested:**
  - SMS uses the mock provider. The Twilio adapter is written but has never been run against a real account.
  - Real FCM push has never been tested (it needs Firebase keys in `.env`).
  - Whish Pay is built from community integrations and has never been run against Whish's sandbox or live API.
- **Not verified in a real browser yet:** the Alpine screens (countdown, push opt-in, report charts, profile tabs, maps) on real phones; screenshots come from headless Chrome.
- Known limits: rate limits are in memory (single process only); iPhone web push needs the app added to the home screen.
