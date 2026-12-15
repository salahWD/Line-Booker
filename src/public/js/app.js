// Browser entry point: registers the Alpine components (CSP build — no inline JS needed)
// and a few page-wide behaviours.
import Alpine from '/vendor/alpine/module.esm.js';
import { t } from './lib/i18n.js';
import reportCharts from './components/reportCharts.js';
import { countdown, copyText, hoursEditor, devInbox, profileTabs, servicePrice, pushOptIn, offerForm } from './components/small.js';

Alpine.data('reportCharts', reportCharts);
Alpine.data('countdown', countdown);
Alpine.data('copyText', copyText);
Alpine.data('hoursEditor', hoursEditor);
Alpine.data('devInbox', devInbox);
Alpine.data('profileTabs', profileTabs);
Alpine.data('servicePrice', servicePrice);
Alpine.data('offerForm', offerForm);
Alpine.data('pushOptIn', pushOptIn);

// Forms with data-confirm="question" ask first, in a dialog on the page (cancel, decline, delete…).
//   data-confirm-yes="Yes, cancel the booking"   the confirming button (names the action)
//   data-confirm-tone="danger"                   red confirming button
// Nothing is sent until the person confirms; "Back" (or Esc) leaves everything as it was.
let confirmDialog = null;

function buildConfirmDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'confirm-dialog';
  dialog.setAttribute('aria-labelledby', 'confirm-dialog-text');
  dialog.innerHTML = `
    <form method="dialog" class="confirm-dialog__body">
      <p id="confirm-dialog-text" class="confirm-dialog__text"></p>
      <div class="confirm-dialog__actions">
        <button value="yes" class="btn" data-role="yes"></button>
        <button value="no" class="btn btn-ghost" data-role="no" autofocus></button>
      </div>
    </form>`;
  document.body.append(dialog);
  return dialog;
}

function askToConfirm(form, submitter) {
  confirmDialog ??= buildConfirmDialog();
  const yes = confirmDialog.querySelector('[data-role="yes"]');
  confirmDialog.querySelector('#confirm-dialog-text').textContent = form.dataset.confirm || t('confirmGeneric');
  yes.textContent = form.dataset.confirmYes || t('confirmYes');
  yes.className = `btn ${form.dataset.confirmTone === 'danger' ? 'btn-danger' : 'btn-primary'}`;
  confirmDialog.querySelector('[data-role="no"]').textContent = t('confirmNo');
  confirmDialog.returnValue = '';
  confirmDialog.addEventListener(
    'close',
    () => {
      if (confirmDialog.returnValue !== 'yes') return;
      form.dataset.confirmed = '1';
      form.requestSubmit(submitter && form.contains(submitter) ? submitter : undefined);
    },
    { once: true },
  );
  confirmDialog.showModal();
}

document.addEventListener('submit', (event) => {
  const form = event.target.closest('form[data-confirm]');
  if (!form) return;
  if (form.dataset.confirmed === '1') {
    delete form.dataset.confirmed; // asked and confirmed: let it go
    return;
  }
  event.preventDefault();
  if (typeof HTMLDialogElement === 'function') askToConfirm(form, event.submitter);
  else if (window.confirm(form.dataset.confirm || t('confirmGeneric'))) {
    form.dataset.confirmed = '1';
    form.requestSubmit(event.submitter);
  }
});

// Prevent double submits: disable the submit button once a normal form is sent.
document.addEventListener('submit', (event) => {
  if (event.defaultPrevented) return;
  const button = event.target.querySelector('button[type="submit"]');
  if (button) setTimeout(() => (button.disabled = true), 0);
});

// Subtle entrance animation (skipped for users who prefer reduced motion).
window.addEventListener('DOMContentLoaded', () => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!window.gsap || reduce) return;
  const animate = document.querySelectorAll('[data-animate]');
  const flash = document.querySelectorAll('[data-flash]');
  if (animate.length) window.gsap.from(animate, { opacity: 0, y: 8, duration: 0.35, stagger: 0.04, ease: 'power1.out' });
  if (flash.length) window.gsap.from(flash, { opacity: 0, y: -6, duration: 0.3 });
});

window.Alpine = Alpine;
Alpine.start();
