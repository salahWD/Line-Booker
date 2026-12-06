// Maps (Leaflet + OpenStreetMap tiles, darkened in CSS). Three kinds, chosen by data-map:
//   explore  the home page: a pin per company found, linked to the list; the phone map toggle;
//            "nearest" asks the browser for the visitor's location
//   place    one company's pin on its profile (drawn when the info tab first shows)
//   picker   the owner's profile form: tap or drag the pin, or use the device's location
// Pages are complete without this file; it only adds the map.
import * as L from '/vendor/leaflet/leaflet-src.esm.js';
import { t } from './lib/i18n.js';

const LEBANON = { center: [33.89, 35.62], zoom: 8 };
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function baseMap(el, options = {}) {
  const map = L.map(el, { zoomControl: true, attributionControl: true, ...options });
  // The site sends no Referer (helmet), but OpenStreetMap blocks tile requests without one: the
  // tiles alone send the site's origin (never the page path, which may hold a ticket token).
  L.tileLayer(el.dataset.tiles, { attribution: el.dataset.attribution, maxZoom: 19, referrerPolicy: 'strict-origin' }).addTo(map);
  map.attributionControl.setPrefix(false);
  return map;
}

// The pin: a brass drop drawn in CSS (no inline styles, no image).
const pinIcon = (extra = '') =>
  L.divIcon({
    className: `map-pin${extra ? ` ${extra}` : ''}`,
    html: '<span class="map-pin__body"><span class="map-pin__dot"></span></span>',
    iconSize: [30, 38],
    iconAnchor: [15, 37],
    popupAnchor: [0, -34],
  });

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
  if (pin.waiting) {
    const waiting = node('span', 'map-pop__live');
    waiting.append(node('span', 'num', String(pin.waiting)), document.createTextNode(` ${t('waitingUnit')}`));
    facts.append(waiting);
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

// ── Home: the map of companies ──────────────────────────────────

function explore(el) {
  const root = el.closest('[data-explore]');
  root.classList.add('has-map');
  const pins = readPins();
  const map = baseMap(el, { scrollWheelZoom: false });
  const markers = new Map();

  for (const pin of pins) {
    const marker = L.marker([pin.lat, pin.lng], { icon: pinIcon(), title: pin.name, riseOnHover: true })
      .bindPopup(popupFor(pin), { closeButton: false, autoPanPadding: [24, 24] })
      .addTo(map);
    markers.set(String(pin.id), marker);
  }
  if (pins.length) {
    map.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng])), { padding: [36, 36], maxZoom: 15 });
  } else {
    map.setView(LEBANON.center, LEBANON.zoom);
  }

  // List row ↔ pin: pointing at a company lights its pin.
  const light = (id, on) => {
    const marker = markers.get(id);
    if (!marker) return;
    marker.setIcon(pinIcon(on ? 'is-hot' : ''));
    marker.setZIndexOffset(on ? 1000 : 0);
  };
  root.querySelectorAll('[data-pin-id]').forEach((row) => {
    const id = row.dataset.pinId;
    row.addEventListener('pointerenter', () => light(id, true));
    row.addEventListener('pointerleave', () => light(id, false));
    row.addEventListener('focus', () => light(id, true));
    row.addEventListener('blur', () => light(id, false));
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
        map.invalidateSize();
        if (pins.length) map.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng])), { padding: [36, 36], maxZoom: 15 });
      }
      window.scrollTo({ top: root.offsetTop - 72, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
  }
  new ResizeObserver(() => map.invalidateSize()).observe(el);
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
    link.addEventListener('click', (event) => {
      event.preventDefault();
      if (!navigator.geolocation) return fail(t('geoUnsupported'));
      link.setAttribute('aria-busy', 'true');
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const url = new URL(link.href, window.location.origin);
          url.searchParams.set('sort', 'near');
          url.searchParams.set('lat', position.coords.latitude.toFixed(3));
          url.searchParams.set('lng', position.coords.longitude.toFixed(3));
          url.searchParams.delete('page');
          window.location.assign(url);
        },
        () => {
          link.removeAttribute('aria-busy');
          fail(t('geoDenied'));
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
      );
    });
  });
}

// ── Profile: the company's place (drawn the first time it is on screen) ──

function place(el) {
  const draw = () => {
    const at = [Number(el.dataset.lat), Number(el.dataset.lng)];
    const map = baseMap(el, { scrollWheelZoom: false, dragging: !L.Browser.mobile, tap: false });
    map.setView(at, 16);
    L.marker(at, { icon: pinIcon(), keyboard: false, interactive: false }).addTo(map);
    new ResizeObserver(() => map.invalidateSize()).observe(el);
  };
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    draw();
  });
  seen.observe(el);
}

// ── Owner profile: the pin picker ───────────────────────────────

function picker(el) {
  const form = el.closest('form');
  const latInput = form.querySelector('[data-lat-input]');
  const lngInput = form.querySelector('[data-lng-input]');
  const status = form.querySelector('[data-pin-status]');
  const locate = form.querySelector('[data-locate]');
  const clear = form.querySelector('[data-clear-pin]');
  const map = baseMap(el);
  let marker = null;

  const show = () => {
    const has = Boolean(marker);
    if (clear) clear.hidden = !has;
    if (status) status.textContent = has ? t('pinSet') : t('noPin');
  };
  const put = (latlng, { pan = false } = {}) => {
    const at = L.latLng(latlng);
    if (!marker) {
      marker = L.marker(at, { icon: pinIcon(), draggable: true, autoPan: true }).addTo(map);
      marker.on('dragend', () => put(marker.getLatLng()));
    } else {
      marker.setLatLng(at);
    }
    latInput.value = at.lat.toFixed(6);
    lngInput.value = at.lng.toFixed(6);
    if (pan) map.setView(at, Math.max(map.getZoom(), 16));
    show();
  };

  const lat = parseFloat(latInput.value);
  const lng = parseFloat(lngInput.value);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    map.setView([lat, lng], 16);
    put([lat, lng]);
  } else {
    map.setView(LEBANON.center, LEBANON.zoom);
    show();
  }
  map.on('click', (event) => put(event.latlng));

  if (locate) {
    locate.hidden = !navigator.geolocation;
    locate.addEventListener('click', () => {
      if (status) status.textContent = t('locating');
      navigator.geolocation.getCurrentPosition(
        (position) => put([position.coords.latitude, position.coords.longitude], { pan: true }),
        () => {
          if (status) status.textContent = t('geoDenied');
        },
        { enableHighAccuracy: true, timeout: 15000 },
      );
    });
  }
  if (clear) {
    clear.addEventListener('click', () => {
      if (marker) map.removeLayer(marker);
      marker = null;
      latInput.value = '';
      lngInput.value = '';
      show();
    });
  }
  new ResizeObserver(() => map.invalidateSize()).observe(el);
}

const kinds = { explore, place, picker };
document.querySelectorAll('[data-map]').forEach((el) => kinds[el.dataset.map]?.(el));
nearLinks();
