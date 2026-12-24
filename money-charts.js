/* Altitude money charts. Drawing only: the numbers come from money-calc.js (docs/money-contract.md), the design is in
 * docs/money-ui.md. Every function is pure: data in, SVG or HTML text out. Nothing here reads the page, storage or a clock.
 *
 *   overview({history, width, compare}) -> {svg, legend, W, H, months, gap, notes}   W may be more than width: the page scrolls it
 *   mix({groups:{cash, investments, cpf}, reserved, property})                            -> html
 *   propertyBar({paidCash, paidCpf, setAside, loan, price})     -> html
 *   salary({earnings, width, selected})                          -> {svg, W, H, years}   each bar is a button with data-year
 *   shared({kind, ...index series, width})                       -> {svg}   index numbers and percentages only
 *   table({kind, ...inputs of that chart})                       -> html
 *   money(cents, {short, sign})                                  -> '$1,234' / '$250k' / '+$5,200' / '−$5,200'
 *   attachReadout(svg, {months|years, onMove})                   -> detach function
 *
 * Classic script: window.AltitudeMoneyCharts in a browser, module.exports under Node. No dependencies.
 * Styling lives in money-charts.css (classes start with mc-). Charts are drawn at the width they are given: nothing is
 * scaled down, text is always 12 px or more. Every value put into markup goes through esc().
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.AltitudeMoneyCharts = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MINUS = '\u2212';
  var uid = 0;

  /* ---------- small helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fin(v) { return typeof v === 'number' && isFinite(v); }
  function num(v) { v = +v; if (!isFinite(v)) return '0'; var r = Math.round(v * 10) / 10; return String(r === 0 ? 0 : r); }
  function N(v) { return esc(num(v)); }
  function P(x, y) { return N(x) + ' ' + N(y); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function tw(text, size) { return String(text).length * (size || 12) * 0.6; }
  function clampW(w) { w = +w; if (!isFinite(w)) w = 600; return Math.round(clamp(w, 240, 2400)); }
  function nextId(p) { uid++; return p + uid; }
  function clip(s, n) { s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '\u2026' : s; }

  function monthIdx(s) {
    var m = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(String(s == null ? '' : s));
    if (!m) return NaN;
    var mo = +m[2];
    if (mo < 1 || mo > 12) return NaN;
    return +m[1] * 12 + mo - 1;
  }
  function idxMonth(i) { var y = Math.floor(i / 12), m = i - y * 12 + 1; return y + '-' + (m < 10 ? '0' : '') + m; }
  function fmtMonth(i) { return MON[((i % 12) + 12) % 12] + ' ' + Math.floor(i / 12); }

  /* money(cents, {short, sign}) */
  function trim1(x) { var r = Math.round(x * 10) / 10; return String(r); }
  function commas(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function money(c, o) {
    o = o || {};
    if (!fin(c)) return '\u2013';
    var d = Math.abs(c) / 100, s;
    if (o.short) {
      if (d >= 999950000) s = '$' + trim1(d / 1e9) + 'B';
      else if (d >= 999950) s = '$' + trim1(d / 1e6) + 'M';
      else if (d >= 1000) { var k = Math.round(d / 100) / 10; s = k >= 1000 ? '$1M' : '$' + trim1(k) + 'k'; }
      else s = '$' + Math.round(d);
    } else {
      s = '$' + commas(Math.round(d));
    }
    var zero = Math.round(d) === 0 || s === '$0';
    if (c < 0 && !zero) return MINUS + s;
    if (c > 0 && o.sign && !zero) return '+' + s;
    return s;
  }

  /* Round tick values: about 4 intervals, steps of 1, 2, 2.5, 5 times a power of ten. */
  function niceTicks(lo, hi, target) {
    target = target || 4;
    if (!fin(lo)) lo = 0;
    if (!fin(hi)) hi = 0;
    if (lo > hi) { var t = lo; lo = hi; hi = t; }
    if (hi === lo) { if (hi > 0) lo = 0; else if (hi < 0) hi = 0; else hi = 1; }
    var raw = (hi - lo) / target, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / mag;
    var step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
    var a = Math.floor(lo / step + 1e-9), b = Math.ceil(hi / step - 1e-9), out = [];
    for (var k = a; k <= b && out.length < 12; k++) out.push(Math.round(k * step * 1e6) / 1e6);
    if (out.length < 2) out.push(out[0] + step);
    return out;
  }

  /* Labels along an axis that never collide. cands: [{x, text}] sorted by x. The first and the last are always kept.
   * edge: first label starts at its x and the last ends at its x (the rest are centred); otherwise all are centred. */
  function pickLabels(cands, gap, edge, minX, maxX) {
    var n = cands.length;
    if (!n) return [];
    function withBox(c, anchor) {
      var w = tw(c.text, 12), x0 = anchor === 'start' ? c.x : anchor === 'end' ? c.x - w : c.x - w / 2;
      if (!edge) { x0 = clamp(x0, minX, Math.max(minX, maxX - w)); }
      return { x: c.x, text: c.text, anchor: anchor, x0: x0, x1: x0 + w, idx: c.idx };
    }
    if (n === 1) return [withBox(cands[0], edge ? 'start' : 'middle')];
    var first = cands[0], last = cands[n - 1], span = last.x - first.x, maxW = 0, i, k;
    cands.forEach(function (c) { maxW = Math.max(maxW, tw(c.text, 12)); });
    var kmax = Math.min(n, Math.max(2, Math.floor(span / (maxW + gap)) + 1));
    for (k = kmax; k >= 2; k--) {
      var pick = [0], j = 0;
      for (i = 1; i < k - 1; i++) {
        var target = first.x + i * span / (k - 1), best = -1, bd = Infinity;
        for (j = 0; j < n; j++) { var dd = Math.abs(cands[j].x - target); if (dd < bd) { bd = dd; best = j; } }
        if (best > pick[pick.length - 1] && best < n - 1) pick.push(best);
      }
      pick.push(n - 1);
      var boxes = pick.map(function (p, q) {
        var anchor = edge ? (q === 0 ? 'start' : q === pick.length - 1 ? 'end' : 'middle') : 'middle';
        return withBox(cands[p], anchor);
      });
      var ok = true;
      for (i = 1; i < boxes.length; i++) if (boxes[i].x0 < boxes[i - 1].x1 + gap) { ok = false; break; }
      if (ok) return boxes;
    }
    return [withBox(first, edge ? 'start' : 'middle')];
  }

  function svgOpen(W, H, cls, label, desc, extra) {
    var tid = nextId('mc-t'), did = nextId('mc-d');
    return '<svg class="mc-svg ' + esc(cls) + '" xmlns="http://www.w3.org/2000/svg" width="' + N(W) + '" height="' + N(H) + '" viewBox="0 0 ' + N(W) + ' ' + N(H) +
      '" role="img" tabindex="0" aria-labelledby="' + tid + ' ' + did + '"' + (extra || '') + '><title id="' + tid + '">' + esc(label) + '</title><desc id="' + did + '">' + esc(desc) + '</desc>';
  }

  /* Legend items flow onto as many rows as needed. item: {kind:'box'|'line'|'dots'|'band'|'hatch'|'dash', cls, label} */
  function legend(items, x0, x1, y0) {
    var x = x0, y = y0, out = '', rowH = 20;
    items.forEach(function (it) {
      var w = 20 + tw(it.label, 12) + 14;
      if (x > x0 && x + w > x1) { x = x0; y += rowH; }
      var cy = y + 8, sw;
      if (it.kind === 'line') sw = '<line class="' + esc(it.cls) + '" x1="' + N(x) + '" y1="' + N(cy) + '" x2="' + N(x + 14) + '" y2="' + N(cy) + '"/>';
      else if (it.kind === 'dots') sw = '<line class="' + esc(it.cls) + '" x1="' + N(x) + '" y1="' + N(cy) + '" x2="' + N(x + 14) + '" y2="' + N(cy) + '"/>';
      else sw = '<rect class="' + esc(it.cls) + '" x="' + N(x) + '" y="' + N(cy - 6) + '" width="14" height="12" rx="2"' + (it.fill ? ' fill="' + esc(it.fill) + '"' : '') + '/>';
      out += sw + '<text class="mc-lg" x="' + N(x + 20) + '" y="' + N(cy + 4) + '">' + esc(it.label) + '</text>';
      x += w;
    });
    return { html: out, h: y - y0 + rowH };
  }

  /* ---------- overview ---------- */
  function normHistory(h) {
    var map = {};
    if (!Array.isArray(h)) return [];
    h.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var i = monthIdx(r.month);
      if (!fin(i)) return;
      var ok = !!r.recorded && fin(r.total) && fin(r.liquid);
      var home = ok && fin(r.property) ? r.property : 0;
      map[i] = { i: i, ok: ok, top: ok ? r.total : null, home: home, aside: ok && fin(r.reserved) && r.reserved !== 0, cash: ok ? r.total - home : null, paid: ok && fin(r.homePaid) ? r.homePaid : 0, valued: ok && !!r.homeValued, pay: ok && r.homeFor && typeof r.homeFor === 'object' ? r.homeFor : {} };
    });
    return Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (k) { return map[k]; });
  }

  /* The line without the home holds everything else, the money set aside for it too. */
  function cashName(list) { return list.some(function (r) { return r.aside; }) ? 'Cash, investments, CPF and set aside' : 'Cash, investments and CPF'; }

  /* Totals beside the points: whole thousands from $100k, two decimals from $1M, so that neighbouring months differ. */
  function total(c) {
    var d = Math.abs(c) / 100;
    if (d >= 999500 && d < 999500000) return (c < 0 ? MINUS : '') + '$' + (d / 1e6).toFixed(2) + 'M';
    if (d >= 99950 && d < 999500) return (c < 0 ? MINUS : '') + '$' + Math.round(d / 1000) + 'k';
    return money(c, { short: true });
  }

  var EMPTY_OVERVIEW = function (W) { return { svg: '', legend: '', W: W, H: 0, months: [], gap: false, notes: [] }; };

  /* Net worth with the home (navy) over the same without it (blue). The shaded space between them is the home.
   * Every month has a column with its total and its change: wider than `width` when there are many, and the page scrolls it. */
  function overview(o) {
    o = o || {};
    var W = clampW(o.width), narrow = W < 520;
    var rec = normHistory(o.history).filter(function (r) { return r.ok; });
    if (!rec.length) return EMPTY_OVERVIEW(W);
    var h0 = rec[0].i, hEnd = rec[rec.length - 1].i, n = hEnd - h0 + 1, last = rec[rec.length - 1];
    var colW = Math.max(W / n, W / Math.max(1, Math.min(narrow ? 6 : 99, Math.floor(W / (narrow ? 54 : 58)))));
    W = Math.round(colW * n);
    function xOf(i) { return (i - h0 + 0.5) * colW; }

    /* y scale: fitted to the figures, not started at zero, so that movement can be seen; every total is written out */
    var lo = Infinity, hi = -Infinity;
    rec.forEach(function (r) { lo = Math.min(lo, r.top, r.cash); hi = Math.max(hi, r.top, r.cash); });
    var least = Math.max(Math.abs(hi), Math.abs(lo)) * 0.06 || 100000;   // almost no movement is drawn as almost no movement
    if (hi - lo < least) { var mid = (hi + lo) / 2; lo = mid - least / 2; hi = mid + least / 2; }
    var plotTop = 28, plotH = narrow ? 170 : 210, plotBottom = plotTop + plotH;
    function yOf(v) { return plotTop + (hi - v) / (hi - lo) * plotH; }

    var hasHome = rec.some(function (r) { return r.top !== r.cash; }), body = '', fills = '', lines = '', dots = '', texts = '', boxes = [], pts = [];
    rec.forEach(function (r) { pts.push({ i: r.i, x: xOf(r.i), yt: yOf(r.top), yc: yOf(r.cash), r: r, home: r.top !== r.cash }); });
    if (lo < 0 && hi > 0) body += '<line class="mc-gl mc-zero" x1="0" y1="' + N(yOf(0)) + '" x2="' + N(W) + '" y2="' + N(yOf(0)) + '"/><text class="mc-ax" x="2" y="' + N(yOf(0) - 4) + '">$0</text>';

    /* lines: broken where months are missing. The blue one starts where the home comes in: before that both are the same. */
    var runs = [], cur = null;
    pts.forEach(function (p) { if (cur && cur[cur.length - 1].i === p.i - 1) cur.push(p); else { cur = [p]; runs.push(cur); } });
    function path(list, k) { return 'M' + list.map(function (p) { return P(p.x, p[k]); }).join(' L'); }
    runs.forEach(function (run) {
      if (run.length > 1) lines += '<path class="mc-t-net" d="' + path(run, 'yt') + '"/>';
      var part = [];
      function flush() {
        if (part.length > 1) {
          fills += '<path class="mc-t-home" d="' + path(part, 'yt') + ' L' + part.slice().reverse().map(function (p) { return P(p.x, p.yc); }).join(' L') + ' Z"/>';
          lines = '<path class="mc-t-cash" d="' + path(part, 'yc') + '"/>' + lines;
        }
        part = [];
      }
      run.forEach(function (p, k) {
        var near = p.home || (run[k + 1] && run[k + 1].home) || (run[k - 1] && run[k - 1].home);
        if (near) part.push(p); else flush();
        if (near && !p.home && part.length > 1) { flush(); part.push(p); }   // the home was sold: a new stretch may follow
      });
      flush();
    });

    /* points and totals */
    function box(x, y, w) { return { x0: x - w / 2, x1: x + w / 2, y0: y - 11, y1: y + 3 }; }
    function hits(b, pad) { return boxes.some(function (q) { return b.x0 < q.x1 + pad && b.x1 > q.x0 - pad && b.y0 < q.y1 && b.y1 > q.y0; }); }
    function label(p, v, y, cls) {
      var t = total(v), w = tw(t, 12), x = clamp(p.x, w / 2, W - w / 2), b = box(x, y, w);
      boxes.push(b);
      texts += '<text class="mc-val mc-halo ' + cls + '" font-size="12" x="' + N(x) + '" y="' + N(y) + '" text-anchor="middle" data-x0="' + N(b.x0) + '" data-x1="' + N(b.x1) + '" data-y0="' + N(b.y0) + '" data-y1="' + N(b.y1) + '">' + esc(t) + '</text>';
    }
    /* does the net worth line run through these words? */
    function crossed(b) {
      return runs.some(function (run) { return run.some(function (c, k) {
        var a = run[k - 1]; if (!a || c.x < b.x0 || a.x > b.x1) return false;
        for (var s = 0; s <= 24; s++) { var x = a.x + (c.x - a.x) * s / 24, y = a.yt + (c.yt - a.yt) * s / 24; if (x > b.x0 + 2 && x < b.x1 - 2 && y > b.y0 + 2 && y < b.y1 - 2) return true; }
        return false;
      }); });
    }
    pts.forEach(function (p) {
      var up = p.yt <= p.yc;                                                   // a loan above the home's value puts the net worth line below
      var w = tw(total(p.r.top), 12), under = !p.home && crossed(box(p.x, p.yt - 11, w)) && !crossed(box(p.x, p.yt + 20, w));   // a steep line: the free side
      label(p, p.r.top, up && !under ? p.yt - 11 : p.yt + 20, 'mc-v-net');
      if (p.home) label(p, p.r.cash, up ? p.yc + 20 : p.yc - 11, 'mc-v-cash');
      if (p.home) dots += '<circle class="mc-t-cash-dot" cx="' + N(p.x) + '" cy="' + N(p.yc) + '" r="4"/>';
      dots += '<circle class="mc-t-net-dot' + (p.i === hEnd ? ' mc-dot-last' : '') + '" cx="' + N(p.x) + '" cy="' + N(p.yt) + '" r="4.5"/>';
    });
    var cmpI = monthIdx(o.compare), cmp = fin(cmpI) && cmpI < hEnd ? pts.filter(function (p) { return p.i === cmpI; })[0] : null;
    if (cmp) dots += '<circle class="mc-dot-cmp" cx="' + N(cmp.x) + '" cy="' + N(cmp.yt) + '" r="5.5"/>';

    /* the home: an arrow where a large payment went in, words where the value changes to a market estimate */
    var ev = [], biggest = 0;
    pts.forEach(function (p, k) {
      var b = k ? pts[k - 1].r : null; if (!b) return;
      var d = p.r.paid - b.paid; biggest = Math.max(biggest, d);
      var start = b.paid === 0 && b.top === b.cash, f = p.r.pay, what = f.count === 1 && clip(f.label, 24) ? clip(f.label, 24) : start ? 'Downpayment' : 'Home payments';
      if (fin(f.pct) && f.pct > 0 && what.indexOf('%') < 0) what += ' (' + (f.pct >= 1 ? Math.round(f.pct) : f.pct) + '%)';
      if (d > 0) ev.push({ p: p, d: d, start: start, lines: (start ? ['New home secured'] : []).concat([what, total(d)]) });
      if (p.r.valued && !b.valued) ev.push({ p: p, d: 0, lines: ['Now at', 'market estimate'] });
    });
    ev = ev.filter(function (e) { return !e.d || e.start || e.d >= biggest / 5; });
    var bottom = plotBottom, notes = [];
    function clear(b) {
      if (b.x0 < 0 || b.x1 > W || b.y0 < 0 || hits(b, 3)) return false;
      for (var r = 0; r < runs.length; r++) for (var k = 1; k < runs[r].length; k++) {
        var a = runs[r][k - 1], c = runs[r][k];
        if (c.x < b.x0 - 3 || a.x > b.x1 + 3) continue;
        for (var s = 0; s <= 8; s++) {
          var x = a.x + (c.x - a.x) * s / 8; if (x < b.x0 - 3 || x > b.x1 + 3) continue;
          var y1 = a.yt + (c.yt - a.yt) * s / 8, y2 = a.yc + (c.yc - a.yc) * s / 8;
          if ((y1 > b.y0 - 3 && y1 < b.y1 + 3) || (y2 > b.y0 - 3 && y2 < b.y1 + 3)) return false;
        }
      }
      return true;
    }
    ev.sort(function (a, b) { return !!b.start - !!a.start || b.d - a.d; });
    /* arrows first, so that no words end up under one */
    ev.forEach(function (e) {
      var p = e.p, top = Math.min(p.yt, p.yc), low = Math.max(p.yt, p.yc), room = low - top;
      var inside = room >= 36 && p.yt < p.yc, from = inside ? low - 9 : low + 46, to = inside ? top + 10 : low + 28, w = Math.max.apply(null, e.lines.map(function (t) { return tw(t, 12); }));
      notes.push({ month: idxMonth(p.i), text: e.d ? (e.start ? 'new home secured, ' : '') + e.lines.slice(-2).join(', ') : 'now at market estimate' });
      var arrow = { x0: p.x - 6, x1: p.x + 6, y0: to - 2, y1: from + 2 };
      e.w = w; e.top = top; e.low = low; e.inside = inside; e.from = from;
      if (e.d) {
        if (!inside && hits(arrow, 0)) { e.skip = true; return; }
        dots += '<path class="mc-arrow" data-month="' + esc(idxMonth(p.i)) + '" d="M' + P(p.x, from) + ' L' + P(p.x, to) + ' M' + P(p.x - 5, to + 6) + ' L' + P(p.x, to) + ' L' + P(p.x + 5, to + 6) + '"/>';
        boxes.push(arrow); bottom = Math.max(bottom, from + 2);
      }
    });
    ev.forEach(function (e) {
      if (e.skip) return;
      var p = e.p, top = e.top, low = e.low, from = e.from, inside = e.inside, w = e.w, rows = e.lines.length;
      /* the words: beside the arrow inside the shaded space, or else under the point */
      var my = (top + low) / 2 - (rows - 2) * 8, under = (e.d && !inside ? from : low + (p.home ? 22 : 8)) + 16, cx = clamp(p.x, w / 2, W - w / 2);
      var spots = [[p.x + 11 + w / 2, my], [p.x - 11 - w / 2, my], [p.x + 11 + w / 2, my + 14], [p.x - 11 - w / 2, my + 14], [cx, under], [clamp(p.x + w / 2 + 8, w / 2, W - w / 2), under], [clamp(p.x - w / 2 - 8, w / 2, W - w / 2), under], [cx, under + 30], [cx, under + 60]];
      for (var k = 0; k < spots.length; k++) {
        var b = { x0: spots[k][0] - w / 2, x1: spots[k][0] + w / 2, y0: spots[k][1] - 11, y1: spots[k][1] + 3 + 15 * (rows - 1) };
        if (!clear(b)) continue;
        boxes.push(b); bottom = Math.max(bottom, b.y1);
        texts += '<text class="mc-note mc-halo" font-size="12" x="' + N(spots[k][0]) + '" y="' + N(spots[k][1]) + '" text-anchor="middle" data-x0="' + N(b.x0) + '" data-x1="' + N(b.x1) + '" data-y0="' + N(b.y0) + '" data-y1="' + N(b.y1) + '">' + esc(e.lines[0]) +
          e.lines.slice(1).map(function (t) { return '<tspan class="mc-note2" x="' + N(spots[k][0]) + '" dy="15">' + esc(t) + '</tspan>'; }).join('') + '</text>';
        break;
      }
    });
    boxes.forEach(function (b) { bottom = Math.max(bottom, b.y1); });

    /* months, and under each one its change on the recorded month before */
    var yM = bottom + 24, H, gap = false, deltas = [];
    rec.forEach(function (r, k) { if (k) deltas.push({ i: r.i, d: r.top - rec[k - 1].top, far: r.i - rec[k - 1].i > 1 }); });
    for (var m = h0; m <= hEnd; m++) {
      body += '<text class="mc-ax" x="' + N(xOf(m)) + '" y="' + N(yM) + '" text-anchor="middle">' + MON[m % 12] + '</text>';
      if (m === h0 || m === hEnd || m % 12 === 0) body += '<text class="mc-ax mc-ax-on" x="' + N(xOf(m)) + '" y="' + N(yM + 15) + '" text-anchor="middle">' + Math.floor(m / 12) + '</text>';
    }
    var yC = yM + 42;
    body += '<line class="mc-gl" x1="0" y1="' + N(yM + 23) + '" x2="' + N(W) + '" y2="' + N(yM + 23) + '"/>';
    deltas.forEach(function (q) {
      var t = q.d === 0 ? 'Same' : total(Math.abs(q.d)), w = tw(t, 12), x = xOf(q.i) - (w + 10) / 2, dir = q.d > 0 ? 'up' : q.d < 0 ? 'dn' : 'no';
      if (q.far) gap = true;
      body += '<g class="mc-d mc-d-' + dir + (q.far ? ' mc-d-gap' : '') + '" data-month="' + esc(idxMonth(q.i)) + '" data-x0="' + N(x) + '" data-x1="' + N(x + w + 10) + '">' +
        (q.d ? '<path d="' + (q.d > 0 ? 'M' + P(x, yC - 1) + ' l4 -7 l4 7 Z' : 'M' + P(x, yC - 8) + ' l4 7 l4 -7 Z') + '"/>' : '') + '<text font-size="12" x="' + N(q.d ? x + 11 : xOf(q.i)) + '" y="' + N(yC) + '"' + (q.d ? '' : ' text-anchor="middle"') + '>' + esc(t) + '</text></g>';
    });
    H = yC + 10;

    var months = [];
    for (var mi = h0; mi <= hEnd; mi++) months.push({ month: idxMonth(mi), x: Math.round(xOf(mi) * 10) / 10 });
    var ld = deltas[deltas.length - 1], desc = 'From ' + fmtMonth(h0) + ' to ' + fmtMonth(hEnd) + '. Latest month, ' + fmtMonth(hEnd) + ': ' + (hasHome ? 'net worth including home ' + money(last.top) + ', ' + cashName(rec).replace('Cash', 'cash') + ' ' + money(last.cash) : 'net worth ' + money(last.top)) + '.' +
      (ld ? ' The latest change is ' + money(ld.d, { sign: true }) + '.' : '') + notes.slice().sort(function (a, b) { return a.month < b.month ? -1 : 1; }).map(function (q) { return ' ' + fmtMonth(monthIdx(q.month)) + ': ' + q.text + '.'; }).join('') + ' A table of the same figures is available.';
    var svg = svgOpen(W, H, 'mc-overview', 'Net worth over time', desc, ' data-y0="' + N(plotTop - 8) + '" data-y1="' + N(yM - 14) + '"') +
      '<rect class="mc-hit" x="0" y="0" width="' + N(W) + '" height="' + N(H) + '"/>' + fills + body + lines + dots + texts + '</svg>';
    var tri = function (c, d) { return '<svg class="mc-k-tri ' + c + '" width="9" height="8" viewBox="0 0 8 7" aria-hidden="true"><path d="' + d + '"/></svg>'; };
    var lg = '<ul class="mc-key"><li><i class="mc-k-net"></i>' + (hasHome ? 'Including home' : 'Net worth') + '</li>' + (hasHome ? '<li><i class="mc-k-cash"></i>' + cashName(rec) + '</li>' : '') +
      (deltas.length ? '<li>' + tri('mc-d-up', 'M0 7 l4 -7 l4 7 Z') + tri('mc-d-dn', 'M0 0 l4 7 l4 -7 Z') + 'Change each month</li>' : '') + '</ul>';
    return { svg: svg, legend: lg, W: W, H: H, months: months, gap: gap, notes: notes };
  }

  /* ---------- property bar ---------- */
  function cents(v) { return fin(v) && v > 0 ? v : 0; }
  function pct(part, whole) {
    if (!(whole > 0) || !(part > 0)) return 0;
    return part / whole * 100;
  }
  /* Whole percentages that add up to exactly 100: the largest remainders get the spare points. */
  function to100(ps) {
    var fl = ps.map(Math.floor), left = 100 - fl.reduce(function (a, b) { return a + b; }, 0);
    ps.map(function (p, i) { return [p - fl[i], i]; }).sort(function (a, b) { return b[0] - a[0] || a[1] - b[1]; }).slice(0, Math.max(0, left)).forEach(function (x) { fl[x[1]]++; });
    return fl;
  }
  function pctText(p) { return p > 0 && p < 1 ? '<1%' : Math.round(p) + '%'; }
  function pctText2(p) { return p > 0 && p < 0.01 ? '<0.01%' : p.toFixed(2) + '%'; }   // the home: small parts of a big price matter

  function propertyBar(o) {
    o = o || {};
    var parts = [
      { key: 'cash', cls: 'mc-s-cash', label: 'Paid from cash', v: cents(o.paidCash) },
      { key: 'cpf', cls: 'mc-s-cpf', label: 'Paid from CPF', v: cents(o.paidCpf) },
      { key: 'aside', cls: 'mc-s-aside', label: 'Set aside, not yet paid', v: cents(o.setAside) },
      { key: 'loan', cls: 'mc-s-loan', label: 'Bank loan', v: cents(o.loan) }
    ];
    var sum = parts.reduce(function (a, p) { return a + p.v; }, 0), price = cents(o.price), whole = Math.max(price, sum);
    if (!(whole > 0)) return '';
    var rest = Math.max(0, price - sum);
    if (rest > 0) parts.push({ key: 'rest', cls: 'mc-s-rest', label: 'Still to pay', v: rest });
    return shareBar(parts, whole, 'Share of the price: ');
  }

  /* What net worth is made of: a row for each part with its own bar, so there are no shades to match.
   * A part below zero has no share, so there are rows without bars then. */
  function mix(o) {
    o = o || {};
    var g = o.groups && typeof o.groups === 'object' ? o.groups : null, val = function (v) { return fin(v) ? v : 0; };
    var parts = (g ? [['Cash savings', g.cash], ['Investments', g.investments], ['CPF', g.cpf]] : [['Savings and investments', o.liquid]])
      .concat([['Set aside for property', o.reserved], ['Home', o.property]]).map(function (q) { return { label: q[0], v: val(q[1]) }; });
    var some = parts.filter(function (p) { return p.v !== 0; });
    if (!some.length) some = parts.slice(0, 1);
    var sum = some.reduce(function (s, p) { return s + p.v; }, 0), ok = sum > 0 && some.every(function (p) { return p.v >= 0; });
    var whole = ok ? to100(some.map(function (p) { return pct(p.v, sum); })) : [];
    return '<ul class="mc-mix">' + some.map(function (p, i) {
      return '<li><span class="mc-lg-name">' + esc(p.label) + '</span><span class="mc-lg-val">' + esc(money(p.v)) + '</span>' +
        (ok ? '<span class="mc-lg-pct">' + esc(p.v > 0 && whole[i] === 0 ? '<1%' : whole[i] + '%') + '</span><svg class="mc-mix-bar" width="100%" height="8" aria-hidden="true"><rect class="mc-mix-t" width="100%" height="8" rx="4"/><rect class="mc-mix-v" width="' + N(Math.max(1, p.v / sum * 100)) + '%" height="8" rx="4"/></svg>' : '') + '</li>';
    }).join('') + '</ul>';
  }

  function shareBar(parts, whole, intro) {
    var cid = nextId('mc-c'), x = 0, rects = '', sr = [], lis = '';
    parts.forEach(function (p) {
      if (whole > 0 && !(p.v > 0)) return;
      var share = pctText2(pct(p.v, whole)), w = whole > 0 ? p.v / whole * 100 : 0;
      rects += '<rect class="mc-ps ' + esc(p.cls) + '" x="' + N(x) + '%" y="0" width="' + N(w) + '%" height="28"/>';
      x += w;
      sr.push(p.label + ' ' + share);
      lis += '<li><svg class="mc-sw" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect class="' + esc(p.cls) + '" width="12" height="12" rx="3"/></svg><span class="mc-lg-name">' + esc(p.label) + '</span><span class="mc-lg-val">' + esc(money(p.v)) + '</span>' +
        (whole > 0 ? '<span class="mc-lg-pct">' + esc(share) + '</span>' : '') + '</li>';
    });
    var bar = whole > 0 ? '<svg class="mc-pbar" width="100%" height="28" role="img" aria-label="' + esc(intro + sr.join(', ')) + '"><defs><clipPath id="' + cid + '"><rect x="0" y="0" width="100%" height="28" rx="8"/></clipPath></defs><g clip-path="url(#' + cid + ')">' + rects + '</g></svg>' : '';
    return '<div class="mc-prop">' + bar + '<ul class="mc-legend">' + lis + '</ul></div>';
  }

  /* ---------- salary ---------- */
  function normEarnings(e) {
    var years = [], steps = [], map = {};
    if (e && typeof e === 'object' && Array.isArray(e.years)) e.years.forEach(function (y) {
      if (!y || typeof y !== 'object' || !fin(y.year) || y.year < 1900 || y.year > 2400 || Math.floor(y.year) !== y.year) return;
      var b = Math.max(0, fin(y.base) ? y.base : 0), c = Math.max(0, fin(y.bonusCash) ? y.bonusCash : 0), s = Math.max(0, fin(y.bonusShares) ? y.bonusShares : 0);
      map[y.year] = { year: y.year, base: b, bonusCash: c, bonusShares: s, sum: b + c + s, partial: !!y.partial, changePct: !y.partial && fin(y.changePct) ? y.changePct : null };
    });
    Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).forEach(function (k) { years.push(map[k]); });
    if (e && typeof e === 'object' && Array.isArray(e.steps)) e.steps.forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var f = monthIdx(s.from), t = s.to ? monthIdx(s.to) : NaN;
      if (!fin(f) || !fin(s.monthly) || s.monthly < 0) return;
      steps.push({ from: f, to: t, monthly: s.monthly, title: clip(s.title, 60) });
    });
    steps.sort(function (a, b) { return a.from - b.from; });
    return { years: years, steps: steps };
  }

  function topRound(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h));
    return 'M' + P(x, y + h) + ' V' + N(y + r) + ' Q' + P(x, y) + ' ' + P(x + r, y) + ' H' + N(x + w - r) + ' Q' + P(x + w, y) + ' ' + P(x + w, y + r) + ' V' + N(y + h) + ' Z';
  }

  function pctSign(p, whole) { var v = Math.abs(p).toFixed(whole ? 0 : 1); return (+v === 0 ? '' : p > 0 ? '+' : MINUS) + v + '%'; }

  /* Names of the roles on one line: each over the middle of its arrow, moved aside just enough to stay clear of the next.
   * When they do not fit, names of two or more words take two lines, then the longest are shortened; the list below has them in full. */
  function roleNames(roles, W, size) {
    var gap = 6, room = W - 4, out = roles.map(function (r) { return { r: r, lines: [r.title] }; });
    function width(o) { o.w = Math.max.apply(null, o.lines.map(function (s) { return s.length; })) * size * 0.58; return o.w; }
    function need() { return out.reduce(function (s, o) { return s + width(o); }, gap * (out.length - 1)); }
    if (need() > room || out.some(function (o) { return o.w > (o.r.x1 - o.r.x0) * 1.5; })) out.forEach(function (o) {
      var words = o.r.title.split(/\s+/), best = null;
      if (words.length < 2 || o.w <= o.r.x1 - o.r.x0) return;
      for (var k = 1; k < words.length; k++) { var q = [words.slice(0, k).join(' '), words.slice(k).join(' ')], m = Math.max(q[0].length, q[1].length); if (!best || m < best.m) best = { m: m, q: q }; }
      o.lines = best.q;
    });
    while (out.length && need() > room) {
      var big = out.reduce(function (a, o) { return o.w > a.w ? o : a; }), n = Math.max.apply(null, big.lines.map(function (s) { return s.length; }));
      if (n > 4) big.lines = big.lines.map(function (s) { return s.length < n ? s : s.replace(/\u2026$/, '').slice(0, n - 2) + '\u2026'; });
      else { var least = out.reduce(function (a, o) { return o.r.x1 - o.r.x0 < a.r.x1 - a.r.x0 ? o : a; }); out.splice(out.indexOf(least), 1); }
    }
    /* least movement: names that would touch form a block, and the block takes the mean of their wishes */
    var blocks = [], off = 0;
    out.forEach(function (o) {
      var want = clamp((o.r.x0 + o.r.x1 - o.w) / 2, 2, W - 2 - o.w) - off, c;
      o.off = off; off += o.w + gap;
      blocks.push(c = { sum: want, n: 1, items: [o] });
      while (blocks.length > 1 && blocks[blocks.length - 2].sum / blocks[blocks.length - 2].n > c.sum / c.n) { var p = blocks[blocks.length - 2]; p.sum += c.sum; p.n += c.n; p.items = p.items.concat(c.items); blocks.pop(); c = p; }
    });
    var total = off - gap;
    blocks.forEach(function (c) { c.items.forEach(function (o) { o.l = clamp(c.sum / c.n, 2, Math.max(2, W - 2 - total)) + o.off; }); });
    return out;
  }

  function salary(o) {
    o = o || {};
    var W = clampW(o.width), narrow = W < 520, E = normEarnings(o.earnings), Y = E.years;
    if (!Y.length) return { svg: '', W: W, H: 0, years: [] };
    var first = Y[0].year, last = Y[Y.length - 1].year, ncol = last - first + 1, maxSum = 0;
    var sel = Y.some(function (y) { return y.year === o.selected; }) ? o.selected : last;
    Y.forEach(function (y) { maxSum = Math.max(maxSum, y.sum); });
    var tk = niceTicks(0, maxSum > 0 ? maxSum : 100000, 4), labs = tk.map(function (t) { return money(t, { short: true }); }), maxLab = 0;
    labs.forEach(function (t) { maxLab = Math.max(maxLab, t.length); });
    var left = Math.max(40, Math.ceil(maxLab * 7.2) + 10), right = 4, plotW = W - left - right, colW = plotW / ncol;
    var barW = Math.max(1.5, Math.min(40, colW * 0.64));
    function cx(year) { return left + (year - first + 0.5) * colW; }
    var plotTop = 26, plotH = narrow ? 200 : 240, plotBottom = plotTop + plotH, dmax = tk[tk.length - 1];
    function yOf(v) { return plotBottom - clamp(v, 0, dmax) / dmax * plotH; }
    var hid = nextId('mc-h'), body = '<defs><pattern id="' + hid + '" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="mc-hatch-bg" width="6" height="6"/><line class="mc-hatch-line" x1="0" y1="0" x2="0" y2="6"/></pattern></defs>';
    tk.forEach(function (t, k) {
      var y = yOf(t);
      body += '<line class="mc-gl' + (t === 0 ? ' mc-zero' : '') + '" x1="' + N(left) + '" y1="' + N(y) + '" x2="' + N(W - right) + '" y2="' + N(y) + '"/><text class="mc-ax" x="' + N(left - 8) + '" y="' + N(y + 4) + '" text-anchor="end">' + esc(labs[k]) + '</text>';
    });

    /* the change in total pay above each bar; where two would touch, the selected and the later year win */
    var size = narrow ? 11 : 12, boxes = [], label = {}, tops = Y.map(function (y) { return { year: y.year, x0: cx(y.year) - barW / 2, x1: cx(y.year) + barW / 2, top: yOf(y.sum) }; });
    Y.slice().reverse().sort(function (a, b) { return (b.year === sel) - (a.year === sel); }).forEach(function (y) {
      var t = y.partial ? (colW >= 62 ? 'Part year' : '') : y.changePct === null ? '' : pctSign(y.changePct, colW < 46);
      if (!t) return;
      var w = t.length * size * 0.58, c = clamp(cx(y.year), left + w / 2, W - w / 2), by = yOf(y.sum) - 7, b = { x0: c - w / 2, x1: c + w / 2, y0: by - size, y1: by + 2 };
      if (boxes.some(function (q) { return b.x0 < q.x1 + 1 && b.x1 > q.x0 - 1 && b.y0 < q.y1 && b.y1 > q.y0; })) return;
      if (tops.some(function (r) { return r.year !== y.year && r.x1 > b.x0 && r.x0 < b.x1 && r.top < b.y1; })) return;
      boxes.push(b);
      label[y.year] = '<text class="mc-val mc-halo' + (y.partial ? ' mc-val2' : '') + '" font-size="' + size + '" x="' + N(c) + '" y="' + N(by) + '" text-anchor="middle" data-x0="' + N(b.x0) + '" data-x1="' + N(b.x1) + '" data-y0="' + N(b.y0) + '" data-y1="' + N(b.y1) + '">' + esc(t) + '</text>';
    });

    var anyPart = false, hasShares = false;
    Y.forEach(function (y) {
      var x = cx(y.year) - barW / 2, cum = 0, g = '', on = y.year === sel;
      var segs = [{ v: y.base, cls: 'mc-b-base' }, { v: y.bonusCash, cls: 'mc-b-cash' }, { v: y.bonusShares, cls: 'mc-b-shares', fill: 'url(#' + hid + ')' }].filter(function (s) { return s.v > 0; });
      if (y.partial) anyPart = true;
      if (y.bonusShares > 0) hasShares = true;
      segs.forEach(function (s, q) {
        var yb = yOf(cum), yt = yOf(cum + s.v), top = q === segs.length - 1;
        if (yb - yt < 1) yt = yb - 1;
        if (!top && yb - yt > 3) yt += 2;
        var h = yb - yt, cls = 'mc-seg ' + s.cls + (y.partial ? ' mc-partial' : ''), fill = s.fill ? ' fill="' + esc(s.fill) + '"' : '';
        g += top ? '<path class="' + cls + '" d="' + topRound(x, yt, barW, h, 4) + '"' + fill + '/>' : '<rect class="' + cls + '" x="' + N(x) + '" y="' + N(yt) + '" width="' + N(barW) + '" height="' + N(h) + '"' + fill + '/>';
        cum += s.v;
      });
      var say = y.year + (y.partial ? ', part year' : '') + ': total pay ' + money(y.sum) + (y.changePct === null ? '' : ', ' + (y.changePct === 0 ? 'no change' : (y.changePct > 0 ? 'up ' : 'down ') + Math.abs(y.changePct) + '%'));
      body += '<g class="mc-bar' + (on ? ' mc-sel' : '') + '" data-year="' + esc(y.year) + '" role="button" tabindex="' + (on ? 0 : -1) + '" aria-pressed="' + on + '" aria-label="' + esc(say) + '"><title>' + esc(say) + '</title>' +
        '<rect class="mc-col" x="' + N(cx(y.year) - colW / 2) + '" y="' + N(plotTop - 20) + '" width="' + N(colW) + '" height="' + N(plotH + 46) + '" rx="8"/><g class="mc-segs">' + g + '</g>' + (label[y.year] || '') + '</g>';
    });

    /* years: two digits when four do not fit under every bar */
    var two = colW < 36 && colW >= 22;
    pickLabels(Y.map(function (y) { return { x: cx(y.year), text: two ? '\u2019' + String(y.year).slice(2) : String(y.year), idx: y.year }; }), two ? 1 : 6, false, 2, W - 2).forEach(function (b) {
      body += '<text class="mc-ax' + (b.idx === sel ? ' mc-ax-on' : '') + '" pointer-events="none" x="' + N(b.x) + '" y="' + N(plotBottom + 19) + '" text-anchor="middle">' + esc(b.text) + '</text>';
    });

    /* the roles: one line of arrows, each from its first month to the next role, on the same years as the bars */
    var roles = [], end = (last + 1) * 12, roleTop = plotBottom + 32, roleH = 0;
    E.steps.forEach(function (s) {
      var p = roles[roles.length - 1];
      if (p && p.title === s.title) return;
      if (p) p.to = s.from;
      roles.push({ title: s.title, from: s.from, to: end });
    });
    roles = roles.filter(function (r) { return r.title && Math.min(r.to, end) > Math.max(r.from, first * 12); });
    function rx(i) { return left + (clamp(i, first * 12, end) / 12 - first) * colW; }
    roles.forEach(function (r) { r.x0 = rx(r.from) + 2; r.x1 = Math.max(r.x0 + 3, rx(r.to) - 3); });
    var named = roleNames(roles, W, narrow ? 11 : 12), two2 = named.some(function (r) { return r.lines.length > 1; });
    if (roles.length) {
      var ay = roleTop + (two2 ? 13 : 0) + 22;
      roleH = ay + 14 - roleTop;
      roles.forEach(function (r) {
        var hd = Math.min(5, (r.x1 - r.x0) / 2);
        body += '<g class="mc-role" data-a="' + N(r.x0) + '" data-b="' + N(r.x1) + '"><title>' + esc(r.title + ', from ' + fmtMonth(r.from)) + '</title><path d="M' + N(r.x0) + ' ' + N(ay) + ' H' + N(r.x1) + ' M' + N(r.x1 - hd) + ' ' + N(ay - hd) + ' L' + N(r.x1) + ' ' + N(ay) + ' L' + N(r.x1 - hd) + ' ' + N(ay + hd) + '"/></g>';
      });
      named.forEach(function (r) {
        r.lines.forEach(function (s, k) {
          body += '<text class="mc-role-n" font-size="' + (narrow ? 11 : 12) + '" x="' + N(r.l + r.w / 2) + '" y="' + N(ay - 9 - (r.lines.length - 1 - k) * 13) + '" text-anchor="middle" data-l="' + N(r.l) + '" data-r="' + N(r.l + r.w) + '">' + esc(s) + '</text>';
        });
      });
    }
    var items = [{ kind: 'box', cls: 'mc-b-base', label: 'Base pay' }, { kind: 'box', cls: 'mc-b-cash', label: hasShares ? 'Bonus in cash' : 'Bonus' }];
    if (hasShares) items.push({ kind: 'box', cls: 'mc-b-shares', fill: 'url(#' + hid + ')', label: 'Bonus in shares' });
    if (anyPart) items.push({ kind: 'box', cls: 'mc-b-base mc-partial', label: 'Part year' });
    var legY = plotBottom + 32 + roleH, lg = legend(items, left, W - right, legY), H = legY + lg.h + 4;
    var svg = svgOpen(W, H, 'mc-salary', 'Pay by year', 'Pay for each year from ' + first + ' to ' + last + '. Choose a year to compare it with the year before. The arrows below show each role. A table of the same figures is available.', '').replace('role="img" tabindex="0"', 'role="group"') + body + lg.html + '</svg>';
    return { svg: svg, W: W, H: H, years: Y.map(function (y) { return { year: y.year, x: Math.round(cx(y.year) * 10) / 10 }; }) };
  }

  /* ---------- shared: index numbers and percentages only ---------- */
  var OVERVIEW_KEYS = { kind: 1, width: 1, shape: 1, months: 1, net: 1, savings: 1, property: 1 };
  var SALARY_KEYS = { kind: 1, width: 1, shape: 1, years: 1, total: 1, base: 1, change: 1, partial: 1 };

  function bad(msg) { var e = new TypeError('shared(): ' + msg); throw e; }
  function series(arr, len, name, needHundred) {
    if (!Array.isArray(arr) || arr.length !== len || len > 1200) bad(name + ' must be a list of ' + len + ' index numbers');
    var firstNz = null;
    arr.forEach(function (v) {
      if (v === null) return;
      if (typeof v !== 'number' || !isFinite(v) || Math.abs(v) > 10000 || Math.round(v * 10) / 10 !== v) bad(name + ' holds a value that is not an index number');
      if (firstNz === null && v !== 0) firstNz = v;
    });
    if (needHundred && firstNz !== null && firstNz !== 100) bad(name + ' is not an index series (the first value must be 100)');
    return arr;
  }
  function months(arr, name) {
    if (!Array.isArray(arr) || arr.length > 1200) bad(name + ' must be a list of months');
    return arr.map(function (m) { var i = typeof m === 'string' && /^\d{4}-\d{2}$/.test(m) ? monthIdx(m) : NaN; if (!fin(i)) bad(name + ' holds something that is not a month'); return i; });
  }
  function shapeInput(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) bad('needs an object');
    var src = {};
    Object.keys(o).forEach(function (k) { if (k !== 'shape') src[k] = o[k]; });
    if (o.shape != null) {
      if (typeof o.shape !== 'object' || Array.isArray(o.shape)) bad('shape must be an object');
      Object.keys(o.shape).forEach(function (k) { src[k] = o.shape[k]; });
    }
    var allowed = o.kind === 'salary' ? SALARY_KEYS : OVERVIEW_KEYS;
    if (o.kind !== 'salary' && o.kind !== 'overview') bad('kind must be overview or salary');
    Object.keys(src).forEach(function (k) { if (!allowed[k]) bad('"' + String(k).slice(0, 20) + '" is not part of the shape form'); });
    return src;
  }

  function sharedOverview(s, W) {
    var mi = months(s.months, 'months'), n = mi.length, i;
    for (i = 1; i < n; i++) if (mi[i] <= mi[i - 1]) bad('months must be in order');
    if (!n) return { svg: '' };
    var net = series(s.net, n, 'net', true), sav = s.savings != null ? series(s.savings, n, 'savings', false) : null, prop = s.property != null ? series(s.property, n, 'property', false) : null;
    // Savings and property are parts of net worth on its scale. Requiring them to add up keeps the lines honest and refuses amounts.
    if (!sav !== !prop) bad('savings and property belong together');
    if (sav) net.forEach(function (v, k) {
      if (v === null ? sav[k] !== null || prop[k] !== null : sav[k] === null || prop[k] === null || Math.abs(sav[k] + prop[k] - v) > 0.25) bad('savings and property must add up to net');
    });
    var narrow = W < 520;
    var hEnd = mi[n - 1], h0 = mi[0];
    var lo = 0, hi = 100;
    [net, sav, prop].forEach(function (a) { if (a) a.forEach(function (v) { if (v !== null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }); });
    var ticks = niceTicks(lo, hi, 4), dmin = ticks[0], dmax = ticks[ticks.length - 1];
    var labs = ticks.map(function (t) { return String(Math.round(t * 10) / 10); }), maxLab = 0;
    labs.forEach(function (t) { maxLab = Math.max(maxLab, t.length); });
    var left = Math.max(36, Math.ceil(maxLab * 7.2) + 14), right = 14, plotW = W - left - right;
    var plotTop = 12, plotH = narrow ? 200 : 260, plotBottom = plotTop + plotH;
    function xOf(m) { return hEnd === h0 ? left + plotW / 2 : left + (m - h0) / (hEnd - h0) * plotW; }
    function yOf(v) { return plotTop + (dmax - clamp(v, dmin, dmax)) / (dmax - dmin) * plotH; }
    function runsOf(arr, idxs) {
      var out = [], cur = null;
      arr.forEach(function (v, k) {
        if (v === null) { cur = null; return; }
        var p = { x: xOf(idxs[k]), y: yOf(v), m: idxs[k] };
        if (cur && cur[cur.length - 1].m === idxs[k] - 1) cur.push(p); else { cur = [p]; out.push(cur); }
      });
      return out;
    }
    function drawLine(arr, cls) {
      var out = '';
      runsOf(arr, mi).forEach(function (r) {
        if (r.length === 1) out += '<circle class="' + cls + '-dot" cx="' + N(r[0].x) + '" cy="' + N(r[0].y) + '" r="3.5"/>';
        else out += '<path class="' + cls + '" d="M' + r.map(function (p) { return P(p.x, p.y); }).join(' L') + '"/>';
      });
      return out;
    }
    var body = '';
    ticks.forEach(function (t, k) {
      var y = yOf(t);
      body += '<line class="mc-gl' + (t === 0 ? ' mc-zero' : '') + '" x1="' + N(left) + '" y1="' + N(y) + '" x2="' + N(W - right) + '" y2="' + N(y) + '"/><text class="mc-ax" x="' + N(left - 8) + '" y="' + N(y + 4) + '" text-anchor="end">' + esc(labs[k]) + '</text>';
    });
    if (prop) body += drawLine(prop, 'mc-l-prop');
    if (sav) body += drawLine(sav, 'mc-l-save');
    body += drawLine(net, 'mc-l-net');
    var span = hEnd - h0, cands = [], seen = {};
    function addC(m) { if (seen[m]) return; seen[m] = 1; cands.push({ x: xOf(m), text: m === h0 || m === hEnd ? fmtMonth(m) : span > 60 ? String(Math.floor(m / 12)) : fmtMonth(m), idx: m }); }
    addC(h0);
    for (var c = h0 + 1; c < hEnd; c++) { if (span > 60 && c % 12 !== 0) continue; addC(c); }
    addC(hEnd);
    cands.sort(function (a, b) { return a.x - b.x; });
    pickLabels(cands, 12, true, left, W - right).forEach(function (b) {
      body += '<line class="mc-tickm" x1="' + N(b.x) + '" y1="' + N(plotBottom) + '" x2="' + N(b.x) + '" y2="' + N(plotBottom + 4) + '"/><text class="mc-ax" x="' + N(b.x) + '" y="' + N(plotBottom + 19) + '" text-anchor="' + esc(b.anchor) + '">' + esc(b.text) + '</text>';
    });
    var items = [{ kind: 'line', cls: 'mc-l-net', label: 'Net worth' }];
    if (sav) items.push({ kind: 'line', cls: 'mc-l-save', label: 'Savings and investments' });
    if (prop) items.push({ kind: 'line', cls: 'mc-l-prop', label: 'Property and set aside' });
    var legY = plotBottom + 30, lg = legend(items, left, W - right, legY), capY = legY + lg.h + 14, H = capY + 10;
    var caption = sav ? 'Index: net worth in the first month = 100' : 'Index: first month = 100';
    var months2 = [];
    for (i = 0; i < n; i++) months2.push({ month: idxMonth(mi[i]), x: Math.round(xOf(mi[i]) * 10) / 10 });
    var out = svgOpen(W, H, 'mc-shared mc-overview', 'Shape of net worth over time, as an index', caption + '. The picture shows the trend only. Dollar amounts are not included.', ' data-y0="' + N(plotTop) + '" data-y1="' + N(plotBottom) + '"') +
      '<rect class="mc-hit" x="' + N(left) + '" y="' + N(plotTop) + '" width="' + N(plotW) + '" height="' + N(plotH) + '"/>' + body + lg.html +
      '<text class="mc-cap" x="' + N(left) + '" y="' + N(capY) + '">' + esc(caption) + '</text></svg>';
    return { svg: out, months: months2 };
  }

  function sharedSalary(s, W) {
    var yi = Array.isArray(s.years) ? s.years : bad('years must be a list'), n = yi.length, i;
    if (n > 200) bad('too many years');
    yi.forEach(function (y) { if (typeof y !== 'number' || Math.floor(y) !== y || y < 1900 || y > 2400) bad('years holds something that is not a year'); });
    for (i = 1; i < n; i++) if (yi[i] <= yi[i - 1]) bad('years must be in order');
    if (!n) return { svg: '' };
    var total = series(s.total, n, 'total', true), base = s.base != null ? series(s.base, n, 'base', false) : null;
    if (base) base.forEach(function (v, k) { if (v !== null && (total[k] === null || v > total[k] + 0.15)) bad('base is part of total, so it cannot be higher'); });
    var chg = s.change == null ? null : s.change, part = s.partial == null ? null : s.partial;
    if (chg) { if (!Array.isArray(chg) || chg.length !== n) bad('change must be a list of percentages'); chg.forEach(function (v) { if (v !== null && (typeof v !== 'number' || !isFinite(v) || Math.abs(v) > 100000 || Math.round(v * 10) / 10 !== v)) bad('change holds a value that is not a percentage'); }); }
    if (part) { if (!Array.isArray(part) || part.length !== n) bad('partial must be a list of true or false'); part.forEach(function (v) { if (typeof v !== 'boolean') bad('partial must be a list of true or false'); }); }
    var narrow = W < 520, first = yi[0], last = yi[n - 1], ncol = last - first + 1;
    var hi = 100;
    [total, base].forEach(function (a) { if (a) a.forEach(function (v) { if (v !== null) hi = Math.max(hi, v); }); });
    var ticks = niceTicks(0, hi, 4), dmax = ticks[ticks.length - 1];
    var labs = ticks.map(function (t) { return String(Math.round(t * 10) / 10); }), maxLab = 0;
    labs.forEach(function (t) { maxLab = Math.max(maxLab, t.length); });
    var left = Math.max(36, Math.ceil(maxLab * 7.2) + 14), right = 14, plotW = W - left - right, colW = plotW / ncol, barW = Math.max(1.5, Math.min(24, colW * 0.7));
    var headroom = 34, plotTop = 8, plotH = (narrow ? 190 : 230) + headroom, plotBottom = plotTop + plotH;
    function cx(y) { return left + (y - first + 0.5) * colW; }
    function yOf(v) { return plotBottom - clamp(v, 0, dmax) / dmax * (plotH - headroom); }
    var body = '';
    ticks.forEach(function (t, k) {
      var y = yOf(t);
      body += '<line class="mc-gl' + (t === 0 ? ' mc-zero' : '') + '" x1="' + N(left) + '" y1="' + N(y) + '" x2="' + N(W - right) + '" y2="' + N(y) + '"/><text class="mc-ax" x="' + N(left - 8) + '" y="' + N(y + 4) + '" text-anchor="end">' + esc(labs[k]) + '</text>';
    });
    var rects = [];
    yi.forEach(function (y, k) {
      if (total[k] === null || total[k] <= 0) return;
      var top = yOf(total[k]), x = cx(y) - barW / 2, h = Math.max(1, plotBottom - top);
      body += '<g class="mc-bar" data-year="' + esc(y) + '"><title>' + esc(y + (part && part[k] ? ' \u00b7 Part year' : '') + ' \u00b7 Index ' + total[k] + (chg && chg[k] !== null ? ' \u00b7 ' + (chg[k] > 0 ? '+' : chg[k] < 0 ? MINUS : '') + Math.abs(chg[k]) + '% on the year before' : '')) + '</title><path class="mc-seg mc-b-base' + (part && part[k] ? ' mc-partial' : '') + '" d="' + topRound(x, top, barW, h, 4) + '"/></g>';
      rects.push({ x0: x, x1: x + barW, top: top, year: y });
    });
    if (base) {
      var pts = [];
      yi.forEach(function (y, k) { if (base[k] !== null) pts.push({ x: cx(y), y: yOf(base[k]), k: k }); });
      var d = '', prev = null;
      pts.forEach(function (p) { d += (prev && p.k === prev.k + 1 ? ' L' : ' M') + P(p.x, p.y); prev = p; });
      if (pts.length) body += '<path class="mc-l-net" d="' + d.trim() + '"/>' + pts.map(function (p) { return '<circle class="mc-dot-net" cx="' + N(p.x) + '" cy="' + N(p.y) + '" r="' + (colW > 9 ? 3 : 2) + '"/>'; }).join('');
    }
    /* labels: latest, highest, first; index and the change on the year */
    var hiK = 0;
    for (i = 0; i < n; i++) if ((total[i] === null ? -Infinity : total[i]) > (total[hiK] === null ? -Infinity : total[hiK])) hiK = i;
    var order = [n - 1, hiK, 0], chosen = [], boxes = [];
    order.forEach(function (k) { if (chosen.indexOf(k) < 0 && total[k] !== null) chosen.push(k); });
    chosen.forEach(function (k) {
      var lines = [String(total[k])];
      if (chg && chg[k] !== null) lines.push((chg[k] > 0 ? '+' : chg[k] < 0 ? MINUS : '') + Math.abs(chg[k]) + '%');
      if (part && part[k]) lines.push('Part year');
      var w = Math.max.apply(null, lines.map(function (t) { return tw(t, 12); })) + 2, h = lines.length * 14;
      var c = clamp(cx(yi[k]), left + w / 2, W - 4 - w / 2), by = yOf(total[k]) - 6, moved = true, tries = 0;
      while (moved && tries++ < 6) { moved = false; rects.forEach(function (r) { if (r.year === yi[k]) return; if (r.x1 > c - w / 2 && r.x0 < c + w / 2 && r.top < by + 2) { by = r.top - 6; moved = true; } }); }
      var box = { x0: c - w / 2, x1: c + w / 2, y0: by - h + 2 - (lines.length - 1) * 14 + (lines.length - 1) * 14, y1: by + 2 };
      box.y0 = by - (lines.length - 1) * 14 - 12;
      if (box.y0 < plotTop - 4) return;
      for (var q = 0; q < boxes.length; q++) { var b = boxes[q]; if (box.x0 < b.x1 + 4 && box.x1 > b.x0 - 4 && box.y0 < b.y1 && box.y1 > b.y0) return; }
      boxes.push(box);
      lines.forEach(function (t, q2) { body += '<text class="mc-val mc-halo' + (q2 ? ' mc-val2' : '') + '" x="' + N(c) + '" y="' + N(by - (lines.length - 1 - q2) * 14) + '" text-anchor="middle" data-x0="' + N(box.x0) + '" data-x1="' + N(box.x1) + '">' + esc(t) + '</text>'; });
    });
    var cands = yi.map(function (y) { return { x: cx(y), text: String(y), idx: y }; });
    pickLabels(cands, 10, false, 2, W - 2).forEach(function (b) {
      body += '<line class="mc-tickm" x1="' + N(b.x) + '" y1="' + N(plotBottom) + '" x2="' + N(b.x) + '" y2="' + N(plotBottom + 4) + '"/><text class="mc-ax" x="' + N(b.x) + '" y="' + N(plotBottom + 19) + '" text-anchor="middle">' + esc(b.text) + '</text>';
    });
    var items = [{ kind: 'box', cls: 'mc-b-base', label: 'Total pay' }];
    if (base) items.push({ kind: 'line', cls: 'mc-l-net', label: 'Base pay' });
    var legY = plotBottom + 30, lg = legend(items, left, W - right, legY), caption = 'Index: first year = 100', capY = legY + lg.h + 14, H = capY + 10;
    var out = svgOpen(W, H, 'mc-shared mc-salary', 'Shape of pay by year, as an index', caption + '. The picture shows the trend and percentages only. Dollar amounts are not included.', ' data-y0="' + N(plotTop) + '" data-y1="' + N(plotBottom) + '"') +
      '<rect class="mc-hit" x="' + N(left) + '" y="' + N(plotTop) + '" width="' + N(plotW) + '" height="' + N(plotH) + '"/>' + body + lg.html + '<text class="mc-cap" x="' + N(left) + '" y="' + N(capY) + '">' + esc(caption) + '</text></svg>';
    return { svg: out, years: yi.map(function (y) { return { year: y, x: Math.round(cx(y) * 10) / 10 }; }) };
  }

  function shared(o) {
    var s = shapeInput(o), W = clampW(o.width), r = o.kind === 'salary' ? sharedSalary(s, W) : sharedOverview(s, W);
    if (r.svg.indexOf('$') >= 0) bad('an amount reached the picture');
    return r;
  }

  /* ---------- tables ---------- */
  function tbl(caption, head, rows, cls) {
    return '<div class="mc-table-wrap" role="region" tabindex="0" aria-label="' + esc(caption) + '"><table class="mc-table ' + esc(cls || '') + '"><caption>' + esc(caption) + '</caption><thead><tr>' +
      head.map(function (h, k) { return '<th scope="col"' + (k ? ' class="mc-n"' : '') + '>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }
  function td(t, cls) { return '<td' + (cls ? ' class="' + esc(cls) + '"' : '') + '>' + esc(t) + '</td>'; }

  function table(o) {
    o = o || {};
    if (o.kind === 'property') {
      var p = o, parts = [['Paid from cash', cents(p.paidCash)], ['Paid from CPF', cents(p.paidCpf)], ['Set aside, not yet paid', cents(p.setAside)], ['Bank loan', cents(p.loan)]];
      var sum = parts.reduce(function (a, q) { return a + q[1]; }, 0), price = cents(p.price), whole = Math.max(price, sum);
      if (!(whole > 0)) return '';
      if (price > sum) parts.push(['Still to pay', price - sum]);
      return tbl('Property: how the price is covered', ['Part', 'Share of price', 'Amount'], parts.filter(function (q) { return q[1] > 0; }).map(function (q) {
        return '<tr><th scope="row">' + esc(q[0]) + '</th>' + td(pctText2(pct(q[1], whole)), 'mc-n') + td(money(q[1]), 'mc-n') + '</tr>';
      }));
    }
    if (o.kind === 'salary') {
      var E = normEarnings(o.earnings);
      if (!E.years.length) return '';
      var yr = E.years.slice().reverse().map(function (y) {
        return '<tr><th scope="row">' + esc(y.year + (y.partial ? ' (part year)' : '')) + '</th>' + td(money(y.base), 'mc-n') + td(money(y.bonusCash), 'mc-n') + td(money(y.bonusShares), 'mc-n') + td(money(y.sum), 'mc-n') +
          td(y.partial || y.changePct == null ? '\u2013' : (y.changePct > 0 ? '+' : y.changePct < 0 ? MINUS : '') + Math.abs(Math.round(y.changePct * 10) / 10) + '%', 'mc-n') + '</tr>';
      });
      var out = tbl('Pay by year', ['Year', 'Base pay', 'Bonus in cash', 'Bonus in shares', 'Total', 'Change on the year before'], yr);
      if (E.steps.length) out += tbl('Monthly base pay', ['From', 'Monthly base pay', 'Role'], E.steps.slice().reverse().map(function (s) {
        return '<tr><th scope="row">' + esc(fmtMonth(s.from)) + '</th>' + td(money(s.monthly), 'mc-n') + td(s.title || '\u2013') + '</tr>';
      }));
      return out;
    }
    /* overview */
    var rows = normHistory(o.history), rec = rows.filter(function (r) { return r.ok; });
    if (!rec.length) return '';
    var h0 = rec[0].i, hEnd = rec[rec.length - 1].i;
    var byI = {};
    rows.forEach(function (r) { byI[r.i] = r; });
    var trs = [], was = null;
    for (var i = h0; i <= hEnd; i++) {
      var r = byI[i];
      trs.push(r && r.ok ? '<tr><th scope="row">' + esc(fmtMonth(i)) + '</th>' + td(money(r.cash), 'mc-n') + td(money(r.home), 'mc-n') + td(money(r.top), 'mc-n') + td(was ? money(r.top - was.top, { sign: true }) : '\u2013', 'mc-n') + '</tr>' :
        '<tr><th scope="row">' + esc(fmtMonth(i)) + '</th><td colspan="4" class="mc-miss">Not recorded</td></tr>');
      if (r && r.ok) was = r;
    }
    var out2 = tbl('Net worth by month', ['Month', cashName(rec), 'Home', 'Net worth', 'Change'], trs.reverse());
    return out2;
  }

  /* ---------- readout: pointer, touch and arrow keys; one crosshair ---------- */
  function attachReadout(svg, o) {
    if (!svg || typeof svg.addEventListener !== 'function') return function () {};
    o = o || {};
    var items = Array.isArray(o.months) ? o.months : Array.isArray(o.years) ? o.years : [];
    var xs = items.map(function (m) { return m && fin(m.x) ? m.x : 0; });
    var cb = typeof o.onMove === 'function' ? o.onMove : function () {};
    var cur = null, line = null, NS = 'http://www.w3.org/2000/svg';
    var y0 = +svg.getAttribute('data-y0') || 0, y1 = +svg.getAttribute('data-y1') || 0;

    function nearest(x) {
      var a = 0, b = xs.length - 1;
      if (b < 0) return null;
      while (a < b) { var m = (a + b) >> 1; if (xs[m] < x) a = m + 1; else b = m; }
      if (a > 0 && Math.abs(xs[a - 1] - x) <= Math.abs(xs[a] - x)) a--;
      return a;
    }
    function show(i) {
      if (i === cur) return;
      cur = i;
      if (i === null) { if (line) line.setAttribute('visibility', 'hidden'); }
      else {
        if (!line) { line = svg.ownerDocument.createElementNS(NS, 'line'); line.setAttribute('class', 'mc-cross'); line.setAttribute('pointer-events', 'none'); svg.appendChild(line); }
        line.setAttribute('x1', String(xs[i])); line.setAttribute('x2', String(xs[i])); line.setAttribute('y1', String(y0)); line.setAttribute('y2', String(y1)); line.setAttribute('visibility', 'visible');
      }
      cb(i);
    }
    function fromEvent(e) {
      var r = svg.getBoundingClientRect(), vb = svg.viewBox && svg.viewBox.baseVal, vw = vb && vb.width ? vb.width : r.width;
      return (e.clientX - r.left) * (vw / (r.width || 1));
    }
    function onMove(e) { show(nearest(fromEvent(e))); }
    function onLeave(e) { if (e.pointerType === 'mouse') show(null); }
    function onKey(e) {
      if (e.target !== svg || !items.length) return;
      var k = e.key, n = items.length, next = cur;
      if (k === 'ArrowRight') next = cur === null ? 0 : Math.min(n - 1, cur + 1);
      else if (k === 'ArrowLeft') next = cur === null ? n - 1 : Math.max(0, cur - 1);
      else if (k === 'Home') next = 0;
      else if (k === 'End') next = n - 1;
      else if (k === 'Escape') next = null;
      else return;
      e.preventDefault();
      show(next);
    }
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerdown', onMove);
    svg.addEventListener('pointerleave', onLeave);
    svg.addEventListener('keydown', onKey);
    return function detach() {
      svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerdown', onMove);
      svg.removeEventListener('pointerleave', onLeave);
      svg.removeEventListener('keydown', onKey);
      if (line && line.parentNode) line.parentNode.removeChild(line);
      line = null; cur = null;
    };
  }

  return { overview: overview, mix: mix, propertyBar: propertyBar, salary: salary, shared: shared, table: table, money: money, attachReadout: attachReadout, esc: esc, niceTicks: niceTicks };
});
