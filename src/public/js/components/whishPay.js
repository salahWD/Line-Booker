// Step 3, paying online: Whish's payment page is shown INSIDE the pay page (a frame), like a
// card form, and the page asks the server for the answer until Whish's status API gives it.
//   data-start   POST: starts a payment → { url, pid, holdExpiresAt } (or { paid, next })
//   data-status  GET ?pid=: { status: pending | success | failed | none }
//   data-return  where to go once paid (?pid= is added): it checks again and says what happened
//   data-open-url / data-open-pid   a try still open (the page was reloaded): show it again
//   data-method  the tab shown first: whish | cash
// Without JavaScript the form posts normally and the browser goes to Whish's page instead.
import { api, post } from '../lib/api.js';
import { t } from '../lib/i18n.js';

const POLL_MS = 4000;
const GIVE_UP_MS = 15 * 60_000; // a Whish link lives ~5 minutes; the job sweep settles the rest

export default () => ({
  method: 'whish',
  phase: 'idle', // idle | starting | open | failed | done
  frameUrl: '',
  pid: '',
  error: '',

  init() {
    // Read once here: inside event handlers $el is the element that fired (the form, a button).
    this.urls = { ...this.$el.dataset };
    const { method, openUrl, openPid } = this.urls;
    if (method) this.method = method;
    if (openUrl && openPid) this.open(openUrl, openPid);
  },

  destroy() {
    clearInterval(this.timer);
  },

  choose(method) {
    this.method = method;
  },

  async start() {
    if (this.phase === 'starting') return;
    this.error = '';
    this.phase = 'starting';
    try {
      const result = await post(this.urls.start);
      if (result.paid) {
        location.href = result.next;
        return;
      }
      if (result.holdExpiresAt) window.dispatchEvent(new CustomEvent('hold-extended', { detail: result.holdExpiresAt }));
      this.open(result.url, result.pid);
    } catch (err) {
      this.error = err.message;
      this.phase = 'idle';
    }
  },

  open(url, pid) {
    const safe = new URL(url, location.href);
    if (safe.protocol !== 'https:' && safe.origin !== location.origin) {
      this.error = t('networkError');
      this.phase = 'idle';
      return;
    }
    this.frameUrl = safe.href;
    this.showFrame(safe.href);
    this.pid = String(pid);
    this.phase = 'open';
    this.startedAt = Date.now();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.check(), POLL_MS);
  },

  async check() {
    if (this.checking) return;
    if (Date.now() - this.startedAt > GIVE_UP_MS) {
      clearInterval(this.timer);
      return;
    }
    this.checking = true;
    try {
      const { status } = await api(`${this.urls.status}?pid=${encodeURIComponent(this.pid)}`);
      if (status === 'success') {
        clearInterval(this.timer);
        this.phase = 'done';
        location.href = `${this.urls.return}?pid=${encodeURIComponent(this.pid)}`;
      } else if (status === 'failed') {
        clearInterval(this.timer);
        this.phase = 'failed';
        this.frameUrl = '';
        this.showFrame(null);
      }
    } catch {
      // A network hiccup: ask again on the next round.
    } finally {
      this.checking = false;
    }
  },

  /** Whish's page in the panel (made here: Alpine's CSP build may not bind an iframe's attributes). */
  showFrame(url) {
    const box = this.$refs.frameBox;
    box.replaceChildren();
    if (!url) return;
    const frame = document.createElement('iframe');
    frame.className = 'pay-frame';
    frame.title = box.dataset.title ?? '';
    frame.allow = 'payment';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.src = url;
    box.append(frame);
  },

  retry() {
    this.phase = 'idle';
    this.frameUrl = '';
    this.showFrame(null);
    this.start();
  },
});
