// Map engine: Google Maps JavaScript API (used when the server has GOOGLE_MAPS_API_KEY).
// Same interface as maps-leaflet.js: create(el, opts) → { view, fit, marker, me, onClick, resize }.
// The key is public by design (it is in every page that shows a map): restrict it in the Google
// Cloud console to this site's address (HTTP referrers) and to the "Maps JavaScript API".

let loading = null;

/** Loads the API once (no inline script: the callback is a property of window). */
function load(key) {
  if (window.google?.maps?.Map) return Promise.resolve(window.google.maps);
  loading ??= new Promise((resolve, reject) => {
    const callback = `dawriMaps${Date.now().toString(36)}`;
    window[callback] = () => {
      delete window[callback];
      resolve(window.google.maps);
    };
    // Google reports a refused key here (wrong key, or this site is not in its allowed referrers).
    window.gm_authFailure = () => reject(new Error('google maps key refused'));
    const script = document.createElement('script');
    const lang = document.documentElement.lang === 'en' ? 'en' : 'ar';
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=${callback}&loading=async&language=${lang}&region=LB&v=weekly`;
    script.async = true;
    // The key is limited to this site: Google must see the origin (never the page path).
    script.referrerPolicy = 'strict-origin';
    script.onerror = () => reject(new Error('google maps unreachable'));
    document.head.append(script);
    setTimeout(() => reject(new Error('google maps timeout')), 12000);
  });
  return loading;
}

// The night-navy world on Google's map too (styled map, no Map ID needed).
const NIGHT = [
  { elementType: 'geometry', stylers: [{ color: '#0b1631' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#a3b3d1' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#050b1a' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#18305f' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#1f3f7d' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#06101f' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#2a4478' }] },
];
// The pins as small SVG images (data: URLs, so no inline styles are needed).
const svgUrl = (svg) => `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
const PIN = (fill) => svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="30" height="38" viewBox="0 0 30 38"><path d="M15 37s13-12.4 13-22A13 13 0 0 0 2 15c0 9.6 13 22 13 22z" fill="${fill}" stroke="#fff" stroke-width="2"/><circle cx="15" cy="15" r="5" fill="#fff"/></svg>`);
const ME = svgUrl('<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><circle cx="11" cy="11" r="10" fill="#3b82ff" fill-opacity="0.25"/><circle cx="11" cy="11" r="6" fill="#1d63ec" stroke="#fff" stroke-width="2.5"/></svg>');

export async function engine(key) {
  const maps = await load(key);
  const icon = (hot) => ({ url: PIN(hot ? '#14b8a6' : '#1d63ec'), scaledSize: new maps.Size(30, 38), anchor: new maps.Point(15, 37) });
  return {
    create(el, { center, scrollZoom = true, staticOnPhones = false }) {
      const phone = window.matchMedia('(pointer: coarse)').matches;
      const map = new maps.Map(el, {
        center: { lat: center.lat, lng: center.lng },
        zoom: center.zoom ?? 15,
        clickableIcons: false,
        styles: NIGHT,
        backgroundColor: '#0b1631',
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        gestureHandling: staticOnPhones && phone ? 'none' : scrollZoom ? 'greedy' : 'cooperative',
      });
      const info = new maps.InfoWindow();
      let meMarker = null;
      return {
        view: (at, zoom) => {
          map.setCenter({ lat: at.lat, lng: at.lng });
          map.setZoom(zoom);
        },
        fit: (points) => {
          const bounds = new maps.LatLngBounds();
          points.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
          map.fitBounds(bounds, 48);
          maps.event.addListenerOnce(map, 'idle', () => map.getZoom() > 15 && map.setZoom(15));
        },
        resize: () => {},
        onClick: (fn) => map.addListener('click', (event) => fn({ lat: event.latLng.lat(), lng: event.latLng.lng() })),
        me(at) {
          if (meMarker) meMarker.setPosition(at);
          else meMarker = new maps.Marker({ map, position: at, icon: { url: ME, scaledSize: new maps.Size(22, 22), anchor: new maps.Point(11, 11) }, clickable: false, zIndex: 2000 });
        },
        marker(at, { title, popup, interactive = true, draggable = false, onDrag } = {}) {
          const m = new maps.Marker({ map, position: { lat: at.lat, lng: at.lng }, title, icon: icon(false), clickable: interactive, draggable });
          if (popup) m.addListener('click', () => {
            info.setContent(popup);
            info.open({ map, anchor: m });
          });
          if (onDrag) m.addListener('dragend', () => onDrag({ lat: m.getPosition().lat(), lng: m.getPosition().lng() }));
          return {
            hot(on) {
              m.setIcon(icon(on));
              m.setZIndex(on ? 1000 : undefined);
            },
            move: (to) => m.setPosition(to),
            remove: () => m.setMap(null),
          };
        },
      };
    },
  };
}
