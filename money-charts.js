/* Altitude money charts. Drawing only: the numbers come from money-calc.js (docs/money-contract.md), the design is in
 * docs/money-ui.md. Every function is pure: data in, SVG or HTML text out. Nothing here reads the page, storage or a clock.
 *
 *   overview({history, forecast, markers, width, range, now})  -> {svg, W, H, months, markers}
 *   propertyBar({paidCash, paidCpf, setAside, loan, price})     -> html
 *   salary({earnings, width})                                    -> {svg, W, H, years}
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
      map[i] = { i: i, ok: ok, liquid: ok ? r.liquid : null, top: ok ? r.total : null };
    });
    return Object.keys(map).map(Number).sort(function (a, b) { return a - b; }).map(function (k) { return map[k]; });
  }
  function fval(x) { if (x == null) return NaN; if (typeof x === 'number') return x; if (typeof x === 'object') return x.total; return NaN; }
  function normForecast(f, lastRec) {
    if (!f || typeof f !== 'object' || !Array.isArray(f.months) || !Array.isArray(f.low) || !Array.isArray(f.mid) || !Array.isArray(f.high)) return null;
    var pts = [], prev = lastRec;
    for (var k = 0; k < f.months.length; k++) {
      var i = monthIdx(f.months[k]);
      if (!fin(i)) break;
      if (i <= prev) continue;
      var a = fval(f.low[k]), b = fval(f.mid[k]), c = fval(f.high[k]);
      if (!fin(a) || !fin(b) || !fin(c)) break;
      pts.push({ i: i, low: Math.min(a, b, c), mid: b, high: Math.max(a, b, c) });
      prev = i;
    }
    return pts.length ? pts : null;
  }
  function normMarkers(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    list.forEach(function (m) {
      if (!m || typeof m !== 'object') return;
      var i = monthIdx(m.month);
      if (!fin(i)) return;
      var icon = /^[a-z0-9-]{1,24}$/.test(String(m.icon)) ? String(m.icon) : 'star';
      out.push({ id: String(m.id == null ? '' : m.id).slice(0, 80), i: i, icon: icon, label: clip(m.label, 60), kind: m.kind === 'property' ? 'property' : 'career' });
    });
    return out;
  }

  var EMPTY_OVERVIEW = function (W) { return { svg: '', W: W, H: 0, months: [], markers: [] }; };

  function overview(o) {
    o = o || {};
    var W = clampW(o.width), narrow = W < 520;
    var rows = normHistory(o.history);
    var rec = rows.filter(function (r) { return r.ok; });
    if (!rec.length) return EMPTY_OVERVIEW(W);
    var nowI = monthIdx(o.now), lastRec = rec[rec.length - 1].i;
    var hEnd = Math.max(rows[rows.length - 1].i, fin(nowI) ? nowI : -Infinity);
    var range = o.range === '1y' || o.range === '5y' ? o.range : 'all';
    var h0 = range === '1y' ? Math.max(rows[0].i, hEnd - 11) : range === '5y' ? Math.max(rows[0].i, hEnd - 59) : rows[0].i;
    h0 = Math.min(h0, lastRec);
    var fc = normForecast(o.forecast, lastRec);
    var lastRow = rec[rec.length - 1];
    var fcEnd = fc ? fc[fc.length - 1].i : hEnd;

    var vis = rows.filter(function (r) { return r.i >= h0 && r.i <= hEnd; });
    var negMode = vis.some(function (r) { return r.ok && (r.liquid < 0 || r.top < 0 || r.top - r.liquid < 0); });

    /* y scale */
    var lo = 0, hi = 0;
    vis.forEach(function (r) { if (!r.ok) return; lo = Math.min(lo, r.top, r.liquid); hi = Math.max(hi, r.top, r.liquid); });
    if (fc) fc.forEach(function (p) { lo = Math.min(lo, p.low); hi = Math.max(hi, p.high); });
    if (hi === lo) hi = lo + 100000;
    var ticks = niceTicks(lo, hi, 4), dmin = ticks[0], dmax = ticks[ticks.length - 1];
    var tickLabels = ticks.map(function (t) { return money(t, { short: true }); });
    var maxLab = 0;
    tickLabels.forEach(function (t) { maxLab = Math.max(maxLab, t.length); });
    var left = Math.max(40, Math.ceil(maxLab * 7.2) + 14), right = 14, plotW = W - left - right;

    /* markers: lanes on the strip */
    var domEnd = Math.max(hEnd, fcEnd), mk = normMarkers(o.markers).filter(function (m) { return m.i >= h0 && m.i <= domEnd; });

    /* x scale: history gets the left half and the forecast the right half whenever there is a forecast */
    var hw = fc ? plotW / 2 : plotW, mid = left + hw;
    function xOf(i) {
      if (i <= hEnd) {
        if (hEnd === h0) return fc ? mid : left + plotW / 2;
        return left + (i - h0) / (hEnd - h0) * hw;
      }
      if (fcEnd <= hEnd) return mid;
      return mid + (i - hEnd) / (fcEnd - hEnd) * (plotW - hw);
    }
    mk.forEach(function (m) { m.x = xOf(m.i); });
    mk.sort(function (a, b) { return a.x - b.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
    var laneEnd = [-Infinity, -Infinity, -Infinity];
    mk.forEach(function (m) {
      var l = 0;
      while (l < 2 && m.x - 13 < laneEnd[l]) l++;
      m.lane = l;
      laneEnd[l] = m.x + 13;
    });
    var lanes = mk.length ? Math.max.apply(null, mk.map(function (m) { return m.lane; })) + 1 : 0;
    var lane0 = mk.filter(function (m) { return m.lane === 0; });
    lane0.forEach(function (m, q) {
      var next = lane0[q + 1], room = (next ? next.x - 13 - 6 : W - 4) - (m.x + 11 + 5);
      var w = tw(m.label, 13);
      m.showLabel = !!m.label && w <= room;
      if (m.showLabel) { m.lx0 = m.x + 16; m.lx1 = m.lx0 + w; }
    });

    var stripH = lanes ? lanes * 26 + 6 : 0;
    var plotTop = stripH + 10, plotH = narrow ? 220 : 280, plotBottom = plotTop + plotH;
    function yOf(v) { return plotTop + (dmax - clamp(v, dmin, dmax)) / (dmax - dmin) * plotH; }
    var y0 = yOf(0);

    /* x axis labels */
    var cands = [], seen = {}, span = domEnd - h0;
    function addCand(i) { if (seen[i]) return; seen[i] = 1; cands.push({ x: xOf(i), text: i === h0 || i === domEnd ? fmtMonth(i) : span > 60 ? String(Math.floor(i / 12)) : fmtMonth(i), idx: i }); }
    addCand(h0);
    for (var ci = h0 + 1; ci < domEnd; ci++) { if (span > 60 && ci % 12 !== 0) continue; addCand(ci); }
    addCand(domEnd);
    cands.sort(function (a, b) { return a.x - b.x; });
    var xl = pickLabels(cands, 12, true, left, W - right);

    /* runs of consecutive recorded months */
    var runs = [], cur = null;
    vis.forEach(function (r) {
      if (!r.ok) { cur = null; return; }
      var p = { i: r.i, x: xOf(r.i), yl: yOf(r.liquid), yt: yOf(r.top), liquid: r.liquid, top: r.top };
      if (cur && cur[cur.length - 1].i === r.i - 1) cur.push(p); else { cur = [p]; runs.push(cur); }
    });

    var body = '';
    /* gridlines and y labels */
    ticks.forEach(function (t, k) {
      var y = yOf(t);
      body += '<line class="mc-gl' + (t === 0 ? ' mc-zero' : '') + '" x1="' + N(left) + '" y1="' + N(y) + '" x2="' + N(W - right) + '" y2="' + N(y) + '"/>';
      body += '<text class="mc-ax" x="' + N(left - 8) + '" y="' + N(y + 4) + '" text-anchor="end">' + esc(tickLabels[k]) + '</text>';
    });
    /* forecast first, so the history sits on top of it */
    if (fc) {
      var s0 = rec[rec.length - 1], xs = xOf(lastRec), ys = yOf(s0.top);
      var lowP = [P(xs, ys)], highP = [], midP = ['M' + P(xs, ys)];
      fc.forEach(function (p) { var x = xOf(p.i); lowP.push(P(x, yOf(p.low))); highP.push(P(x, yOf(p.high))); midP.push('L' + P(x, yOf(p.mid))); });
      highP.reverse();
      body += '<path class="mc-band" d="M' + lowP.join(' L') + ' L' + highP.join(' L') + ' L' + P(xs, ys) + ' Z"/>';
      body += '<path class="mc-mid" d="' + midP.join(' ') + '"/>';
    }
    /* history */
    runs.forEach(function (run) {
      var n = run.length;
      if (!negMode) {
        if (n === 1) {
          var q = run[0];
          body += '<rect class="mc-a-save" x="' + N(q.x - 4) + '" y="' + N(Math.min(y0, q.yl)) + '" width="8" height="' + N(Math.abs(y0 - q.yl)) + '"/>';
          body += '<rect class="mc-a-prop" x="' + N(q.x - 4) + '" y="' + N(Math.min(q.yl, q.yt)) + '" width="8" height="' + N(Math.abs(q.yl - q.yt)) + '"/>';
        } else {
          var bl = 'M' + P(run[0].x, y0), gd = 'M' + P(run[0].x, run[0].yt), k;
          run.forEach(function (p) { bl += ' L' + P(p.x, p.yl); gd += ' L' + P(p.x, p.yt); });
          bl += ' L' + P(run[n - 1].x, y0) + ' Z';
          for (k = n - 1; k >= 0; k--) gd += ' L' + P(run[k].x, run[k].yl);
          gd += ' Z';
          body += '<path class="mc-a-save" d="' + bl + '"/><path class="mc-a-prop" d="' + gd + '"/>';
        }
      }
    });
    runs.forEach(function (run) {
      var n = run.length;
      if (n === 1) {
        body += '<circle class="mc-dot-net" cx="' + N(run[0].x) + '" cy="' + N(run[0].yt) + '" r="4"/>';
        if (negMode) body += '<circle class="mc-dot-save" cx="' + N(run[0].x) + '" cy="' + N(run[0].yl) + '" r="3.5"/>';
        return;
      }
      if (negMode) body += '<path class="mc-l-save" d="M' + run.map(function (p) { return P(p.x, p.yl); }).join(' L') + '"/>';
      body += '<path class="mc-l-net" d="M' + run.map(function (p) { return P(p.x, p.yt); }).join(' L') + '"/>';
    });
    /* today */
    var tx = xOf(fin(nowI) ? clamp(nowI, h0, hEnd) : hEnd);
    body += '<line class="mc-today" x1="' + N(tx) + '" y1="' + N(plotTop) + '" x2="' + N(tx) + '" y2="' + N(plotBottom) + '"/>';
    var todayRight = tx + 6 + tw('Today', 12) <= W - right;
    body += '<text class="mc-ax mc-halo" x="' + N(todayRight ? tx + 6 : tx - 6) + '" y="' + N(plotTop + 13) + '" text-anchor="' + (todayRight ? 'start' : 'end') + '">Today</text>';

    /* x labels */
    xl.forEach(function (b) {
      body += '<line class="mc-tickm" x1="' + N(b.x) + '" y1="' + N(plotBottom) + '" x2="' + N(b.x) + '" y2="' + N(plotBottom + 4) + '"/>';
      body += '<text class="mc-ax" x="' + N(b.x) + '" y="' + N(plotBottom + 19) + '" text-anchor="' + esc(b.anchor) + '">' + esc(b.text) + '</text>';
    });

    /* markers */
    var mkOut = '';
    mk.forEach(function (m) {
      var cy = 15 + m.lane * 26;
      mkOut += '<line class="mc-mk-tick" x1="' + N(m.x) + '" y1="' + N(cy + 11) + '" x2="' + N(m.x) + '" y2="' + N(plotTop) + '"/>';
    });
    mk.forEach(function (m) {
      var cy = 15 + m.lane * 26, name = m.label || 'Moment';
      mkOut += '<g class="mc-mk mc-mk-' + esc(m.kind) + '" data-id="' + esc(m.id) + '" tabindex="0" role="button" aria-label="' + esc(name + ', ' + fmtMonth(m.i)) + '"><title>' + esc(name + ' \u00b7 ' + fmtMonth(m.i)) + '</title>' +
        '<circle class="mc-mk-hit" cx="' + N(m.x) + '" cy="' + N(cy) + '" r="20"/><circle class="mc-mk-dot" cx="' + N(m.x) + '" cy="' + N(cy) + '" r="11"/>' +
        '<use class="mc-mk-ico" href="#i-' + esc(m.icon) + '" x="' + N(m.x - 7) + '" y="' + N(cy - 7) + '" width="14" height="14"/>' +
        (m.showLabel ? '<text class="mc-mk-lbl" data-x0="' + N(m.lx0) + '" data-x1="' + N(m.lx1) + '" x="' + N(m.lx0) + '" y="' + N(cy + 4.5) + '">' + esc(m.label) + '</text>' : '') + '</g>';
    });

    /* legend */
    var legY = plotBottom + 30, items = [{ kind: negMode ? 'line' : 'box', cls: negMode ? 'mc-l-save' : 'mc-a-save', label: 'Savings and investments ' + money(lastRow.liquid, { short: true }) }];
    if (!negMode) items.push({ kind: 'box', cls: 'mc-a-prop', label: 'Property and set aside ' + money(lastRow.top - lastRow.liquid, { short: true }) });
    items.push({ kind: 'line', cls: 'mc-l-net', label: 'Net worth ' + money(lastRow.top, { short: true }) });
    if (fc) items.push({ kind: 'box', cls: 'mc-band', label: 'Forecast, low to high' });
    var lg = legend(items, left, W - right, legY), H = legY + lg.h + 4;

    /* months for the readout */
    var months = [], fcMap = {};
    if (fc) fc.forEach(function (p) { fcMap[p.i] = 1; });
    for (var mi = h0; mi <= hEnd; mi++) months.push({ month: idxMonth(mi), x: Math.round(xOf(mi) * 10) / 10, planned: !!fcMap[mi] });
    if (fc) fc.forEach(function (p) { if (p.i > hEnd) months.push({ month: idxMonth(p.i), x: Math.round(xOf(p.i) * 10) / 10, planned: true }); });

    var label = 'Net worth over time', desc = 'From ' + fmtMonth(h0) + ' to ' + fmtMonth(hEnd) + '. Latest recorded month ' + fmtMonth(lastRec) + ': savings and investments ' + money(lastRow.liquid) +
      ', property and set aside ' + money(lastRow.top - lastRow.liquid) + ', net worth ' + money(lastRow.top) + '.' + (fc ? ' A forecast follows, from low to high.' : '') + ' A table of the same figures is available.';
    var svg = svgOpen(W, H, 'mc-overview', label, desc, ' data-y0="' + N(plotTop) + '" data-y1="' + N(plotBottom) + '"') +
      '<rect class="mc-hit" x="' + N(left) + '" y="' + N(plotTop) + '" width="' + N(plotW) + '" height="' + N(plotH) + '"/>' +
      body + mkOut + lg.html + '</svg>';
    return { svg: svg, W: W, H: H, months: months, markers: mk.map(function (m) { return { id: m.id, x: Math.round(m.x * 10) / 10 }; }) };
  }

  /* ---------- property bar ---------- */
  function cents(v) { return fin(v) && v > 0 ? v : 0; }
  function pct(part, whole) {
    if (!(whole > 0) || !(part > 0)) return 0;
    return part / whole * 100;
  }
  function pctText(p) { return p > 0 && p < 1 ? '<1%' : Math.round(p) + '%'; }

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
    var cid = nextId('mc-c'), x = 0, rects = '', sr = [];
    parts.forEach(function (p) {
      if (!(p.v > 0)) return;
      var w = p.v / whole * 100;
      rects += '<rect class="mc-ps ' + esc(p.cls) + '" x="' + N(x) + '%" y="0" width="' + N(w) + '%" height="28"/>';
      x += w;
      sr.push(p.label + ' ' + pctText(pct(p.v, whole)));
    });
    var bar = '<svg class="mc-pbar" width="100%" height="28" role="img" aria-label="' + esc('Share of the price: ' + sr.join(', ')) + '"><defs><clipPath id="' + cid + '"><rect x="0" y="0" width="100%" height="28" rx="8"/></clipPath></defs><g clip-path="url(#' + cid + ')"><rect class="mc-track" x="0" y="0" width="100%" height="28"/>' + rects + '</g></svg>';
    var lis = '';
    parts.forEach(function (p) {
      if (!(p.v > 0)) return;
      lis += '<li><svg class="mc-sw" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect class="mc-ps ' + esc(p.cls) + '" x="1" y="2" width="14" height="12" rx="3"/></svg><span class="mc-lg-name">' + esc(p.label) + '</span><span class="mc-lg-val">' + esc(pctText(pct(p.v, whole)) + ' \u00b7 ' + money(p.v)) + '</span></li>';
    });
    return '<div class="mc-prop">' + bar + '<ul class="mc-legend">' + lis + '</ul></div>';
  }

  /* ---------- salary ---------- */
  function normEarnings(e) {
    var years = [], steps = [], map = {};
    if (e && typeof e === 'object' && Array.isArray(e.years)) e.years.forEach(function (y) {
      if (!y || typeof y !== 'object' || !fin(y.year) || y.year < 1900 || y.year > 2400 || Math.floor(y.year) !== y.year) return;
      var b = Math.max(0, fin(y.base) ? y.base : 0), c = Math.max(0, fin(y.bonusCash) ? y.bonusCash : 0), s = Math.max(0, fin(y.bonusShares) ? y.bonusShares : 0);
      map[y.year] = { year: y.year, base: b, bonusCash: c, bonusShares: s, sum: b + c + s, partial: !!y.partial, changePct: fin(y.changePct) ? y.changePct : null };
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

  function salary(o) {
    o = o || {};
    var W = clampW(o.width), narrow = W < 520, E = normEarnings(o.earnings), Y = E.years;
    if (!Y.length) return { svg: '', W: W, H: 0, years: [] };
    var first = Y[0].year, last = Y[Y.length - 1].year, ncol = last - first + 1;

    var maxSum = 0, maxStep = 0;
    Y.forEach(function (y) { maxSum = Math.max(maxSum, y.sum); });
    E.steps.forEach(function (s) { maxStep = Math.max(maxStep, s.monthly); });
    var tk1 = niceTicks(0, maxSum > 0 ? maxSum : 100000, 4), tk2 = niceTicks(0, maxStep > 0 ? maxStep : 100000, 2);
    var lab1 = tk1.map(function (t) { return money(t, { short: true }); }), lab2 = tk2.map(function (t) { return money(t, { short: true }); }), maxLab = 0;
    lab1.concat(lab2).forEach(function (t) { maxLab = Math.max(maxLab, t.length); });
    var left = Math.max(40, Math.ceil(maxLab * 7.2) + 14), right = 14, plotW = W - left - right, colW = plotW / ncol;
    var barW = Math.max(1.5, Math.min(24, colW * 0.7));
    function cx(year) { return left + (year - first + 0.5) * colW; }
    function xm(i) { return left + ((Math.floor(i / 12) - first) + ((i % 12) / 12)) * colW; }

    var capH = 20, headroom = 34, barsTop = capH + 6, barsH = (narrow ? 190 : 230) + headroom, barsBottom = barsTop + barsH;
    var d1min = tk1[0], d1max = tk1[tk1.length - 1];
    function y1(v) { return barsBottom - clamp(v, d1min, d1max) / (d1max - d1min) * (barsH - headroom); }
    var xEnd = left + plotW, segList = E.steps.map(function (s, q) {
      var xa = xm(s.from), xb = fin(s.to) ? xm(s.to + 1) : xEnd;
      if (!fin(s.to) && E.steps[q + 1]) xb = Math.min(xb, xm(E.steps[q + 1].from));
      return { s: s, xa: clamp(xa, left, xEnd), xb: clamp(xb, left, xEnd) };
    }).filter(function (g) { return g.xb > g.xa || g.xb === g.xa; });
    var roles = [], pt = null, rowEnd = [-1e9, -1e9];
    segList.forEach(function (g) { if (g.s.title && g.s.title !== pt) roles.push(g); if (g.s.title) pt = g.s.title; });
    roles.forEach(function (g, q) {
      // The latest role always gets its name: it may start left of its tick, and an earlier name gives way to it.
      var last = q === roles.length - 1, w = tw(g.s.title, 12);
      g.tx = last ? Math.max(left, Math.min(g.xa + 4, W - 4 - w)) : g.xa + 4;
      g.row = g.tx >= rowEnd[0] + 8 ? 0 : g.tx >= rowEnd[1] + 8 ? 1 : last && rowEnd[1] < rowEnd[0] ? 1 : 0;
      rowEnd[g.row] = g.tx + w;
    });
    roles.forEach(function (g, q) {
      var next = null;
      for (var z = q + 1; z < roles.length; z++) if (roles[z].row === g.row && (!next || roles[z].tx < next.tx)) next = roles[z];
      var room = q === roles.length - 1 ? W - 4 - g.tx + 0.01 : (next ? next.tx - 4 : xEnd) - g.xa - 12, t = g.s.title;
      if (tw(t, 12) > room) { var chars = Math.floor(room / 7.2) - 1; t = chars < 6 ? '' : t.slice(0, chars).replace(/\s+$/, '') + '\u2026'; }
      g.text = t;
    });
    var rolesH = roles.some(function (g) { return g.row === 1; }) ? 36 : 18;
    var cap2Y = barsBottom + 34, stTop = cap2Y + 10 + rolesH, stH = narrow ? 80 : 100, stBottom = stTop + stH;
    var d2max = tk2[tk2.length - 1];
    function y2(v) { return stBottom - clamp(v, 0, d2max) / d2max * stH; }
    var axisY = stBottom + 20;

    var hid = nextId('mc-h'), body = '';
    body += '<defs><pattern id="' + hid + '" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="mc-hatch-bg" width="6" height="6"/><line class="mc-hatch-line" x1="0" y1="0" x2="0" y2="6"/></pattern></defs>';
    body += '<text class="mc-cap" x="' + N(left) + '" y="14">Earned each year</text>';
    tk1.forEach(function (t, k) {
      var y = y1(t);
      body += '<line class="mc-gl' + (t === 0 ? ' mc-zero' : '') + '" x1="' + N(left) + '" y1="' + N(y) + '" x2="' + N(W - right) + '" y2="' + N(y) + '"/><text class="mc-ax" x="' + N(left - 8) + '" y="' + N(y + 4) + '" text-anchor="end">' + esc(lab1[k]) + '</text>';
    });

    /* bars */
    var rects = [], anyPart = false, hasShares = false;
    Y.forEach(function (y) {
      var x = cx(y.year) - barW / 2, segs = [{ k: 'base', v: y.base, cls: 'mc-b-base' }, { k: 'cash', v: y.bonusCash, cls: 'mc-b-cash' }, { k: 'shares', v: y.bonusShares, cls: 'mc-b-shares', fill: 'url(#' + hid + ')' }].filter(function (s) { return s.v > 0; });
      var cum = 0, g = '';
      if (y.partial) anyPart = true;
      if (y.bonusShares > 0) hasShares = true;
      segs.forEach(function (s, q) {
        var yb = y1(cum), yt = y1(cum + s.v), top = q === segs.length - 1;
        if (yb - yt < 1) yt = yb - 1;
        if (!top && yb - yt > 3) yt += 2;
        var h = yb - yt, cls = 'mc-seg ' + s.cls + (y.partial ? ' mc-partial' : '');
        g += top ? '<path class="' + cls + '" d="' + topRound(x, yt, barW, h, 4) + '"' + (s.fill ? ' fill="' + esc(s.fill) + '"' : '') + '/>' :
          '<rect class="' + cls + '" x="' + N(x) + '" y="' + N(yt) + '" width="' + N(barW) + '" height="' + N(h) + '"' + (s.fill ? ' fill="' + esc(s.fill) + '"' : '') + '/>';
        cum += s.v;
      });
      var tt = String(y.year) + (y.partial ? ' \u00b7 Part year' : '') + ' \u00b7 Base ' + money(y.base) + (y.bonusCash ? ' \u00b7 Bonus in cash ' + money(y.bonusCash) : '') + (y.bonusShares ? ' \u00b7 Bonus in shares ' + money(y.bonusShares) : '') + ' \u00b7 Total ' + money(y.sum);
      body += '<g class="mc-bar" data-year="' + esc(y.year) + '"><title>' + esc(tt) + '</title>' + g + '</g>';
      rects.push({ x0: x, x1: x + barW, top: y1(y.sum), year: y.year });
    });

    /* labels: first, latest, highest only */
    var hiY = Y[0];
    Y.forEach(function (y) { if (y.sum > hiY.sum) hiY = y; });
    var want = [Y[Y.length - 1], hiY, Y[0]], chosen = [], boxes = [];
    want.forEach(function (y) { if (chosen.indexOf(y) < 0) chosen.push(y); });
    chosen.forEach(function (y) {
      var lines = [money(y.sum, { short: true })];
      if (y.partial) lines.push('Part year');
      var w = Math.max.apply(null, lines.map(function (t) { return tw(t, 12); })) + 2, h = lines.length * 14;
      var c = clamp(cx(y.year), left + w / 2, W - 4 - w / 2), by = y1(y.sum) - 6, tries = 0, moved = true;
      while (moved && tries++ < 6) {
        moved = false;
        rects.forEach(function (r) {
          if (r.year === y.year) return;
          if (r.x1 > c - w / 2 && r.x0 < c + w / 2 && r.top < by + 2) { by = r.top - 6; moved = true; }
        });
      }
      var box = { x0: c - w / 2, x1: c + w / 2, y0: by - h + 2, y1: by + 2 };
      if (box.y0 < barsTop - 4) return;
      for (var q = 0; q < boxes.length; q++) { var b = boxes[q]; if (box.x0 < b.x1 + 4 && box.x1 > b.x0 - 4 && box.y0 < b.y1 && box.y1 > b.y0) return; }
      boxes.push(box);
      lines.forEach(function (t, q2) {
        body += '<text class="mc-val mc-halo' + (q2 ? ' mc-val2' : '') + '" x="' + N(c) + '" y="' + N(by - (lines.length - 1 - q2) * 14) + '" text-anchor="middle" data-x0="' + N(box.x0) + '" data-x1="' + N(box.x1) + '">' + esc(t) + '</text>';
      });
    });

    /* monthly base steps */
    body += '<text class="mc-cap" x="' + N(left) + '" y="' + N(cap2Y) + '">Monthly base pay</text>';
    tk2.forEach(function (t, k) {
      var y = y2(t);
      body += '<line class="mc-gl' + (t === 0 ? ' mc-zero' : '') + '" x1="' + N(left) + '" y1="' + N(y) + '" x2="' + N(W - right) + '" y2="' + N(y) + '"/><text class="mc-ax" x="' + N(left - 8) + '" y="' + N(y + 4) + '" text-anchor="end">' + esc(lab2[k]) + '</text>';
    });
    var stepPath = '', area = '', prev = null;
    segList.forEach(function (g) {
      var y = y2(g.s.monthly), xb = Math.max(g.xb, g.xa + 1);
      if (prev && Math.abs(prev.xb - g.xa) < 1.5) { stepPath += ' L' + P(g.xa, y) + ' L' + P(xb, y); area += ' L' + P(g.xa, y) + ' L' + P(xb, y); }
      else {
        if (prev) area += ' L' + P(prev.xb, stBottom) + ' Z';
        stepPath += ' M' + P(g.xa, y) + ' L' + P(xb, y);
        area += ' M' + P(g.xa, stBottom) + ' L' + P(g.xa, y) + ' L' + P(xb, y);
      }
      prev = { xb: xb };
    });
    if (prev) area += ' L' + P(prev.xb, stBottom) + ' Z';
    if (segList.length) body += '<path class="mc-a-step" d="' + area + '"/><path class="mc-l-step" d="' + stepPath + '"/>';
    /* role names where the title changes */
    roles.forEach(function (g) {
      if (!g.text) return;
      var ty = stTop - 4 - (g.row ? 0 : rolesH - 18), ly = g.row || rolesH === 18 ? stTop - 2 : ty + 3;
      body += '<line class="mc-role-tick" x1="' + N(g.xa) + '" y1="' + N(ty - 12) + '" x2="' + N(g.xa) + '" y2="' + N(ly) + '"/><text class="mc-role" x="' + N(g.tx) + '" y="' + N(ty) + '" data-row="' + g.row + '" data-x0="' + N(g.tx) + '" data-x1="' + N(g.tx + tw(g.text, 12)) + '"><title>' + esc(g.s.title) + '</title>' + esc(g.text) + '</text>';
    });
    /* shared year axis */
    var cands = Y.map(function (y) { return { x: cx(y.year), text: String(y.year), idx: y.year }; });
    var yl = pickLabels(cands, 10, false, 2, W - 2);
    yl.forEach(function (b) {
      body += '<line class="mc-tickm" x1="' + N(b.x) + '" y1="' + N(stBottom) + '" x2="' + N(b.x) + '" y2="' + N(stBottom + 4) + '"/><text class="mc-ax" x="' + N(b.x) + '" y="' + N(axisY) + '" text-anchor="middle">' + esc(b.text) + '</text>';
    });

    var items = [{ kind: 'box', cls: 'mc-b-base', label: 'Base pay' }, { kind: 'box', cls: 'mc-b-cash', label: 'Bonus in cash' }];
    if (hasShares) items.push({ kind: 'box', cls: 'mc-b-shares', fill: 'url(#' + hid + ')', label: 'Bonus in shares' });
    if (anyPart) items.push({ kind: 'box', cls: 'mc-b-base mc-partial', label: 'Part year' });
    var legY = axisY + 14, lg = legend(items, left, W - right, legY), H = legY + lg.h + 4;

    var lastY = Y[Y.length - 1];
    var desc = 'Pay for each year from ' + first + ' to ' + last + '. ' + last + (lastY.partial ? ' (part year)' : '') + ': base ' + money(lastY.base) + ', bonus ' + money(lastY.bonusCash + lastY.bonusShares) + '. A table of the same figures is available.';
    var svg = svgOpen(W, H, 'mc-salary', 'Pay by year', desc, ' data-y0="' + N(barsTop) + '" data-y1="' + N(stBottom) + '"') +
      '<rect class="mc-hit" x="' + N(left) + '" y="' + N(barsTop) + '" width="' + N(plotW) + '" height="' + N(stBottom - barsTop) + '"/>' + body + lg.html + '</svg>';
    return { svg: svg, W: W, H: H, years: Y.map(function (y) { return { year: y.year, x: Math.round(cx(y.year) * 10) / 10 }; }) };
  }

  /* ---------- shared: index numbers and percentages only ---------- */
  var OVERVIEW_KEYS = { kind: 1, width: 1, shape: 1, months: 1, net: 1, savings: 1, property: 1, fcMonths: 1, low: 1, mid: 1, high: 1 };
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
    var fi = [], low = null, mid = null, high = null;
    if (s.fcMonths != null || s.low != null || s.mid != null || s.high != null) {
      fi = months(s.fcMonths, 'fcMonths');
      low = series(s.low, fi.length, 'low', false); mid = series(s.mid, fi.length, 'mid', false); high = series(s.high, fi.length, 'high', false);
      for (i = 0; i < fi.length; i++) if (fi[i] <= mi[n - 1] || (i && fi[i] <= fi[i - 1])) bad('fcMonths must follow months, in order');
    }
    var hasFc = fi.length > 0, narrow = W < 520;
    var hEnd = mi[n - 1], h0 = mi[0], fcEnd = hasFc ? fi[fi.length - 1] : hEnd;
    var lo = 0, hi = 100;
    [net, sav, prop, low, mid, high].forEach(function (a) { if (a) a.forEach(function (v) { if (v !== null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }); });
    var ticks = niceTicks(lo, hi, 4), dmin = ticks[0], dmax = ticks[ticks.length - 1];
    var labs = ticks.map(function (t) { return String(Math.round(t * 10) / 10); }), maxLab = 0;
    labs.forEach(function (t) { maxLab = Math.max(maxLab, t.length); });
    var left = Math.max(36, Math.ceil(maxLab * 7.2) + 14), right = 14, plotW = W - left - right, hw = hasFc ? plotW / 2 : plotW, mid0 = left + hw;
    var plotTop = 12, plotH = narrow ? 200 : 260, plotBottom = plotTop + plotH;
    function xOf(m) {
      if (m <= hEnd) return hEnd === h0 ? (hasFc ? mid0 : left + plotW / 2) : left + (m - h0) / (hEnd - h0) * hw;
      return fcEnd <= hEnd ? mid0 : mid0 + (m - hEnd) / (fcEnd - hEnd) * (plotW - hw);
    }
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
    var lastNet = -1;
    for (i = n - 1; i >= 0; i--) if (net[i] !== null) { lastNet = i; break; }
    if (hasFc && lastNet === n - 1) {
      var xs = xOf(hEnd), ys = yOf(net[lastNet]), lp = [P(xs, ys)], hp = [], mp = ['M' + P(xs, ys)];
      fi.forEach(function (m, k) {
        if (low[k] === null || mid[k] === null || high[k] === null) return;
        var x = xOf(m); lp.push(P(x, yOf(Math.min(low[k], high[k])))); hp.push(P(x, yOf(Math.max(low[k], high[k])))); mp.push('L' + P(x, yOf(mid[k])));
      });
      hp.reverse();
      body += '<path class="mc-band" d="M' + lp.join(' L') + ' L' + hp.join(' L') + ' L' + P(xs, ys) + ' Z"/><path class="mc-mid" d="' + mp.join(' ') + '"/>';
    }
    if (prop) body += drawLine(prop, 'mc-l-prop');
    if (sav) body += drawLine(sav, 'mc-l-save');
    body += drawLine(net, 'mc-l-net');
    var tx = xOf(hEnd);
    body += '<line class="mc-today" x1="' + N(tx) + '" y1="' + N(plotTop) + '" x2="' + N(tx) + '" y2="' + N(plotBottom) + '"/>';
    var span = fcEnd - h0, cands = [], seen = {};
    function addC(m) { if (seen[m]) return; seen[m] = 1; cands.push({ x: xOf(m), text: m === h0 || m === fcEnd ? fmtMonth(m) : span > 60 ? String(Math.floor(m / 12)) : fmtMonth(m), idx: m }); }
    addC(h0);
    for (var c = h0 + 1; c < fcEnd; c++) { if (span > 60 && c % 12 !== 0) continue; addC(c); }
    addC(fcEnd);
    cands.sort(function (a, b) { return a.x - b.x; });
    pickLabels(cands, 12, true, left, W - right).forEach(function (b) {
      body += '<line class="mc-tickm" x1="' + N(b.x) + '" y1="' + N(plotBottom) + '" x2="' + N(b.x) + '" y2="' + N(plotBottom + 4) + '"/><text class="mc-ax" x="' + N(b.x) + '" y="' + N(plotBottom + 19) + '" text-anchor="' + esc(b.anchor) + '">' + esc(b.text) + '</text>';
    });
    var items = [{ kind: 'line', cls: 'mc-l-net', label: 'Net worth' }];
    if (sav) items.push({ kind: 'line', cls: 'mc-l-save', label: 'Savings and investments' });
    if (prop) items.push({ kind: 'line', cls: 'mc-l-prop', label: 'Property and set aside' });
    if (hasFc) items.push({ kind: 'box', cls: 'mc-band', label: 'Forecast, low to high' });
    var legY = plotBottom + 30, lg = legend(items, left, W - right, legY), capY = legY + lg.h + 14, H = capY + 10;
    var caption = sav ? 'Index: net worth in the first month = 100' : 'Index: first month = 100';
    var months2 = [];
    for (i = 0; i < n; i++) months2.push({ month: idxMonth(mi[i]), x: Math.round(xOf(mi[i]) * 10) / 10, planned: false });
    fi.forEach(function (m) { months2.push({ month: idxMonth(m), x: Math.round(xOf(m) * 10) / 10, planned: true }); });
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
        return '<tr><th scope="row">' + esc(q[0]) + '</th>' + td(pctText(pct(q[1], whole)), 'mc-n') + td(money(q[1]), 'mc-n') + '</tr>';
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
    var nowI = monthIdx(o.now), lastRec = rec[rec.length - 1].i, hEnd = Math.max(rows[rows.length - 1].i, fin(nowI) ? nowI : -Infinity);
    var range = o.range === '1y' || o.range === '5y' ? o.range : 'all';
    var h0 = range === '1y' ? Math.max(rows[0].i, hEnd - 11) : range === '5y' ? Math.max(rows[0].i, hEnd - 59) : rows[0].i;
    h0 = Math.min(h0, lastRec);
    var byI = {};
    rows.forEach(function (r) { byI[r.i] = r; });
    var trs = [];
    for (var i = h0; i <= hEnd; i++) {
      var r = byI[i];
      trs.push(r && r.ok ? '<tr><th scope="row">' + esc(fmtMonth(i)) + '</th>' + td(money(r.liquid), 'mc-n') + td(money(r.top - r.liquid), 'mc-n') + td(money(r.top), 'mc-n') + '</tr>' :
        '<tr><th scope="row">' + esc(fmtMonth(i)) + '</th><td colspan="3" class="mc-miss">Not recorded</td></tr>');
    }
    var out2 = tbl('Net worth by month', ['Month', 'Savings and investments', 'Property and set aside', 'Net worth'], trs.reverse());
    var fc = normForecast(o.forecast, lastRec);
    if (fc) {
      var ft = [];
      fc.forEach(function (q, k) { if ((q.i + 1) % 12 === 0 || k === fc.length - 1) ft.push('<tr><th scope="row">' + esc(fmtMonth(q.i)) + '</th>' + td(money(q.low), 'mc-n') + td(money(q.mid), 'mc-n') + td(money(q.high), 'mc-n') + '</tr>'); });
      out2 += tbl('Forecast net worth (an estimate)', ['Month', 'Low', 'Middle', 'High'], ft);
    }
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
    function inMarker(e) { var t = e.target; return !!(t && t.closest && t.closest('.mc-mk')); }
    function onMove(e) { if (inMarker(e)) return; show(nearest(fromEvent(e))); }
    function onLeave(e) { if (e.pointerType === 'mouse') show(null); }
    function onKey(e) {
      if (e.target !== svg || !items.length) return;
      var k = e.key, n = items.length, next = cur;
      var lastRec = n - 1;
      while (lastRec > 0 && items[lastRec] && items[lastRec].planned) lastRec--;
      if (k === 'ArrowRight') next = cur === null ? 0 : Math.min(n - 1, cur + 1);
      else if (k === 'ArrowLeft') next = cur === null ? lastRec : Math.max(0, cur - 1);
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

  return { overview: overview, propertyBar: propertyBar, salary: salary, shared: shared, table: table, money: money, attachReadout: attachReadout, esc: esc, niceTicks: niceTicks };
});
