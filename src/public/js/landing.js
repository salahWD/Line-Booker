// Landing page motion. The page is complete without this file: every part renders its finished state
// in HTML/CSS, and this only adds the loops, the scroll-scrubbed moment and the phone action bar.
// Loops run only while on screen and the tab is visible; reduced motion keeps everything still.

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (value) => Math.min(1, Math.max(0, value));
const easeOut = (x) => 1 - (1 - x) ** 3;

/** Calls `tick` every `ms` while `el` is on screen, the tab is visible and motion is allowed. */
function loopWhileVisible(el, ms, tick) {
  let timer = null;
  let onScreen = false;
  const sync = () => {
    const run = onScreen && !document.hidden && !reduce.matches;
    if (run && !timer) timer = setInterval(tick, ms);
    if (!run && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
  new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    sync();
  }, { threshold: 0.3 }).observe(el);
  document.addEventListener('visibilitychange', sync);
  reduce.addEventListener('change', sync);
}

// 1. Hero: the booking steps play out — a time is picked, the pay step slides in, the visit is confirmed.
function bookingDemo() {
  const el = document.querySelector('[data-booking-demo]');
  if (!el) return;
  const stages = [[], ['is-picked'], ['is-picked', 'is-paying'], ['is-picked', 'is-paying', 'is-done']];
  let stage = 1; // the HTML starts with the time picked
  loopWhileVisible(el, 3200, () => {
    stage = (stage + 1) % stages.length;
    el.classList.remove('is-picked', 'is-paying', 'is-done');
    el.classList.add(...stages[stage]);
  });
}

// 2. The moment: while its section is pinned, scrolling walks one department's day through four stages —
//    the free times appear, three get held, two are confirmed (the third is released), then the reminder and attendance.
function dayMoment() {
  const section = document.querySelector('[data-moment]');
  if (!section || reduce.matches || window.innerHeight < 560) return;
  const pin = section.querySelector('.l-moment__pin');
  const chapters = [...section.querySelectorAll('[data-chapter]')];
  const agenda = section.querySelector('[data-agenda]');
  const rows = [...section.querySelectorAll('[data-row]')];
  const header = document.querySelector('.l-header');

  section.classList.add('is-live');
  let queued = false;

  const render = () => {
    queued = false;
    const top = header ? header.offsetHeight : 0;
    const travel = section.offsetHeight - pin.offsetHeight;
    const p = travel > 0 ? clamp((top - section.getBoundingClientRect().top) / travel) : 1;

    const stage = p < 0.25 ? 0 : p < 0.5 ? 1 : p < 0.75 ? 2 : 3;
    chapters.forEach((chapter, i) => chapter.classList.toggle('is-active', i === stage));
    if (agenda.dataset.stage !== String(stage)) agenda.dataset.stage = String(stage);
    // The free times arrive one by one as the agenda scrolls into view, all in place before the pin holds.
    const vh = window.innerHeight;
    const enter = (vh * 0.9 - agenda.getBoundingClientRect().top) / (vh * 0.35);
    rows.forEach((row, i) => {
      const k = easeOut(clamp(enter - i * 0.12));
      row.style.opacity = String(k);
      row.style.transform = `translateY(${(1 - k) * 10}px)`;
    });
  };
  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(render);
    }
  };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  render();
}

// 3. Feature fragment: the payment gets verified.
function paymentStatus() {
  const el = document.querySelector('[data-pay]');
  if (!el) return;
  loopWhileVisible(el, 3200, () => el.classList.toggle('is-confirmed'));
}

// 4. Phone action bar: shown once the hero's main button has scrolled away, hidden again over the closing form.
function actionBar() {
  const bar = document.querySelector('[data-actionbar]');
  const heroAction = document.querySelector('[data-hero-action]');
  const closing = document.getElementById('start');
  if (!bar || !heroAction) return;
  let heroGone = false;
  let closingShown = false;
  const sync = () => {
    const show = heroGone && !closingShown;
    bar.classList.toggle('is-shown', show);
    bar.inert = !show;
  };
  new IntersectionObserver(([entry]) => {
    heroGone = !entry.isIntersecting && entry.boundingClientRect.top < 0;
    sync();
  }).observe(heroAction);
  if (closing) {
    new IntersectionObserver(([entry]) => {
      closingShown = entry.isIntersecting;
      sync();
    }, { threshold: 0.2 }).observe(closing);
  }
}

// 5. The company-link field takes lowercase letters as the visitor types.
function slugField() {
  const input = document.querySelector('[data-slug-input]');
  if (!input) return;
  input.addEventListener('input', () => {
    const lower = input.value.toLowerCase();
    if (lower !== input.value) input.value = lower;
  });
}

bookingDemo();
dayMoment();
paymentStatus();
actionBar();
slugField();
