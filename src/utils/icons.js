// Line icons for every screen: one 24px grid, one 1.75 stroke, round caps (drawn for Dawri, no
// icon font). Views call icon(name, cls). Icons are decorative (aria-hidden): the text beside
// each one carries the meaning. Directions are for RTL: "arrow" points forward (left), "back" right.
const PATHS = {
  search: '<circle cx="11" cy="11" r="7.5"/><path d="m20.5 20.5-4.2-4.2"/>',
  stethoscope: '<path d="M5 3.5H4a1 1 0 0 0-1 1V9a5 5 0 0 0 10 0V4.5a1 1 0 0 0-1-1h-1"/><path d="M8 14v1.5a5.5 5.5 0 0 0 11 0V13"/><circle cx="19" cy="11" r="2"/>',
  menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  crosshair: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.3 2.3 4.7-5"/>',
  arrow: '<path d="M19 12H5"/><path d="m11 18-6-6 6-6"/>',
  back: '<path d="M5 12h14"/><path d="m13 18 6-6-6-6"/>',
  'chevron-fwd': '<path d="m15 18-6-6 6-6"/>',
  'chevron-back': '<path d="m9 18 6-6-6-6"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M16 2.5v4M8 2.5v4M3 10h18"/>',
  ticket: '<path d="M2.5 9a3 3 0 0 1 0 6v2.5A1.5 1.5 0 0 0 4 19h16a1.5 1.5 0 0 0 1.5-1.5V15a3 3 0 0 1 0-6V6.5A1.5 1.5 0 0 0 20 5H4a1.5 1.5 0 0 0-1.5 1.5Z"/><path d="M14 5v2M14 11v2M14 17v2"/>',
  building: '<path d="M4 21V5.5A1.5 1.5 0 0 1 5.5 4h8A1.5 1.5 0 0 1 15 5.5V21"/><path d="M15 10h3.5A1.5 1.5 0 0 1 20 11.5V21M2.5 21h19M8 8h3M8 12h3M8 16h3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  hourglass: '<path d="M6 3h12M6 21h12"/><path d="M7.5 3c0 5.5 9 5.5 9 9s-9 3.5-9 9M16.5 3c0 5.5-9 5.5-9 9s9 3.5 9 9"/>',
  wallet: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M16.5 14.5h1.5"/>',
  banknote: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  phone: '<path d="M5 3.5h3l1.5 4.5-2 1.3a11 11 0 0 0 5.2 5.2l1.3-2 4.5 1.5v3a2 2 0 0 1-2 2A16.5 16.5 0 0 1 3 5.5a2 2 0 0 1 2-2Z"/>',
  smartphone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/>',
  alert: '<path d="M10.3 4.3 2.6 17.5a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0Z"/><path d="M12 9.5v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5v-3a4 4 0 0 1 8 0v3"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  mail: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="m3 6.5 9 6.5 9-6.5"/>',
  paperclip: '<path d="m20.5 11.5-8.6 8.6a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/>',
  inbox: '<path d="M3 13.5 5.5 5h13l2.5 8.5V19a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19Z"/><path d="M3 13.5h5l1.5 2.5h5l1.5-2.5h5"/>',
  flask: '<path d="M9.5 3h5M10 3v6l-5.2 9.2A1.8 1.8 0 0 0 6.4 21h11.2a1.8 1.8 0 0 0 1.6-2.8L14 9V3"/><path d="M7.5 14.5h9"/>',
  file: '<path d="M14 2.5H6.5A1.5 1.5 0 0 0 5 4v16a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 20V7.5Z"/><path d="M14 2.5v5h5M8.5 13h7M8.5 17h5"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  chart: '<path d="M3.5 3.5v15a2 2 0 0 0 2 2h15"/><path d="M8 16v-4M12.5 16V8M17 16v-6"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5Z"/><path d="m3 13 9 5 9-5"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  logout: '<path d="M9.5 20.5h-4A1.5 1.5 0 0 1 4 19V5a1.5 1.5 0 0 1 1.5-1.5h4"/><path d="M15.5 16.5 20 12l-4.5-4.5M20 12H9.5"/>',
  message: '<path d="M20.5 14.5a2 2 0 0 1-2 2H8l-4.5 4v-15a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2Z"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V5A1.5 1.5 0 0 0 14 3.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h3.5"/>',
  download: '<path d="M12 3.5v12M7 11l5 5 5-5M4.5 20.5h15"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5v-2h5v2M6.5 6.5l1 13A1.5 1.5 0 0 0 9 21h6a1.5 1.5 0 0 0 1.5-1.5l1-13"/>',
  list: '<path d="M8.5 6h12M8.5 12h12M8.5 18h12M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6Z"/><path d="m9 12 2 2 4-4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.2 6.8h.01"/>',
  facebook: '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="M15.5 8h-1.6a2.2 2.2 0 0 0-2.2 2.2v10.3M9.5 13h5.5"/>',
  whatsapp: '<path d="M3.8 20.2 5 16.4a8.5 8.5 0 1 1 3 2.9Z"/><path d="M9.2 8.6c-.4 2.8 2.4 6 5.4 5.9l.9-1.5-1.9-.9-.9.8a4 4 0 0 1-1.9-1.9l.8-.9-.9-1.9Z"/>',
  map: '<path d="M9 4.5 3.5 6.5v13l5.5-2 6 2 5.5-2v-13l-5.5 2Z"/><path d="M9 4.5v13M15 6.5v13"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 15.5-4.5-4.5-9.5 8.5"/>',
  locate: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  navigation: '<path d="M20.5 3.5 3.5 10.6l7.2 2.7 2.7 7.2Z"/>',
  tag: '<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.4 8.4a1.4 1.4 0 0 1 0 2l-6.6 6.6a1.4 1.4 0 0 1-2 0Z"/><circle cx="8" cy="8" r="1.5"/>',
  upload: '<path d="M12 15.5v-12M7 8.5l5-5 5 5M4.5 20.5h15"/>',
  trending: '<path d="M21 7.5 13.5 15l-4-4L3 17.5"/><path d="M15 7.5h6v6"/>',
  heart: '<path d="M12 20s-7.5-4.6-9-9.6C2 7 4.3 4.5 7.2 4.5c2 0 3.5 1.1 4.8 2.9 1.3-1.8 2.8-2.9 4.8-2.9 2.9 0 5.2 2.5 4.2 5.9-1.5 5-9 9.6-9 9.6Z"/>',
  car: '<path d="M5 16.5V12l1.8-4.6A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4L19 12v4.5"/><path d="M3.5 12h17v4.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1Z"/><path d="M6 17.5V19M18 17.5V19M7 14.5h1.5M15.5 14.5H17"/>',
  flame: '<path d="M12 21.5c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.4-5.4 3.6-7.8.4 1.6 1.3 2.7 2.4 3.3-.2-3 1-5.7 3.3-7.3-.3 3.1 1.2 4.8 2.6 6.6 1 1.3 1.6 2.9 1.6 4.9 0 3.9-2.8 6.5-7 6.5Z"/><path d="M12 21.5c-1.7 0-2.8-1.1-2.8-2.7 0-1.8 1.6-2.6 2.3-4.3.8 1 2 1.6 2.6 2.6.4.6.6 1.1.6 1.7 0 1.6-1.1 2.7-2.7 2.7Z"/>',
  home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v10.5a1 1 0 0 0 1 1h3.5v-6h4v6h3.5a1 1 0 0 0 1-1V9"/>',
  hospital: '<path d="M3.5 21V7.5A1.5 1.5 0 0 1 5 6h4V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6h4a1.5 1.5 0 0 1 1.5 1.5V21"/><path d="M2 21h20M12 7.5v5M9.5 10h5M7 15h2M15 15h2M7 18h2M15 18h2M10.5 21v-3.5h3V21"/>',
  clinic: '<path d="M3 11 12 3.5l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M12 10.5v6M9 13.5h6"/>',
  sort: '<path d="M7.5 4v16M4 7.5 7.5 4 11 7.5M16.5 20V4M13 16.5l3.5 3.5 3.5-3.5"/>',
  'calendar-days': '<rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M16 2.5v4M8 2.5v4M3 10h18"/><path d="M7.5 13.5h.01M12 13.5h.01M16.5 13.5h.01M7.5 17h.01M12 17h.01M16.5 17h.01" stroke-width="2.6"/>',
  'grid-4': '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  tooth: '<path d="M7.5 3.5c-2.6 0-4 2-4 4.6 0 2.2 1 3.6 1.6 5.4.6 2 .9 6.9 2.7 6.9 1.5 0 1.6-2.6 2.2-4.5.4-1.3 1-1.9 2-1.9s1.6.6 2 1.9c.6 1.9.7 4.5 2.2 4.5 1.8 0 2.1-4.9 2.7-6.9.6-1.8 1.6-3.2 1.6-5.4 0-2.6-1.4-4.6-4-4.6-1.9 0-2.9 1-4.5 1s-2.6-1-4.5-1Z"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  activity: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  sparkle: '<path d="M11 4.5 12.7 10.3 18.5 12l-5.8 1.7L11 19.5l-1.7-5.8L3.5 12l5.8-1.7Z"/><path d="M19 3v4M17 5h4"/>',
  scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="12" r="3.5"/>',
  leaf: '<path d="M5 19c0-8 5.5-13.5 15-14-.5 9.5-6 15-14 15"/><path d="M5 19l7-7"/>',
};

