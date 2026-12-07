// Scan a barcode into search (design MobileSearch). Uses the browser's own BarcodeDetector; where
// it is missing the button stays hidden and typing works as before. The camera stream never leaves
// the phone: only the decoded digits go into the search box.
(function () {
  var btn = document.querySelector('[data-scan]');
  if (!btn || !('BarcodeDetector' in window) || !navigator.mediaDevices) return;
  btn.hidden = false;
  btn.addEventListener('click', function () {
    var form = btn.closest('form');
    var input = form && form.querySelector('input[name="q"]');
    var box = document.createElement('div');
    box.className = 'cs-scan';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Scan a barcode');
    var video = document.createElement('video');
    video.setAttribute('playsinline', '');
    video.muted = true;
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Close';
    box.appendChild(video);
    box.appendChild(close);
    document.body.appendChild(box);
    var stream = null, done = false;
    function stop() {
      done = true;
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      box.remove();
      btn.focus();
    }
    close.addEventListener('click', stop);
    var detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(function (s) {
      stream = s;
      video.srcObject = s;
      return video.play();
    }).then(function tick() {
      if (done) return;
      detector.detect(video).then(function (codes) {
        if (codes.length && input) { input.value = codes[0].rawValue; stop(); form.submit(); return; }
        setTimeout(tick, 250);
      }).catch(function () { setTimeout(tick, 500); });
    }).catch(stop);
  });
})();
