// Video blocks: swap the play link for YouTube's no-cookie player only when the shopper asks for it.
(function () {
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('[data-video]');
    if (!a) return;
    var id = a.getAttribute('data-video');
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return;
    e.preventDefault();
    var f = document.createElement('iframe');
    f.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0';
    f.title = a.getAttribute('data-title') || 'Video';
    f.allow = 'autoplay; encrypted-media; picture-in-picture';
    f.allowFullscreen = true;
    f.setAttribute('loading', 'lazy');
    a.parentNode.replaceChild(f, a);
  });
})();