export const iconNames = Object.keys(PATHS);

/** The icon of each company category (search chips, result cards). */
const CATEGORY_ICONS = {
  hospital: 'hospital', medical_center: 'stethoscope', clinic: 'clinic', dental: 'tooth', lab: 'flask', radiology: 'scan',
  physiotherapy: 'activity', eye: 'eye', dermatology: 'sparkle', mental_health: 'heart', nutrition: 'leaf', beauty: 'sparkle', other: 'grid-4',
};
export const categoryIcon = (key) => CATEGORY_ICONS[key] ?? 'grid-4';

/** <svg> markup for one icon. Unknown names render nothing (so a typo never breaks a page). */
const DIRECTIONAL = new Set(['arrow', 'back', 'chevron-fwd', 'chevron-back']);

export function icon(name, cls = '') {
  const paths = PATHS[name];
  if (!paths) return '';
  // Arrows and chevrons are drawn for right-to-left; .is-directional flips them in English (input.css).
  const directional = DIRECTIONAL.has(name) ? ' is-directional' : '';
  return `<svg class="l-icon${directional}${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
}

/** Five stars, the first `rating` filled. The caller gives the group its accessible label. */
export function stars(rating, cls = '') {
  const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return `<span class="stars${cls ? ` ${cls}` : ''}" aria-hidden="true">${[1, 2, 3, 4, 5]
    .map((i) => icon('star', i <= n ? 'is-on' : ''))
    .join('')}</span>`;
}
