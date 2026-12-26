// Maps. Three kinds, chosen by data-map:
//   explore  the home page: a pin per company found, linked to the list; the phone map toggle;
//            "my location" shows the visitor on the map with the clinics around them, and
//            "nearest" reloads the search sorted by distance
//   place    one company's pin on its profile (drawn when the info tab first shows)
//   picker   the owner's profile form: tap or drag the pin, or use the device's location
// Two engines behind one small interface: Google Maps when the server has a key (data-google-key,
// GOOGLE_MAPS_API_KEY), else Leaflet + OpenStreetMap. Pages are complete without this file.
import { t } from './lib/i18n.js';

const LEBANON = { lat: 33.89, lng: 35.62, zoom: 8 };
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

/** The star of the icon set (src/utils/icons.js), as a DOM node. */
function starIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'l-icon map-pop__star');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'm12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z');
  svg.append(path);
  return svg;
}

/** Popup for one company: built from text nodes, never from HTML strings. */
function popupFor(pin) {
  const box = node('div', 'map-pop');
  const name = node('a', 'map-pop__name', pin.name);
  name.href = pin.href;
  box.append(name);
  if (pin.meta) box.append(node('p', 'map-pop__meta', pin.meta));
  const facts = node('p', 'map-pop__facts');
  if (pin.rating != null) {
    const rating = node('span', 'map-pop__rating');
    rating.append(starIcon(), node('span', 'num', Number(pin.rating).toFixed(1)));
    facts.append(rating);
  }
  if (facts.childNodes.length) box.append(facts);
  return box;
}

function readPins() {
  try {
    return JSON.parse(document.getElementById('map-pins')?.textContent || '[]');
  } catch {
    return [];
  }
}

/** Loads the engine for this map frame (the Google one only when the server gave a key). */
async function engineFor(el) {
  if (el.dataset.googleKey) {
    try {
      const google = await import('./maps-google.js');
      return await google.engine(el.dataset.googleKey);
    } catch {
      /* the key is wrong or Google is unreachable: fall back to OpenStreetMap */
    }
  }
  return (await import('./maps-leaflet.js')).engine();
}

/** Asks the browser where the visitor is. */
function locate({ precise = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('unsupported'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      reject,
      { enableHighAccuracy: precise, timeout: 15000, maximumAge: 300000 },
    );
  });
}

// ── Home: the map of companies ──────────────────────────────────

