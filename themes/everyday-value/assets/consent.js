// Consent (R6): no plugin runs until the shopper agrees to its category; "Only necessary" is as easy as "Accept".
(function () {
  var cfgEl = document.getElementById('cs-plugins');
  if (!cfgEl) return;
  var plugins = [];
  try { plugins = JSON.parse(cfgEl.textContent || '[]'); } catch (e) { return; }
  if (!plugins.length) return;

  function read() {
    var m = document.cookie.match(/(?:^|; )cs_consent=([^;]*)/);
    if (!m) return null;
    try { return JSON.parse(decodeURIComponent(m[1])); } catch (e) { return null; }
  }
  function save(c) {
    document.cookie = 'cs_consent=' + encodeURIComponent(JSON.stringify(c)) + '; Path=/; Max-Age=' + 60 * 60 * 24 * 180 + '; SameSite=Lax; Secure';
  }
  function load(c) {
    plugins.forEach(function (p) {
      if (!c[p.consent]) return;
      if (p.worker) { (window.csPixels = window.csPixels || []).push(p); return; }   // sandboxed (pixel host)
      var s = document.createElement('script');
      s.async = true;
      if (p.integrity) { s.integrity = p.integrity; s.crossOrigin = 'anonymous'; }
      s.src = p.src;
      document.head.appendChild(s);
      if (p.init === 'gtag') {
        window.dataLayer = window.dataLayer || [];
        window.gtag = function () { window.dataLayer.push(arguments); };
        window.gtag('js', new Date());
        window.gtag('config', p.settings.measurementId, { anonymize_ip: true });
      } else if (p.init === 'gtm') {
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
      } else if (p.init === 'tawk') {
        window.Tawk_API = window.Tawk_API || {}; window.Tawk_LoadStart = new Date();
      } else if (p.init === 'crisp') {
        window.$crisp = window.$crisp || []; window.CRISP_WEBSITE_ID = p.settings.websiteId;
      } else if (p.init === 'tidio') {
        // the script reads its key from its own URL
      } else if (p.init === 'fbq') {
        var f = window.fbq = function () { f.callMethod ? f.callMethod.apply(f, arguments) : f.queue.push(arguments); };
        f.queue = []; f.loaded = true; f.version = '2.0';
        window.fbq('init', p.settings.pixelId);
        window.fbq('track', 'PageView');
      }
    });
    if (window.csPixels) { var h = document.createElement('script'); h.src = (document.body.getAttribute('data-base') || '') + '/_cs/pixels/host.js'; document.head.appendChild(h); }
  }

  var needs = { analytics: false, marketing: false, functional: false };
  plugins.forEach(function (p) { needs[p.consent] = true; });
  // footer "Cookie settings" reopens the banner
  var bar0 = document.getElementById('cs-consent');
  document.querySelectorAll('[data-consent-open]').forEach(function (b) {
    b.hidden = false;
    b.addEventListener('click', function () { if (bar0) { bar0.hidden = false; var f = bar0.querySelector('button'); if (f) f.focus(); } });
  });
  var current = read();
  var bar = document.getElementById('cs-consent');
  var loaded = false;
  function decide(c) {
    var changed = loaded && current && Object.keys(c).some(function (k) { return Boolean(current[k]) !== Boolean(c[k]); });
    save(c); current = c;
    if (bar) bar.hidden = true;
    if (changed) { location.reload(); return; }      // changed choice: start clean
    if (!loaded) { loaded = true; load(c); }
  }
  if (bar) {
    bar.querySelector('[data-consent="all"]').addEventListener('click', function () { decide({ analytics: needs.analytics, marketing: needs.marketing, functional: needs.functional }); });
    bar.querySelector('[data-consent="none"]').addEventListener('click', function () { decide({ analytics: false, marketing: false, functional: false }); });
  }
  // ask again only for a category never asked about
  var unasked = current && Object.keys(needs).some(function (k) { return needs[k] && !(k in current); });
  if (current && !unasked) { loaded = true; load(current); return; }
  if (bar) bar.hidden = false;
})();
