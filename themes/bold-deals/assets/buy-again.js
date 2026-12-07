// "Buy it again": for a signed-in shopper, fetch their own products (private) into the hidden home block.
(function () {
  var box = document.querySelector('[data-buy-again]');
  if (!box || !window.fetch) return;
  fetch(box.getAttribute('data-buy-again'), { credentials: 'same-origin', headers: { accept: 'text/html' } })
    .then(function (r) { return r.status === 200 ? r.text() : ''; })
    .then(function (html) {
      if (!html || html.indexOf('<li') < 0) return;
      box.querySelector('[data-buy-again-list]').innerHTML = html;
      box.hidden = false;
    })
    .catch(function () {});
})();
