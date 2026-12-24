/* Updates: the app looks for a new version each time it comes back to the screen (and hourly), not only on a fresh start.
   When one has taken over, a bar offers to reload; nothing reloads by itself, so nothing being typed is lost. */
if ('serviceWorker' in navigator && !navigator.webdriver && location.protocol === 'https:') {
  const hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) showUpdateBar(); });
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').then(reg => {
    const check = () => { reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 60 * 60 * 1000);
  }).catch(() => {}));
}
function showUpdateBar(){
  const bar = document.getElementById('updBar'); if (!bar || !bar.hidden) return;
  bar.hidden = false;
  document.getElementById('updGo').addEventListener('click', () => location.reload());
  document.getElementById('updLater').addEventListener('click', () => { bar.hidden = true; });
}
const NS = 'http://www.w3.org/2000/svg';
const TYPES = {
  promotion:{label:'Promotion',icon:'up'},
  hipo_in:{label:'HiPo in',icon:'star'},
  hipo_out:{label:'HiPo out',icon:'staroff'},
  role:{label:'Role change',icon:'swap'},
  rating_up:{label:'Rating up',icon:'trendup'},
  rating_down:{label:'Rating down',icon:'trenddown'},
  win:{label:'Win',icon:'trophy'},
  setback:{label:'Setback',icon:'alert'},
  home:{label:'Home',icon:'home'},
  car:{label:'Car',icon:'car'},
  family:{label:'Family',icon:'heart'},
  travel:{label:'Travel',icon:'plane'},
  learning:{label:'Learning',icon:'cap'},
  milestone:{label:'Milestone',icon:'flag'}
};
const VIEWS = {
  career:{label:'Career', icon:'briefcase', eyebrow:'Career journey', chart:'Career lifeline chart', ph:'Promoted to Senior Analyst',
    order:['promotion','hipo_in','hipo_out','role','rating_up','rating_down','win','setback'],
    chips:[['promotion','promotion','promotions','up'],['hipo_in','HiPo selection','HiPo selections','star']]},
  life:{label:'Life', icon:'sun', eyebrow:'Life journey', chart:'Life lifeline chart', ph:'Bought our first home',
    order:['home','car','family','travel','learning','milestone','win','setback'],
    chips:[['home','home','homes','home'],['car','car','cars','car'],['travel','trip','trips','plane']]},
  both:{label:'All', icon:'layers', eyebrow:'Career and life together', chart:'Career and life lifeline chart', ph:'', order:[], chips:[]}
};
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
const isPlanned = e => e.date > today();
const inView = e => state.view === 'both' || e.track === state.view;
const reflectLabel = s => s >= 3 ? 'What made it a high' : s <= -3 ? 'What made it a low' : 'What stood out';
const viewFromHash = () => { const k = (location.hash || '').replace('#',''); return VIEWS[k] ? k : null; };
function startView(){ let v = viewFromHash(); if (!v) { try { v = localStorage.getItem('journeyView'); } catch (e) {} } return VIEWS[v] ? v : 'career'; }
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const WORDS = {'5':'Career best','4':'Big high','3':'A real high','2':'Good','1':'Slightly up','0':'Neutral','-1':'Slightly down','-2':'A low','-3':'Hard','-4':'Very hard','-5':'Toughest'};

