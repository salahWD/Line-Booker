# Design: one visual world for the whole app

Every screen shares one light medical world: a cool white ground, clinical blue for action, teal for
success, Cairo for every word. (Client feedback round 2, 2026-12-24, replaced the earlier dark
green-black and brass world; the token names `gold`/`gold-hi`/`gold-ink` stayed so the classes did not
change, but they now hold the primary blue.) The page for clinics and centres (`/business`) plays it loud
(a Persuade page); the search page (`/`), the company profiles, the booking steps, the customer screens
and the staff dashboards play it quietly (screens people operate).

Files:
- Tokens and app components: `src/public/css/input.css` (`@theme static` holds every value once).
- Landing (`/business`): `src/public/css/landing.css` (classes start with `l-`; its `--l-*` names point at
  the theme tokens), `src/views/layouts/landing.ejs`, `src/views/pages/public/business.ejs`,
  `src/public/js/landing.js`.
- Search, profiles, maps: `src/public/css/pages.css` (`x-` search page, `p-` company profile, `o-` owner
  profile editor, `map-` maps), `src/views/pages/public/home.ejs`, `profile.ejs`, `src/public/js/maps.js`
  (+ `maps-google.js` / `maps-leaflet.js`).
- Headers: `partials/site-nav.ejs` (public pages and `/business`), `partials/staff-nav.ejs` (dashboards).
- Booking steps: `src/views/pages/customer/book-department.ejs` (1), `book-slot.ejs` (2), `pay.ejs` (3),
  with `partials/book-steps.ejs` (the stepper) and `partials/book-company.ejs` (the company chip).
- Icons: `src/utils/icons.js`, available in every view as `icon(name, cls)` and `stars(rating)`.

## Idea
The page proves the product instead of claiming it: **a visit is booked and paid before the patient
arrives.** The landing hero is a phone playing the real booking steps (a time is picked, the pay step
slides in, the visit is confirmed); the pinned "moment" walks one department's day from free times
to held, confirmed, reminded and attended. The customer's real step 2 and step 3 are the same objects at
life size, so the promise and the product look alike.

## Tokens (`input.css`, `@theme static`)
| Role | Token | Value |
|---|---|---|
| Ground / ground 2 | `ground`, `ground-2` | `#f5f8fc` / `#edf3fa` (cool clinical white) |
| Surfaces | `surface`, `surface-2`, `surface-3` | `#ffffff`, `#f1f6fc`, `#e2ebf6` |
| Lines | `line`, `line-strong` | navy `rgb(16 42 84)` at 11% / 20% |
| Text | `ink`, `ink-2`, `muted`, `faint` | `#0d1b30`, `#24354f`, `#4f5f77` (6:1), `#5f6e85` (4.9:1, placeholders) |
| Primary blue (action, selection) | `gold`, `gold-hi`, `gold-ink` | `#1a62d6`, hover `#124fb5`, text on blue `#ffffff` |
| Success (confirmed, attended) | `teal` = `ok` | `#0b8577` |
| Attention (held, unpaid) | `warn` | `#a86200` |
| Danger (no-show, rejected) | `danger` | `#c2362b` |
| Info (awaiting verification) | `info` | `#1f5fc4` |
| Bone (landing pricing band, QR backing) | `bone`, `bone-ink`, `bone-muted` | `#e8f1fc`, `#0d1b30`, `#41526b` |

Use the tokens as Tailwind utilities (`bg-surface`, `text-muted`, `border-line`, `bg-gold/10`). Never
reach for Tailwind's stock palette (`slate`, `emerald`…) in views.

Light everywhere: the client asked for the blue and white of a clinic (2026-12-24). Text keeps 4.5:1 or
more on every surface; shadows are soft navy, never black. The landing page's mockups that are meant to
look like a phone notification or a toast stay navy (`#13284a`) with white text. No violet, no gradient
text, no glass blur, no emoji or Unicode glyphs as icons.

