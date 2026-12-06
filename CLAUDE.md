# CLAUDE.md

Context for Claude Code sessions in this repo. Human-facing docs (demo accounts, things to try, Firebase setup) are in [README.md](README.md).

## What this app is
An Arabic-first (RTL), mobile-first booking app called **دوري** (Dawri). The whole app serves two features:

1. **Take a number in a line.** Anyone takes a ticket in one of a company's lines (for example a hospital clinic), as a logged-in customer or as a guest known by their device. They see how many people are ahead, the average time per customer and an estimated wait, so they can leave. One Firebase push (with SMS fallback) reminds them ~15 minutes before their turn, and another comes when called. Taking a number is free.
2. **Paid date-and-time appointments for a service.** Each company lists services with a USD price, each served in one of its lines. The customer picks a service and a free slot of that line, and the slot is held while they pay **service price + the platform fee** ($1 by default) through the **platform's** Whish Money link. Only the **platform admin** verifies the money arrived and confirms. Owners and operators can see payment status but can never confirm it.

**Booked dates always come first.** Each booked time reserves a counter, and the line is served around the bookings: walk-in estimates skip booked times, and today's slots inside the line's projected busy time can't be booked (example: 10 walk-ins × 5 min → the next 50 min are closed for booking).

**`/` is a search engine for companies** (name, category, city, service, line), ranked by most booked / top rated / nearest, with every result on a map. Each company has an Instagram-like profile at `site.com/<company>` (logo, cover, description, contacts, hours, photos, map pin, lines, services, reviews).

**A company is one place: there are no branches.** Internally the place is still a `branches` row, exactly one per company (`site.service`), so the line/slot/ticket code keeps its `branch_id`. Never show the word "branch" (فرع) to anyone.

**Companies sign up themselves:**
1. `/business` (the old landing page) explains the service and lists the plans.
2. `/register` creates the company, its owner and its place (default hours + one line). The owner chooses a plan and pays via the platform's Whish link.
3. The platform admin verifies the transfer and approves the plan request. The dashboard opens, the company link goes live and the company appears in search.