const state = {view:'career', money:false, filter:null, snapshot:false, sync:null, events:[], photos:[], meta:{}, selId:null, canEdit:false, db:null, assets:null, loaded:false, error:null, xmap:{}};
const $ = id => document.getElementById(id);
/* The Wealth area (money.js; 'money' in the code). It is a separate area, not a fourth journey view: state.view keeps the last All, Career or Life view. */
const AREAS = [['journey', 'Journey'], ['money', 'Wealth']];
const moneyOn = () => !!(window.AltitudeMoneyUI && window.AltitudeMoneyUI.available());
const tabKeys = () => ['both', 'career', 'life'];
/* While a dialog is open, the page behind it (.wrap) is inert, so keyboard focus stays in the dialog. */
const OVERLAYS = ['editor','metaEditor','shareSheet','photoEditor','settings','moSheet','lb'];
function syncInert(){ const open = OVERLAYS.some(id => !$(id).hidden); document.querySelector('.wrap').inert = open; $('undoBar').inert = open; undoClock(); }
const reduce = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function h(tag, attrs, ...kids){
  const el = document.createElement(tag);
  if (attrs) for (const [k,v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
function icon(name, size){
  const s = document.createElementNS(NS,'svg');
  s.setAttribute('viewBox','0 0 24 24'); s.setAttribute('width',size||18); s.setAttribute('height',size||18); s.setAttribute('aria-hidden','true');
  const u = document.createElementNS(NS,'use'); u.setAttribute('href','#i-'+name); s.append(u);
  return s;
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const parse = d => { const m = /^(\d{4})-(\d{2})$/.exec(d || ''); return m ? {y:+m[1], m:+m[2]} : null; };
const tOf = d => { const p = parse(d); return p ? p.y + (p.m-1)/12 : 0; };
const fmtDate = d => { const p = parse(d); return p ? MONTHS[p.m-1] + ' ' + p.y : ''; };
const fmtScore = s => (s > 0 ? '+' : s < 0 ? '−' : '') + Math.abs(s);
const dirOf = s => s > 0 ? 'pos' : s < 0 ? 'neg' : 'flat';
/* Photo pictures: p.data is used as it is; a photo with an assetId asks the store for an object URL.
   Resolved URLs are remembered, so a re-render shows the picture at once and asks for nothing again. */
const photoUrls = new Map(), photoPending = new Map(), photoFailed = new Map();
const PHOTO_RETRY_MS = 20000;
/* thumb: the small copy made for the album grid (photos added before it existed have none, and use the full one). */
const cachedSrc = (p, thumb) => p.data || (thumb && p.thumbId && photoUrls.get(p.thumbId)) || (p.assetId ? photoUrls.get(p.assetId) || '' : '');
function photoSrcAsync(p, thumb){
  if (p.data) return Promise.resolve(p.data);
  const id = thumb && p.thumbId ? p.thumbId : p.assetId;
  if (id !== p.assetId) return fetchPhoto(id).catch(() => fetchPhoto(p.assetId));    // a missing small copy: the full one will do
  return fetchPhoto(id);
}
/* At most four photos are fetched at a time, so a long album never asks GitHub for everything at once. */
const photoQueue = [], PHOTO_AT_ONCE = 4; let photoBusy = 0;
function inTurn(fn){
  return new Promise((res, rej) => {
    photoQueue.push(() => { photoBusy++; return Promise.resolve().then(fn).then(res, rej).finally(() => { photoBusy--; nextPhoto(); }); });
    nextPhoto();
  });
}
function nextPhoto(){ while (photoBusy < PHOTO_AT_ONCE && photoQueue.length) photoQueue.shift()(); }
function fetchPhoto(id){
  if (!id || !state.assets) return Promise.reject(new Error('nophoto'));
  if (photoUrls.has(id)) return Promise.resolve(photoUrls.get(id));
  const failedAt = photoFailed.get(id);
  if (failedAt && Date.now() - failedAt < PHOTO_RETRY_MS) return Promise.reject(new Error('unavailable'));
  if (!photoPending.has(id)) {
    const pr = inTurn(() => state.assets.url(id)).then(u => { photoUrls.set(id, u); photoFailed.delete(id); return u; }, e => { photoFailed.set(id, Date.now()); throw e; });
    const done = () => photoPending.delete(id);
    pr.then(done, done);
    photoPending.set(id, pr);
  }
  return photoPending.get(id);
}
function forgetPhotoUrl(id){ photoUrls.delete(id); photoPending.delete(id); photoFailed.delete(id); }
const SIZES = ['auto','large','wide','tall','small'];

function norm(id, d){
  d = d || {};
  let s = Math.round(Number(d.score)); if (!isFinite(s)) s = 0; s = Math.max(-5, Math.min(5, s));
  return {id, track:d.track === 'life' ? 'life' : 'career', date:d.date || '', type:TYPES[d.type] ? d.type : 'win', title:String(d.title || 'Untitled moment'), score:s,
    story:d.story || '', reflection:d.reflection || '', lesson:d.lesson || '', people:d.people || '', sample:!!d.sample, createdAt:d.createdAt || 0,
    private:!!d.private, privateAt:Number.isFinite(d.privateAt) && d.privateAt >= 0 ? d.privateAt : 0};
}
function normPhoto(id, d){
  d = d || {}; const o = Number(d.order);
  return {id, assetId:d.assetId || '', thumbId:typeof d.thumbId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(d.thumbId) ? d.thumbId : '', data:d.data || '', caption:String(d.caption || ''), when:String(d.when || ''),
    track:d.track === 'life' ? 'life' : 'career', size:SIZES.indexOf(d.size) >= 0 ? d.size : 'auto', order:isFinite(o) ? o : 0, createdAt:d.createdAt || 0};
}
function sortedPhotos(){
  return state.photos.filter(p => (state.view === 'both' || p.track === state.view) && (p.assetId || p.data)).sort((a,b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}
/* Asked for many times per redraw: sorted once for each new list of moments and view. */
const sortMemo = {ev:null, view:null, out:[]};
function sorted(){
  if (sortMemo.ev !== state.events || sortMemo.view !== state.view) {
    sortMemo.out = state.events.filter(e => inView(e) && parse(e.date)).sort((a,b) => tOf(a.date)-tOf(b.date) || a.createdAt-b.createdAt || a.id.localeCompare(b.id));
    sortMemo.ev = state.events; sortMemo.view = state.view;
  }
  return sortMemo.out.slice();
}
/* The one source for anything that leaves the page (the picture and the copied text): moments set to hide when sharing are not in it. */
const shareable = () => sorted().filter(e => !e.private);
function eyebrowFor(evs){ const V = VIEWS[state.view]; return state.view === 'both' ? V.eyebrow : evs.length ? V.label + ' since ' + parse(evs[0].date).y : V.eyebrow; }
function ensureSel(){
  const evs = sorted();
  if (!evs.length) { state.selId = null; return; }
  if (state.pendingSel && evs.some(e => e.id === state.pendingSel)) { state.selId = state.pendingSel; state.pendingSel = null; }
  if (!evs.some(e => e.id === state.selId)) { const real = evs.filter(e => !isPlanned(e)); state.selId = (real.length ? real[real.length-1] : evs[0]).id; }
}
const photoMissing = () => h('span', {class:'ph-miss'}, 'Photo unavailable');
/* A photo is fetched only when it comes near the screen. */
let photoSeen = null;
function whenNear(el, fn){
  if (typeof IntersectionObserver !== 'function') { fn(); return; }
  if (!photoSeen) photoSeen = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && e.target.__near) { photoSeen.unobserve(e.target); const f = e.target.__near; e.target.__near = null; f(); } }), {rootMargin:'600px 0px'});
  el.__near = fn; photoSeen.observe(el);
}
function photoImg(p, alt, thumb){
  const img = h('img', {decoding:'async'});
  img.addEventListener('error', () => {
    [p.thumbId, p.assetId].forEach(id => { if (id && img.getAttribute('src') === photoUrls.get(id)) { photoUrls.delete(id); photoFailed.set(id, Date.now()); } });
    img.replaceWith(photoMissing());
  });
  const show = u => { img.alt = alt || ''; img.src = u; };
  const now = cachedSrc(p, thumb);
  if (now) show(now);
  else { img.alt = alt || ''; whenNear(img, () => { if (img.isConnected) photoSrcAsync(p, thumb).then(show, () => img.replaceWith(photoMissing())); }); }
  return img;
}

/* ---------- views ---------- */
function renderTabs(){
  const box = $('tabs'); box.replaceChildren();
  tabKeys().forEach(k => { const V = VIEWS[k], sel = k === state.view; box.append(h('button', {class:'tab', type:'button', role:'tab', id:'tab-' + k, 'aria-selected':String(sel), tabindex:sel ? '0' : '-1', onclick:() => setView(k)}, V.label)); });
  const ar = $('areas'), on = moneyOn(), had = ar.contains(document.activeElement); ar.hidden = !on; ar.replaceChildren();   // one area alone needs no switch
  if (on) AREAS.forEach(([k, label]) => { const sel = (k === 'money') === !!state.money; ar.append(h('button', {class:'area', type:'button', role:'tab', id:'area-' + k, 'aria-selected':String(sel), tabindex:sel ? '0' : '-1', onclick:() => setArea(k)}, label)); });
  if (had && on) $('area-' + (state.money ? 'money' : 'journey')).focus();
}
function setArea(k){ if (k === 'money') setView('money'); else if (state.money) { state.money = false; renderAll(); centerOn(state.selId, 'auto'); } }
function setView(k, fromHash){
  if (k === 'money') { if (!moneyOn() || state.money) return; state.money = true; state.filter = null; renderAll(); return; }
  if (!VIEWS[k] || (k === state.view && !state.money)) return;
  state.money = false; state.view = k; state.filter = null; confirmClear = false; examplesMsg = '';
  try { localStorage.setItem('journeyView', k); } catch (e) {}
  if (!fromHash) { try { history.replaceState(null, '', '#' + k); } catch (e) { try { location.hash = k; } catch (e2) {} } }
  renderAll(); centerOn(state.selId, 'auto');
}

/* ---------- header, banner, legend ---------- */
function renderHead(){
  const m = state.meta || {}, V = VIEWS[state.view], evs = sorted(), mo = state.money && moneyOn();
  $('title').textContent = m.title || 'My journey';
  $('eyebrow').textContent = eyebrowFor(evs);
  $('journeyBar').hidden = $('headText').hidden = mo;
  $('chartH').textContent = V.chart;
  const sub = $('subtitle'); sub.textContent = m.subtitle || ''; sub.hidden = mo || !m.subtitle;
  $('btnAdd').hidden = mo || !state.canEdit; $('btnMeta').hidden = mo || !state.canEdit;
  $('btnSettings').hidden = !state.db; renderSyncChip();
  if (window.AltitudeMoneyUI) window.AltitudeMoneyUI.head(mo);
  const box = $('summary'); box.replaceChildren(); $('keyBtn').hidden = !evs.length;
  if (mo || !state.loaded || !evs.length) { box.hidden = true; return; }
  box.hidden = false;
  const chip = (cls, ic, ...txt) => h('span', {class:'chip' + (cls ? ' ' + cls : '')}, ic ? icon(ic, 16) : null, ...txt);
  const count = t => evs.filter(e => e.type === t).length;
  if (state.view === 'both') {
    const nc = evs.filter(e => e.track === 'career').length;
    box.append(chip('', 'briefcase', nc + ' career'), chip('', 'sun', (evs.length - nc) + ' life'));
  } else {
    box.append(chip('', null, evs.length + (evs.length === 1 ? ' moment' : ' moments'), h('span', {class:'since'}, 'since ' + parse(evs[0].date).y)));
    V.chips.forEach(([t, one, many, ic]) => { const n = count(t); if (n) box.append(chip('', ic, n + ' ' + (n === 1 ? one : many))); });
  }
  const real = evs.filter(e => !isPlanned(e)), np = evs.length - real.length;
  if (np) box.append(chip('', 'flag', np + ' planned'));
  if (real.length) {
    let hi = real[0], lo = real[0];
    real.forEach(e => { if (e.score > hi.score) hi = e; if (e.score < lo.score) lo = e; });
    const go = (cls, ic, word, e) => h('button', {class:'chip chip-go ' + cls, type:'button', 'aria-label':word + ', ' + e.title + ', ' + fmtDate(e.date) + '. Show it on the chart', onclick:() => select(e.id, {reveal:true})}, icon(ic, 16), word + ' ' + fmtDate(e.date));
    if (hi.score > 0) box.append(go('up', 'trendup', 'High point', hi));
    if (lo.score < 0) box.append(go('dn', 'trenddown', 'Low point', lo));
  }
}
let confirmClear = false, examplesMsg = '';
function renderBanner(){
  const b = $('banner'), has = state.events.some(e => e.sample && inView(e));
  b.hidden = !has; if (!has) return;
  b.replaceChildren(...[
    h('span', null, state.canEdit ? 'These are example moments. Add your own with “Add moment”.' : 'These are example moments.'),
    state.canEdit ? h('button', {class:'btn small', type:'button', onclick:clearExamples}, confirmClear ? 'Tap again to remove all examples' : 'Remove examples') : null,
    examplesMsg ? h('span', {class:'status', role:'status'}, examplesMsg) : null
  ].filter(Boolean));   // replaceChildren would print an empty slot as "null"
}
async function clearExamples(){
  if (!confirmClear) { confirmClear = true; renderBanner(); setTimeout(() => { confirmClear = false; renderBanner(); }, 4000); return; }
  confirmClear = false; examplesMsg = '';
  let failed = 0;
  const list = state.events.filter(e => e.sample && inView(e)), raw = rawDocs('events', list.map(e => e.id)), kept = [];
  for (const e of list) {
    try { await state.db.doc('events/' + e.id).delete(); if (raw.has(e.id)) kept.push({path:'events/' + e.id, doc:raw.get(e.id)}); } catch (err) { failed++; }
  }
  if (failed) examplesMsg = failed === 1 ? '1 example could not be removed. Try again.' : failed + ' examples could not be removed. Try again.';
  renderBanner();
  if (kept.length) undoOffer({msg:kept.length === 1 ? '1 example removed.' : kept.length + ' examples removed.', items:kept});
}
function setFilter(k){ state.filter = (k && state.filter !== k) ? k : null; renderLegend(); renderChart(); renderList(); }
function renderLegend(){
  const box = $('legend'); box.replaceChildren();
  const sep = () => h('span', {class:'lg-sep'});
  if (state.view === 'both') {
    box.append(h('span', {class:'lg'}, h('span', {class:'dot-key c'}), 'Career line'), h('span', {class:'lg'}, h('span', {class:'dot-key l'}), 'Life line'), sep(), h('span', {class:'lg'}, 'Dashed means planned. Tap an icon to read it.'));
    $('keyLbl').textContent = 'Key';
    return;
  }
  VIEWS[state.view].order.forEach(k => box.append(h('button', {class:'lg', type:'button', 'aria-pressed':String(state.filter === k), title:'Show only ' + TYPES[k].label.toLowerCase() + ' moments', onclick:() => setFilter(k)},
    h('span', {class:'lg-ico'}, icon(TYPES[k].icon, 15)), TYPES[k].label)));
  box.append(h('span', {class:'lg-br'}), h('span', {class:'lg'}, h('span', {class:'dot-key up'}), 'Blue is a high'), h('span', {class:'lg'}, h('span', {class:'dot-key dn'}), 'Orange is a low'));
  if (state.events.some(e => inView(e) && isPlanned(e))) box.append(h('span', {class:'lg'}, 'Dashed: planned'));
  if (state.filter) box.append(h('button', {class:'lg clear', type:'button', onclick:() => setFilter(null)}, icon('x', 14), 'Show all'));
  $('keyLbl').textContent = state.filter ? 'Key · ' + TYPES[state.filter].label + ' only' : 'Key';
}

/* ---------- chart ---------- */
const overlap = (a,b,m) => a.x1 < b.x2 + m && a.x2 + m > b.x1 && a.y1 < b.y2 + m && a.y2 + m > b.y1;
function segPath(pts, a, b){
  let d = '';
  for (let i = a + 1; i <= b; i++) { const [xa,ya] = pts[i-1], [xb,yb] = pts[i], xm = (xa + xb)/2; d += ` C${xm} ${ya} ${xm} ${yb} ${xb} ${yb}`; }
  return d;
}
/* The time axis is piecewise linear. Its breakpoints are every year start and "now", so the current year is two
   segments (before and after today). A segment is as wide as its duration times ppy, and wider only when its moments
   do not fit with the minimum gap. Inside a segment each marker stays near its date: a forward pass pushes markers
   right where they crowd, a backward pass pulls them back from the segment's right edge. Every marker therefore stays
   inside its own segment: past moments never pass Today and planned ones never come before it.
   Pure (no DOM): groups is a list of lists of {id, t, planned}, each list spaced on its own (Career and Life in All).
   start <= now < end is expected. */
function layoutAxis(o){
  const {groups, start, end, now, gap, cw, padL, padR} = o, minPpy = o.minPpy || 56, years = end - start;
  const T = [], yearIdx = []; let nowIdx = -1;
  for (let y = start; y <= end; y++) {
    yearIdx.push(T.length); T.push(y);
    if (nowIdx < 0 && y < end && now >= y && now < y + 1) { nowIdx = T.length; T.push(now); }
  }
  if (nowIdx < 0) nowIdx = T.length - 1;
  const n = T.length - 1, seg = groups.map(() => Array.from({length:n}, () => []));
  groups.forEach((g, gi) => g.forEach(m => {
    const lo = m.planned ? Math.min(nowIdx, n - 1) : 0, hi = m.planned ? n - 1 : nowIdx - 1;
    let i = lo; for (let k = lo; k <= hi; k++) if (T[k] <= m.t) i = k;
    seg[gi][i].push(m);
  }));
  const run = ppy => {
    const X = [padL], x = {}, prev = groups.map(() => -1e9); let widened = false;
    for (let i = 0; i < n; i++) {
      const L = X[i], dur = T[i+1] - T[i], w0 = dur*ppy; let w = w0;
      seg.forEach((sg, gi) => { const ms = sg[i]; if (ms.length) w = Math.max(w, Math.max(L, prev[gi] + gap) + (ms.length-1)*gap - L); });
      if (w > w0 + 1e-9) widened = true; else w = w0;
      const R = L + w; X.push(R);
      seg.forEach((sg, gi) => {
        const ms = sg[i]; if (!ms.length) return;
        const xs = ms.map(m => dur > 0 ? L + (m.t - T[i])/dur*w : L);
        let p = prev[gi];
        for (let k = 0; k < xs.length; k++) { xs[k] = Math.max(xs[k], L, p + gap); p = xs[k]; }
        xs[xs.length-1] = Math.min(xs[xs.length-1], R);
        for (let k = xs.length - 2; k >= 0; k--) xs[k] = Math.min(xs[k], xs[k+1] - gap);
        ms.forEach((m, k) => x[m.id] = xs[k]);
        prev[gi] = xs[xs.length-1];
      });
    }
    return {ppy, T, edges:X, yearX:yearIdx.map(i => X[i]), nowX:X[nowIdx], nowIdx, x, W:X[n] + padR, widened};
  };
  const base = Math.max(minPpy, Math.floor((cw - padL - padR) / years)); let r = run(base);
  if (r.W > cw && base > minPpy) {   // widening made it too wide: first give up ppy, down to the minimum
    let fit = null; for (let p = base - 1; p > minPpy && !fit; p--) { const q = run(p); if (q.W <= cw) fit = q; }
    r = fit || run(minPpy);
  }
  return r;
}
/* A title on the chart: whole up to 30 characters, else cut at a word. */
function shortTitle(s){ const ch = Array.from(s); if (ch.length <= 30) return s; const c = ch.slice(0, 30).join(''), i = c.lastIndexOf(' '); return (i >= 12 ? c.slice(0, i) : ch.slice(0, 29).join('')).replace(/[\s,.;:\u2013-]+$/, '') + '\u2026'; }
/* Which moments carry a title on screen: the latest three, and the best and the toughest of the others (among those the filter shows).
   The selected one always does too. Any other shows its title when tapped, or on hover with a mouse. */
function labelPick(evs, filter){
  const base = filter ? evs.filter(e => e.type === filter) : evs, keep = new Set(base.slice(-3)), real = base.filter(e => !isPlanned(e) && !keep.has(e));
  if (real.length) {
    let hi = real[0], lo = real[0];
    real.forEach(e => { if (e.score > hi.score) hi = e; if (e.score < lo.score) lo = e; });
    if (hi.score > 0) keep.add(hi); if (lo.score < 0) keep.add(lo);
  }
  return evs.filter(e => keep.has(e));
}
function placeLabels(list, pos, obst, W, H, must){
  const placed = [];
  list.forEach(e => {
    const t = shortTitle(e.title);
    const w = t.length*6.9 + 8, {x, y} = pos[e.id], up = e.score >= 0;
    let done = false;
    for (let tier = 0; tier < 4 && !done; tier++) {
      for (const al of ['c','l','r']) {
        let left = al === 'c' ? x - w/2 : al === 'l' ? x - 10 : x - w + 10;
        left = Math.min(Math.max(left, 6), W - 6 - w);
        const yb = up ? y - 32 - tier*18 : y + 46 + tier*18;
        const r = {x1:left, x2:left+w, y1:yb-13, y2:yb+4};
        if (r.y1 < 4 || r.y2 > H - 24) continue;
        if (obst.some(q => q.id !== e.id && overlap(r, q, 2)) || placed.some(q => overlap(r, q.r, 3))) continue;
        placed.push({r, t, id:e.id, x:left+3, y:yb, tier, up, px:x, py:y, left, w}); done = true; break;
      }
    }
    if (!done) {
      for (const side of [1, -1]) {
        const left = side > 0 ? x + 26 : x - 26 - w, yb = y + 4;
        const r = {x1:left, x2:left+w, y1:yb-13, y2:yb+4};
        if (left < 6 || left + w > W - 6) continue;
        if (obst.some(q => q.id !== e.id && overlap(r, q, 2)) || placed.some(q => overlap(r, q.r, 3))) continue;
        placed.push({r, t, id:e.id, x:left+3, y:yb, tier:0, up, px:x, py:y, left, w}); done = true; break;
      }
    }
    if (!done && e.id === must) {   // no free room: show it anyway, close above or below its marker
      const left = Math.min(Math.max(x - w/2, 6), Math.max(6, W - 6 - w)), yb = Math.min(Math.max(up ? y - 32 : y + 46, 17), H - 28);
      placed.push({r:{x1:left, x2:left+w, y1:yb-13, y2:yb+4}, t, id:e.id, x:left+3, y:yb, tier:0, up, px:x, py:y, left, w});
    }
  });
  return placed;
}
function emptyChart(){
  const box = h('div', {class:'empty'});
  box.innerHTML = '<svg class="ghost" viewBox="0 0 420 150" aria-hidden="true"><path d="M10 100 C80 100 90 40 160 40 S230 120 290 110 S370 50 410 50"/><circle cx="160" cy="40" r="14"/><circle cx="290" cy="110" r="14"/></svg>';
  box.append(h('p', null, h('strong', null, 'No moments here yet.'), ' ', state.canEdit ? 'Place your first icon on the line.' : 'Nothing has been added yet.'));
  if (state.canEdit) box.append(h('button', {class:'btn primary', type:'button', onclick:() => openEditor(null)}, icon('plus', 18), 'Add your first moment'));
  return box;
}
/* Draws the chart from the moments it is given and nothing else (no DOM, no state is changed): the curve, the axis range, the
   year widths and the labels all come from evs. */
/* On screen each year is at least this wide, scrolling sideways (the owner's choice, Dec 2026). A shared picture keeps the whole journey in one width. */
const YEAR_PX = 180;
/* A hint goes once the thing it explains has been done on this device. */
const learned = k => { try { return localStorage.getItem('hintSeen-' + k) === '1'; } catch (e) { return false; } };
const learn = k => { try { localStorage.setItem('hintSeen-' + k, '1'); } catch (e) {} };
function drawChart(evs, o){
  const {cw, filter} = o, both = state.view === 'both';
  const selId = o.selId && evs.some(e => e.id === o.selId) ? o.selId : null;
  const padL = 92, padR = 40, H = 490, y0 = 245, K = 32;
  const nd = new Date(), nowT = nd.getFullYear() + nd.getMonth()/12 + (nd.getDate()-1)/365;
  const minT = tOf(evs[0].date), maxT = Math.max.apply(null, evs.map(e => tOf(e.date)));
  const start = Math.min(Math.floor(minT), Math.floor(nowT)), end = Math.max(Math.ceil(Math.max(nowT, maxT) + 0.001), start + 2);
  const years = end - start;
  const Y = s => y0 - s*K;

  const groups = both ? [evs.filter(e => e.track === 'career'), evs.filter(e => e.track === 'life')].filter(g => g.length) : [evs];
  const gap = both ? 26 : 42, pos = {};
  const lay = layoutAxis({groups:groups.map(g => g.map(e => ({id:e.id, t:tOf(e.date), planned:isPlanned(e)}))), start, end, now:nowT, gap, cw, padL, padR, minPpy:o.minPpy});
  const W = lay.W, xT = lay.nowX;
  const xmap = {};
  evs.forEach(e => { pos[e.id] = {x:lay.x[e.id], y:Y(e.score)}; xmap[e.id] = lay.x[e.id]; });

  let areaSvg = '', curveSvg = '', extSvg = '';
  groups.forEach(g => {
    const pts = g.map(e => [pos[e.id].x, pos[e.id].y]);
    const k = g.filter(e => !isPlanned(e)).length, cls = both ? (g[0].track === 'life' ? ' curve-l' : ' curve-c') : '';
    if (k >= 1) {
      const seg = segPath(pts, 0, k-1);
      curveSvg += `<path class="curve${cls}" d="M${pts[0][0]} ${pts[0][1]}${seg}"/>`;
      if (!both) {
        const area = `M${pts[0][0]} ${y0} L${pts[0][0]} ${pts[0][1]}${seg} L${pts[k-1][0]} ${y0} Z`;
        areaSvg += `<path class="area-up" d="${area}" clip-path="url(#clUp)"/><path class="area-dn" d="${area}" clip-path="url(#clDn)"/>`;
      }
    }
    if (k < g.length) { const a = Math.max(k-1, 0); curveSvg += `<path class="curve-plan${cls}" d="M${pts[a][0]} ${pts[a][1]}${segPath(pts, a, g.length-1)}"/>`; }
    else { const last = pts[pts.length-1]; if (xT > last[0] + 4) extSvg += `<path class="curve-ext" d="M${last[0]} ${last[1]} H${xT}"/>`; }
  });

  let bands = '', grid = '', axis = '';
  for (let i = 0; i < years; i += 2) bands += `<rect class="band" x="${lay.yearX[i]}" y="34" width="${lay.yearX[i+1] - lay.yearX[i]}" height="${H-64}"/>`;
  [5,2.5,0,-2.5,-5].forEach(s => { grid += `<line class="gl${s===0?' zero':''}" x1="${padL}" x2="${W-padR+16}" y1="${Y(s)}" y2="${Y(s)}"/>`; });
  const scale = [];
  [[5,'Best','+5'],[0,'Steady','0'],[-5,'Toughest','−5']].forEach(([s,w,n]) => {
    axis += `<text class="ax ax-y" x="${padL-12}" y="${Y(s)+4}" text-anchor="end">${w} <tspan>${n}</tspan></text>`; scale.push([w, n, Y(s)]);
  });
  for (let i = 0; i <= years; i++) axis += `<text class="ax" x="${lay.yearX[i]}" y="${H-10}" text-anchor="middle">${start+i}</text>`;
  const today = `<line class="today" x1="${xT}" x2="${xT}" y1="34" y2="${H-30}"/><text class="ax" x="${xT}" y="26" text-anchor="middle">Today</text>`;

  const R = both ? 14 : 16, ICO = both ? 16 : 20;
  const obst = Object.keys(pos).map(id => ({id, x1:pos[id].x-22, x2:pos[id].x+22, y1:pos[id].y-22, y2:pos[id].y+22}));
  const dimOf = e => !!filter && e.type !== filter;
  const named = both ? evs.filter(e => e.id === selId) : o.allLabels ? evs : labelPick(evs, filter);
  let placed = placeLabels(named, pos, obst, W, H);
  if (selId && !placed.some(l => l.id === selId)) {   // the selected moment always shows its label
    const selE = evs.find(e => e.id === selId);
    placed = placeLabels([selE].concat(named.filter(e => e !== selE)), pos, obst, W, H, selId);
  }
  const evById = {}; evs.forEach(e => evById[e.id] = e);
  const leaders = placed.filter(l => l.tier >= 1).map(l => {
    const lx = Math.min(Math.max(l.px, l.left + 4), l.left + l.w - 4);
    return l.up ? `<line class="lead" x1="${lx}" x2="${lx}" y1="${l.py-24}" y2="${l.r.y2}"/>` : `<line class="lead" x1="${lx}" x2="${lx}" y1="${l.py+24}" y2="${l.r.y1}"/>`;
  }).join('');
  const lbls = placed.map(l => `<text class="lbl${l.id === selId ? ' sel' : ''}${dimOf(evById[l.id]) ? ' dim' : ''}" x="${l.x}" y="${l.y}">${esc(l.t)}</text>`).join('');
  const sp = selId ? pos[selId] : null;
  const guide = sp ? `<line class="guide" x1="${sp.x}" x2="${sp.x}" y1="${sp.y + R + 10}" y2="${H-30}"/>` : '';

  const ordered = evs.filter(e => e.id !== selId).concat(evs.filter(e => e.id === selId));
  const mk = ordered.map(e => {
    const {x, y} = pos[e.id], sel = e.id === selId, t = TYPES[e.type] || TYPES.win, plan = isPlanned(e);
    const cls = `mk ${both ? (e.track === 'life' ? 'bl' : 'bc') : dirOf(e.score)}${plan ? ' plan' : ''}${sel ? ' sel' : ''}${dimOf(e) ? ' dim' : ''}`;
    const name = `${e.title}, ${both ? VIEWS[e.track].label + ', ' : ''}${fmtDate(e.date)}${plan ? ', planned' : ''}, ${fmtScore(e.score)}${e.private ? ', hidden when sharing' : ''}`;
    return `<g class="${cls}" data-id="${esc(e.id)}" tabindex="0" role="button" aria-label="${esc(name)}"><title>${esc(e.title)} · ${fmtDate(e.date)}</title><circle cx="${x}" cy="${y}" r="24" fill="transparent"/>${sel?`<circle class="halo" cx="${x}" cy="${y}" r="${R+8}"/>`:''}<circle class="ring" cx="${x}" cy="${y}" r="${R+3}"/><circle class="dot" cx="${x}" cy="${y}" r="${R}"/><use class="ico" href="#i-${t.icon}" x="${x-ICO/2}" y="${y-ICO/2}" width="${ICO}" height="${ICO}"/></g>`;
  }).join('');

  const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="group" aria-label="${VIEWS[state.view].chart}. Each icon is a moment. Activate one to read its story."><defs><clipPath id="clUp"><rect x="0" y="0" width="${W}" height="${y0}"/></clipPath><clipPath id="clDn"><rect x="0" y="${y0}" width="${W}" height="${H-y0}"/></clipPath></defs>${bands}${grid}${axis}${areaSvg}${today}${guide}${extSvg}${curveSvg}${leaders}${lbls}${mk}</svg>`;
  return {svg, W, H, xmap, scale, padL, start, yearX:lay.yearX, line:extSvg + curveSvg, dots:evs.map(e => ({id:e.id, x:pos[e.id].x, y:pos[e.id].y})), nowX:xT, y0, lbls:placed.map(l => ({id:l.id, x1:l.r.x1, x2:l.r.x2, y1:l.r.y1, y2:l.r.y2}))};
}
function renderChart(){
  const el = $('chart'), evs = sorted(), hint = $('chartHint');
  if (!state.loaded || state.error || !evs.length) hint.hidden = $('chartMap').hidden = true;
  if (!state.loaded) { el.replaceChildren(h('div', {class:'empty'}, 'Loading your journey…')); return; }
  if (state.error) { el.replaceChildren(h('div', {class:'empty'}, h('strong', null, 'The journey could not be loaded.'), ' Reload the page to try again.')); return; }
  if (!evs.length) { el.replaceChildren(emptyChart()); return; }
  const cw = $('chartScroll').clientWidth || 960;
  const d = drawChart(evs, {cw, selId:state.selId, filter:state.filter, minPpy:YEAR_PX});
  state.xmap = d.xmap; state.lbls = d.lbls; state.padL = d.padL;
  el.innerHTML = d.svg;
  hint.hidden = !(d.W > cw + 4) || learned('years');
  drawMap(d, cw);
  const pin = $('chartPin'), sc0 = $('chartScroll'); pin.style.top = sc0.offsetTop + 'px'; pin.style.left = sc0.offsetLeft + 'px';
  pin.replaceChildren(...d.scale.map(([w, n, y]) => { const s = h('span', {class:'pin-l'}, w + ' ', h('b', null, n)); s.style.top = (y - 9) + 'px'; return s; }));
  chartEdges();
}
/* The whole journey in a strip under the chart. It has the same left-to-right scale as the chart, only smaller, so the
   window on it is exactly the part of the chart in view. */
function drawMap(d, cw){
  const box = $('chartMap'), wide = d.W > cw + 4; box.hidden = !wide; state.map = null;
  if (!wide) return;
  const k = cw / d.W, dot = p => `M${p.x} ${p.y}h.01`, sel = d.dots.find(p => p.id === state.selId);
  $('mapLine').innerHTML = `<svg viewBox="0 45 ${d.W} 400" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="map-zero" d="M0 ${d.y0}H${d.W}"/><path class="map-now" d="M${d.nowX} 45V445"/>${d.line}<path class="map-dot" d="${d.dots.map(dot).join('')}"/>${sel ? `<path class="map-dot on" d="${dot(sel)}"/>` : ''}</svg>`;
  const n = d.yearX.length, step = Math.max(1, Math.ceil(46 / (cw / n)));
  $('mapYears').replaceChildren(...d.yearX.map((x, i) => [x * k, d.start + i, i]).filter(([x, , i]) => i % step === 0 && x > 16 && x < cw - 16).map(([x, y]) => { const s = h('span', null, String(y)); s.style.left = x + 'px'; return s; }));
  state.map = {k, start:d.start, yearX:d.yearX};
  $('mapWin').style.width = cw * k + 'px';
}
function syncMap(){
  const m = state.map; if (!m) return;
  const sc = $('chartScroll'), l = sc.scrollLeft, r = $('mapRange');
  $('mapWin').style.transform = 'translateX(' + l * m.k + 'px)';
  r.max = String(sc.scrollWidth - sc.clientWidth); r.value = String(Math.round(l));
  const at = x => { let i = 0; m.yearX.forEach((v, j) => { if (v <= x) i = j; }); return m.start + i; };
  r.setAttribute('aria-valuetext', at(l) + ' to ' + at(l + sc.clientWidth));
}
function bindMap(){
  const map = $('mapTrack'), sc = $('chartScroll'), r = $('mapRange'); let grab = null;
  const to = ev => { const m = state.map; if (m) sc.scrollLeft = (ev.clientX - map.getBoundingClientRect().left - grab) / m.k; };
  map.addEventListener('pointerdown', ev => {
    if (ev.button || !state.map) return;
    const w = sc.clientWidth * state.map.k, x = ev.clientX - map.getBoundingClientRect().left - sc.scrollLeft * state.map.k;
    grab = x >= 0 && x <= w ? x : w / 2;   // on the window: hold it where it was touched; beside it: bring it here
    ev.preventDefault(); try { map.setPointerCapture(ev.pointerId); } catch (e) {}
    map.classList.add('drag'); to(ev); learn('years');
  });
  map.addEventListener('pointermove', ev => { if (grab !== null) to(ev); });
  ['pointerup', 'pointercancel'].forEach(t => map.addEventListener(t, () => { grab = null; map.classList.remove('drag'); }));
  r.addEventListener('input', () => { sc.scrollLeft = +r.value; learn('years'); });
  r.addEventListener('keydown', ev => {   // a key press moves one year, not one pixel
    const s = ev.key === 'ArrowLeft' || ev.key === 'ArrowDown' ? -1 : ev.key === 'ArrowRight' || ev.key === 'ArrowUp' ? 1 : 0; if (!s) return;
    ev.preventDefault(); sc.scrollLeft += s * YEAR_PX; learn('years');
  });
  let own = false;   // the owner's own swipe or wheel, not the app moving to a moment
  ['touchmove', 'wheel'].forEach(t => sc.addEventListener(t, () => { own = true; }, {passive:true}));
  sc.addEventListener('scroll', () => { if (own) { own = false; learn('years'); } }, {passive:true});
}
/* The scale stays in view once its own labels scroll away, and the edges fade where there is more to see. */
function chartEdges(){
  const sc = $('chartScroll'), max = sc.scrollWidth - sc.clientWidth, l = sc.scrollLeft;
  syncMap();
  sc.classList.toggle('fl', l > 2); sc.classList.toggle('fr', l < max - 2);
  const pin = $('chartPin'), on = max > 4 && l > (state.padL || 92) - 30;
  pin.classList.toggle('on', on);
  /* a title shows only when it is whole in view and clear of the pinned scale: never half cut */
  const pins = on ? [...pin.children].map(p => ({x2:p.offsetWidth + 4, y1:p.offsetTop - 2, y2:p.offsetTop + p.offsetHeight + 2})) : [], lb = state.lbls || [];
  document.querySelectorAll('#chart text.lbl').forEach((t, i) => {
    const b = lb[i]; if (!b) return;
    t.classList.toggle('off', b.x1 < l + 1 || b.x2 > l + sc.clientWidth - 1 || pins.some(p => b.x1 - l < p.x2 && b.y2 > p.y1 && b.y1 < p.y2));
  });
}
/* Centres a moment; when the chart opens, further right instead, so that the years before it show. Of the nearby positions that keep it and its own title whole, takes the one that cuts the fewest
   other titles at the edges, then the one closest to the centre. */
function centerOn(id, behavior){
  const sc = $('chartScroll'), x = state.xmap[id];
  if (x == null) return;
  const cw = sc.clientWidth, max = Math.max(0, sc.scrollWidth - cw), fit = v => Math.min(max, Math.max(0, Math.round(v)));
  const lb = state.lbls || [], own = lb.find(b => b.id === id), L0 = fit(x - cw * (behavior === 'auto' ? .7 : .5));
  const edge = (L, b) => [L + 2, L + cw - 2].some(e => b.x1 < e && b.x2 > e);
  /* clear of the faded edges too, where there is room for that */
  const ok = (L, m) => x >= L + 30 && x <= L + cw - 30 && (!own || (own.x1 >= L + (L > 2 ? m : 0) && own.x2 <= L + cw - (L < max - 2 ? m : 0)));
  const tries = new Set([L0]);
  lb.forEach(b => [b.x1 - 8, b.x2 + 8 - cw, b.x2 + 4, b.x1 - 4 - cw].forEach(v => tries.add(fit(v))));
  if (own) [8, 30].forEach(m => { tries.add(fit(own.x1 - m)); tries.add(fit(own.x2 + m - cw)); });
  let L = L0, best = Infinity;
  [28, 0].forEach(m => { if (best === Infinity) tries.forEach(v => { if (!ok(v, m)) return; const s = lb.filter(b => edge(v, b)).length * 10000 + Math.abs(v - L0); if (s < best) { best = s; L = v; } }); });
  sc.scrollTo({left:L, behavior: behavior || (reduce() ? 'auto' : 'smooth')});
}
function select(id, opts){
  state.selId = id; ensureSel();
  const inChart = $('chart').contains(document.activeElement);
  renderChart(); renderDetail(); renderList();
  if (inChart) { const m = $('chart').querySelector('.mk[data-id="' + CSS.escape(state.selId) + '"]'); if (m) m.focus({preventScroll:true}); }   // the chart is drawn anew: keep the keyboard on the moment
  if (!opts || opts.center !== false) centerOn(state.selId);
  if (opts && opts.reveal) {
    const d = $('detail'), r = d.getBoundingClientRect();
    if (r.top > window.innerHeight * 0.55) d.scrollIntoView({behavior: reduce() ? 'auto' : 'smooth', block:'start'});
  }
}

/* ---------- detail, list, album ---------- */
function renderDetail(){
  const box = $('detail'), evs = sorted();
  box.replaceChildren();
  if (!state.loaded || !evs.length) { box.hidden = true; return; }
  box.hidden = false;
  let idx = evs.findIndex(e => e.id === state.selId); if (idx < 0) idx = 0;
  const e = evs[idx], t = TYPES[e.type] || TYPES.win, dir = dirOf(e.score), plan = isPlanned(e);
  const kicker = (state.view === 'both' ? VIEWS[e.track].label + ' · ' : '') + t.label + ' · ' + fmtDate(e.date) + (plan ? ' · Planned' : '') + (e.private ? ' · Hidden when sharing' : '');
  const head = h('div', {class:'d-head'},
    h('div', {class:'d-badge ' + dir}, icon(t.icon, 28)),
    h('div', {class:'d-meta'}, h('div', {class:'d-kicker'}, kicker), h('h2', {class:'d-title'}, e.title)),
    h('span', {class:'pill ' + dir}, (plan ? 'Expected ' : '') + fmtScore(e.score) + ' · ' + WORDS[String(e.score)]),
    state.canEdit ? h('button', {class:'btn small', type:'button', onclick:() => openEditor(e.id)}, icon('edit',16), 'Edit') : null
  );
  const blocks = [];
  if (e.story) blocks.push(h('p', {class:'story'}, e.story));
  else if (!e.reflection && !e.lesson) blocks.push(h('p', {class:'muted'}, state.canEdit ? 'No story yet. Tap Edit to write what happened.' : 'No story added yet.'));
  if (e.reflection) blocks.push(h('div', {class:'reflect'}, h('h3', null, reflectLabel(e.score)), h('p', null, e.reflection)));
  if (e.lesson) blocks.push(h('div', {class:'reflect'}, h('h3', null, 'What I learned'), h('p', null, e.lesson)));
  if (e.people) blocks.push(h('div', {class:'people'}, h('span', {class:'ppl-l'}, 'With'), e.people.split(/\s*,\s*/).filter(Boolean).map(n => h('span', {class:'tag'}, n))));
  const body = h('div', {class:'d-body'}, h('div', {class:'d-text'}, blocks));

  const prev = evs[idx-1], next = evs[idx+1];
  const nb = (ev, dirName) => h('button', {class:'nav-btn', type:'button', onclick:() => select(ev.id, {reveal:false})},
    dirName === 'prev' ? icon('arrowl', 18) : null,
    h('span', {class:'t'}, h('small', null, (dirName === 'prev' ? 'Earlier · ' : 'Next · ') + fmtDate(ev.date)), h('b', null, ev.title)),
    dirName === 'next' ? icon('arrowr', 18) : null);
  const nav = h('div', {class:'d-nav'}, prev ? nb(prev,'prev') : h('span'), h('span', {class:'count'}, `${idx+1} of ${evs.length}`), next ? nb(next,'next') : h('span'));
  box.append(head, body, nav);
}
function renderList(){
  const ol = $('list'), all = sorted(), evs = all.filter(e => !state.filter || e.type === state.filter), both = state.view === 'both';
  ol.replaceChildren();
  $('listSec').hidden = !state.loaded || !all.length;
  $('listH').textContent = state.filter ? TYPES[state.filter].label + ' moments' : 'All moments';
  if (!evs.length) ol.append(h('li', {class:'muted'}, 'No moments of this type yet.'));
  /* newest first, under its year; what is planned comes before all of them */
  let label = '', into = null;
  evs.slice().reverse().forEach(e => {
    const t = TYPES[e.type] || TYPES.win, dir = dirOf(e.score), y = isPlanned(e) ? 'Next' : String(parse(e.date).y);
    if (y !== label) { label = y; into = h('ol'); ol.append(h('li', {class:'yr'}, h('h3', null, y), into)); }
    into.append(h('li', null, h('button', {class:'row', type:'button', 'aria-current': e.id === state.selId ? 'true' : null, onclick:() => select(e.id, {reveal:true})},
      h('span', {class:'mini ' + dir}, icon(t.icon, 16)),
      h('span', {class:'when'}, fmtDate(e.date)),
      h('span', {class:'what'}, h('span', {'data-when':fmtDate(e.date)}, e.title),
        both ? h('b', {class:'trk ' + (e.track === 'life' ? 'l' : 'c')}, VIEWS[e.track].label) : null,
        isPlanned(e) ? h('b', {class:'trk p'}, 'Planned') : null,
        e.private ? h('b', {class:'trk p'}, 'Hidden') : null),
      h('span', {class:'pill ' + dir}, fmtScore(e.score)))));
  });
}
function renderPhotos(){
  const sec = $('photoSec'), box = $('collage'), list = sortedPhotos();
  const canAdd = state.canEdit && !!state.assets && !!state.db && state.view !== 'both';
  sec.hidden = !state.loaded || !!state.error || (!list.length && !canAdd);
  $('photoActions').hidden = !canAdd; $('btnPhotos').hidden = !list.length;   // with no photos yet, the panel below has the button
  $('photoNote').textContent = state.view === 'both' && state.canEdit ? 'Showing photos from both journeys. Switch to Career or Life to add new ones.' : !list.length ? '' : state.canEdit ? 'Tap a photo to see it larger. Tap the pencil to write or change its caption.' : 'Tap a photo to see it larger.';
  box.replaceChildren();
  if (sec.hidden) return;
  if (!list.length) {
    box.append(h('div', {class:'collage-empty'},
      h('p', null, 'No photos yet. Drop photos here, or choose them from your device. You write the caption for each one.'),
      h('button', {class:'btn primary', type:'button', onclick:() => $('photoFile').click()}, icon('camera', 18), 'Add photos')));
    return;
  }
  const items = list.map(p => ({p, id:p.id, when:p.when, cap:p.caption}));
  const grid = h('div', {class:'collage'});
  list.forEach((p, i) => {
    const size = p.size === 'auto' ? (i % 7 === 0 ? 'large' : i % 7 === 3 ? 'tall' : i % 7 === 5 ? 'wide' : 'small') : p.size;
    const hasCap = p.when || p.caption;
    const cap = hasCap
      ? h('span', {class:'pt-cap'}, p.when ? h('span', {class:'pt-when'}, p.when) : null, p.caption ? h('span', {class:'pt-text'}, p.caption) : null)
      : (state.canEdit ? h('span', {class:'pt-cap'}, h('span', {class:'pt-text pt-hint'}, 'Add a caption')) : null);
    grid.append(h('div', {class:'pt ' + size},
      h('button', {class:'pt-main', type:'button', 'aria-label':(p.caption || 'Photo ' + (i+1)) + ', open larger', onclick:() => openLightbox(items, i)}, photoImg(p, p.caption || '', true), cap),
      state.canEdit ? h('button', {class:'pt-edit', type:'button', 'aria-label':'Edit caption for photo ' + (i+1), onclick:() => openPhotoEditor(p.id)}, icon('edit', 18)) : null));
  });
  box.append(grid);
}
let dataRev = 0;   // goes up whenever the page redraws from new data: a picture started before it is thrown away
function renderAll(){ dataRev++; pendingSave = null; if (state.money && !moneyOn()) state.money = false; document.body.classList.toggle('mo-on', !!state.money); ensureSel(); renderTabs(); renderHead(); if (!state.money) { renderLegend(); renderBanner(); renderChart(); renderDetail(); renderList(); renderPhotos(); }   /* hidden while Wealth shows: drawn when Journey comes back */ if (!$('shareSheet').hidden) renderShare(); if (window.AltitudeMoneyUI) window.AltitudeMoneyUI.render(state.money); }

/* ---------- lightbox ---------- */
const lb = {items:[], i:0, from:null, seq:0};
function openLightbox(items, i){ lb.items = items; lb.i = i; lb.from = document.activeElement; $('lb').hidden = false; syncInert(); showLb(); $('lbClose').focus(); }
function showLb(){
  const it = lb.items[lb.i];
  const img = $('lbImg'), my = ++lb.seq, now = cachedSrc(it.p);
  img.alt = it.cap || 'Photo'; $('lbMiss').hidden = true;
  if (now) { img.hidden = false; img.src = now; }
  else {
    img.hidden = true; img.removeAttribute('src');
    photoSrcAsync(it.p).then(u => { if (my === lb.seq) { img.hidden = false; img.src = u; } }, () => { if (my === lb.seq) $('lbMiss').hidden = false; });
  }
  const parts = [it.when, it.cap].filter(Boolean);
  parts.push((lb.i+1) + ' of ' + lb.items.length);
  $('lbCap').textContent = parts.join(' · ');
  const many = lb.items.length > 1; $('lbPrev').hidden = !many; $('lbNext').hidden = !many;
  $('lbEdit').hidden = !(state.canEdit && it.id);
}
function closeLightbox(){ lb.seq++; $('lb').hidden = true; syncInert(); $('lbImg').removeAttribute('src'); if (lb.from && lb.from.focus) lb.from.focus(); }
function stepLb(d){ lb.i = (lb.i + d + lb.items.length) % lb.items.length; showLb(); }

/* ---------- editing ---------- */
async function shrink(file, max, quality){
  let bmp;
  try { bmp = await createImageBitmap(file, {imageOrientation:'from-image'}); } catch (e) { bmp = await createImageBitmap(file); }
  const s = Math.min(1, (max || 1600) / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width*s)), hh = Math.max(1, Math.round(bmp.height*s));
  const c = document.createElement('canvas'); c.width = w; c.height = hh;
  const g = c.getContext('2d');
  g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, w, hh);          // a JPEG has no transparency: see-through parts become white, not black
  g.drawImage(bmp, 0, 0, w, hh);
  if (bmp.close) bmp.close();                                // an iPad has little memory to spare for a big photo
  try { return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), 'image/jpeg', quality || 0.86)); }
  finally { c.width = c.height = 0; }
}
function uploadMsg(err){
  const c = err && err.code;
  if (c === 'too_large') return 'That photo is too large.';
  if (c === 'quota_or_state') return 'Photo storage for this journey is full.';
  if (c === 'rate_limited') return 'Too many uploads at once. Wait a moment and try again.';
  if (c === 'unsupported_type') return 'That file type is not supported. Use a JPEG, PNG or WebP photo.';
  return 'That photo could not be uploaded.';
}
const ed = {id:null, track:'career', busy:false, confirmDel:false, from:null};
function setStatus(id, msg, ok){ const s = $(id); s.textContent = msg || ''; s.className = 'status' + (ok ? ' ok' : ''); }
function buildMonths(){
  const sel = $('edMonth'); sel.replaceChildren();
  MONTHS.forEach((m,i) => sel.append(h('option', {value:String(i+1)}, m)));
}
function buildTypeGrid(track, keep){
  const g = $('edTypes'); g.replaceChildren();
  const order = VIEWS[track].order;
  order.forEach(k => g.append(h('div', null, h('input', {type:'radio', class:'sr', name:'etype', id:'et-' + k, value:k}),
    h('label', {class:'tt', for:'et-' + k}, icon(TYPES[k].icon, 22), TYPES[k].label))));
  $('et-' + (order.indexOf(keep) >= 0 ? keep : order[0])).checked = true;
  $('edName').placeholder = VIEWS[track].ph;
}
function updateFuture(){
  const y = parseInt($('edYear').value, 10), m = String(+$('edMonth').value).padStart(2, '0');
  $('edFuture').textContent = (y >= 1970 && y <= 2100 && (y + '-' + m) > today()) ? 'That date is in the future, so this will show as planned.' : '';
}
function updateScoreOut(){
  const v = +$('edScore').value;
  $('edScoreOut').textContent = fmtScore(v) + ' · ' + WORDS[String(v)];
  $('edReflectLbl').textContent = reflectLabel(v) + '?';
}
function openEditor(id){
  const e = id ? state.events.find(x => x.id === id) : null;
  ed.id = id || null; ed.track = e ? e.track : (state.view === 'both' ? 'career' : state.view);
  ed.confirmDel = false; ed.busy = false; ed.from = document.activeElement;
  const now = new Date(), p = (e && parse(e.date)) || {y:now.getFullYear(), m:now.getMonth()+1};
  $('edHead').textContent = e ? 'Edit moment' : 'Add moment';
  $('edTrackField').hidden = !(state.view === 'both' && !e);
  $('etr-' + ed.track).checked = true;
  buildTypeGrid(ed.track, e ? e.type : null);
  $('edMonth').value = String(p.m); $('edYear').value = String(p.y);
  $('edName').value = e ? e.title : ''; $('edScore').value = String(e ? e.score : 2);
  $('edStory').value = e ? e.story : ''; $('edReflect').value = e ? e.reflection : '';
  $('edLesson').value = e ? e.lesson : ''; $('edPeople').value = e ? e.people : '';
  ed.priv0 = !!(e && e.private); $('edPrivate').checked = ed.priv0;
  $('edDelete').hidden = !e; $('edDelete').textContent = 'Delete';
  $('edSave').disabled = false; setStatus('edStatus', '');
  updateScoreOut(); updateFuture();
  $('editor').hidden = false; syncInert();
  $('edName').focus();
}
/* Deletes picture files. Returns the ids that could not be deleted. */
async function dropAssets(ids){ const failed = []; for (const id of ids) { forgetPhotoUrl(id); try { await state.assets.delete(id); } catch (e) { failed.push(id); } } return failed; }
function closeEditor(){
  $('editor').hidden = true; syncInert();
  if (ed.from && ed.from.focus && document.contains(ed.from)) ed.from.focus();
}
async function saveEvent(ev){
  ev.preventDefault();
  if (ed.busy) return;
  const title = $('edName').value.trim();
  if (!title) { setStatus('edStatus', 'Give this moment a headline.'); $('edName').focus(); return; }
  const y = parseInt($('edYear').value, 10);
  if (!(y >= 1970 && y <= 2100)) { setStatus('edStatus', 'Enter a four-digit year.'); $('edYear').focus(); return; }
  const date = y + '-' + String(+$('edMonth').value).padStart(2, '0');
  const chk = document.querySelector('input[name=etype]:checked');
  const existing = ed.id ? state.events.find(x => x.id === ed.id) : null;
  const id = ed.id || (date + '-' + Math.random().toString(36).slice(2, 7));
  const doc = {track:ed.track, lesson:$('edLesson').value.trim(), people:$('edPeople').value.trim(), date, type:chk ? chk.value : 'win', title, score:+$('edScore').value, story:$('edStory').value.trim(), reflection:$('edReflect').value.trim(),
    createdAt:(existing && existing.createdAt) || Date.now(), updatedAt:Date.now()};
  // The hide switch is written only when it differs from what is stored, with a time the store uses to merge two devices' edits.
  // An untouched switch follows the stored value: a "hide" that synced in while this editor was open must not be undone.
  const touched = $('edPrivate').checked !== ed.priv0, wasHidden = !!(existing && existing.private);
  const hide = touched ? $('edPrivate').checked : existing ? wasHidden : ed.priv0;
  if (hide !== wasHidden) { doc.private = hide; doc.privateAt = Math.max(Date.now(), (existing ? existing.privateAt : 0) + 1); }
  ed.busy = true; $('edSave').disabled = true; setStatus('edStatus', 'Saving…', true);
  try {
    const ref = state.db.doc('events/' + id);
    if (!existing) await ref.set(doc);
    else {
      // update() keeps fields this page does not know about. It also keeps the old fields, so an example is turned into a real moment explicitly.
      const part = Object.assign({}, doc); if (existing.createdAt) delete part.createdAt; if (existing.sample) part.sample = false;
      try { await ref.update(part); }
      catch (err) {
        if (!err || err.code !== 'not_found') throw err;   // deleted on another device meanwhile: write it whole
        const full = Object.assign({}, doc);
        if (hide) { full.private = true; full.privateAt = doc.privateAt || existing.privateAt || Date.now(); }
        await ref.set(full);
      }
    }
  }
  catch (err) { ed.busy = false; $('edSave').disabled = false; setStatus('edStatus', 'Could not save. Check your connection and try again.'); return; }
  ed.busy = false; closeEditor(); state.pendingSel = id; select(id, {reveal:true});
}
async function deleteEvent(){
  if (!ed.id || ed.busy) return;
  if (!ed.confirmDel) { ed.confirmDel = true; $('edDelete').textContent = 'Tap again to delete'; setTimeout(() => { ed.confirmDel = false; $('edDelete').textContent = 'Delete'; }, 4000); return; }
  ed.busy = true;
  const id = ed.id, raw = rawDocs('events', [id]).get(id);
  try { await state.db.doc('events/' + id).delete(); }
  catch (err) { ed.busy = false; setStatus('edStatus', 'Could not delete. Try again.'); return; }
  ed.busy = false; closeEditor();
  if (raw) undoOffer({msg:'Moment deleted.', items:[{path:'events/' + id, doc:raw}], selId:id});
}
/* photo collage */
const pe = {id:null, busy:false, confirmDel:false, from:null, seq:0};
async function addPhotos(files){
  files = files.filter(f => f && /^image\//.test(f.type));
  if (!files.length) { setStatus('photoStatus', 'Choose image files (JPEG, PNG or WebP).'); return; }
  if (!state.assets || !state.db) { setStatus('photoStatus', 'Adding photos is not available in this view.'); return; }
  let order = state.photos.reduce((m, p) => Math.max(m, p.order), 0), ok = 0, n = 0, fail = '';
  for (const f of files) {
    n++; setStatus('photoStatus', `Uploading photo ${n} of ${files.length}…`, true);
    let r, t = null;
    try {
      const big = await shrink(f, 1800);
      r = await state.assets.upload(big, {type:'image/jpeg'});
      try { t = await state.assets.upload(await shrink(big, 480, 0.8), {type:'image/jpeg'}); } catch (e) { t = null; }   // the album grid's small copy: the photo works without it
    }
    catch (err) { fail = uploadMsg(err); continue; }
    order += 1;
    const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    try { await state.db.doc('photos/' + id).set({track:state.view, assetId:r.id, thumbId:t ? t.id : '', caption:'', when:'', size:'auto', order, createdAt:Date.now()}); ok++; }
    catch (err) { fail = 'A photo uploaded but could not be saved. Try again.'; try { await state.assets.delete(r.id); if (t) await state.assets.delete(t.id); } catch (e) {} }
  }
  if (fail) setStatus('photoStatus', (ok ? ok + ' added. ' : '') + fail);
  else setStatus('photoStatus', ok === 1 ? 'Photo added. Tap the pencil on it to write a caption.' : ok + ' photos added. Tap the pencil on a photo to write its caption.', true);
}
function openPhotoEditor(id){
  const p = state.photos.find(x => x.id === id); if (!p) return;
  pe.id = id; pe.busy = false; pe.confirmDel = false; pe.from = document.activeElement;
  const pv = $('pPreview'), pseq = ++pe.seq, pnow = cachedSrc(p);
  $('pMiss').hidden = true;
  if (pnow) { pv.hidden = false; pv.src = pnow; }
  else {
    pv.hidden = true; pv.removeAttribute('src');
    photoSrcAsync(p).then(u => { if (pseq === pe.seq) { pv.hidden = false; pv.src = u; } }, () => { if (pseq === pe.seq) $('pMiss').hidden = false; });
  }
  $('pCaption').value = p.caption; $('pWhen').value = p.when; $('pSize').value = p.size;
  $('pDelete').textContent = 'Delete photo'; $('pSave').disabled = false; setStatus('pStatus', '');
  $('photoEditor').hidden = false; syncInert(); refreshOrderButtons(); $('pCaption').focus();
}
function refreshOrderButtons(){
  if ($('photoEditor').hidden) return;
  const p = state.photos.find(x => x.id === pe.id);
  const list = p ? sortedPhotos().filter(x => x.track === p.track) : [], i = list.findIndex(x => x.id === pe.id);
  if (i < 0) { closePhotoEditor(); return; }
  $('pEarlier').disabled = i === 0; $('pLater').disabled = i === list.length - 1;
}
function closePhotoEditor(){
  pe.seq++; $('photoEditor').hidden = true; syncInert(); $('pPreview').removeAttribute('src');
  if (pe.from && pe.from.focus && document.contains(pe.from)) pe.from.focus();
  pe.id = null;
}
async function savePhoto(ev){
  ev.preventDefault(); if (pe.busy || !pe.id) return;
  pe.busy = true; $('pSave').disabled = true; setStatus('pStatus', 'Saving…', true);
  try { await state.db.doc('photos/' + pe.id).update({caption:$('pCaption').value.trim(), when:$('pWhen').value.trim(), size:$('pSize').value, updatedAt:Date.now()}); }
  catch (err) { pe.busy = false; $('pSave').disabled = false; setStatus('pStatus', 'Could not save. Try again.'); return; }
  pe.busy = false; closePhotoEditor();
}
async function movePhoto(dir){
  if (pe.busy || !pe.id) return;
  const cur = state.photos.find(x => x.id === pe.id);
  const arr = cur ? sortedPhotos().filter(x => x.track === cur.track) : [], i = arr.findIndex(x => x.id === pe.id), j = i + dir;
  if (i < 0 || j < 0 || j >= arr.length) return;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  pe.busy = true; setStatus('pStatus', 'Moving…', true);
  try { await Promise.all(arr.map((p, k) => p.order !== k + 1 ? state.db.doc('photos/' + p.id).update({order:k + 1}) : null)); setStatus('pStatus', ''); }
  catch (err) { setStatus('pStatus', 'Could not move the photo. Try again.'); }
  pe.busy = false; refreshOrderButtons();
}
async function deletePhoto(){
  if (!pe.id || pe.busy) return;
  if (!pe.confirmDel) { pe.confirmDel = true; $('pDelete').textContent = 'Tap again to delete'; setTimeout(() => { pe.confirmDel = false; $('pDelete').textContent = 'Delete photo'; }, 4000); return; }
  const id = pe.id, p = state.photos.find(x => x.id === id), raw = rawDocs('photos', [id]).get(id); pe.busy = true;
  const file = p && p.assetId && state.assets ? p.assetId : '', small = p && p.thumbId && state.assets ? p.thumbId : '';
  if (raw && small) addPendingDrop(small);
  if (raw && file) addPendingDrop(file);     // written first: if the app closes during the Undo window, the next start deletes the file
  try { await state.db.doc('photos/' + id).delete(); }
  catch (err) { if (raw && file) removePendingDrop(file); if (raw && small) removePendingDrop(small); pe.busy = false; setStatus('pStatus', 'Could not delete. Try again.'); return; }
  if (!raw && file) await dropAssets([file].concat(small ? [small] : []));   // no raw copy to restore from: delete as before, no Undo
  pe.busy = false; closePhotoEditor();
  if (raw) undoOffer({msg:'Photo deleted.', items:[{path:'photos/' + id, doc:raw}], assetId:file, thumbId:small});
}

/* share and export */
function timelineText(){
  const evs = shareable(), title = (state.meta && state.meta.title) || 'My journey';
  const flat = t => String(t).replace(/\n+/g, ' ');
  const lines = [title + ' · ' + VIEWS[state.view].label, ''];
  evs.forEach(e => {
    lines.push(fmtDate(e.date) + ' · ' + (state.view === 'both' ? VIEWS[e.track].label + ' · ' : '') + TYPES[e.type].label + (isPlanned(e) ? ' (planned)' : '') + ': ' + e.title + ' (' + fmtScore(e.score) + ')');
    if (e.story) lines.push('  ' + flat(e.story));
    if (e.reflection) lines.push('  ' + reflectLabel(e.score) + ': ' + flat(e.reflection));
    if (e.lesson) lines.push('  Learned: ' + flat(e.lesson));
    if (e.people) lines.push('  With: ' + e.people);
    lines.push('');
  });
  return lines.join('\n').trim();
}
const sh = {from:null};
/* Fills the share sheet from the current data. It runs when the sheet opens and again whenever the data changes underneath it. */
function renderShare(){
  const vis = shareable(), n = sorted().length - vis.length, allHidden = n > 0 && !vis.length;
  $('shHidden').hidden = n === 0;
  $('shHidden').textContent = !n ? '' : allHidden ? 'Every moment in this view is set to hide when sharing.' : n === 1 ? '1 moment is hidden and left out.' : n + ' moments are hidden and left out.';
  $('shText').value = allHidden ? '' : timelineText();
  $('shTextField').hidden = allHidden;
  $('shImage').hidden = !vis.length; $('shCopy').hidden = !vis.length;
  $('shBackup').hidden = !state.canEdit || !state.db;
}
function openShare(){
  sh.from = document.activeElement;
  renderShare(); setStatus('shStatus', '');
  $('shareSheet').hidden = false; syncInert(); $('shClose').focus();
}
function closeShare(){ pendingSave = null; $('shareSheet').hidden = true; syncInert(); if (sh.from && sh.from.focus && document.contains(sh.from)) sh.from.focus(); }
async function copyText(){
  if (!shareable().length) return;
  const ta = $('shText'); ta.value = timelineText();
  try { await navigator.clipboard.writeText(ta.value); setStatus('shStatus', 'Copied. Paste it into an email or a note.', true); return; } catch (e) {}
  ta.focus(); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
  setStatus('shStatus', ok ? 'Copied. Paste it into an email or a note.' : 'Select the text below and copy it.', ok);
}
/* The picture is drawn from shareable() only, never from the chart on screen, so a hidden moment cannot show through the curve,
   the axis range or the year widths. The drawing sits in a temporary off-screen element only so styles can be
   read; all of that happens before the first await, and the element is gone again by then. */
function pictureSvg(evs){
  const cw = $('chartScroll').clientWidth || 960;
  const d = drawChart(evs, {cw, selId:state.selId, filter:state.filter, allLabels:true});   // a picture cannot be tapped: every title shows   // a hidden selected moment is not in evs: no selection is drawn
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true'); host.inert = true;
  host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;width:' + cw + 'px';
  host.innerHTML = d.svg;
  document.body.append(host);
  try {
    const svg = host.querySelector('svg');
    const clone = svg.cloneNode(true); clone.setAttribute('xmlns', NS);
    const src = svg.querySelectorAll('*'), dst = clone.querySelectorAll('*');
    const props = ['fill','fill-opacity','stroke','stroke-opacity','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin','opacity','font-size','font-weight','letter-spacing','paint-order','text-anchor','color'];
    src.forEach((s, i) => { const cs = getComputedStyle(s); let st = ''; props.forEach(p => { const v = cs.getPropertyValue(p); if (v) st += p + ':' + v + ';'; }); dst[i].setAttribute('style', st + 'font-family:system-ui,-apple-system,"Segoe UI",sans-serif;'); });
    Array.from(clone.querySelectorAll('use')).forEach(u => {
      const sym = document.getElementById((u.getAttribute('href') || '').replace('#', ''));
      if (!sym) { u.remove(); return; }
      const x = +u.getAttribute('x') || 0, y = +u.getAttribute('y') || 0, w = +u.getAttribute('width') || 24;
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('transform', `translate(${x} ${y}) scale(${w/24})`); g.setAttribute('style', 'color:' + (u.style.color || '#000'));
      g.innerHTML = sym.innerHTML; u.replaceWith(g);
    });
    return {xml:new XMLSerializer().serializeToString(clone), W:d.W, Hh:d.H};
  } finally { host.remove(); }
}
async function chartToPng(){
  const evs = shareable(); if (!evs.length) throw new Error('nochart');
  const eyebrow = eyebrowFor(evs);   // not read from the page: that line may name the year of a hidden first moment
  const {xml, W, Hh} = pictureSvg(evs);
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('img')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml); });
  const root = getComputedStyle(document.documentElement), cv = n => root.getPropertyValue(n).trim();
  const pad = 32, headH = 118, ff = 'system-ui,-apple-system,"Segoe UI",sans-serif';
  const cwid = W + pad*2, chei = Hh + headH + pad*2;
  // Safari limits a canvas to about 16.7 million pixels and 16384 px a side: lower the scale for a very wide chart.
  const sc = Math.min(W > 2400 ? 1 : 2, 16384 / cwid, 16384 / chei, Math.sqrt(16000000 / (cwid * chei)));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.floor(cwid * sc)); c.height = Math.max(1, Math.floor(chei * sc));
  const g = c.getContext('2d'); g.scale(sc, sc);
  g.fillStyle = getComputedStyle(document.body).backgroundColor; g.fillRect(0, 0, W + pad*2, Hh + headH + pad*2);
  g.fillStyle = cv('--muted'); g.font = '500 13px ui-monospace,Menlo,monospace'; g.fillText(eyebrow.toUpperCase(), pad, pad + 14);
  g.fillStyle = cv('--ink'); g.font = '700 40px ' + ff; g.fillText($('title').textContent, pad, pad + 58);
  const sub = (state.meta && state.meta.subtitle) || '';
  if (sub) { g.fillStyle = cv('--muted'); g.font = '400 17px ' + ff; g.fillText(sub, pad, pad + 88); }
  const cy = pad + headH;
  g.beginPath(); if (g.roundRect) g.roundRect(pad, cy, W, Hh, 16); else g.rect(pad, cy, W, Hh);
  g.fillStyle = cv('--surface'); g.fill(); g.strokeStyle = cv('--line'); g.lineWidth = 1; g.stroke();
  g.drawImage(img, pad, cy, W, Hh);
  return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('png')), 'image/png'));
}
/* Saving a file: the share sheet on touch devices that can share files, otherwise a download link. */
let pendingSave = null;   // a finished file whose share tap expired; the next tap shares it at once
const coarsePointer = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
const ymd = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
/* Resolves 'saved', 'cancelled' (share sheet closed) or 'again' (the tap expired: tap once more). Rejects if nothing worked. */
async function saveFile(filename, blob, rev){
  if (coarsePointer() && typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    let file = null;
    try { file = new File([blob], filename, {type:blob.type || 'application/octet-stream'}); } catch (e) {}
    let can = false;
    try { can = !!file && navigator.canShare({files:[file]}); } catch (e) {}
    if (can) {
      try { await navigator.share({files:[file]}); pendingSave = null; return 'saved'; }
      catch (e) {
        if (e && e.name === 'AbortError') { pendingSave = null; return 'cancelled'; }
        if (e && e.name === 'NotAllowedError') { pendingSave = rev === undefined || rev === dataRev ? {filename, blob} : null; return 'again'; }
        // Anything else: fall back to a download.
      }
    }
  }
  pendingSave = null;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener'; a.hidden = true;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'saved';
}
async function saveImage(){
  if (!shareable().length) return;
  let name = 'journey-' + state.view + '.png', blob, rev = dataRev;
  if (pendingSave && pendingSave.filename === name) blob = pendingSave.blob;   // no await before sharing, so the tap still counts
  else {
    setStatus('shStatus', 'Preparing the picture…', true);
    // If the data changes while the picture is being made (a sync arrives), that picture is thrown away and made again.
    for (let tries = 0; ; tries++) {
      rev = dataRev;
      try { blob = await chartToPng(); } catch (e) { setStatus('shStatus', 'Could not make the picture. Use “Copy as text” instead.'); return; }
      if (rev === dataRev) break;
      blob = null;
      if (tries >= 4) { setStatus('shStatus', 'Your moments keep changing. Try again in a moment.'); return; }
      if (!shareable().length) { setStatus('shStatus', ''); return; }
    }
    name = 'journey-' + state.view + '.png';
  }
  let r; try { r = await saveFile(name, blob, rev); } catch (err) { setStatus('shStatus', 'Could not save the picture. Use “Copy as text” instead.'); return; }
  if (r === 'cancelled') setStatus('shStatus', 'Not saved.');
  else if (r === 'again') setStatus('shStatus', 'Ready. Tap Save chart as image again.', true);
  else setStatus('shStatus', 'Picture ready.', true);
}
async function saveBackup(statusId){
  if (!state.db || typeof state.db.exportAll !== 'function') return;
  const blob = new Blob([JSON.stringify(state.db.exportAll(), null, 2)], {type:'application/json'});
  let r; try { r = await saveFile('altitude-backup-' + ymd() + '.json', blob); } catch (err) { setStatus(statusId, 'Could not save the backup.'); return; }
  if (r === 'cancelled') setStatus(statusId, 'Not saved.');
  else if (r === 'again') setStatus(statusId, 'Ready. Tap Back up data again.', true);
  else setStatus(statusId, 'Backup ready. It holds your moments and captions, hidden ones included, not the photo files.', true);
}

/* ---------- every photo file, in parts ----------
   The repository is the only home of the photo files, so this saves a copy: a zip of up to 50 photos per tap
   (an iPad can hold that much at once), with a list of captions. Each tap saves the next part. */
const ZIP_PART = 50;
let crcT = null, photoPart = 0;
function crc32(b){
  if (!crcT) { crcT = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } }
  let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
/* A zip without compression (a JPEG does not get smaller): [{name, bytes}] -> Blob. */
function zipFiles(files){
  const enc = new TextEncoder(), out = [], central = []; let off = 0, csize = 0;
  const le = (n, size) => { const a = new Uint8Array(size); for (let i = 0; i < size; i++) a[i] = (n >>> (8 * i)) & 255; return a; };
  files.forEach(f => {
    const name = enc.encode(f.name), crc = crc32(f.bytes), sz = f.bytes.length;
    const head = [le(0x04034b50, 4), le(20, 2), le(0x0800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc, 4), le(sz, 4), le(sz, 4), le(name.length, 2), le(0, 2), name];
    central.push([le(0x02014b50, 4), le(20, 2), le(20, 2), le(0x0800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc, 4), le(sz, 4), le(sz, 4), le(name.length, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(off, 4), name]);
    head.forEach(x => { out.push(x); off += x.length; }); out.push(f.bytes); off += sz;
  });
  central.forEach(c => c.forEach(x => { out.push(x); csize += x.length; }));
  out.push(le(0x06054b50, 4), le(0, 2), le(0, 2), le(files.length, 2), le(files.length, 2), le(csize, 4), le(off, 4), le(0, 2));
  return new Blob(out, {type:'application/zip'});
}
async function downloadPhotos(){
  const st = 'stBackMsg';
  if (!state.assets || typeof state.assets.file !== 'function') return;
  const list = state.photos.filter(p => p.assetId).sort((a, b) => a.track.localeCompare(b.track) || a.order - b.order || a.createdAt - b.createdAt);
  if (!list.length) { setStatus(st, 'There are no photos to download yet.'); return; }
  const parts = Math.ceil(list.length / ZIP_PART), k = photoPart % parts, name = parts > 1 ? 'altitude-photos-' + ymd() + '-part-' + (k + 1) + '-of-' + parts + '.zip' : 'altitude-photos-' + ymd() + '.zip';
  let blob = pendingSave && pendingSave.filename === name ? pendingSave.blob : null, missing = 0;
  if (!blob) {
    const slice = list.slice(k * ZIP_PART, (k + 1) * ZIP_PART), files = [], lines = [];
    for (let i = 0; i < slice.length; i++) {
      const p = slice[i], n = k * ZIP_PART + i + 1, file = p.track + '-' + String(n).padStart(3, '0') + '.jpg';
      setStatus(st, 'Getting photo ' + (i + 1) + ' of ' + slice.length + (parts > 1 ? ' (part ' + (k + 1) + ' of ' + parts + ')' : '') + '…', true);
      try { files.push({name:file, bytes:new Uint8Array(await (await state.assets.file(p.assetId)).arrayBuffer())}); lines.push(file + '\t' + (p.when || '') + '\t' + p.caption.replace(/\s+/g, ' ')); }
      catch (e) { missing++; }
    }
    if (!files.length) { setStatus(st, 'Those photos could not be fetched. Check that sync is working, then try again.'); return; }
    files.push({name:'captions.txt', bytes:new TextEncoder().encode('File\tWhen\tCaption\n' + lines.join('\n') + '\n')});
    blob = zipFiles(files);
  }
  let r; try { r = await saveFile(name, blob); } catch (e) { setStatus(st, 'Could not save the photos.'); return; }
  if (r === 'again') { setStatus(st, 'Ready. Tap Download photos again.', true); return; }
  if (r === 'cancelled') { setStatus(st, 'Not saved.'); return; }
  photoPart = k + 1;
  setStatus(st, (parts > 1 ? 'Part ' + (k + 1) + ' of ' + parts + ' saved.' + (k + 1 < parts ? ' Tap Download photos for the next part.' : ' That was the last part.') : 'Photos saved.') + (missing ? ' ' + plural(missing, 'photo', 'photos') + ' could not be fetched.' : ''), true);
}

/* title editor */
const mt = {busy:false, from:null};
function openMeta(){
  const m = state.meta || {};
  mt.busy = false; mt.from = document.activeElement;
  $('mTitle').value = m.title || ''; $('mSub').value = m.subtitle || '';
  setStatus('mStatus', '');
  $('metaEditor').hidden = false; syncInert(); $('mTitle').focus();
}
function closeMeta(){
  $('metaEditor').hidden = true; syncInert(); if (mt.from && mt.from.focus) mt.from.focus();
}
async function saveMeta(ev){
  ev.preventDefault(); if (mt.busy) return;
  mt.busy = true; $('mSave').disabled = true; setStatus('mStatus', 'Saving…', true);
  try { await state.db.doc('journey/meta').set({title:$('mTitle').value.trim(), subtitle:$('mSub').value.trim()}); }
  catch (err) { mt.busy = false; $('mSave').disabled = false; setStatus('mStatus', 'Could not save. Try again.'); return; }
  mt.busy = false; $('mSave').disabled = false; closeMeta();
}

/* ---------- sync chip and settings ---------- */
function chipInfo(s){
  if (!s || s.state === 'local') return {text:'On this device only', kind:'local'};
  if (s.state === 'auth' || s.state === 'error') return {text:'Sync needs attention', kind:'attn'};
  if (s.state === 'offline') return {text: s.pending > 0 ? 'Offline · ' + s.pending + ' waiting' : 'Offline', kind:'offline'};
  if (s.state === 'syncing' || s.pending > 0) return {text:'Saving…', kind:'busy'};
  return {text:'Synced', kind:'synced'};
}
function renderSyncChip(){
  const btn = $('syncChip'); if (!btn) return;
  btn.hidden = !state.db;
  if (!state.db) return;
  const i = chipInfo(state.sync), t = $('syncChipText');
  if (t.textContent !== i.text) { t.textContent = i.text; btn.setAttribute('aria-label', 'Sync: ' + i.text + '. Open settings.'); }
  if (btn.getAttribute('data-s') !== i.kind) btn.setAttribute('data-s', i.kind);
}
const SYNC_ERRORS = {
  token_refused: 'GitHub refused the token. It may have expired. Paste a new one.',
  no_permission: 'The token is not allowed to use the altitude-data repository. Make a new token with Contents set to Read and write, and paste it here.',
  repo_not_found: 'GitHub cannot find the altitude-data repository with this token. Check the token was made for that repository, then paste it again.',
  read_only: 'The token can only read. Make a new token with Contents set to Read and write, and paste it here.',
  rate_limited: 'GitHub asked Altitude to slow down. It will try again by itself in a few minutes.',
  server: 'GitHub is having trouble right now. Altitude will try again by itself. Your data is safe on this device.',
  conflict: 'Another device kept saving at the same moment. Altitude will try again by itself. If this stays, tap Sync now.',
  public_repo: 'The altitude-data repository is public, so nothing was synced. Make it private on GitHub, then tap Sync now.',
  remote_corrupt: 'The synced file on GitHub could not be read, so Altitude left it alone. Your data is safe on this device. Check data.json in the repository.',
  remote_newer: 'Your data was saved by a newer version of Altitude. Reload the app to update.',
  quota_or_state: 'This device has no room left to save. Free up some space, then tap Sync now.',
  unknown: 'Syncing hit a problem. Your data is safe on this device. Tap Sync now to try again.'
};
const TOKEN_SAVED = 'Token saved on this device. Syncing now…';
const CONNECT_ERRORS = {
  bad_token: 'That does not look like a GitHub token. Copy the whole token again and paste it here.',
  bad_repo: 'The repository name is not valid.',
  quota_or_state: 'Could not keep the token on this device. Free up some space and try again.'
};
function syncLine(s){
  if (s.state === 'auth' || s.state === 'error') return {text:SYNC_ERRORS[s.error] || SYNC_ERRORS.unknown, bad:true};
  if (s.state === 'offline') return {text:'Offline. Your changes are saved on this device and will sync when you are back online.', bad:false};
  if (s.state === 'syncing') return {text:'Syncing now…', bad:false};
  if (s.pending > 0) return {text:'Connected. Your latest changes will sync in a moment.', bad:false};
  return {text:'Synced. Your journey is up to date on GitHub.', bad:false};
}
function ago(t){
  if (!t || !isFinite(t)) return 'Not yet';
  const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (sec < 45) return 'Just now';
  const m = Math.round(sec / 60); if (m < 60) return m + ' min ago';
  const hr = Math.round(m / 60); if (hr < 24) return hr + ' h ago';
  const d = Math.round(hr / 24); return d === 1 ? 'Yesterday' : d + ' days ago';
}
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const stt = {from:null, timer:null, busy:false, confirmForget:false, confirmReplace:false, forgetT:null, replaceT:null, restore:null};
function renderSettings(){
  if ($('settings').hidden || !state.db) return;
  const s = state.sync || state.db.sync.status(), on = s.state !== 'local';
  // A refused token needs the paste field next to the message that asks for a new one.
  $('stOff').hidden = on && s.state !== 'auth'; $('stIntro').hidden = on; $('stOn').hidden = !on;
  if ($('stSyncMsg').textContent === TOKEN_SAVED && (['auth','error','offline'].includes(s.state) || (s.state === 'idle' && !s.pending && s.lastSyncedAt))) setStatus('stSyncMsg', '');
  if (on) {
    const l = syncLine(s), line = $('stStatusLine');
    line.textContent = l.text; line.className = 'st-line' + (l.bad ? ' bad' : '');
    $('stLast').textContent = ago(s.lastSyncedAt);
    $('stPending').textContent = s.pending > 0 ? plural(s.pending, 'change', 'changes') : 'Nothing';
    $('stHint').textContent = s.tokenHint ? 'Ends in ' + s.tokenHint : 'Saved on this device';
    $('stSyncNow').disabled = s.state === 'syncing';
  }
  let conflicts = [];
  try { conflicts = typeof state.db.sync.conflicts === 'function' ? state.db.sync.conflicts() : []; } catch (e) {}
  $('stConflicts').hidden = !conflicts.length;
  if (conflicts.length) $('stConflictLine').textContent = plural(conflicts.length, 'overwritten edit is', 'overwritten edits are') + ' kept on this device, in case you want one back.';
}
function openSettings(){
  if (!state.db) return;
  stt.from = document.activeElement; stt.confirmForget = false; stt.confirmReplace = false;
  $('stForget').textContent = 'Forget token on this device'; $('stReplace').textContent = 'Replace everything';
  setStatus('stSyncMsg', ''); setStatus('stBackMsg', '');
  $('stToken').value = ''; resetRestore();
  if (window.AltitudeTheme) { const v = window.AltitudeTheme.get(); document.querySelectorAll('#stTheme input').forEach(r => { r.checked = r.value === v; }); }
  $('stPhotos').hidden = !state.assets || typeof state.assets.file !== 'function' || !state.photos.some(p => p.assetId);
  state.sync = state.db.sync.status();
  if (window.AltitudeMoneyUI) window.AltitudeMoneyUI.settings($('stMoney'));
  $('settings').hidden = false; syncInert(); renderSettings(); $('stClose').focus();
  clearInterval(stt.timer); stt.timer = setInterval(renderSettings, 15000);
}
function closeSettings(){
  clearInterval(stt.timer); stt.timer = null; clearTimeout(stt.forgetT); clearTimeout(stt.replaceT);
  $('stToken').value = ''; resetRestore();
  $('settings').hidden = true; syncInert();
  if (stt.from && stt.from.focus && document.contains(stt.from)) stt.from.focus();
}
async function connectToken(ev){
  ev.preventDefault();
  if (stt.busy || !state.db) return;
  const input = $('stToken'), value = input.value.trim();
  input.value = '';   // never keep the token in the page, whatever happens next
  if (!value) { setStatus('stSyncMsg', 'Paste your token first.'); input.focus(); return; }
  stt.busy = true; $('stConnect').disabled = true; setStatus('stSyncMsg', 'Connecting…', true);
  try { await state.db.sync.configure({token:value}); setStatus('stSyncMsg', TOKEN_SAVED, true); }
  catch (e) { setStatus('stSyncMsg', CONNECT_ERRORS[e && e.code] || 'Could not connect. Check the token and try again.'); }
  stt.busy = false; $('stConnect').disabled = false;
  state.sync = state.db.sync.status(); renderSyncChip(); renderSettings();
}
async function syncNowClicked(){
  if (!state.db || stt.busy) return;
  stt.busy = true; $('stSyncNow').disabled = true; setStatus('stSyncMsg', '');
  try { await state.db.sync.syncNow(); } catch (e) { setStatus('stSyncMsg', 'Syncing hit a problem. Try again in a moment.'); }
  stt.busy = false; state.sync = state.db.sync.status(); renderSyncChip(); renderSettings();
}
async function forgetToken(){
  if (!state.db || stt.busy) return;
  const b = $('stForget');
  if (!stt.confirmForget) {
    stt.confirmForget = true; b.textContent = 'Tap again to forget the token';
    stt.forgetT = setTimeout(() => { stt.confirmForget = false; b.textContent = 'Forget token on this device'; }, 4000);
    return;
  }
  clearTimeout(stt.forgetT); stt.confirmForget = false; b.textContent = 'Forget token on this device';
  stt.busy = true;
  try { await state.db.sync.clear(); setStatus('stSyncMsg', 'Token forgotten. Your data stays on this device.', true); }
  catch (e) { setStatus('stSyncMsg', 'Could not forget the token. Try again.'); }
  stt.busy = false; state.sync = state.db.sync.status(); renderSyncChip(); renderSettings();
}
async function downloadConflicts(){
  let list = []; try { list = state.db.sync.conflicts(); } catch (e) {}
  const blob = new Blob([JSON.stringify(list, null, 2)], {type:'application/json'});
  let r; try { r = await saveFile('altitude-overwritten-edits-' + ymd() + '.json', blob); } catch (e) { setStatus('stSyncMsg', 'Could not save the file.'); return; }
  setStatus('stSyncMsg', r === 'cancelled' ? 'Not saved.' : r === 'again' ? 'Tap Download them again.' : 'File ready.', r !== 'cancelled');
}

/* restore from a backup file */
const MAX_BACKUP = 20 * 1024 * 1024, ID_OK = /^[A-Za-z0-9_-]{1,80}$/;
const BAD_BACKUP = 'That file is not an Altitude backup, so nothing was changed. Choose a file saved with “Back up data”.';
function resetRestore(){
  stt.restore = null; stt.confirmReplace = false; clearTimeout(stt.replaceT);
  $('stPreview').hidden = true; $('stReplace').textContent = 'Replace everything'; $('stFile').value = '';
}
function inspectBackup(data){
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const ev = data.events, ph = data.photos;
  if ((ev !== undefined && !Array.isArray(ev)) || (ph !== undefined && !Array.isArray(ph))) return null;
  if (ev === undefined && ph === undefined && !(data.meta && typeof data.meta === 'object')) return null;
  const ids = arr => (arr || []).filter(x => x && typeof x === 'object' && typeof x.id === 'string' && ID_OK.test(x.id)).map(x => x.id);
  const evIds = ids(ev), phIds = ids(ph);
  const haveE = new Set(state.events.map(e => e.id)), haveP = new Set(state.photos.map(p => p.id));
  const t = typeof data.exportedAt === 'string' ? new Date(data.exportedAt) : null, ok = t && isFinite(t.getTime());
  let here = {}; try { here = state.db && typeof state.db.exportAll === 'function' ? state.db.exportAll() : {}; } catch (e) {}
  const latest = [].concat(here.events || [], here.photos || []).reduce((m, x) => Math.max(m, typeof x.updatedAt === 'number' ? x.updatedAt : 0), 0);
  const day = d => d.toLocaleDateString(undefined, {day:'numeric', month:'short', year:'numeric'});
  return {moments:evIds.length, photos:phIds.length, newMoments:evIds.filter(i => !haveE.has(i)).length, newPhotos:phIds.filter(i => !haveP.has(i)).length,
    date: ok ? day(t) : null, older: ok && latest > t.getTime() + 60000 ? day(new Date(latest)) : null};
}
async function chooseBackup(file){
  resetRestore(); setStatus('stBackMsg', '');
  if (!file) return;
  if (file.size > MAX_BACKUP) { setStatus('stBackMsg', 'That file is larger than 20 MB, so it is not an Altitude backup. Nothing was changed.'); return; }
  let data; try { data = JSON.parse(await file.text()); } catch (e) { setStatus('stBackMsg', BAD_BACKUP); return; }
  const info = inspectBackup(data);
  if (!info) { setStatus('stBackMsg', BAD_BACKUP); return; }
  stt.restore = {data};
  $('stPrevInfo').textContent = 'This backup holds ' + plural(info.moments, 'moment', 'moments') + ' and ' + plural(info.photos, 'photo', 'photos') + ', saved ' + (info.date || 'on an unknown date') + '.';
  $('stPrevNew').textContent = (info.newMoments || info.newPhotos)
    ? plural(info.newMoments, 'moment', 'moments') + ' and ' + plural(info.newPhotos, 'photo', 'photos') + ' in it are new compared with this device.'
    : 'Nothing in it is new compared with this device.';
  $('stPrevOld').hidden = !info.older;
  $('stPrevOld').textContent = info.older ? 'This backup is older than your latest change here, on ' + info.older + '. Replace everything would remove what you added or changed since.' : '';
  $('stPreview').hidden = false;
}
async function runRestore(mode){
  if (!stt.restore || stt.busy || !state.db) return;
  if (mode === 'replace' && !stt.confirmReplace) {
    stt.confirmReplace = true; $('stReplace').textContent = 'Tap again to replace everything';
    stt.replaceT = setTimeout(() => { stt.confirmReplace = false; $('stReplace').textContent = 'Replace everything'; }, 4000);
    return;
  }
  const data = stt.restore.data;
  stt.busy = true; $('stMerge').disabled = true; $('stReplace').disabled = true;
  if (mode === 'replace') {
    /* A copy of what is here now comes first, so a wrong file can be undone with Add to what I have, or Replace again. */
    setStatus('stBackMsg', 'Saving a copy of what is here now…', true);
    let r; try { r = await saveFile('altitude-before-restore-' + ymd() + '.json', new Blob([JSON.stringify(state.db.exportAll(), null, 2)], {type:'application/json'})); } catch (e) { r = 'failed'; }
    if (r !== 'saved') {
      stt.busy = false; $('stMerge').disabled = false; $('stReplace').disabled = false;
      stt.confirmReplace = false; clearTimeout(stt.replaceT); $('stReplace').textContent = 'Replace everything';
      setStatus('stBackMsg', 'Nothing was replaced. Altitude saves a copy of what is here now first. Tap Replace everything to try again.');
      return;
    }
  }
  setStatus('stBackMsg', 'Restoring…', true);
  try {
    const r = await state.db.importAll(data, {mode});
    resetRestore();
    setStatus('stBackMsg', 'Restored. ' + plural(r && r.imported || 0, 'item', 'items') + ' imported, ' + (r && r.skipped || 0) + ' skipped.' + (mode === 'replace' ? ' The copy of what was here before is in your files.' : ''), true);
  } catch (e) {
    resetRestore();
    setStatus('stBackMsg', e && e.code === 'invalid' ? BAD_BACKUP : 'Could not restore that file. Nothing was changed.');
  }
  stt.busy = false; $('stMerge').disabled = false; $('stReplace').disabled = false;
}

/* ---------- undo after delete ---------- */
/* After a delete, a small bar offers Undo for 10 seconds. It never shows a title: it can be on screen while the page is shared.
   The countdown stops while the pointer or keyboard focus is on the bar, while a dialog is open and while the page is hidden. */
const UNDO_MS = 10000, UNDO_MIN_LEFT = 3000, UNDO_DONE_MS = 3000;
const DROPS_KEY = 'altitude-pending-drops-v1', DROPS_MAX = 200, DROP_AGE_MS = 120000;
const undo = {cur:null, timer:null, left:0, since:0, wasHeld:false, hover:false, focus:false, photosReady:false, dropsTimer:null, dropsBusy:false, dropsAgain:false};

/* The raw stored documents (unknown fields included), taken from the backup export and copied without their id. */
function rawDocs(coll, ids){
  const out = new Map();
  try {
    const all = state.db.exportAll(), list = all && Array.isArray(all[coll]) ? all[coll] : [];
    for (const d of list) {
      if (!d || typeof d !== 'object' || typeof d.id !== 'string' || ids.indexOf(d.id) < 0) continue;
      const doc = Object.assign({}, d); delete doc.id; out.set(d.id, doc);
    }
  } catch (e) {}
  return out;
}

/* Picture files waiting to be deleted: kept in localStorage so a closed app does not leave them in the repo for ever. */
function readDrops(){
  try {
    const a = JSON.parse(localStorage.getItem(DROPS_KEY));
    if (!Array.isArray(a)) return [];
    return a.slice(0, DROPS_MAX).filter(x => x && typeof x === 'object' && typeof x.assetId === 'string' && ID_OK.test(x.assetId) && typeof x.at === 'number' && isFinite(x.at)).map(x => ({assetId:x.assetId, at:x.at}));
  } catch (e) { return []; }
}
function writeDrops(list){
  try { if (list.length) localStorage.setItem(DROPS_KEY, JSON.stringify(list.slice(-DROPS_MAX))); else localStorage.removeItem(DROPS_KEY); } catch (e) {}
}
function addPendingDrop(id){ writeDrops(readDrops().filter(x => x.assetId !== id).concat({assetId:id, at:Date.now()})); }
function removePendingDrop(id){ const l = readDrops(), n = l.filter(x => x.assetId !== id); if (n.length !== l.length) writeDrops(n); }
/* Deletes a picture file that no photo uses any more. The entry stays if the file could not be deleted. */
async function settleDrop(id){
  if (!undo.photosReady || !state.assets) return;
  if (state.photos.some(p => p.assetId === id || p.thumbId === id)) { removePendingDrop(id); return; }   // brought back by Undo
  const failed = await dropAssets([id]);
  if (!failed.length) removePendingDrop(id);
}
/* Old entries (a second tab may still offer Undo on newer ones) are settled; the page checks again when the next one reaches that age. */
async function processDrops(){
  clearTimeout(undo.dropsTimer); undo.dropsTimer = null;
  if (!undo.photosReady) return;
  if (undo.dropsBusy) { undo.dropsAgain = true; return; }
  undo.dropsBusy = true;
  let next = Infinity;
  try {
    do {
      undo.dropsAgain = false; next = Infinity;
      const now = Date.now();
      for (const d of readDrops()) {
        if (undo.cur && undo.cur.assetId === d.assetId && undo.cur.mode === 'offer') continue;   // this page's own bar still offers Undo
        const age = now - Math.min(d.at, now);
        if (age >= DROP_AGE_MS) await settleDrop(d.assetId); else next = Math.min(next, DROP_AGE_MS - age);
      }
    } while (undo.dropsAgain);
  } catch (e) {}
  undo.dropsBusy = false;
  if (isFinite(next)) undo.dropsTimer = setTimeout(processDrops, next + 50);
}

const undoHeld = () => { const c = undo.cur; return !!c && (c.busy || document.hidden || OVERLAYS.some(id => !$(id).hidden) || (c.mode === 'offer' && (undo.hover || undo.focus))); };
function undoClock(){
  if (!undo.cur) return;
  const now = Date.now();
  if (undo.timer) { clearTimeout(undo.timer); undo.timer = null; undo.left -= now - undo.since; }
  if (undoHeld()) { undo.wasHeld = true; return; }
  if (undo.wasHeld) { undo.left = Math.max(undo.left, UNDO_MIN_LEFT); undo.wasHeld = false; }
  undo.since = now; undo.timer = setTimeout(undoFinish, Math.max(0, undo.left));
}
function undoRender(){
  const c = undo.cur, btn = $('undoBtn'), had = $('undoCard').contains(document.activeElement), onBtn = document.activeElement === btn;
  $('undoCard').classList.toggle('on', !!c);
  $('undoMsg').textContent = c ? c.msg : '';
  btn.hidden = !(c && c.mode === 'offer'); $('undoX').hidden = !c;
  if (had && (!c || (onBtn && btn.hidden))) {   // the button that had focus is gone: put focus somewhere visible
    undo.focus = false;
    const t = $(state.money ? 'area-money' : 'tab-' + state.view);
    if (t && !document.querySelector('.wrap').inert) t.focus({preventScroll:true});
  }
}
/* An offer that ends for good: its picture file can go now. */
function undoRelease(c){ if (c && c.mode === 'offer' && c.assetId) { if (c.busy) c.closed = true; else [c.assetId].concat(c.thumbId ? [c.thumbId] : []).forEach(id => settleDrop(id).catch(() => {})); } }
function undoFinish(){
  const c = undo.cur; if (!c) return;
  clearTimeout(undo.timer); undo.timer = null; undo.wasHeld = false; undo.cur = null; undo.hover = false;
  undoRender(); undoRelease(c);
}
function undoOffer(o){
  undoRelease(undo.cur);
  clearTimeout(undo.timer); undo.timer = null; undo.wasHeld = false; undo.left = UNDO_MS;
  undo.cur = {msg:o.msg, items:o.items, selId:o.selId || '', assetId:o.assetId || '', thumbId:o.thumbId || '', mode:'offer', busy:false, closed:false, first:o.items[0]};
  undoRender(); undoClock();
}
async function undoDo(){
  const c = undo.cur;
  if (!c || c.mode !== 'offer' || c.busy) return;
  c.busy = true; undoClock();
  let failed = false;
  for (const it of c.items.slice()) {
    try { if (it.restore) await it.restore(); else await state.db.doc(it.path).set(it.doc); c.items.splice(c.items.indexOf(it), 1); } catch (e) { failed = true; }
  }
  c.busy = false;
  if (failed) {
    if (undo.cur === c) { c.msg = 'Could not undo. Try again.'; undo.left = UNDO_MS; undo.wasHeld = false; undoRender(); undoClock(); }
    else processDrops();
    return;
  }
  if (c.assetId) removePendingDrop(c.assetId);
  if (c.thumbId) removePendingDrop(c.thumbId);
  if (c.selId) {
    const e = norm(c.selId, c.first.doc);
    if (parse(e.date) && inView(e)) { state.pendingSel = c.selId; select(c.selId, {reveal:true}); }
  }
  if (undo.cur !== c) return;
  c.mode = 'done'; c.msg = 'Restored.'; undo.left = UNDO_DONE_MS; undo.wasHeld = false;
  undoRender(); undoClock();
}
function bindUndo(){
  $('undoBtn').addEventListener('click', undoDo);
  $('undoX').addEventListener('click', undoFinish);
  const card = $('undoCard');
  card.addEventListener('pointerenter', ev => { if (ev.pointerType !== 'touch') { undo.hover = true; undoClock(); } });
  card.addEventListener('pointerleave', () => { undo.hover = false; undoClock(); });
  card.addEventListener('focusin', () => { undo.focus = true; undoClock(); });
  card.addEventListener('focusout', ev => { undo.focus = card.contains(ev.relatedTarget); undoClock(); });
  document.addEventListener('visibilitychange', undoClock);
}

/* ---------- start ---------- */
function bind(){
  let edgeFrame = 0;   // once per frame, however fast the scroll events come
  $('chartScroll').addEventListener('scroll', () => { if (!edgeFrame) edgeFrame = requestAnimationFrame(() => { edgeFrame = 0; chartEdges(); }); }, {passive:true});
  bindMap();
  const chart = $('chart');
  chart.addEventListener('click', ev => { const g = ev.target.closest && ev.target.closest('.mk'); if (g) select(g.getAttribute('data-id'), {reveal:true}); });
  chart.addEventListener('keydown', ev => { if (ev.key !== 'Enter' && ev.key !== ' ') return; const g = ev.target.closest && ev.target.closest('.mk'); if (g) { ev.preventDefault(); select(g.getAttribute('data-id'), {reveal:true}); } });
  $('btnAdd').addEventListener('click', () => openEditor(null));
  $('btnMeta').addEventListener('click', openMeta);
  $('btnShare').addEventListener('click', () => state.money && window.AltitudeMoneyUI ? window.AltitudeMoneyUI.openShare() : openShare());
  $('shClose').addEventListener('click', closeShare);
  $('shImage').addEventListener('click', saveImage);
  $('shCopy').addEventListener('click', copyText);
  $('shBackup').addEventListener('click', () => saveBackup('shStatus'));
  $('btnSettings').addEventListener('click', openSettings);
  $('syncChip').addEventListener('click', openSettings);
  $('stClose').addEventListener('click', closeSettings);
  $('stTheme').addEventListener('change', e => { if (e.target.name === 'theme' && window.AltitudeTheme) window.AltitudeTheme.set(e.target.value); });
  $('stForm').addEventListener('submit', connectToken);
  $('stSyncNow').addEventListener('click', syncNowClicked);
  $('stForget').addEventListener('click', forgetToken);
  $('stConflictDl').addEventListener('click', downloadConflicts);
  $('stBackup').addEventListener('click', () => saveBackup('stBackMsg'));
  $('stPhotos').addEventListener('click', downloadPhotos);
  $('stRestore').addEventListener('click', () => $('stFile').click());
  $('stFile').addEventListener('change', ev => { const f = ev.target.files && ev.target.files[0]; chooseBackup(f); });
  $('stMerge').addEventListener('click', () => runRestore('merge'));
  $('stReplace').addEventListener('click', () => runRestore('replace'));
  $('stPrevCancel').addEventListener('click', () => { resetRestore(); setStatus('stBackMsg', ''); });
  $('lbImg').addEventListener('error', () => { if ($('lbImg').getAttribute('src')) { $('lbImg').hidden = true; $('lbMiss').hidden = false; } });
  $('pPreview').addEventListener('error', () => { if ($('pPreview').getAttribute('src')) { $('pPreview').hidden = true; $('pMiss').hidden = false; } });
  $('edTrackField').addEventListener('change', ev => { if (ev.target.name === 'etrack') { const cur = document.querySelector('input[name=etype]:checked'); ed.track = ev.target.value; buildTypeGrid(ed.track, cur ? cur.value : null); } });
  $('edMonth').addEventListener('change', updateFuture); $('edYear').addEventListener('input', updateFuture);
  $('keyBtn').addEventListener('click', () => { const open = $('keyBox').hidden; $('keyBox').hidden = !open; $('keyBtn').setAttribute('aria-expanded', String(open)); });
  $('edForm').addEventListener('submit', saveEvent);
  $('edClose').addEventListener('click', closeEditor);
  $('edCancel').addEventListener('click', closeEditor);
  $('edDelete').addEventListener('click', deleteEvent);
  $('edScore').addEventListener('input', updateScoreOut);
  $('btnPhotos').addEventListener('click', () => $('photoFile').click());
  $('photoFile').addEventListener('change', ev => { const f = Array.from(ev.target.files || []); ev.target.value = ''; addPhotos(f); });
  $('pForm').addEventListener('submit', savePhoto);
  $('pClose').addEventListener('click', closePhotoEditor);
  $('pCancel').addEventListener('click', closePhotoEditor);
  $('pDelete').addEventListener('click', deletePhoto);
  $('pEarlier').addEventListener('click', () => movePhoto(-1));
  $('pLater').addEventListener('click', () => movePhoto(1));
  $('lbEdit').addEventListener('click', () => { const it = lb.items[lb.i]; closeLightbox(); if (it && it.id) openPhotoEditor(it.id); });
  const ps = $('photoSec'), canDrop = ev => state.canEdit && state.assets && ev.dataTransfer && Array.from(ev.dataTransfer.types || []).indexOf('Files') >= 0;
  ['dragenter','dragover'].forEach(t => ps.addEventListener(t, ev => { if (!canDrop(ev)) return; ev.preventDefault(); ps.classList.add('drop'); }));
  ps.addEventListener('dragleave', ev => { if (!ps.contains(ev.relatedTarget)) ps.classList.remove('drop'); });
  ps.addEventListener('drop', ev => { ps.classList.remove('drop'); if (!canDrop(ev)) return; ev.preventDefault(); addPhotos(Array.from(ev.dataTransfer.files || [])); });
  $('mForm').addEventListener('submit', saveMeta);
  $('mClose').addEventListener('click', closeMeta);
  $('mCancel').addEventListener('click', closeMeta);
  $('lbClose').addEventListener('click', closeLightbox);
  $('lbPrev').addEventListener('click', () => stepLb(-1));
  $('lbNext').addEventListener('click', () => stepLb(1));
  $('lb').addEventListener('click', ev => { if (ev.target === $('lb')) closeLightbox(); });
  document.addEventListener('keydown', ev => {
    if (!$('lb').hidden) { if (ev.key === 'Escape') closeLightbox(); else if (ev.key === 'ArrowLeft') stepLb(-1); else if (ev.key === 'ArrowRight') stepLb(1); return; }
    if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && !ev.defaultPrevented && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (state.money) return;
      const t = ev.target;
      if (['editor','metaEditor','photoEditor','shareSheet','settings'].some(id => !$(id).hidden)) return;
      if (t === document.body || (t.closest && (t.closest('.mk') || t.closest('#detail')))) {
        const evs = sorted(), i = evs.findIndex(e => e.id === state.selId), n = evs[i + (ev.key === 'ArrowRight' ? 1 : -1)];
        if (n) { const onMk = t.closest && t.closest('.mk'); ev.preventDefault(); select(n.id, {reveal:false}); if (onMk) { const g = document.querySelector('.mk.sel'); if (g) g.focus({preventScroll:true}); } }
        return;
      }
    }
    if (ev.key === 'Escape') { if (!$('settings').hidden) closeSettings(); else if (!$('shareSheet').hidden) closeShare(); else if (!$('photoEditor').hidden) closePhotoEditor(); else if (!$('editor').hidden) closeEditor(); else if (!$('metaEditor').hidden) closeMeta(); }
  });
  $('tabs').addEventListener('keydown', ev => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    const ks = tabKeys(), i = ks.indexOf(state.view), k = ks[(i + (ev.key === 'ArrowRight' ? 1 : ks.length - 1)) % ks.length];
    ev.preventDefault(); setView(k); $('tab-' + k).focus();
  });
  $('areas').addEventListener('keydown', ev => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault(); const k = state.money ? 'journey' : 'money'; setArea(k); const t = $('area-' + k); if (t) t.focus();
  });
  window.addEventListener('hashchange', () => { const v = viewFromHash(); if (v) setView(v, true); });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderChart, 150); });
  bindUndo();
}
function readSnapshot(){
  const el = $('snapshot');
  if (!el) return undefined;                    // not a snapshot page
  try { const o = JSON.parse(el.textContent); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (e) { return null; }
}
const objs = a => (Array.isArray(a) ? a : []).filter(x => x && typeof x === 'object' && typeof x.id === 'string' && x.id);
/* What money.js may use of the page. Nothing here holds a figure. */
const careerLink = {
  list:() => state.events.filter(e => e.track === 'career' && !e.sample),
  add:m => state.db.doc('events/' + m.id).set({track:'career', type:m.type, title:m.title, date:m.date, score:3, story:'', reflection:'', lesson:'', people:'', createdAt:Date.now(), updatedAt:Date.now()}),
  move:m => state.db.doc('events/' + m.id).update({date:m.date, updatedAt:Date.now()}),
  open:() => setView('career')
};
async function init(){
  if (window.AltitudeMoneyUI) window.AltitudeMoneyUI.init({state, career:careerLink, h, icon, $, syncInert, saveFile, ymd, fmtDate, MONTHS, undoOffer, refreshTabs:() => { renderTabs(); renderAll(); }, leave:() => { state.money = false; renderAll(); } });
  state.view = startView(); buildMonths(); bind(); renderAll();
  const snap = readSnapshot();
  if (snap !== undefined) {   // a read-only copy: never opens the store
    state.snapshot = true;
    if (!snap) { state.loaded = true; state.error = 'snapshot'; renderAll(); return; }
    state.meta = snap.meta && typeof snap.meta === 'object' ? snap.meta : {};
    state.events = objs(snap.events).filter(e => !e.private).map(e => norm(e.id, e));   // a copy page never holds a hidden moment, even if one was put in the file
    state.photos = objs(snap.photos).map(p => normPhoto(p.id, p));
    state.loaded = true; renderAll(); centerOn(state.selId, 'auto'); return;
  }
  let store;
  try {
    if (!window.AltitudeStore || typeof window.AltitudeStore.open !== 'function') throw new Error('nostore');
    store = await window.AltitudeStore.open();
  } catch (e) { state.loaded = true; state.error = 'nodb'; renderAll(); return; }
  state.db = store; state.assets = store.assets; state.canEdit = true;
  try { state.sync = store.sync.status(); } catch (e) {}
  renderHead();
  try { store.sync.onStatus(s => { state.sync = s; renderSyncChip(); renderSettings(); }); } catch (e) {}
  let first = true;
  store.collection('events').onSnapshot(snap => {
    state.events = snap.docs.map(d => norm(d.id, d.data()));
    state.loaded = true; state.error = null; renderAll();
    if (first) { first = false; centerOn(state.selId, 'auto'); }
  }, err => { state.loaded = true; state.error = (err && err.code) || 'error'; renderAll(); });
  store.collection('photos').onSnapshot(snap => {
    state.photos = snap.docs.map(d => normPhoto(d.id, d.data()));
    const live = new Set(state.photos.flatMap(p => [p.assetId, p.thumbId]).filter(Boolean));
    Array.from(photoUrls.keys()).forEach(id => { if (!live.has(id)) forgetPhotoUrl(id); });
    renderPhotos(); refreshOrderButtons();
    if (!undo.photosReady) { undo.photosReady = true; processDrops(); }
  }, () => {});
  store.doc('journey/meta').onSnapshot(s => { state.meta = s.exists ? (s.data() || {}) : {}; renderHead(); }, () => {});
}
init();
