// A product photo that fails to load shows the same letter placeholder as a product without a photo (never the raw alt text).
(() => {
  const swap = (img) => {
    const box = img.closest('.cs-card__img');
    if (!box || box.dataset.fallback) return;
    box.dataset.fallback = '1';
    const s = document.createElement('span');
    s.className = 'cs-card__noimg';
    s.setAttribute('aria-hidden', 'true');
    const m = (img.alt || '').match(/\p{L}/u);
    s.textContent = (m ? m[0] : '').toUpperCase();
    img.replaceWith(s);
  };
  document.addEventListener('error', (e) => { if (e.target instanceof HTMLImageElement) swap(e.target); }, true);
  const scan = () => document.querySelectorAll('.cs-card__img img').forEach((i) => { if (i.complete && i.naturalWidth === 0) swap(i); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
})();
