/* Light or dark: "Match device" (nothing saved) follows the device; Light or Dark is kept on this device.
   Loaded in <head>, before the page is drawn, so a dark choice never flashes light. */
(function () {
  'use strict';
  var KEY = 'altitude-theme', BAR = { light: '#F6F7F9', dark: '#0E141B' };
  function read() { try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch (e) { return 'auto'; } }
  function apply(v) {
    var root = document.documentElement;
    if (v === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', v);
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      var dark = /dark/.test(metas[i].getAttribute('media') || '');
      metas[i].setAttribute('content', v === 'auto' ? (dark ? BAR.dark : BAR.light) : BAR[v]);
    }
  }
  function set(v) {
    v = v === 'light' || v === 'dark' ? v : 'auto';
    try { if (v === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch (e) {}
    apply(v);
    try { window.dispatchEvent(new CustomEvent('altitude-theme', { detail: v })); } catch (e) {}
  }
  apply(read());
  window.AltitudeTheme = { get: read, set: set };
})();
