// Landing page motion. The page is complete without this file: every part renders its finished state
// in HTML/CSS, and this only adds the loops, the scroll-scrubbed moment and the phone action bar.
// Loops run only while on screen and the tab is visible; reduced motion keeps everything still.

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? ''));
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

/** Replaces a node's text and replays its small roll-in. */
function swapText(node, text) {
  node.textContent = text;
  node.classList.remove('is-swapping');
  void node.offsetWidth; // restart the CSS animation
  node.classList.add('is-swapping');
}

// 1. Hero: the ticket counts down (3 ahead → 2 → 1 → your turn), then starts again.
function ticketDemo() {
  const el = document.querySelector('[data-ticket-demo]');
  if (!el) return;
  const aheadEl = el.querySelector('[data-demo-ahead]');
  const waitEl = el.querySelector('[data-demo-wait]');
  const queue = el.querySelector('[data-demo-queue]');
  const waits = { 3: [12, 15], 2: [8, 10], 1: [4, 5] };
  let ahead = 3;

  loopWhileVisible(el, 3200, () => {
    if (el.classList.contains('is-turn')) {
      el.classList.remove('is-turn');
      ahead = 3;
    } else if (ahead === 1) {
      queue.dataset.left = '0';
      el.classList.add('is-turn');
      return;
    } else {
      ahead -= 1;
    }
    queue.dataset.left = String(ahead);
    swapText(aheadEl, fill(el.dataset.aheadTemplate, { count: ahead }));
    const [from, to] = waits[ahead];
    swapText(waitEl, fill(el.dataset.waitTemplate, { from, to }));
  });
}

// 2. The moment: while its section is pinned, scrolling walks the three chapters —
//    booked times stand, walk-ins fill the gaps in call order, then booking closes over the line's time.
function bookedFirstMoment() {
  const section = document.querySelector('[data-moment]');
  if (!section || reduce.matches || window.innerHeight < 560) return;
  const pin = section.querySelector('.l-moment__pin');
  const chapters = [...section.querySelectorAll('[data-chapter]')];
  const walks = [...section.querySelectorAll('[data-agenda-walk]')];
  const booked = [...section.querySelectorAll('[data-agenda-booked]')];
  const closed = section.querySelector('[data-agenda-closed]');
  const closedLabel = closed.firstElementChild;
  const slot = section.querySelector('[data-agenda-slot]');
  const header = document.querySelector('.l-header');

  section.classList.add('is-live');
  let queued = false;

  const render = () => {
    queued = false;
    const top = header ? header.offsetHeight : 0;
    const travel = section.offsetHeight - pin.offsetHeight;
    const p = travel > 0 ? clamp((top - section.getBoundingClientRect().top) / travel) : 1;

    const active = p < 0.3 ? 0 : p < 0.66 ? 1 : 2;
    chapters.forEach((chapter, i) => chapter.classList.toggle('is-active', i === active));

    // Chapter 1: the booked blocks lift slightly while they are the subject.
    booked.forEach((block) => {
      block.style.transform = active === 0 ? 'scale(1.015)' : 'scale(1)';
    });
    // Chapter 2: walk-ins arrive one by one, in call order.
    walks.forEach((walk, i) => {
      const k = easeOut(clamp((p - 0.3 - i * 0.03) / 0.08));
      walk.style.opacity = String(k);
      walk.style.transform = `translateX(${(1 - k) * -28}px)`;
    });
    // Chapter 3: booking closes over the line's projected time, then the first free slot lights up.
    const c = easeOut(clamp((p - 0.68) / 0.14));
    closed.style.clipPath = `inset(0 0 ${(1 - c) * 100}% 0)`;
    closedLabel.style.opacity = String(clamp((p - 0.78) / 0.06));
    const s = easeOut(clamp((p - 0.84) / 0.08));
    slot.style.opacity = String(s);
    slot.style.transform = `scale(${0.92 + 0.08 * s})`;
  };
  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(render);
    }
  };
  booked.forEach((block) => (block.style.transition = 'transform 240ms cubic-bezier(0.2, 0.8, 0.2, 1)'));
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  render();
}

// 3. Feature fragments: the display board calls the next number; the payment gets verified.
function displayBoard() {
  const el = document.querySelector('[data-board]');
  if (!el) return;
  const rows = [...el.children];
  const codes = ['A-021', 'A-020', 'B-004'];
  const counters = [2, 1, 3];
  let next = 21;
  loopWhileVisible(el, 3200, () => {
    next = next >= 99 ? 21 : next + 1;
    codes.unshift(`A-${String(next).padStart(3, '0')}`);
    codes.pop();
    counters.unshift((next % 3) + 1);
    counters.pop();
    rows.forEach((row, i) => {
      row.querySelector('b').textContent = codes[i];
      row.lastElementChild.textContent = fill(el.dataset.counterTemplate, { n: counters[i] });
    });
    el.classList.remove('is-rolling');
    void el.offsetWidth;
    el.classList.add('is-rolling');
  });
}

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

ticketDemo();
bookedFirstMoment();
displayBoard();
paymentStatus();
actionBar();
slugField();