Roles (DB values): `platform_admin`, `business_owner` (one company), `branch_operator` (works at their company's place; the DB name stayed), `customer` (phone + SMS OTP). Guests are not users: a guest ticket carries a device hash instead of a customer. There is no employee selection and no employee assignment.

## Decisions already made with the user (don't revisit)
- Stack: Express 5 + EJS (express-ejs-layouts), **MariaDB/MySQL** (`mysql2`), **Drizzle ORM** (not Knex), Zod 4, SSE, Tailwind v4, Alpine.js (**CSP build**), GSAP (subtle), Chart.js. No React/Vue/Angular/Svelte/Next/Nuxt. **No Vite**: browsers load native ES modules.
- **Hosting target: Hostinger Node.js web app (Unlimited/Business shared plan) with MariaDB.** That is why the app moved from PostgreSQL to MySQL (branch `mysql-hostinger`). The user asked about Next.js; Hostinger runs Express apps directly, so the app stays Express unless the user insists.
- No pg-boss / LISTEN-NOTIFY / Redis: jobs run in-process (`src/jobs`) plus an optional cron URL; realtime is in-process.
- **Arabic-only UI** but i18n-ready: every UI string lives in [src/locales/ar.js](src/locales/ar.js). Use `t()` in views and services. Browser scripts get the `client` subset.
- Payments go to the platform's Whish account. A booking costs service price + platform fee; a total of 0 confirms instantly.
- Slot hold: held for N minutes (`branches.hold_minutes`, else `platform_settings.default_hold_minutes`). Once the customer submits a transfer, the hold no longer expires and waits for the admin.
- A company can have several named lines.
- Alerts: FCM web push first, SMS fallback. **One reminder** `REMINDER_MINUTES_BEFORE` (15) minutes before a turn or an appointment; the customer no longer picks a lead time.
- Date-only bookings were dropped. Appointments are always a date and a time.
- **Guests can take a number** (user decision, 2026-11-29). Booking a date always needs a login.
  - A guest is known by a random device key in an httpOnly cookie (`did`). Tickets and push tokens store only its SHA-256 (`device_hash`), never the key. Never trust a ticket number or user id sent by the browser.
  - Only the account or device that took a ticket may change it; other link holders see it read-only (and get 404 on changes).
  - **No SMS for guests** (no verified phone): push on their device plus the in-page alarm. OTP login moves the device's tickets and push tokens to the account.
  - The owner can make a line login-only (`lines.require_login`).
- Company links live at the **site root** (`/<company>`), registered last in `routes/index.js`. `RESERVED_SLUGS` in `config/constants.js` blocks names the site uses, so add any new top-level route there. Old `/b/<place>` and `/<company>/<anything>` links 301-redirect to `/<company>`.
- The three per-line call-order policies (fifo / booked_first / interleave) were **kept** on purpose (user's choice). Only estimates and the booking block follow the booked-first projection.
- Plans: admin-defined (price, currency, durationDays, where null = never expires). One pending request per company. Price 0 activates at once. Renewing the same plan early extends from its end date.
- **Client change list (2026-12-05), decisions taken with the user:**
  - Services: the customer picks a service when booking; each service has a name, a USD price (`SERVICE_CURRENCY`) and one line. Taking a number stays free and needs no service.
  - Payment: service price + platform fee, paid together through the platform's Whish link; the admin verifies; settlement splits the company share from the platform fees. The fee lives in `platform_settings.platform_fee` (Admin → Settings).
  - One company = one place (the `branches` table stays as that place, 1:1). Max branches and branch pages were removed.
  - Maps: Leaflet + OpenStreetMap tiles darkened by a CSS filter; `MAP_TILE_URL` is configurable. Ranking: denormalized stats on `businesses` with a Bayesian rating. Fixed category list (`COMPANY_CATEGORIES`). "Nearest" uses browser geolocation. At most 12 profile photos.
- Whish has no API: the app uses a manual link + QR code. Never invent a Whish API.
- The spec says "no tests needed". [scripts/check-critical-flows.js](scripts/check-critical-flows.js) (`npm run check`) is the safety net and must stay green (66 checks).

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
  - The live settings are in `~/dawri/.env` (the app reads them via `ENV_FILE`; the secrets were generated on the server, so don't copy them out). Node binaries: `/opt/alt/alt-nodejs22/root/usr/bin/node`.
- **Local DB:** a portable MariaDB 11.8 in `.local/mariadb` (gitignored), with data in `.local/mariadb-data` and port 3307 (root/root, matching `.env`).
  - [scripts/db-local.js](scripts/db-local.js) starts it detached (`npm run db:start`, also run before `dev` and `db:reset`) and stops it (`npm run db:stop`). The log is `.local/mariadb.log`.
  - It keeps running after the dev server stops. After a reboot, `npm run dev` starts it again.
- `.env` is not in git. Copy `.env.example` and set random `SESSION_SECRET` and `OTP_SECRET`.
- The seed is tied to today's date (live queues, slots, appointments). Run `npm run db:reset` again before a demo.
- With the mock SMS/push providers, OTP codes and messages appear at `/dev/notifications` and in the console.

## Architecture (MVC + service layer)
- `src/routes` → thin `src/controllers` (parse with Zod, call a service, render or JSON) → `src/services` (all business rules) → `src/models` (queries only).
- Model functions take an optional `tx` as the last argument. Services own the transactions.
- Use `transaction(work)` from [src/config/db.js](src/config/db.js), never `db.transaction` directly: it retries deadlocks and runs `tx.afterCommit(fn)` callbacks (notifications, realtime broadcasts) only after commit.
- **MySQL has no `RETURNING`.** Use `insertOne` / `updateOne` from [src/models/db-helpers.js](src/models/db-helpers.js) (they read the row back by id). A guarded update returns null when its WHERE matched nothing (mysql2 reports *matched* rows).
- Errors: throw `badRequest` / `forbidden` / `notFound` / `conflict` / `validationError` from [src/utils/errors.js](src/utils/errors.js) with Arabic messages. [src/middleware/errorHandler.js](src/middleware/errorHandler.js) answers JSON for API calls. For form posts it redirects back with a flash message and the old input. Express 5 forwards async errors, so controllers have no try/catch.
- **Isolation:** go through [src/services/access.service.js](src/services/access.service.js) (`accessibleBranchIds`, `getBranchForStaff`, `getLineForStaff`, `assertRecordAccess`; for tickets `ownsTicket` / `assertTicketOwner` with `viewerOf(req)` from [src/middleware/device.js](src/middleware/device.js)). `business_id` always comes from the session, never the request. An out-of-scope record returns **404, not 403**, so IDs can't be probed.
- Route params named `id`, `lineId`, `branchId`, `ticketId`, `slotId`, `holidayId` are checked as numeric by [src/middleware/params.js](src/middleware/params.js). Add new id param names there.

### Live lines (concurrency rules)
- Every queue mutation goes through `lineChange(line, type, work)` in [src/services/line.service.js](src/services/line.service.js). It locks the line (`lineModel.lock` = upsert of the line's row in `line_locks`, held until commit), runs the work, then after commit broadcasts the SSE event, invalidates the estimate cache and triggers the alert check.
- Connections run **READ COMMITTED** in UTC (set in `config/db.js`). Don't switch to REPEATABLE READ: the lock-then-read pattern relies on each statement seeing the latest commits.
- Status changes use conditional updates (`transition(id, fromStatuses, …)`). An invalid transition returns 409.
- **Lock order is always the line first, then the appointment.** `cancelByStaff` and `markNoShow` call `lockTicketLine()` first for this reason. Keep that order or you'll create deadlocks.
- "One active row" rules (one active ticket per customer per line, one per guest device per line, one per appointment, one active appointment per customer/line/day, one pending payment per appointment) use a generated `active_flag` column (1 or NULL) inside a unique index, because MySQL has no partial indexes.
- Ordering policies (`fifo`, `booked_first`, `interleave`) are a pure function in [src/services/queueOrder.service.js](src/services/queueOrder.service.js).
- Estimates ([src/services/estimate.service.js](src/services/estimate.service.js)) try the live pace first, then history (same weekday over the last 4 weeks), then the configured average. Results are cached for 15 s.
- Realtime: SSE broadcast in-process after commit ([src/services/realtime.service.js](src/services/realtime.service.js)); clients also poll every 30 s. Events carry **no data**. Clients refetch their own permission-checked JSON. The public display (`/display/:token`) must never show names, phones, notes or payments.

### Plans and live businesses
- A company is **live** when `is_active` and it has a `plan_id` whose `plan_expires_at` is null or in the future: `liveCondition()` / `isLive()` in [src/models/business.model.js](src/models/business.model.js).
  - Everything customer-facing requires it (`searchPublic`, `findPublicBySlug`, `findWithBranch().businessLive`).
  - Owners can log in without it, but `requireLivePlan` sends them to `/owner/plan`.
- [src/services/plan.service.js](src/services/plan.service.js): `requestPlan` / `approve` / `reject` are audited, and approval is platform-admin only.
- [src/services/site.service.js](src/services/site.service.js): `createSite(tx, business)` runs inside sign-up / admin creation; `siteFor(user)` returns the place and creates it (under a business-row lock) for a company that has none.

### Search, profile, services
- `businessModel.searchPublic()` is one raw query for the list and the map. Sort orders: `popular` (bookings_count), `rating` (Bayesian: prior 3.5, weight 5; unrated last), `near` (needs lat/lng; no pin last). Stats are refreshed by `refreshStats()` in the job sweep and after each review.
- Profile images live in `UPLOAD_DIR/media` and are served publicly at `/media/<file>` ([src/middleware/media.js](src/middleware/media.js)); payment proofs stay private.
- [src/services/catalog.service.js](src/services/catalog.service.js) manages services (owner-only, 404 across companies). A booked service is hidden, never deleted.

### Booked times vs. the line
- [src/services/timeline.service.js](src/services/timeline.service.js) holds the projection:
  - `project()` is a pure function; `lineTimeline(line, branch, { tx })` loads the data.
  - Booked appointments reserve a counter for their slot. Walk-ins fill the gaps in call order at `pace × counters × (1 − skipRate)` minutes each.
- Estimates use `estimate.fromProjection()` (tracker, company page, operator console, the approaching reminder).
- `availability.bookableSlots` marks `blockedByLine`. `assertSlotFreeFromLine` (in `hold` and `reschedule`) locks the line first for today's slots, keeping the line-then-appointment lock order.

### Appointments and payments
- Slot reservation is one atomic `UPDATE … WHERE is_open AND reserved_count < capacity`. Every release (expiry, rejection, cancellation) decrements `reserved_count` in the **same transaction** as the status change.
- Appointment status (`held|confirmed|checked_in|completed|cancelled|no_show|expired`) and payment status (`not_required|unpaid|awaiting_verification|confirmed|rejected`) are separate fields.
- `hold(customer, serviceId, { slotId, note })` snapshots `service_id`, `service_name`, `service_price`, `platform_fee` and `amount_due` (= price + fee, via `settings.priceOf`). Never recompute a booking's price from the current service.
- Settlement (`report.model.settlement`): company share = `amount_due - platform_fee`, grouped by company id.
- `confirmPayment` / `rejectPayment` in [src/services/payment.service.js](src/services/payment.service.js) are platform-admin only and audited. Payment proofs live in `uploads/` and are served only through an authorized route (admin or the uploader).

### Notifications
- Outbox pattern: notification rows are inserted inside the business transaction and sent right after commit; failures get `next_attempt_at` (backoff) and the job sweep retries them. Push falls back to SMS.
- Jobs ([src/jobs/index.js](src/jobs/index.js)): `tick()` runs every 15 s in-process (RUN_JOBS) and via `GET /internal/tick?key=CRON_SECRET` (Hostinger cron). Tasks: sweep (notifications, hold expiry, line alerts, reminders), day-close, cleanup. A `job_runs` row per task acts as a lock.
- Providers are replaceable: [src/integrations/sms](src/integrations/sms) (mock, twilio) and [src/integrations/push](src/integrations/push) (mock, fcm). Push uses FCM when `FIREBASE_PROJECT_ID` is set, otherwise the mock.
- OTP codes are stored as an HMAC hash. The plain code is only kept in `secretBody` until sent, then cleared.

### Notes privacy
Note kinds are `customer`, `internal` and `shared`. Customers may only write `customer` notes. Customer-facing queries return only `customer` + `shared`. Never leak `internal`.

## Design
- Every screen shares one dark world (green-black ground, brass actions, teal = live, Reem Kufi titles). The `/business` page plays it loud (`layouts/landing`, `css/landing.css`, `js/landing.js`); search (`/`), company profiles, customer and staff screens play it quietly (`css/pages.css`: `.x-*` search, `.p-*` profile, `.o-*` owner editor, `.map-*` maps). Tokens, components, motion rules and the reasoning are in [DESIGN.md](DESIGN.md); keep new work inside them.
- Colours come from the theme tokens in `input.css` (`bg-surface`, `text-muted`, `border-line`, `bg-gold`…), never Tailwind's stock palette. Icons come from `icon(name)` ([src/utils/icons.js](src/utils/icons.js)), never emoji or glyphs; the empty-state partial takes `iconName`.
- The user wants design work done with the `impeccable`, `design-taste-frontend` and `ui-ux-pro-max` skills (installed in `~/.claude/skills`). Their binaries/scripts are blocked by the permission classifier, so read their references and apply them by hand; `ui-ux-pro-max`'s search works with `py -3 -I <skill>/scripts/search.py`.

## Gotchas (each one has bitten before)
- **Alpine CSP build:** no inline expressions that need `eval`. Register components with `Alpine.data(...)` in [src/public/js/app.js](src/public/js/app.js). Templates can use simple property access, literals, ternaries, `===`, method calls with arguments and assignments, nothing fancier.
- **Tailwind v4:** configured with `@source` / `@theme` in `input.css`. `@apply` of your own custom classes fails, so spell the utilities out.
- **Luxon:** the default locale is `en-GB` with Western (`latn`) digits on purpose. Use the Arabic locale (`ar-LB`, latn) only for human-readable dates via helpers in [src/utils/dates.js](src/utils/dates.js). Arabic-Indic digits in machine formats broke SQL before.
- **Drizzle (MySQL):** `casing: 'snake_case'`. Raw SQL (`rows(sql…)`) returns snake_case keys, **DATETIME as UTC strings** (convert with `utcDate()`), and SUM/AVG as decimal strings (convert with `numbers()`). `lines` is a reserved word in MySQL: backtick it in raw SQL. JSON columns use the custom `json` type in `schema/columns.js` (MariaDB returns JSON as text).
- MariaDB has no time-zone tables on shared hosting: never use `CONVERT_TZ` with zone names; do company-local time math in JS (Luxon).
- **CSRF:** synchronizer token (hidden `_csrf` field or `X-CSRF-Token` header). For multipart forms it is checked after multer runs. Webhooks are mounted before CSRF.
- **Leaflet CSS:** `leaflet.css` is linked per page and is **unlayered**, so it beats anything inside Tailwind's `@layer components`. Leaflet overrides live at the end of `pages.css`, outside the layer, anchored on `.map-frame.leaflet-container`.
- **Map tiles:** helmet sends `Referrer-Policy: no-referrer`, and OpenStreetMap answers tile requests without a Referer with "Access blocked" images. The tile layer sets `referrerPolicy: 'strict-origin'` (origin only, never a `/t/<token>` path).
- **Money inside Arabic sentences:** use `moneyInText()` / `fmt.moneyInText` (bidi isolates), or "$1" renders as "1$". Plain `formatMoney` is for amounts in their own element.
- **CSP (helmet):** scripts load from `'self'` + gstatic only. Vendor libraries are served from `node_modules` under `/vendor/*`. No inline scripts; pass data through `data-*` attributes or JSON script tags.
- **Windows:** Git Bash mangles Arabic in curl arguments (`?????`), so test Arabic input with Node `fetch` instead. Stopping a dev server from a tool can leave orphan `node` / `mariadbd` processes: check the port and stop them by PID (after checking their command line).

## Status (end of the first build)
- All 5 build stages are done. The MySQL port (branch `mysql-hostinger`) passes `npm run check` 34/34 on MariaDB 11.8, the same version Hostinger runs.
  - A 117-request HTTP smoke test of every role passed. It covered OTP login, take a number, call/complete, booking, payment with proof upload, admin confirm/reject, reports + CSV, SSE and the cron tick.
  - A production-mode simulation also passed: empty latin1 DB migrated on start, secure cookies behind a proxy, `/dev` hidden, seed/reset refused.
- Branch `business-plans` (on top of `mysql-hostinger`) adds the landing page, business sign-up + plans, company links and the booked-first line projection. It passes `npm run check` 43/43 plus HTTP smoke tests of every new flow. Guest tickets (take a number without login, migration `0002_guest_tickets`) were added on the same branch: 53/53. It is not merged or deployed yet.
- **Client change list (2026-12-05)** on the same branch, uncommitted: search + map home, company profiles, one place per company, services with prices + platform fee, settlement split, the single 15-minute reminder, ranking. Migrations `0003_companies_services` and `0004_single_site_drops` (0004 carries data over: one service per line that had slots, priced at the old USD fee). `npm run check` 66/66, HTTP smoke test of every page per role, and screenshots at 1440 / 390 of the new screens.
- Next step: merge into `main` (the branch Hostinger deploys from) once the user says to deploy. The first deploy migrates automatically (`RUN_MIGRATIONS=true`). The admin then creates the plans (Admin → الخطط) and checks the platform fee (Admin → Settings); owners add their services and map pin.
- **Mocked or untested:**
  - SMS uses the mock provider. The Twilio adapter is written but has never been run against a real account.
  - Real FCM push has never been tested (it needs Firebase keys in `.env`).
  - The Whish link in the seed is a placeholder. Set the real one in Admin → Settings.
- **Not verified in a real browser yet:**
  - the Alpine screens (ticket tracker + alarm, operator console, display board, report charts)
  - phone-width layout
  - sounds and vibration

  This is the most useful next step.
- Known limits:
  - Rate limits are in memory, so they work for a single process only.
  - "Ringing" is a high-priority push + an in-page looping alarm. It cannot place a real phone call.
  - iPhone web push needs the app added to the home screen.
