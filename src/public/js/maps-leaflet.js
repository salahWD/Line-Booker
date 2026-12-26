// Map engine: Leaflet + OpenStreetMap tiles (used when the server has no Google Maps key).
// The interface is the one maps.js uses: create(el, opts) → { view, fit, marker, me, onClick, resize }.
import * as L from '/vendor/leaflet/leaflet-src.esm.js';

// The pin: a blue drop drawn in CSS (no inline styles, no image).
const pinIcon = (extra = '') =>
  L.divIcon({
    className: `map-pin${extra ? ` ${extra}` : ''}`,
    html: '<span class="map-pin__body"><span class="map-pin__dot"></span></span>',
    iconSize: [30, 38],
    iconAnchor: [15, 37],
    popupAnchor: [0, -34],
  });
// The visitor: a pulsing dot (CSS).
const meIcon = () => L.divIcon({ className: 'map-me', html: '<span class="map-me__dot"></span>', iconSize: [22, 22], iconAnchor: [11, 11] });

export function engine() {
  return {
    create(el, { center, scrollZoom = true, staticOnPhones = false }) {
      const map = L.map(el, {
        zoomControl: true,
        attributionControl: true,
        scrollWheelZoom: scrollZoom,
        dragging: !(staticOnPhones && L.Browser.mobile),
        tap: false,
      });
      // The site sends no Referer to other sites (helmet), but OpenStreetMap blocks tile requests
      // without one: the tiles alone send the site's origin (never the page path).
      L.tileLayer(el.dataset.tiles, { attribution: el.dataset.attribution, maxZoom: 19, referrerPolicy: 'strict-origin' }).addTo(map);
      map.attributionControl.setPrefix(false);
      map.setView([center.lat, center.lng], center.zoom ?? 15);
      let meMarker = null;
      return {
        view: (at, zoom) => map.setView([at.lat, at.lng], zoom),
        fit: (points) => map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [36, 36], maxZoom: 15 }),
        resize: () => map.invalidateSize(),
        onClick: (fn) => map.on('click', (event) => fn({ lat: event.latlng.lat, lng: event.latlng.lng })),
        me(at) {
          if (meMarker) meMarker.setLatLng([at.lat, at.lng]);
          else meMarker = L.marker([at.lat, at.lng], { icon: meIcon(), keyboard: false, interactive: false, zIndexOffset: 2000 }).addTo(map);
        },
        marker(at, { title, popup, interactive = true, draggable = false, onDrag } = {}) {
          const m = L.marker([at.lat, at.lng], { icon: pinIcon(), title, riseOnHover: true, keyboard: interactive, interactive, draggable, autoPan: draggable }).addTo(map);
          if (popup) m.bindPopup(popup, { closeButton: false, autoPanPadding: [24, 24] });
          if (onDrag) m.on('dragend', () => onDrag({ lat: m.getLatLng().lat, lng: m.getLatLng().lng }));
          return {
            hot(on) {
              m.setIcon(pinIcon(on ? 'is-hot' : ''));
              m.setZIndexOffset(on ? 1000 : 0);
            },
            move: (to) => m.setLatLng([to.lat, to.lng]),
            remove: () => map.removeLayer(m),
          };
        },
      };
    },
  };
}