async function explore(el) {
  const root = el.closest('[data-explore]');
  root.classList.add('has-map');
  const pins = readPins();
  const engine = await engineFor(el);
  const map = engine.create(el, { center: LEBANON, scrollZoom: false });
  const markers = new Map();
  for (const pin of pins) markers.set(String(pin.id), map.marker(pin, { title: pin.name, popup: popupFor(pin) }));
  const fitAll = () => (pins.length ? map.fit(pins) : map.view(LEBANON, LEBANON.zoom));
  fitAll();

  // The visitor on the map: from the "nearest" search (lat/lng in the address), or the button.
  const message = document.querySelector('[data-near-message]');
  const showMe = (at, { zoom = true } = {}) => {
    map.me(at);
    if (!zoom) return;
    // The visitor and the closest clinics in one view.
    const near = pins
      .map((p) => ({ ...p, d: (p.lat - at.lat) ** 2 + ((p.lng - at.lng) * Math.cos((at.lat * Math.PI) / 180)) ** 2 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 4);
    if (near.length) map.fit([at, ...near]);
    else map.view(at, 14);
  };
  const fromUrl = new URL(window.location.href).searchParams;
  if (fromUrl.get('sort') === 'near' && fromUrl.get('lat') && fromUrl.get('lng')) {
    showMe({ lat: Number(fromUrl.get('lat')), lng: Number(fromUrl.get('lng')) });
  }
  const meButton = root.querySelector('[data-locate-me]');
  if (meButton) {
    meButton.hidden = !navigator.geolocation;
    meButton.addEventListener('click', async () => {
      meButton.setAttribute('aria-busy', 'true');
      try {
        showMe(await locate());
      } catch {
        if (message) {
          message.textContent = t('geoDenied');
          message.hidden = false;
        }
      } finally {
        meButton.removeAttribute('aria-busy');
      }
    });
  }

  // List row ↔ pin: pointing at a company lights its pin.
  root.querySelectorAll('[data-pin-id]').forEach((row) => {
    const marker = markers.get(row.dataset.pinId);
    if (!marker) return;
    row.addEventListener('pointerenter', () => marker.hot(true));
    row.addEventListener('pointerleave', () => marker.hot(false));
    row.addEventListener('focus', () => marker.hot(true));
    row.addEventListener('blur', () => marker.hot(false));
  });

  // Phones: one view at a time, switched by the floating button.
  const toggle = root.querySelector('[data-map-toggle]');
  const label = root.querySelector('[data-map-toggle-label]');
  if (toggle) {
    toggle.hidden = false;
    toggle.addEventListener('click', () => {
      const showing = root.classList.toggle('is-map');
      label.textContent = showing ? t('showList') : t('showMap');
      toggle.classList.toggle('is-map-open', showing);
      if (showing) {
        map.resize();
        fitAll();
      }
      window.scrollTo({ top: root.offsetTop - 72, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
  }
  new ResizeObserver(() => map.resize()).observe(el);
}

// "Nearest" needs the visitor's position: ask, then reload the search with it (rounded to ~100 m).
function nearLinks() {
  const message = document.querySelector('[data-near-message]');
  const fail = (text) => {
    if (!message) return;
    message.textContent = text;
    message.hidden = false;
  };
  document.querySelectorAll('a[data-near]').forEach((link) => {
    link.addEventListener('click', async (event) => {
      event.preventDefault();
      if (!navigator.geolocation) return fail(t('geoUnsupported'));
      link.setAttribute('aria-busy', 'true');
      try {
        const at = await locate();
        const url = new URL(link.href, window.location.origin);
        url.searchParams.set('sort', 'near');
        url.searchParams.set('lat', at.lat.toFixed(3));
        url.searchParams.set('lng', at.lng.toFixed(3));
        url.searchParams.delete('page');
        window.location.assign(url);
      } catch {
        link.removeAttribute('aria-busy');
        fail(t('geoDenied'));
      }
    });
  });
}

// ── Profile: the company's place (drawn the first time it is on screen) ──

function place(el) {
  const draw = async () => {
    const at = { lat: Number(el.dataset.lat), lng: Number(el.dataset.lng) };
    const engine = await engineFor(el);
    const map = engine.create(el, { center: { ...at, zoom: 16 }, scrollZoom: false, staticOnPhones: true });
    map.marker(at, { interactive: false });
    new ResizeObserver(() => map.resize()).observe(el);
  };
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    draw();
  });
  seen.observe(el);
}

// ── Owner profile: the pin picker ───────────────────────────────

async function picker(el) {
  const form = el.closest('form');
  const latInput = form.querySelector('[data-lat-input]');
  const lngInput = form.querySelector('[data-lng-input]');
  const status = form.querySelector('[data-pin-status]');
  const locateButton = form.querySelector('[data-locate]');
  const clear = form.querySelector('[data-clear-pin]');
  const engine = await engineFor(el);
  const lat = parseFloat(latInput.value);
  const lng = parseFloat(lngInput.value);
  const has = Number.isFinite(lat) && Number.isFinite(lng);
  const map = engine.create(el, { center: has ? { lat, lng, zoom: 16 } : LEBANON });
  let marker = null;

  const show = () => {
    if (clear) clear.hidden = !marker;
    if (status) status.textContent = marker ? t('pinSet') : t('noPin');
  };
  const put = (at, { pan = false } = {}) => {
    if (!marker) marker = map.marker(at, { draggable: true, onDrag: (moved) => put(moved) });
    else marker.move(at);
    latInput.value = at.lat.toFixed(6);
    lngInput.value = at.lng.toFixed(6);
    if (pan) map.view(at, 16);
    show();
  };
  if (has) put({ lat, lng });
  else show();
  map.onClick((at) => put(at));

  if (locateButton) {
    locateButton.hidden = !navigator.geolocation;
    locateButton.addEventListener('click', async () => {
      if (status) status.textContent = t('locating');
      try {
        put(await locate({ precise: true }), { pan: true });
      } catch {
        if (status) status.textContent = t('geoDenied');
      }
    });
  }
  if (clear) {
    clear.addEventListener('click', () => {
      marker?.remove();
      marker = null;
      latInput.value = '';
      lngInput.value = '';
      show();
    });
  }
  new ResizeObserver(() => map.resize()).observe(el);
}

const kinds = { explore, place, picker };
document.querySelectorAll('[data-map]').forEach((el) => kinds[el.dataset.map]?.(el));
nearLinks();