## Type
- One family: **Cairo Variable** (self-hosted, `@fontsource-variable/cairo`, weights 200–1000, Arabic +
  Latin files, served from `/fonts`). The client asked for it (2026-12-14). Titles (`.page-title`,
  `.display`, appointment times, big amounts) use weight 700; text 400; labels and buttons 600.
  Never letter-spacing on Arabic; no extra word-spacing.
- Smallest text is 14px (`--text-xs: 0.875rem`, `--text-sm: 0.9375rem`): Cairo's Arabic is small for its
  size, and the client found the old sizes hard to read.
- **English pages** (`<html dir="ltr">`): arrows and chevrons drawn for RTL flip (`.l-icon.is-directional`),
  and the hover nudges go the other way. Text people wrote keeps its own direction with `dir="auto"`
  (or `<bdi>` after a label) but lines up with the page.
- Digits stay Western (`latn`). `.num` isolates codes, times and amounts left-to-right; never put it on
  a mixed Arabic + number string ("20 دقيقة") or on Arabic words. Don't end a sentence with a number and
  a full stop where it can wrap: the stop jumps to the start of the line.

## Layout: minimal, user-first
Every screen answers "what does this person want to do here?" and puts that first; the rest waits.
- **One primary action per screen, in reach.** Search: the box, then the results. Company profile:
  "احجز موعداً" under the header. Booking: one step per screen (department → day and time → pay), the
  stepper on top, the price and "continue" in a bar that sticks to the bottom on phones. Appointment:
  the time, then pay or cancel. Owner: the bookings waiting for a decision (accept / decline), then
  today's agenda, nothing else.
- **Numbers over sentences.** Show the time, the amount, the count; drop paragraphs that explain the UI.
  A short hint only where a choice could go wrong (cash or online, the hold countdown, the reminder).
- **Fold the rest.** Hours, reviews, notes, history and policies sit in `.disclosure` rows (open in
  place, no modals).
- **Lists are rows, not card grids** (`.rows` + `.row-link`): search results, departments with their
  consultation prices, upcoming appointments, services. Photos are the one grid.
- **Show state only when it matters.** A badge when something needs attention (unpaid, awaiting,
  rejected), not for the normal case.

## Components (`input.css`)
- `.card` (surface, hairline, soft offset shadow); a linked card lifts 2px and takes a brass edge.
- `.glow-card` / `.ticket`: a card with the blue light at the top; `.ticket__num` is the big display
  time. Used for the next appointment, the appointment page and sign-in forms.
- `.stepper` (booking steps): `li.is-done` (a check, links back), `.is-current` (blue dot with a glow),
  `.is-next`; labels of other steps hide under 380px.
- `.meta-row` under a public title.
- Search page: `.x-search` (the pill search box), `.x-cat` category chips (a scrolling strip on
  phones), `.x-sort` tabs, `.x-result` rows (avatar, name, category · city · km, rating/bookings,
  "from $X" on the end side), and the sticky `.map-frame` beside the list (a toggle on phones).
- Company profile: `.p-cover` + `.p-avatar` (logo or the name's first letter), `.p-stats` (bookings,
  rating, next free time), `.p-contacts` pills, `.p-tab` tabs (Alpine `profileTabs`, links without
  script), `.p-photo` grid.
- Maps: `.map-frame` (rounded, hairline, ground-2 behind the tiles). Google Maps when a key is set
  (SVG blue drop pins, teal when hot), otherwise OpenStreetMap tiles, slightly muted
  (`saturate(.85) contrast(.98)`). Leaflet pins are CSS blue drops (`.map-pin`), teal when their row is
  pointed at; popups are surface cards. The patient's position is `.map-me__dot` (blue dot, white ring,
  soft halo); `.map-locate` ("موقعي") floats on the map's start corner. Prices in a sentence use
  `fmt.moneyInText` so "$1" never flips to "1$".
