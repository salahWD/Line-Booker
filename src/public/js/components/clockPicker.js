// The clock time picker (partials/clock-picker.ejs). The day's free times are dots on the dial; the
// hand is dragged (or the dial tapped) and snaps to the nearest free time of the shown half of the
// day. The radio chips under the clock are the real field: the clock checks them, and follows them
// when they are used directly (keyboard, screen readers). Arrow keys on the dial step through times.
const DRAG_ANGLE = (h, m) => (((h % 12) * 60 + m) / 720) * 360;

/** Signed shortest turn from a to b, in degrees (-180..180). */
const turn = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;

function setupClock(root) {
  const stage = root.querySelector('.clock__stage');
  const face = root.querySelector('[data-clock-face]');
  const hourHand = root.querySelector('[data-hand="hour"]');
  const minuteHand = root.querySelector('[data-hand="minute"]');
  const readout = root.querySelector('[data-clock-readout]');
  const radios = [...root.querySelectorAll('input[type="radio"]')];
  if (!stage || !face || !radios.length) return;

  const times = radios.map((input, index) => {
    const h = Number(input.dataset.h);
    const m = Number(input.dataset.m);
    return { input, index, h, m, half: input.dataset.half, label: input.dataset.label, deg: DRAG_ANGLE(h, m), dot: root.querySelector(`[data-dot="${input.value}"]`) };
  });
  const halfButtons = [...root.querySelectorAll('[data-half]')].filter((el) => el.tagName === 'BUTTON');
  let half = root.dataset.startHalf || times[0].half;
  let current = times.find((t) => t.input.checked) || null;
  // Continuous angles (so a turn past 12 animates the short way, never a full spin back).
  let hourDeg = current ? current.deg : 0;
  let minuteDeg = current ? current.m * 6 : 0;
  let dragging = false;

  stage.hidden = false;
  root.classList.add('is-live');

  const place = (el, deg) => { el.style.transform = `rotate(${deg}deg)`; };

  function showHalf(next) {
    half = next;
    halfButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.half === half)));
    times.forEach((t) => t.dot?.classList.toggle('is-off', t.half !== half));
  }

  function describe() {
    face.setAttribute('aria-valuenow', String(current ? current.index + 1 : 1));
    face.setAttribute('aria-valuetext', current ? current.label : '');
    readout.textContent = current ? current.label : '—';
    root.classList.toggle('has-choice', Boolean(current));
  }

  function moveHands(target, animate) {
    face.classList.toggle('is-dragging', !animate);
    hourDeg += turn(hourDeg, target.deg);
    minuteDeg += turn(minuteDeg, target.m * 6);
    place(hourHand, hourDeg);
    place(minuteHand, minuteDeg);
  }

  /** Makes `t` the chosen time: checks its radio, lights its dot, moves the hands. */
  function choose(t, { animate = true, fromRadio = false } = {}) {
    if (!t) return;
    const changed = current !== t;
    current = t;
    if (t.half !== half) showHalf(t.half);
    times.forEach((x) => x.dot?.classList.toggle('is-on', x === t));
    if (!fromRadio && !t.input.checked) {
      t.input.checked = true;
      t.input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    moveHands(t, animate);
    describe();
    if (changed && dragging) navigator.vibrate?.(6);
  }

  /** The angle (0 = 12 o'clock, clockwise) under a pointer. */
  function angleAt(event) {
    const box = face.getBoundingClientRect();
    const x = event.clientX - (box.left + box.width / 2);
    const y = event.clientY - (box.top + box.height / 2);
    return ((Math.atan2(y, x) * 180) / Math.PI + 90 + 360) % 360;
  }

  const nearest = (deg) =>
    times
      .filter((t) => t.half === half)
      .reduce((best, t) => (!best || Math.abs(turn(deg, t.deg)) < Math.abs(turn(deg, best.deg)) ? t : best), null);

  function follow(event) {
    const deg = angleAt(event);
    // While dragging the hand follows the finger; the readout and the lit dot show where it will land.
    hourDeg += turn(hourDeg, deg);
    place(hourHand, hourDeg);
    const target = nearest(deg);
    if (target && target !== current) {
      current = target;
      times.forEach((x) => x.dot?.classList.toggle('is-on', x === target));
      minuteDeg += turn(minuteDeg, target.m * 6);
      place(minuteHand, minuteDeg);
      describe();
      navigator.vibrate?.(6);
    }
  }

  face.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragging = true;
    face.setPointerCapture(event.pointerId);
    face.classList.add('is-dragging');
    follow(event);
    event.preventDefault();
  });
  face.addEventListener('pointermove', (event) => dragging && follow(event));
  const release = () => {
    if (!dragging) return;
    dragging = false;
    choose(current, { animate: true });
  };
  face.addEventListener('pointerup', release);
  face.addEventListener('pointercancel', release);
  face.addEventListener('lostpointercapture', release);

  face.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    let next = null;
    if (step) {
      // Arrows follow the dial (clockwise = later); the page direction does not turn the clock.
      next = times[Math.min(times.length - 1, Math.max(0, (current ? current.index : -1) + step))];
    } else if (event.key === 'Home') next = times[0];
    else if (event.key === 'End') next = times[times.length - 1];
    if (!next) return;
    event.preventDefault();
    choose(next);
  });

  halfButtons.forEach((button) =>
    button.addEventListener('click', () => {
      showHalf(button.dataset.half);
      if (!current || current.half !== half) choose(times.find((t) => t.half === half));
    }),
  );

  radios.forEach((input) =>
    input.addEventListener('change', () => {
      if (input.checked) choose(times.find((t) => t.input === input), { fromRadio: true });
    }),
  );

  showHalf(half);
  if (current) choose(current, { animate: false, fromRadio: true });
  else {
    // Nothing chosen yet: the hand rests on the first free time of the shown half, unselected.
    const first = times.find((t) => t.half === half) || times[0];
    hourDeg = first.deg;
    minuteDeg = first.m * 6;
    face.classList.add('is-dragging');
    place(hourHand, hourDeg);
    place(minuteHand, minuteDeg);
    describe();
  }
  // Transitions only after the first placement, so the page does not open with a spinning hand.
  requestAnimationFrame(() => requestAnimationFrame(() => face.classList.remove('is-dragging')));
}

export function initClockPickers() {
  document.querySelectorAll('[data-clock]').forEach(setupClock);
}
