// Pages inside the pay page's Whish frame. [data-top-go]: take the WHOLE window to that page of
// this site (the pay page around the frame is ours, so it may be navigated from here).
const el = document.querySelector('[data-top-go]');
if (el) {
  const url = new URL(el.dataset.topGo, location.href);
  if (url.origin === location.origin) {
    try {
      window.top.location.replace(url.href);
    } catch {
      location.replace(url.href);
    }
  }
}
