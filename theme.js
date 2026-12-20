/* Theme choice: Light, Dark, or follow the device ("system"). Loaded in <head> so the saved choice is applied before the
   first paint (no flash). The choice is kept on this device only; it is not part of a sync or a backup. */
(function () {
  'use strict';
  var KEY = 'altitudeTheme', root = document.documentElement;
  var BG = { light: '#F6F7F9', dark: '#0E141B' };

  function read() {
    try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'system'; } catch (e) { return 'system'; }
  }
  function apply(mode) {
    if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode); else root.removeAttribute('data-theme');
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      var m = metas[i], dark = (m.getAttribute('media') || '').indexOf('dark') > -1;
      m.setAttribute('content', BG[mode === 'system' ? (dark ? 'dark' : 'light') : mode]);
    }
  }
  function set(mode) {
    if (mode !== 'light' && mode !== 'dark') mode = 'system';
    try { if (mode === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, mode); } catch (e) {}
    apply(mode);
    try { window.dispatchEvent(new Event('altitude-theme')); } catch (e) {}
  }

  apply(read());
  window.AltitudeTheme = { get: read, set: set };
})();
