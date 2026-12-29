// Express application: security headers, static files, sessions, CSRF, routes, errors.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import { MySqlSessionStore } from './config/sessionStore.js';
import expressLayouts from 'express-ejs-layouts';
import { env } from './config/env.js';
import { RESERVED_SLUGS } from './config/constants.js';
import { loadUser } from './middleware/auth.js';
import { locals, flashHelper } from './middleware/locals.js';
import { language, switchLanguage } from './middleware/language.js';
import { csrfProtection } from './middleware/csrf.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { webhookRoutes, internalRoutes } from './routes/webhooks.routes.js';
import { routes } from './routes/index.js';
import { serveMedia } from './middleware/media.js';

const srcDir = path.dirname(fileURLToPath(import.meta.url));
const nodeModules = path.resolve(srcDir, '..', 'node_modules');

export const app = express();
app.set('trust proxy', env.TRUST_PROXY);
app.disable('x-powered-by');

// ── Views (EJS + layouts) ────────────────────────────────────────
app.set('view engine', 'ejs');
app.set('views', path.join(srcDir, 'views'));
app.use(expressLayouts);
app.set('layout', 'layouts/main');
app.set('layout extractScripts', true); // page <script> tags are moved to the end of the layout

// ── Security headers (strict Content-Security-Policy) ───────────
// With a Google Maps key, the pages that show a map (search, company pages, the owner's profile)
// get Google's documented additions; every other page keeps the strict policy below.
let googleMapsCsp = null;
if (env.GOOGLE_MAPS_API_KEY) {
  const google = {
    scriptSrc: ['https://maps.googleapis.com', 'https://maps.gstatic.com'],
    styleSrc: ["'unsafe-inline'", 'https://fonts.googleapis.com'], // the map draws its own inline styles
    imgSrc: ['https://*.googleapis.com', 'https://*.gstatic.com', 'https://*.google.com', 'https://*.googleusercontent.com'],
    fontSrc: ['https://fonts.gstatic.com'],
    connectSrc: ['https://*.googleapis.com', 'https://*.google.com', 'https://*.gstatic.com'],
    workerSrc: ['blob:'],
  };
  const mapPage = (req) => req.method === 'GET' && (req.path === '/' || req.path === '/owner/profile' || (/^\/[a-z0-9-]{3,50}$/.test(req.path) && !RESERVED_SLUGS.has(req.path.slice(1))));
  const withGoogle = helmet.contentSecurityPolicy({
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://www.gstatic.com', ...google.scriptSrc],
      styleSrc: ["'self'", ...google.styleSrc],
      imgSrc: ["'self'", 'data:', 'blob:', ...env.mapTileOrigins, ...google.imgSrc],
      fontSrc: ["'self'", ...google.fontSrc],
      connectSrc: ["'self'", 'https://www.gstatic.com', ...google.connectSrc],
      workerSrc: ["'self'", ...google.workerSrc],
      manifestSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      upgradeInsecureRequests: env.isProduction ? [] : null,
    },
  });
  // Registered after helmet (below), so it replaces the strict header on map pages only.
  googleMapsCsp = (req, res, next) => {
    if (!mapPage(req)) return next();
    // Google checks the key against the site's address: its requests carry the origin (never the
    // page path). Same-site requests keep the full Referer (backUrl needs it).
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    return withGoogle(req, res, next);
  };
}
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // gstatic = Firebase web SDK (push notifications). No inline scripts, no eval.
        scriptSrc: ["'self'", 'https://www.gstatic.com'],
        styleSrc: ["'self'"],
        // + the map tile server (search map, company location)
        imgSrc: ["'self'", 'data:', 'blob:', ...env.mapTileOrigins],
        fontSrc: ["'self'"],
        connectSrc: ["'self'", 'https://*.googleapis.com', 'https://www.gstatic.com'],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        // The pay page shows Whish's payment page in a frame (and the local stand-in, 'self').
        frameSrc: ["'self'", ...env.whishFrameOrigins],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: env.isProduction ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    // Same-site requests keep their Referer: a form that fails validation redirects back to its
    // own page (utils/http backUrl). With "no-referrer" every error went to the home page.
    // Other sites (and map tile servers, see the tile layer) still get nothing.
    referrerPolicy: { policy: 'same-origin' },
  }),
);
if (googleMapsCsp) app.use(googleMapsCsp);

// ── Static files (before sessions, so assets never touch the session store) ──
const staticOptions = { maxAge: env.isProduction ? '7d' : 0 };
app.use(express.static(path.join(srcDir, 'public'), staticOptions));
app.use('/vendor/alpine', express.static(path.join(nodeModules, '@alpinejs/csp/dist'), staticOptions));
app.use('/vendor/gsap', express.static(path.join(nodeModules, 'gsap/dist'), staticOptions));
app.use('/vendor/chart', express.static(path.join(nodeModules, 'chart.js/dist'), staticOptions));
app.use('/vendor/leaflet', express.static(path.join(nodeModules, 'leaflet/dist'), staticOptions));
app.use('/fonts', express.static(path.join(nodeModules, '@fontsource-variable/cairo/files'), staticOptions)); // Cairo, Arabic + Latin

app.get('/healthz', (req, res) => res.json({ ok: true }));
// Company logos, covers and profile photos (images checked from their bytes when uploaded).
app.get('/media/:file', serveMedia);

// ── Body parsing ─────────────────────────────────────────────────
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(express.json({ limit: '100kb' }));

// ── Sessions stored in MySQL ────────────────────────────────
app.use(
  session({
    name: 'sid',
    store: new MySqlSessionStore(),
    secret: env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.isProduction,
      maxAge: 30 * 24 * 3600_000, // customers stay signed in for 30 days (staff: 12 h, set at login)
    },
  }),
);

app.use(flashHelper);
app.use(loadUser);
app.use(language); // Arabic or English for the rest of the request
app.get('/lang/:lang', switchLanguage);
app.use(locals);

// Provider callbacks authenticate with a shared secret instead of a CSRF token.
app.use('/webhooks', webhookRoutes);
app.use('/internal', internalRoutes);

app.use(csrfProtection);
app.use(routes);

app.use(notFoundHandler);
app.use(errorHandler);