- `.facts`: label/value pairs in a row split by hairlines. Use it instead of boxes inside boxes.
- `.rows` / `.row-link`: a list inside one surface, one tap per row, chevron at the end.
- `.disclosure` (+ `.disclosure__body`, a `chev` icon in the summary): fold-away information.
- `.btn` + `-primary` (blue) / `-secondary` (hairline) / `-danger` / `-warning` / `-ghost`, sizes
  `-sm` `-lg` `-icon`: one pill shape, hover up 1px, press to .985.
- `.input` (inset on ground-2, blue focus; 16px under 768px so iOS never zooms on focus), `.prefix-field`, `.file-input`, `.checkbox`, `.label`, `.hint`.
- `.badge-*`, `.alert-*` (tint + matching edge; the icon carries the colour), `.chip` (days), `.slot`
  (a time drawn as a radio tile), `.step`.
- `.table` (number cells align with the headers), `.stat`, `.nav-link`, `.back-link`, `.link`.
- Staff shell: `.staff-shell` = sidebar (`.staff-side`, ground-2) on wide screens, grouped
  (`.nav-group__title`: the owner's المواعيد / التقارير / العيادة); below 1024px a top bar with a ☰
  `<details class="staff-menu">` holding the same groups, the language switch and logout. Count badges
  (`data-live-count`) and the menu's `.nav-dot` follow `/owner/live` every 30 s; a new booking shows the
  `.live-notice` toast.
- Public header (`site-nav`): links and the language switch on wide screens (`.l-nav__wide`); below
  768px the brand, one primary button and a ☰ `<details class="site-menu">`. The header must never be
  wider than the screen (that was the "page zooms out on phones" bug); `html, body { overflow-x: clip }`
  is only the safety net.
- Empty states: `include('empty', { message, iconName, action })`.

## Motion
1. **Landing:** the hero entrance (word rise, fade-up, device settle), the hero phone's loop (pick →
   pay → confirmed, 3.2 s a step) and one pinned, scroll-scrubbed moment (`#flow`, four stages). The
   moment's free times arrive as the agenda scrolls in. Loops stop off-screen or in a hidden tab.
2. **Search and company pages:** one entrance only, the title settling in (`.rise-in`, 520 ms). The map
   fits its pins once; no fly-to animations.
3. **Everything else:** no load choreography. State changes only: 150 ms transitions on hover, focus and
   press; the hold countdown ticking.
Easing: `--ease-soft` `cubic-bezier(.2,.8,.2,1)` for UI, `--ease-enter` `cubic-bezier(.22,1,.36,1)` for
entrances; no bounce. Pages cross-fade on navigation (`@view-transition`, 220 ms). Reduced motion turns
all of it off: no entrances, no loops, the hero phone stays on the picked time, the landing moment shows
its last stage, no cross-fade.

## Rules that come from the stack
- CSP forbids inline `style=""`: the landing agenda's stages are a `data-stage` attribute and `s0`–`s3`
  classes (one pill per run of equal states, so an unchanged row never flickers), and script sets
  styles through the CSSOM only.
- `leaflet.css` is unlayered and beats anything inside `@layer components`: Leaflet overrides sit at the
  end of `pages.css`, outside the layer, on `.map-frame.leaflet-container …`.
- Grids that hold text use `minmax(0, 1fr)` columns (`grid-cols-1` on phones): an RTL overflow is
  clipped on the left, not scrolled.
- Content is complete without script: scripts only add motion, the countdown, the map and the phone
  action bar.
- Alpine `x-bind:class` adds to the static classes, so a bound class (status badges) starts from the
  bare `badge` class.

## Skills used
Built with the `impeccable`, `design-taste-frontend` (taste) and `ui-ux-pro-max` skills (installed in
`~/.claude/skills`). Their CLIs/binaries were not run; their rules were applied by hand and the result
was checked in headless Chrome at 1440×900 and 390×844 (and with reduced motion on the landing page),
with a probe that reports any element wider than the screen.
