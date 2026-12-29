// Small reusable components.
import { t, dataJson } from '../lib/i18n.js';
import { countdownText } from '../lib/format.js';
import { enablePush, pushSupported, registerServiceWorker } from '../lib/push.js';

/**
 * Countdown. Either data-seconds="60" (counts down from N) or data-until="ISO date".
 * Exposes `remaining` (seconds) and `clock` (mm:ss). Reloads the page when it reaches 0
 * if data-until is used (e.g. an appointment hold expiring). A "hold-extended" window event (detail:
 * ISO date) moves the end, e.g. when a Whish payment starts and the hold is stretched.
 */
export const countdown = () => ({
  remaining: 0,
  clock: '',
  init() {
    const { seconds, until } = this.$el.dataset;
    let end = until ? new Date(until).getTime() : Date.now() + Number(seconds || 0) * 1000;
    this.onExtend = (event) => {
      const later = new Date(event.detail).getTime();
      if (until && later > end) end = later;
    };
    window.addEventListener('hold-extended', this.onExtend);
    const tick = () => {
      const ms = end - Date.now();
      this.remaining = Math.max(0, Math.ceil(ms / 1000));
      this.clock = ms > 0 ? countdownText(ms) : t('expired');
      if (ms <= 0) {
        clearInterval(this.timer);
        if (until) setTimeout(() => location.reload(), 1500);
      }
    };
    tick();
    this.timer = setInterval(tick, 1000);
  },
  destroy() {
    clearInterval(this.timer);
    window.removeEventListener('hold-extended', this.onExtend);
  },
});

/** Copy-to-clipboard button (data-text). */
export const copyText = () => ({
  label: '',
  init() {
    this.label = this.$el.querySelector('button')?.textContent.trim() ?? '';
    this.original = this.label;
  },
  async copy() {
    try {
      await navigator.clipboard.writeText(this.$el.dataset.text);
      this.label = t('copied');
      setTimeout(() => (this.label = this.original), 2000);
    } catch {
      /* clipboard not available */
    }
  },
});

/** Weekly opening hours editor (rows posted as parallel arrays). */
export const hoursEditor = () => ({
  rows: [],
  init() {
    this.rows = dataJson(this.$el, 'rows', []);
  },
  add() {
    const last = this.rows[this.rows.length - 1];
    this.rows.push({ weekday: last ? (last.weekday % 7) + 1 : 1, openTime: last?.openTime ?? '09:00', closeTime: last?.closeTime ?? '17:00' });
  },
  remove(index) {
    this.rows.splice(index, 1);
  },
});

/** Development inbox: refresh every 4 s so new OTP codes appear without reloading by hand. */
export const devInbox = () => ({
  init() {
    this.timer = setInterval(() => location.reload(), 4000);
  },
  destroy() {
    clearInterval(this.timer);
  },
});

/**
 * Company profile tabs. The server renders the chosen tab (?tab=…) and the links work without
 * script; this switches tabs in place and keeps the address in step.
 */
export const profileTabs = () => ({
  tab: 'services',
  init() {
    this.tab = this.$el.dataset.initial || 'services';
  },
  select(name) {
    this.tab = name;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', name);
    url.hash = '';
    window.history.replaceState(null, '', url);
  },
  /** From the header's "book" button: show the services. */
  openTab(name) {
    this.select(name);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('tabs')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  },
  hides(name) {
    return this.tab !== name;
  },
  currentFor(name) {
    return this.tab === name ? 'page' : false;
  },
});

/**
 * Service and offer forms: the price typed in #data-source (what the patient pays), the platform's
 * commission, and what the clinic keeps.
 */
export const servicePrice = () => ({
  price: 0,
  fee: 0,
  init() {
    this.fee = Number(this.$el.dataset.fee) || 0;
    const input = document.getElementById(this.$el.dataset.source);
    const read = () => {
      this.price = Math.max(0, Number(input?.value) || 0);
    };
    read();
    input?.addEventListener('input', read);
  },
  servicePart() {
    return `$${this.price.toFixed(2)}`;
  },
  total() {
    return `$${this.price.toFixed(2)}`;
  },
  share() {
    const share = this.price - this.fee;
    return `${share < 0 ? '−' : ''}$${Math.abs(share).toFixed(2)}`;
  },
});

/**
 * The doctor's procedure form: picking a procedure from the company's list fills in its name,
 * price, department and details (all still editable). The price lines follow (servicePrice).
 */
export const offerForm = () => ({
  init() {
    const select = this.$el.querySelector('[data-procedure-select]');
    select?.addEventListener('change', () => {
      const option = select.selectedOptions[0];
      if (!option?.value) return;
      const fill = (name, value) => {
        const field = this.$el.querySelector(`[name="${name}"]`);
        if (!field || value == null || value === '') return;
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      };
      fill('name', option.dataset.name);
      fill('price', option.dataset.price);
      fill('departmentId', option.dataset.department);
      fill('durationMinutes', option.dataset.duration);
      fill('details', option.dataset.details);
    });
  },
});

/**
 * "Remind me on this phone": turns on push notifications, so the reminder before an appointment
 * (and the booking's confirmation) arrives as a notification. Without it they come by SMS.
 */
export const pushOptIn = () => ({
  supported: false,
  enabled: false,
  busy: false,
  message: '',
  isIos: false,
  init() {
    const el = this.$el;
    this.push = { config: dataJson(el, 'pushConfig'), vapidKey: el.dataset.vapidKey, sdkVersion: el.dataset.firebaseSdk };
    this.supported = pushSupported();
    this.enabled = this.supported && Notification.permission === 'granted';
    if (this.enabled) registerServiceWorker();
    this.isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.navigator.standalone;
  },
  async enable() {
    this.busy = true;
    try {
      const result = await enablePush(this.push);
      this.enabled = result === 'enabled';
      this.message = t(result === 'enabled' ? 'pushEnabled' : result === 'denied' ? 'pushDenied' : 'pushUnsupported');
    } catch (err) {
      this.message = err.message || t('pushUnsupported');
    } finally {
      this.busy = false;
    }
  },
});
