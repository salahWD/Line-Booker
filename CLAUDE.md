# CLAUDE.md

Context for Claude Code sessions in this repo. Human-facing docs (demo accounts, things to try, Firebase setup) are in [README.md](README.md).

## What this app is
An Arabic-first (RTL, with English), mobile-first booking app called **دوري** (Dawri) for **clinics and health centres** (any company can use it, but the copy, categories and demo data are healthcare first). The whole app serves one flow: **booking a date and time with a company, in three steps.**

1. **Service** (`/book/<company>`): the customer picks a service. Each service has a name, a USD price and belongs to one **department**. One service → the step is skipped.
2. **Day and time** (`/book/<company>/<serviceId>`): free days, then free times of the service's department, plus a note. Posting holds the time. A visitor is sent to the phone login (`/login?next=…&slot=`) and comes back with the time selected.
3. **Pay** (`/me/appointments/<ref>/pay`): the time is held while the customer pays **service price + the platform fee** ($1 by default) through the **platform's** Whish Money link, then enters the transfer number. Only the **platform admin** confirms. Owners can see payment status but never confirm it.

After the start time the owner marks the visit attended (completed) or no-show. One push (SMS fallback) reminds the customer 15 minutes before.

**Consultations and procedures (client feedback, 2026-12-14).** Services have a `kind`: `consultation` (public, booked by the patient) or `procedure` (private, never on public pages or in search). After a **completed** visit the doctor proposes a procedure (`procedure_offers`, one open per consultation; from the list or typed; price snapshotted); the patient accepts → picks a time in the chosen department → the usual pay step (procedure price + fee), or declines.

**Cancel / change.** Held + unpaid: the patient cancels or moves at once (confirmation dialog). Confirmed: a `change_requests` row the owner approves or rejects (a reschedule reserves the new slot up front; requests expire at the start time). Awaiting verification: no change until the admin decides. The old 24-hour cutoff is gone. A cancelled **paid** booking gets `payment_status = refund_due`; the admin refunds the full amount (fee included) at `/admin/refunds` and records the Whish transfer number (`refunded`).

**Departments hold the free times.** A company has one or more departments (`departments` table); slots, services and appointments carry `department_id`. A new company gets one department ("القسم الرئيسي").

**`/` is a search engine for companies** (name, category, city, service, department), ranked by most booked / top rated / nearest, with every result on a map. Each company has an Instagram-like profile at `site.com/<company>` (logo, cover, description, contacts, hours, photos, map pin, services by department, reviews).

**A company is one place: there are no branches.** Internally the place is still a `branches` row, exactly one per company (`site.service`), and tables keep their `branch_id`. Never show the word "branch" (فرع) to anyone.

**Companies sign up themselves:** `/business` (the landing page) explains the service and lists the plans → `/register` creates the company, its owner, its place (default hours) and one department → the owner chooses a plan and pays via the platform's Whish link → the platform admin verifies and approves; the dashboard opens, the link goes live and the company appears in search.

Roles (DB values): `platform_admin`, `business_owner` (one company), `customer` (phone + SMS OTP). **There are no staff accounts**: only owners manage their company.

