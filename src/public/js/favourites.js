// Saved clinics (the heart on each home-page card). They live in this browser only (no account
// needed): the "Favourites" chip lists them through /?fav=<ids>. Without script the hearts stay hidden.
const KEY = 'dawri.favourites';
const MAX = 50;

function read() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((id) => Number.isInteger(id) && id > 0).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* private mode: the heart still toggles for this page */
  }
}

function refreshChip(list) {
  const chip = document.querySelector('[data-fav-chip]');
  if (!chip) return;
  if (list.length) {
    chip.href = `/?fav=${list.join(',')}`;
    chip.hidden = false;
  } else if (!chip.hasAttribute('aria-current')) {
    chip.hidden = true;
  }
}

function init() {
  let list = read();
  document.querySelectorAll('[data-fav]').forEach((button) => {
    const id = Number(button.dataset.fav);
    button.hidden = false;
    button.setAttribute('aria-pressed', String(list.includes(id)));
    button.addEventListener('click', () => {
      list = read();
      const on = !list.includes(id);
      list = on ? [id, ...list] : list.filter((x) => x !== id);
      write(list);
      button.setAttribute('aria-pressed', String(on));
      button.classList.remove('is-pop');
      void button.offsetWidth; // restart the little pop
      if (on) button.classList.add('is-pop');
      refreshChip(list);
    });
  });
  refreshChip(list);
}

init();
