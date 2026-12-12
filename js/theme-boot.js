// Chargé en <head> (bloquant) pour appliquer le thème AVANT le premier rendu : pas de flash.
(function () {
  try {
    var pref = localStorage.getItem('culture.theme') || 'auto';
    var dark = pref === 'dark' || (pref === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    var m = document.getElementById('theme-color');
    if (m) m.setAttribute('content', dark ? '#0e1712' : '#1f4d36');
  } catch (e) { /* ignore */ }
})();