## Decisions already made with the user (don't revisit)
- Stack: Express 5 + EJS (express-ejs-layouts), **MariaDB/MySQL** (`mysql2`), **Drizzle ORM** (not Knex), Zod 4, Tailwind v4, Alpine.js (**CSP build**), GSAP (subtle), Chart.js. No React/Vue/Angular/Svelte/Next/Nuxt. **No Vite**: browsers load native ES modules.
- **Hosting target: Hostinger Node.js web app (Unlimited/Business shared plan) with MariaDB.** That is why the app moved from PostgreSQL to MySQL. The user asked about Next.js; Hostinger runs Express apps directly, so the app stays Express unless the user insists.
- No pg-boss / Redis: jobs run in-process (`src/jobs`) plus an optional cron URL.
- **Arabic + English (user decision, 2026-12-14).** Strings live in [src/locales/ar.js](src/locales/ar.js) and [src/locales/en.js](src/locales/en.js) with identical keys (`npm run check` enforces it). Import `t` from [src/locales/index.js](src/locales/index.js): it follows the request language (AsyncLocalStorage). Language = `lang` cookie → `users.language` → ar; switch at `/lang/:lang`. Messages to someone else go through `notifications.asRecipient(lang, fn)`. Validators use locale keys as messages (`'validation.invalidDate'`), translated in `parse()`. Browser scripts get the `client` subset. Content companies write is never translated.
- **Booking-only app (user decision, 2026-12-06).** The take-a-number lines, tickets, guest devices, the operator console, the waiting-room display and staff (operator) accounts were **removed**. Old `/t/…`, `/display/…`, `/operator` URLs answer 404. Migration `0006_booking_only` drops their tables and deletes operator accounts (their notes/actions move to the owner).
  - Times belong to **departments** (user's choice), not to services or staff. No employee selection.
  - Booking is the 3-step process above, with a stepper.
- **Payment:** a payment-provider slot ([src/integrations/payment](src/integrations/payment)); `PAYMENT_PROVIDER=manual` (the only one) = Whish transfer + admin approval. Whish has no public API docs; Whish Pay (merchant gateway) needs merchant credentials, so a gateway provider (`checkout()` → `{ kind: 'redirect', url }` + a callback that verifies, then confirms) is added only once the platform has them. **Never invent a Whish API.**
- Payments go to the platform's Whish account. A booking costs service price + platform fee (`platform_settings.platform_fee`, Admin → Settings); a total of 0 confirms instantly. Settlement splits the company share from the platform fees.
- Slot hold: held for N minutes (`branches.hold_minutes`, else `platform_settings.default_hold_minutes`). Once the customer submits a transfer, the hold no longer expires and waits for the admin.
- Alerts: FCM web push first, SMS fallback. **One reminder** `REMINDER_MINUTES_BEFORE` (15) minutes before an appointment.
- Appointments are always a date and a time (date-only bookings were dropped).
- Company links live at the **site root** (`/<company>`), registered last in `routes/index.js`. `RESERVED_SLUGS` in `config/constants.js` blocks names the site uses (old ones like `t`, `operator`, `display` stay reserved), so add any new top-level route there. Old `/b/<place>` and `/<company>/<anything>` links 301-redirect to `/<company>`.
- Plans: admin-defined (price, currency, durationDays, where null = never expires). One pending request per company. Price 0 activates at once. Renewing the same plan early extends from its end date.
- Maps: Leaflet + OpenStreetMap tiles darkened by a CSS filter; `MAP_TILE_URL` is configurable. Ranking: denormalized stats on `businesses` with a Bayesian rating. Fixed category list (`COMPANY_CATEGORIES`, healthcare first). "Nearest" uses browser geolocation. At most 12 profile photos.
- **Font: Cairo** (user decision, 2026-12-14) for everything; smallest text 14px.
- The receipt image is optional; the transaction number is required and accepted once (`payment.model.refInUse`).
- The public profile shows no phone, WhatsApp or call button (patients book through the site).
- The spec says "no tests needed". [scripts/check-critical-flows.js](scripts/check-critical-flows.js) (`npm run check`) is the safety net and must stay green (71 checks).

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
- Controllers: [src/controllers/booking.controller.js](src/controllers/booking.controller.js) (steps 1–2, hold) and [src/controllers/customer.controller.js](src/controllers/customer.controller.js) (step 3 `payPage`, `/me`, appointment page, cancel, reschedule, transfer). Views: `pages/customer/book-service.ejs`, `book-slot.ejs`, `pay.ejs`, with `partials/book-steps.ejs` and `partials/book-company.ejs`.
- [src/services/availability.service.js](src/services/availability.service.js): `generateSlots(user, departmentId, …)`, `daySlots`, `setSlotOpen`, `closeDay`, and the customer side `bookableDates(department, branch)` / `bookableSlots(department, branch, date)` (open, future, not full, past the minimum notice).
- Slot reservation is one atomic `UPDATE … WHERE is_open AND reserved_count < capacity`. Every release (expiry, rejection, cancellation, reschedule) decrements `reserved_count` in the **same transaction** as the status change.
- `hold(customer, serviceId, { slotId, note })` checks the slot belongs to the service's (active) department, then snapshots `service_id`, `service_name`, `service_price`, `platform_fee` and `amount_due` (= price + fee, via `settings.priceOf`). Never recompute a booking's price from the current service.
- "One active row" rules (one active appointment per customer/department/day, one pending payment per appointment) use a generated `active_flag` column (1 or NULL) inside a unique index, because MySQL has no partial indexes.
- Appointment status (`held|confirmed|completed|cancelled|no_show|expired`) and payment status (`not_required|unpaid|awaiting_verification|confirmed|rejected`) are separate fields. Status changes use conditional updates; an invalid transition returns 409.
- `markAttendance(user, id, 'attended'|'no_show')`: only after the start time (400 before); attended from confirmed/no_show, no-show from confirmed/completed (so either can be corrected); anything else 409. `closePastDays(branch)` (day-close job) completes unmarked confirmed visits of past days.
- `cancelByStaff(user, id, reason)` is the owner's cancel (audited, notifies the customer, `refund_due` when paid, closes open requests). `cancelByCustomer` / `reschedule` only work on held + unpaid; confirmed bookings go through [src/services/change-request.service.js](src/services/change-request.service.js).
- `holdSlot(customer, {...})` is the shared hold used by `hold` (consultations) and `offer.service.book` (procedures, with a guard that locks the offer).
- A visitor's choice survives the login: `requireCustomerToBook` stores `session.pendingBooking`, `loginSession` carries it across `session.regenerate`, and `resumePendingBooking` holds it after the code (or the welcome step).

### Payments
- `payment.service.checkout(detail)` asks the provider (`getPaymentProvider()`) for the pay step. `submitTransfer` sets `awaiting_verification` and clears the hold expiry.
- `confirmPayment` / `rejectPayment` in [src/services/payment.service.js](src/services/payment.service.js) are platform-admin only and audited. Rejecting cancels the booking and releases the time.
- Payment proofs live in `uploads/` and are served only through an authorized route (admin or the uploader).
- Settlement (`report.model.settlement`): company share = `amount_due - platform_fee`, grouped by company id.

### Plans and live businesses
- A company is **live** when `is_active` and it has a `plan_id` whose `plan_expires_at` is null or in the future: `liveCondition()` / `isLive()` in [src/models/business.model.js](src/models/business.model.js).
  - Everything customer-facing requires it (`searchPublic`, `findLiveBySlug`, the booking steps).
  - Owners can log in without it, but `requireLivePlan` sends them to `/owner/plan`.
- [src/services/plan.service.js](src/services/plan.service.js): `requestPlan` / `approve` / `reject` are audited, and approval is platform-admin only.
- [src/services/site.service.js](src/services/site.service.js): `createSite(tx, business)` (place + default department) runs inside sign-up / admin creation; `siteFor(user)` returns the place and creates it (under a business-row lock) for a company that has none; `listDepartments`, `createDepartment`, `updateDepartment`.

### Search, profile, services
- `businessModel.searchPublic()` is one raw query for the list and the map. Sort orders: `popular` (bookings_count = confirmed/completed/no-show appointments), `rating` (Bayesian: prior 3.5, weight 5; unrated last), `near` (needs lat/lng; no pin last). Stats are refreshed by `refreshStats()` (the `stats` job, every 10 min) and after each review.
- Profile images live in `UPLOAD_DIR/media` and are served publicly at `/media/<file>` ([src/middleware/media.js](src/middleware/media.js)); payment proofs stay private.
- [src/services/catalog.service.js](src/services/catalog.service.js) manages services (owner-only, 404 across companies; another company's department → 400). A booked service is hidden, never deleted.

### Notifications
- Outbox pattern: notification rows are inserted inside the business transaction and sent right after commit; failures get `next_attempt_at` (backoff) and the job sweep retries them. Push falls back to SMS.
- Jobs ([src/jobs/index.js](src/jobs/index.js)): `tick()` runs every 15 s in-process (RUN_JOBS) and via `GET /internal/tick?key=CRON_SECRET` (Hostinger cron). Tasks: sweep (notifications, hold expiry, reminders), day-close, cleanup, stats. A `job_runs` row per task acts as a lock.
- Providers are replaceable: [src/integrations/sms](src/integrations/sms) (mock, twilio), [src/integrations/push](src/integrations/push) (mock, fcm) and [src/integrations/payment](src/integrations/payment) (manual). Push uses FCM when `FIREBASE_PROJECT_ID` is set, otherwise the mock.
- OTP codes are stored as an HMAC hash. The plain code is only kept in `secretBody` until sent, then cleared.

### Notes privacy
Note kinds are `customer`, `internal` and `shared`. Customers may only write `customer` notes. Customer-facing queries return only `customer` + `shared`. Never leak `internal`.

## Design
- Every screen shares one dark world (green-black ground, brass actions, teal = success, Cairo). The `/business` page plays it loud (`layouts/landing`, `css/landing.css`, `js/landing.js`: the hero phone plays the booking steps, the pinned moment walks a department's day); search (`/`), company profiles, the booking steps, customer and staff screens play it quietly (`css/pages.css`: `.x-*` search, `.p-*` profile, `.o-*` owner editor, `.map-*` maps; `.stepper` in `input.css`). Tokens, components, motion rules and the reasoning are in [DESIGN.md](DESIGN.md); keep new work inside them.
- Colours come from the theme tokens in `input.css` (`bg-surface`, `text-muted`, `border-line`, `bg-gold`…), never Tailwind's stock palette. Icons come from `icon(name)` ([src/utils/icons.js](src/utils/icons.js)), never emoji or glyphs; the empty-state partial takes `iconName`.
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
- Next step: the client tries the preview and sends feedback. **Going live** (README → "Client preview", then "Going live"): a new empty database, `NODE_ENV=production`, the `TWILIO_*` values (customers cannot sign in without real SMS), then `create-admin` for the real admin. The admin creates the plans (Admin → الخطط) and sets the platform fee and the real Whish link (Admin → Settings); owners add departments, services, free times and their map pin.
- **Deploy state (2026-12-10):** the client preview runs on a Hostinger **Node.js web app** (the `dawrii` subdomain; the address is `APP_URL` in `.local/hostinger.env`). It uses `NODE_ENV=development` (login codes on `/dev/notifications`, so demo data only) and its own database, with the demo data loaded on 2026-12-10. The demo admin's password was changed (the published one is rejected); it is in the gitignored `.local/preview-admin.txt`. Owner and patient demo logins are the README ones. The seed follows the date it ran: before a demo, reload it on the server (empty the database with `scripts/reset.js`, then `scripts/migrate.js` and the seed, then reset the admin password).
  - An older **static** Hostinger site for the `dawri` subdomain (one "i") still holds a copy of the source and a `.env` in its `public_html`; the user should delete that `.env` (Hostinger answers 403 for it) and the site. Deleting a Hostinger website also deletes the databases attached to it.
- **Mocked or untested:**
  - SMS uses the mock provider. The Twilio adapter is written but has never been run against a real account.
  - Real FCM push has never been tested (it needs Firebase keys in `.env`).
  - The Whish link in the seed is a placeholder. Set the real one in Admin → Settings. No Whish Pay gateway (no merchant credentials yet).
- **Not verified in a real browser yet:** the Alpine screens (countdown, push opt-in, report charts, profile tabs, maps) on real phones; screenshots come from headless Chrome.
- Known limits: rate limits are in memory (single process only); iPhone web push needs the app added to the home screen.
