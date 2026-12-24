/* Altitude Wealth tab: everything the tab shows and does (window.AltitudeMoneyUI).
 *
 * The figures come from window.AltitudeCalc (money-calc.js), the drawings from window.AltitudeMoneyCharts, the encrypted
 * records from window.AltitudeMoney (money-store.js). This file holds no calculation of its own and no figure outside memory:
 * decrypted values are never written to localStorage, sessionStorage, the address, the title, the console or an announced
 * (aria-live) region. Text that comes from data goes in with textContent (through h()) or through the charts' escaped markup.
 * Wording: docs/money-ui.md. app.js only calls the small hooks at the bottom of this file.
 */
(function () {
'use strict';

const HIDE_KEY = 'altitude-money-hidden';
const GROUPS = [['cash', 'Cash'], ['investments', 'Investments'], ['cpf', 'CPF'], ['reserved', 'Set aside for property']];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MAXC = 1e13;
const RULE = 'Use at least 10 characters. A few unrelated words work well.';
const WARN = 'If you forget this passphrase, nobody can recover your figures. Keep a copy somewhere safe.';
const CANNOT_SYNC = 'Altitude must sync before Wealth can be set up. Check your connection and try again.';
const WRONG = 'That passphrase is not correct. Try again.';
const OTHER_KEY = 'Some figures were saved with a different passphrase. Enter it to bring them together.';
const SUBS = [['overview', 'Overview'], ['property', 'Property'], ['salary', 'Salary']];

let H = null;
const M = {
  money: null, phase: 'idle', sub: 'overview', scroll: 0, cmp: 'prev', year: null, data: null, hist: [], status: null, skipped: 0, fail: false,
  now: '', busy: false, msg: '', table: {}, open: {}, detach: null, lastKey: '', hiddenMem: false, unsub: null, readout: null, drawn: 0
};
const h = (...a) => H.h(...a);
const icon = (n, s) => H.icon(n, s);
const $ = id => document.getElementById(id);
const calc = () => window.AltitudeCalc, mc = () => window.AltitudeMoneyCharts;
const usd = (c, o) => mc().money(c, o);
const pad2 = n => String(n).padStart(2, '0');
const ymOf = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1);
const curMonth = () => ymOf(new Date());
const dayNow = () => { const d = new Date(); return ymOf(d) + '-' + pad2(d.getDate()); };
const lastDayOf = m => new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate();
const monthLabel = m => m ? H.fmtDate(m.slice(0, 7)) : '';
const monthLong = m => MONTH_FULL[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
const dayLabel = d => +d.slice(8, 10) + ' ' + H.MONTHS[+d.slice(5, 7) - 1] + ' ' + d.slice(0, 4);
const newId = p => p + Math.random().toString(36).slice(2, 9);
const frame = () => new Promise(r => setTimeout(r, 40));
const plural = (n, a, b) => n + ' ' + (n === 1 ? a : b);
let uid = 0;
const nid = p => 'mo-' + p + (++uid);

/* ---------- hidden on this device ---------- */
function isHidden() { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch (e) { return M.hiddenMem; } }
function setHidden(v) { M.hiddenMem = v; try { if (v) localStorage.setItem(HIDE_KEY, '1'); else localStorage.removeItem(HIDE_KEY); } catch (e) {} }
function available() { return !!H && !H.state.snapshot && !!H.state.db && !!H.state.canEdit && !!window.AltitudeMoney && !!calc() && !!mc() && !isHidden(); }

/* ---------- amounts: text in, whole cents out ---------- */
const DIGITS = 'Use digits only, for example 1,234.50.';
function parseAmount(text, o) {
  o = o || {};
  let s = String(text == null ? '' : text).replace(/[\u00a0\u2009\u202f]/g, ' ').trim();
  if (!s) return o.optional ? { ok: true, blank: true } : { ok: false, msg: 'Enter an amount, or 0.' };
  s = s.replace(/^\$\s*/, '');
  let neg = false;
  if (/^[-\u2212]/.test(s)) { neg = true; s = s.slice(1).trim().replace(/^\$\s*/, ''); }
  if (!s) return { ok: false, msg: DIGITS };
  if (neg && !o.negative) return { ok: false, msg: 'This amount cannot be negative.' };
  if (!/^[\d.,\s]+$/.test(s)) return { ok: false, msg: DIGITS };
  const parts = s.split('.');
  if (parts.length > 2) return { ok: false, msg: DIGITS };
  const whole = parts[0], frac = parts.length === 2 ? parts[1] : '';
  if (parts.length === 2 && !/^\d+$/.test(frac)) return { ok: false, msg: DIGITS };
  if (frac.length > 2) return { ok: false, msg: 'Use at most two decimal places.' };
  let int;
  if (/^\d+$/.test(whole)) int = whole;
  else if (/^\d{1,3}(,\d{3})+$/.test(whole) || /^\d{1,3}( \d{3})+$/.test(whole)) int = whole.replace(/[ ,]/g, '');
  else return { ok: false, msg: whole.indexOf(',') >= 0 ? 'Check the commas. Use groups of three digits, for example 1,234.50.' : DIGITS };
  int = int.replace(/^0+(?=\d)/, '');
  if (int.length > 12) return { ok: false, msg: 'That amount is too large.' };
  const c = Number(int) * 100 + Number(frac.padEnd(2, '0') || 0);
  if (c > MAXC) return { ok: false, msg: 'That amount is too large.' };
  return { ok: true, cents: neg && c ? -c : c };
}
function fmtField(c) {
  const neg = c < 0, a = Math.abs(c), d = Math.floor(a / 100), f = a % 100;
  return (neg ? '\u2212' : '') + String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + pad2(f) : '');
}
function parsePct(text, lo, hi) {
  const s = String(text == null ? '' : text).trim().replace(/%$/, '').trim();
  if (!s) return { ok: false, msg: 'Enter a percentage.' };
  if (!/^[-\u2212]?\d{1,3}(\.\d{1,2})?$/.test(s)) return { ok: false, msg: 'Use a number such as 4 or 4.5.' };
  const v = Number(s.replace('\u2212', '-'));
  if (v < lo || v > hi) return { ok: false, msg: 'Enter a number from ' + lo + ' to ' + hi + '.' };
  return { ok: true, value: v === 0 ? 0 : v };
}

/* ---------- form fields ---------- */
function wrapField(label, control, o) {
  o = o || {};
  const id = control.id, err = h('p', { class: 'status mo-err', id: id + '-e', role: 'alert' });
  const help = o.help ? h('p', { class: 'sec-note', id: id + '-h' }, o.help) : null;
  control.setAttribute('aria-describedby', [help ? id + '-h' : '', id + '-e'].filter(Boolean).join(' '));
  return { el: h('div', { class: 'field' + (o.cls ? ' ' + o.cls : '') }, h('label', { for: id }, label), o.money ? h('div', { class: 'mo-money' }, h('span', { 'aria-hidden': 'true' }, '$'), control) : control, help, err), err, input: control };
}
function setErr(f, msg) { f.err.textContent = msg || ''; if (f.input) f.input.setAttribute('aria-invalid', msg ? 'true' : 'false'); return !msg; }
function textField(label, o) {
  o = o || {};
  const input = h('input', { type: 'text', id: nid('t'), maxlength: o.max || 80, autocomplete: 'off', placeholder: o.placeholder });
  input.value = o.value || '';
  const f = wrapField(label, input, o);
  f.read = () => { const v = input.value.trim(); if (o.required && !v) { setErr(f, o.reqMsg || 'Enter a name.'); return null; } setErr(f, ''); return v; };
  input.addEventListener('input', () => setErr(f, ''));
  return f;
}
function amountField(label, o) {
  o = o || {};
  const input = h('input', { type: 'text', id: nid('a'), inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false' });
  input.value = o.cents == null ? '' : fmtField(o.cents);
  const f = wrapField(label, input, Object.assign({ money: true }, o));
  f.read = () => {
    const r = parseAmount(input.value, o);
    if (!r.ok) { setErr(f, r.msg); return null; }
    setErr(f, '');
    return r.blank ? { blank: true } : { cents: r.cents };
  };
  f.format = () => { const r = parseAmount(input.value, o); if (r.ok && !r.blank) input.value = fmtField(r.cents); setErr(f, r.ok ? '' : r.msg); return r; };
  input.addEventListener('blur', f.format);
  input.addEventListener('input', () => { setErr(f, ''); if (f.onType) f.onType(); });
  return f;
}
function pctField(label, o) {
  const input = h('input', { type: 'text', id: nid('p'), inputmode: 'decimal', autocomplete: 'off' });
  input.value = o.value == null ? '' : String(o.value).replace('-', '\u2212');
  const f = wrapField(label, input, o);
  f.read = () => { const r = parsePct(input.value, o.lo, o.hi); if (!r.ok) { setErr(f, r.msg); return null; } setErr(f, ''); return r.value; };
  input.addEventListener('input', () => setErr(f, ''));
  return f;
}
function intField(label, o) {
  const input = h('input', { type: 'text', id: nid('n'), inputmode: 'numeric', autocomplete: 'off' });
  input.value = o.value == null ? '' : String(o.value);
  const f = wrapField(label, input, o);
  f.read = () => {
    const s = input.value.trim();
    if (!/^\d{1,4}$/.test(s) || +s < o.lo || +s > o.hi) { setErr(f, o.msg || 'Enter a whole number from ' + o.lo + ' to ' + o.hi + '.'); return null; }
    setErr(f, ''); return +s;
  };
  input.addEventListener('input', () => setErr(f, ''));
  return f;
}
function selectField(label, options, value, o) {
  const sel = h('select', { id: nid('s') }, options.map(x => h('option', { value: x[0] }, x[1])));
  sel.value = value == null ? options[0][0] : value;
  if (sel.value !== (value == null ? options[0][0] : value)) sel.value = options[0][0];
  const f = wrapField(label, sel, o);
  f.read = () => sel.value;
  return f;
}
/* Two or three choices side by side. */
function choiceField(label, options, value, o) {
  o = o || {};
  const name = nid('r'), radios = options.map(([v]) => { const r = h('input', { type: 'radio', name, id: name + v, value: v, class: 'sr-only' }); r.checked = v === value; return r; });
  if (!radios.some(r => r.checked)) radios[0].checked = true;
  const el = h('fieldset', { class: 'field' }, h('legend', null, label), h('div', { class: 'mo-seg' }, options.map(([v, text], i) => h('label', { for: name + v }, radios[i], h('span', null, text)))), o.help ? h('p', { class: 'sec-note' }, o.help) : null);
  return { el, input: el, read: () => radios.find(r => r.checked).value };
}
function monthField(label, o) {
  o = o || {};
  const id = nid('m'), val = o.value || '';
  const sel = h('select', { id: id + 'm', 'aria-label': label + ', month' });
  if (o.blank) sel.append(h('option', { value: '' }, o.blank));
  H.MONTHS.forEach((m, i) => sel.append(h('option', { value: String(i + 1) }, m)));
  const yr = h('input', { type: 'text', id: id + 'y', inputmode: 'numeric', maxlength: '4', autocomplete: 'off', 'aria-label': label + ', year' });
  const dflt = o.blank ? '' : curMonth();
  const set = v => { const m = v || dflt; sel.value = m ? String(+m.slice(5, 7)) : ''; yr.value = m ? m.slice(0, 4) : ''; };
  set(val);
  const err = h('p', { class: 'status mo-err', id: id + 'e', role: 'alert' });
  const help = o.help ? h('p', { class: 'sec-note' }, o.help) : null;
  const f = { err, input: yr, set, sel, yr };
  f.el = h('fieldset', { class: 'field' }, h('legend', null, label), h('div', { class: 'row2' }, sel, yr), help, err);
  f.read = () => {
    const m = sel.value, y = yr.value.trim();
    if (!m && !y) { if (o.blank) { setErr(f, ''); return ''; } setErr(f, 'Choose a month and a four-digit year.'); return null; }
    if (!m || !/^\d{4}$/.test(y) || +y < 1970 || +y > 2100) { setErr(f, 'Choose a month and a four-digit year.'); return null; }
    setErr(f, ''); return y + '-' + pad2(m);
  };
  const clear = () => setErr(f, '');
  sel.addEventListener('change', clear); yr.addEventListener('input', clear);
  return f;
}
function dayField(label, o) {
  o = o || {};
  const input = h('input', { type: 'date', id: nid('d'), min: o.min, max: o.max });
  input.value = o.value || '';
  const f = wrapField(label, input, o);
  f.read = () => {
    const v = input.value.trim();
    if (!v) { if (o.optional) { setErr(f, ''); return ''; } setErr(f, 'Choose a date.'); return null; }
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v), t = d && new Date(+d[1], +d[2] - 1, +d[3]);
    if (!d || !t || t.getMonth() !== +d[2] - 1 || +d[1] < 1970) { setErr(f, 'Enter a date such as 2026-12-31.'); return null; }
    if (o.min && v < o.min) { setErr(f, o.minMsg || 'That date is too early.'); return null; }
    if (o.max && v > o.max) { setErr(f, o.maxMsg || 'That date is too late.'); return null; }
    setErr(f, ''); return v;
  };
  input.addEventListener('input', () => setErr(f, ''));
  return f;
}
/* The units an account holds: a name and a number on each line. It starts as one quiet button. */
function holdingsField(account, start) {
  const rows = [], list = h('div', { class: 'mo-rows' }), f = { input: null };
  const name = () => { addB.textContent = rows.length ? 'Add another holding' : 'Add units held'; addB.setAttribute('aria-label', addB.textContent + ' in ' + account); };
  const addRow = x => {
    const k = rows.length + 1, n = textField('Holding ' + k + ' in ' + account, { max: 40, value: x ? x.name : '', placeholder: 'Name' }), u = textField('Units of holding ' + k + ' in ' + account, { max: 24, value: x ? x.units : '', placeholder: 'Units' });
    u.input.setAttribute('inputmode', 'decimal');
    const r = { n, u, el: h('div', { class: 'mo-row mo-hrow' }, n.el, u.el, h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove this holding', onclick: () => { rows.splice(rows.indexOf(r), 1); r.el.remove(); name(); addB.focus(); } }, icon('x', 18))) };
    rows.push(r); list.append(r.el); name(); return r;
  };
  const addB = btn('', () => addRow(null).n.input.focus(), 'small quiet mo-left');
  start.forEach(addRow); name();
  f.el = h('div', { class: 'mo-holds' }, list, addB);
  f.texts = () => rows.map(r => ({ name: r.n.input.value, units: r.u.input.value }));
  f.read = () => {
    const out = []; let bad = null;
    rows.forEach(r => {
      const nm = r.n.input.value.trim(), t = r.u.input.value.replace(/[\s,]/g, ''); setErr(r.u, '');
      if (!nm && !t) return;
      if (!/^(\d{1,12}(\.\d{1,8})?|\.\d{1,8})$/.test(t) || !(Number(t) > 0)) { setErr(r.u, 'Enter units, such as 120 or 0.5.'); bad = bad || r.u; return; }
      out.push({ name: nm, units: Number(t) });
    });
    if (bad) { f.input = bad.input; return null; }
    return out;
  };
  return f;
}
function checkField(label, o) {
  o = o || {};
  const input = h('input', { type: 'checkbox', id: nid('c') });
  input.checked = !!o.checked;
  const help = o.help ? h('p', { class: 'sec-note' }, o.help) : null;
  return { el: h('div', { class: 'field' }, h('label', { class: 'check', for: input.id }, input, h('span', null, label)), help), input, read: () => input.checked };
}
function statusLine() {
  const el = h('p', { class: 'status', role: 'status' });
  return { el, busy: false, set(msg, ok) { el.textContent = msg || ''; el.className = 'status' + (ok ? ' ok' : ''); } };
}
/* A passphrase box: type=password, a Show/Hide button, and take() which returns the text and empties the box at once. */
function passField(label, auto) {
  const input = h('input', { type: 'password', id: nid('pw'), autocomplete: auto, autocapitalize: 'off', spellcheck: 'false' });
  const tog = h('button', { type: 'button', class: 'btn small mo-show', 'aria-pressed': 'false', 'aria-controls': input.id }, 'Show');
  tog.addEventListener('click', () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; tog.textContent = on ? 'Hide' : 'Show'; tog.setAttribute('aria-pressed', String(on)); });
  return {
    el: h('div', { class: 'field' }, h('label', { for: input.id }, label), h('div', { class: 'mo-pass' }, input, tog)), input,
    take() { const v = input.value; input.value = ''; input.type = 'password'; tog.textContent = 'Show'; tog.setAttribute('aria-pressed', 'false'); return v; },
    focus() { input.focus(); }
  };
}

/* ---------- sheets (the forms): one dialog whose content is replaced ---------- */
const sh = { open: false, from: null, onClose: null, onData: null };
function openSheet(title, nodes, o) {
  o = o || {};
  const box = $('moSheet').firstElementChild;
  const was = document.activeElement, wasLabel = was && was.getAttribute && was.getAttribute('aria-label'), wasTop = $('moSheet').scrollTop;
  if (!sh.open || !o.keep) { sh.from = was; sh.fromKey = keyOf(was); }
  sh.onClose = o.onClose || null; sh.onData = o.onData || null;
  box.replaceChildren(h('div', { class: 'sheet-head' }, h('h2', { id: 'moHead', tabindex: '-1' }, title),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => closeSheet() }, icon('x', 20))), ...nodes);
  $('moSheet').hidden = false; sh.open = true; H.syncInert();
  if (o.stay) {          // the same list again (a move, a sync): keep the place and the focus
    $('moSheet').scrollTop = wasTop;
    const swap = l => l && (/ up$/.test(l) ? l.replace(/ up$/, ' down') : / down$/.test(l) ? l.replace(/ down$/, ' up') : null);
    const find = l => l ? [...box.querySelectorAll('[aria-label]')].find(e => e.getAttribute('aria-label') === l && !e.disabled) : null;
    const t = find(wasLabel) || find(swap(wasLabel));
    if (t) { t.focus({ preventScroll: true }); return; }
  }
  $('moSheet').scrollTop = 0;
  $('moHead').focus();   // the dialog is announced, and no keyboard covers it before a field is chosen
}
/* Finds a control again after the screen behind a sheet was drawn anew: by id, else by its label without the figures in it. */
const noFig = l => String(l).replace(/[$\u2212+]?[\d,.]+%?/g, '#');
function keyOf(el) {
  if (!el || !el.getAttribute) return null;
  if (el.id) return { id: el.id };
  const l = el.getAttribute('aria-label') || (el.tagName === 'BUTTON' ? el.textContent : '');
  return l ? { label: noFig(l), tag: el.tagName } : null;
}
function findAgain(k) {
  if (!k) return null;
  if (k.id) return document.getElementById(k.id);
  return [...document.querySelectorAll('#money ' + k.tag.toLowerCase())].find(e => noFig(e.getAttribute('aria-label') || (k.tag === 'BUTTON' ? e.textContent : '')) === k.label) || null;
}
function closeSheet(silent) {
  if (!sh.open) return;
  const cb = sh.onClose; sh.onClose = null; sh.onData = null; sh.open = false;
  $('moSheet').hidden = true; $('moSheet').firstElementChild.replaceChildren(); H.syncInert();
  const back = sh.from, key = sh.fromKey; sh.from = null; sh.fromKey = null;
  const again = back && document.contains(back) ? back : findAgain(key);
  if (again && again.focus) again.focus();
  else { const t = $('btnMoMonth') || $('tab-money'); if (t && t.focus) t.focus(); }
  if (cb && !silent) cb();
}
function formEl(nodes, onSubmit) { return h('form', { novalidate: true, onsubmit: ev => { ev.preventDefault(); onSubmit(ev); } }, ...nodes); }
const grid = (...els) => h('div', { class: 'mo-grid' }, ...els);
function actions(...btns) { return h('div', { class: 'sheet-actions' }, ...btns); }
const cancelBtn = label => h('button', { type: 'button', class: 'btn mo-cancel', onclick: () => closeSheet() }, label || 'Cancel');
const saveBtn = label => h('button', { type: 'submit', class: 'btn primary' }, label || 'Save');
const sp = () => h('span', { class: 'spacer' });
/* Runs a save with the buttons locked. fn returns true when it is done. */
async function guarded(st, btns, fn) {
  if (st.busy) return false;
  st.busy = true; btns.forEach(b => { b.disabled = true; }); st.set('Saving…', true);
  let ok = false;
  try { ok = await fn(); st.busy = false; }
  catch (e) { st.busy = false; st.set(e && e.code === 'locked' ? 'Wealth is locked. Unlock it and try again.' : e && e.code === 'too_large' ? 'This is too much to keep in one record. Shorten the name or notes and try again.' : 'Could not save. Try again.'); }
  if (!ok || !sh.open) { btns.forEach(b => { b.disabled = false; }); if (ok) st.set(''); }
  else btns.forEach(b => { b.disabled = false; });
  return ok;
}
/* A property is saved in parts once it grows past what one record holds (see splitProperty in money-calc.js). */
async function saveProperty(id, data) {
  const s = calc().splitProperty(id, data), keep = new Set(s.parts.map(p => p.id));
  for (const p of s.parts) await M.money.set('properties/' + p.id, p.data);     // parts first: a save cut short loses nothing
  await M.money.set('properties/' + id, s.main);
  for (const x of M.money.list('properties')) if (calc().partOf(x.id) === id && !keep.has(x.id)) await M.money.delete('properties/' + x.id);
}
const savePath = (coll, id, data) => coll === 'properties' ? saveProperty(id, data) : M.money.set(coll + '/' + id, data);
const listColl = c => c === 'properties' ? calc().joinProperties(M.money.list(c)) : M.money.list(c);
/* Delete with the page's undo bar. The bar shows no title and no amount. */
async function removeRecord(coll, id, msg) {
  const rec = M.money.list(coll).find(x => x.id === id); if (!rec) return;
  const data = Object.assign({}, rec); delete data.id;
  await M.money.delete(coll + '/' + id);
  H.undoOffer({ msg, items: [{ path: 'money/' + coll + '/' + id, restore: () => M.money.set(coll + '/' + id, data) }] });
}

/* ---------- data ---------- */
function refreshData() {
  const m = M.money;
  M.status = m ? m.status() : null;
  M.fail = false;
  if (!m || M.status.state !== 'open') { M.data = null; M.hist = []; M.skipped = 0; return; }
  const raw = {};
  ['accounts', 'months', 'properties', 'payments', 'salary', 'bonuses'].forEach(c => { raw[c] = listColl(c); });
  M.now = curMonth();
  try {
    const c = calc().clean(raw);
    M.data = c.data; M.skipped = c.skipped.length;
    M.hist = calc().history(M.data, M.now);
  } catch (e) { M.fail = true; M.data = null; M.hist = []; }
}
const recorded = () => M.hist.filter(r => r.recorded);
const lastRec = () => { const l = recorded(); return l.length ? l[l.length - 1] : null; };
const prevOf = r => { const l = recorded(), i = l.findIndex(x => x.month === r.month); return i > 0 ? l[i - 1] : null; };
const byOrder = (a, b) => (a.order - b.order) || a.name.localeCompare(b.name);
const isOpenIn = (a, month) => !a.closedFrom || a.closedFrom > month;
const openAccountsIn = month => M.data.accounts.filter(a => isOpenIn(a, month)).sort(byOrder);
const theProperty = () => M.data.properties.slice().sort((a, b) => a.id < b.id ? -1 : 1)[0] || null;

async function ensureOpen() {
  if (M.phase !== 'idle') return;
  M.phase = 'loading';
  try {
    M.money = await window.AltitudeMoney.open(H.state.db);
    M.unsub = M.money.onChange(onChange);
    M.phase = 'ready'; refreshData();
    if (bootIdle) { bootIdle = false; await autoLock(true); }
  } catch (e) { M.phase = e && e.code === 'unsupported' ? 'unsupported' : 'error'; }
  render(H.state.money);
}
function onChange() {
  refreshData();
  if (sh.open && M.status.state !== 'open') closeSheet(true);
  else if (sh.open && sh.onData) { try { sh.onData(); } catch (e) {} }
  render(H.state.money);
}

/* ---------- the tab ---------- */
const card = (...kids) => h('div', { class: 'card mo-card' }, ...kids);
function render(active) {
  const root = $('money');
  document.body.classList.toggle('mo-on', !!active);
  if (!root) return;
  if (!active) { root.hidden = true; if (M.detach) { M.detach(); M.detach = null; } return; }
  if (M.phase === 'idle') ensureOpen();
  root.hidden = false; root.setAttribute('aria-label', 'Wealth');
  const st = M.phase === 'ready' ? M.money.status() : { state: M.phase, foreign: 0 };
  const key = [M.phase, st.state, M.busy, M.msg].join('|');
  head(true);
  if (st.state !== 'open' && key === M.lastKey && root.querySelector('input')) return;   // a passphrase may be half typed
  M.lastKey = key;
  if (M.detach) { M.detach(); M.detach = null; }
  let nodes;
  if (M.phase === 'idle' || M.phase === 'loading') nodes = [card(h('p', { class: 'muted' }, 'Opening Wealth\u2026'))];
  else if (M.phase === 'unsupported') nodes = [card(h('h2', null, 'Wealth is not available here'), h('p', null, 'This browser cannot encrypt your figures, so Wealth cannot be used in it.'))];
  else if (M.phase === 'error') nodes = [card(h('h2', null, 'Wealth could not be opened'), h('p', null, 'Reload the page to try again.'))];
  else if (st.state === 'none') nodes = [setupCard()];
  else if (st.state === 'locked') nodes = [unlockCard()];
  else nodes = appScreen();
  root.replaceChildren(h('h1', { class: 'sr-only' }, 'Wealth'), ...nodes);
  head(true);
  drawCharts();
}

/* ---------- locked states ---------- */
function setupCard() {
  const p1 = passField('Passphrase', 'new-password'), p2 = passField('Type it again', 'new-password');
  const msg = h('p', { class: 'status', role: 'alert' }, M.msg);
  const btn = h('button', { type: 'submit', class: 'btn primary' }, M.busy ? 'Setting passphrase\u2026' : 'Set passphrase');
  btn.disabled = M.busy;
  return card(
    h('h2', { class: 'mo-h' }, 'Keep your finances beside your journey'),
    h('p', null, 'Your figures are encrypted on this device before they sync. Choose a passphrase that only you know.'),
    formEl([p1.el, p2.el, h('p', { class: 'sec-note' }, RULE), h('p', { class: 'sec-note mo-warn' }, WARN), msg, actions(btn)], () => doSetup(p1, p2)));
}
async function doSetup(p1, p2) {
  if (M.busy) return;
  let a = p1.take(), b = p2.take();
  if (a.normalize('NFKC').trim().length < (window.AltitudeMoney.MIN_PASS || 10)) { a = b = ''; M.msg = RULE; render(true); return; }
  if (a !== b) { a = b = ''; M.msg = 'The two passphrases do not match.'; render(true); return; }
  M.busy = true; M.msg = ''; render(true); await frame();
  try { await M.money.create(a); }
  catch (e) {
    M.msg = e && e.code === 'sync_first' ? CANNOT_SYNC : e && e.code === 'weak' ? RULE
      : e && e.code === 'exists' ? 'Wealth was already set up on another device. Enter its passphrase to unlock it.' : 'Could not set up Wealth. Try again.';
  }
  a = b = ''; M.busy = false; refreshData(); render(true);
}
function unlockCard() {
  const p = passField('Passphrase', 'current-password');
  const msg = h('p', { class: 'status', role: 'alert' }, M.msg);
  const btn = h('button', { type: 'submit', class: 'btn primary' }, M.busy ? 'Unlocking\u2026' : 'Unlock');
  btn.disabled = M.busy;
  return card(
    h('h2', { class: 'mo-h' }, 'Wealth is locked on this device'),
    h('p', null, 'Enter your passphrase. Wealth locks itself after 15 minutes away.'),
    formEl([p.el, msg, actions(btn, sp(), h('button', { type: 'button', class: 'btn small', onclick: () => openErase() }, 'Forgot your passphrase?'))], () => doUnlock(p)));
}
async function doUnlock(p) {
  if (M.busy) return;
  let pass = p.take();
  if (!pass) { M.msg = 'Enter your passphrase.'; render(true); return; }
  M.busy = true; M.msg = ''; render(true); await frame();
  try { await M.money.unlock(pass); }
  catch (e) { M.msg = e && e.code === 'wrong' ? WRONG : e && e.code === 'other_key' ? OTHER_KEY : 'Could not unlock. Try again.'; }
  pass = ''; M.busy = false; refreshData(); render(true);
}

/* ---------- notices on an open Wealth ---------- */
function copyLabel(c) {
  const id = c.path.split('/')[1], d = c.data || {};
  if (c.path.indexOf('months/') === 0) return monthLabel(id);
  return String(d.name || d.label || d.title || 'a record').slice(0, 60);
}
function notices() {
  const st = M.money.status(), out = [];
  if (st.foreign > 0) {
    const p = passField('Passphrase', 'current-password'), msg = h('p', { class: 'status', role: 'alert' }, M.msg);
    const b = h('button', { type: 'submit', class: 'btn small primary' }, M.busy ? 'Unlocking\u2026' : 'Unlock'); b.disabled = M.busy;
    out.push(h('div', { class: 'banner mo-note' }, h('p', null, OTHER_KEY), formEl([p.el, msg, actions(b)], () => doUnlock(p))));
  }
  M.money.copies().forEach(c => {
    out.push(h('div', { class: 'banner mo-note', role: 'group', 'aria-label': 'Two versions' },
      h('p', null, 'Two versions of ' + copyLabel(c) + ' were saved on different devices. Choose one to keep.'),
      h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: 'btn small', onclick: () => M.money.dropCopy(c.id).catch(() => {}) }, 'Keep this device\u2019s version'),
        h('button', { type: 'button', class: 'btn small', onclick: () => M.money.useCopy(c.id).catch(() => {}) }, 'Use the other version'))));
  });
  const bad = st.unreadable + M.skipped;
  if (bad > 0) out.push(h('div', { class: 'banner mo-note' }, h('p', null, plural(bad, 'saved record', 'saved records') + ' could not be read and ' + (bad === 1 ? 'was' : 'were') + ' left out. Your other figures are not affected.')));
  if (M.fail) out.push(h('div', { class: 'banner mo-note' }, h('p', null, 'Some figures could not be worked out. Reload the page to try again.')));
  return out;
}

/* ---------- open Wealth ---------- */
function appScreen() {
  const nodes = notices();
  const tabs = h('div', { class: 'tabs mo-sub', role: 'tablist', 'aria-label': 'Wealth sections' }, SUBS.map(([k, label]) =>
    h('button', { type: 'button', role: 'tab', class: 'tab mo-subtab', id: 'mo-tab-' + k, 'aria-selected': String(M.sub === k), 'aria-controls': 'moPanel', tabindex: M.sub === k ? '0' : '-1',
      onclick: () => { M.sub = k; render(true); const t = $('mo-tab-' + k); if (t) t.focus(); } }, label)));
  tabs.addEventListener('keydown', ev => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    const ks = SUBS.map(x => x[0]), i = ks.indexOf(M.sub), k = ks[(i + (ev.key === 'ArrowRight' ? 1 : ks.length - 1)) % ks.length];
    ev.preventDefault(); M.sub = k; render(true); $('mo-tab-' + k).focus();
  });
  nodes.push(h('div', { class: 'subbar' }, tabs, mainAction()));
  const body = M.data ? (M.sub === 'property' ? viewProperty() : M.sub === 'salary' ? viewSalary() : viewOverview()) : h('p', { class: 'muted' }, 'Nothing to show yet.');
  nodes.push(h('div', { id: 'moPanel', role: 'tabpanel', 'aria-labelledby': 'mo-tab-' + M.sub, class: 'mo-panel' }, body));
  if (M.sub === 'overview') nodes.push(h('div', { class: 'sheet-actions mo-foot' }, btn('Load figures from a file', () => openImport(), 'quiet'), btn('Lock and security', () => openSecurity(), 'quiet')));
  return nodes;
}
/* One main action for each section. An empty section shows its own buttons instead. */
function mainAction() {
  if (!M.data) return null;
  if (M.sub === 'overview') return lastRec() ? btn('Update balances', () => openMonthForm(), 'primary') : null;
  if (M.sub === 'property') { const p = theProperty(); return p ? btn('Add payment', () => openPaymentForm({ propertyId: p.id }), 'primary') : null; }
  if (M.sub === 'salary') return null;   // each box has its own button
  return null;
}
const secHead = (title, ...right) => h('div', { class: 'mo-chart-head' }, h('h2', { class: 'mo-h2' }, title), ...right);
/* A change: arrow, words for screen readers, text. d decides the direction; tone 'plain' colours the arrow only, as under the graph. */
function chip(d, text, tone) {
  return h('span', { class: 'mo-chip ' + (d > 0 ? 'up' : d < 0 ? 'dn' : 'no') + (tone ? ' ' + tone : '') }, d ? icon(d > 0 ? 'tri-up' : 'tri-down', 12) : null, d ? h('span', { class: 'sr-only' }, d > 0 ? 'Up ' : 'Down ') : null, text);
}
const r1 = p => Math.round(p * 10) / 10 + 0;
const signed = p => { const r = r1(p); return (r > 0 ? '+' : r < 0 ? '\u2212' : '') + Math.abs(r).toFixed(1) + '%'; };
const pctChip = (p, none) => p == null ? chip(0, none) : r1(p) === 0 ? chip(0, 'No change') : chip(p, signed(p));
const flat = c => Math.abs(c) < 50;          // under 50 cents shows as $0: that is no change
function stat(label, value, cls) { return h('div', { class: 'mo-stat' + (cls ? ' ' + cls : '') }, h('span', { class: 'mo-stat-l' }, label), h('span', { class: 'mo-stat-v' }, value)); }
function headline(kicker, value, ...under) {
  return h('div', { class: 'mo-head' }, h('p', { class: 'mo-kicker' }, kicker), h('p', { class: 'mo-big' }, value), under.length ? h('div', { class: 'mo-change' }, ...under) : null);
}
function emptyState(text, ...btns) { return card(h('div', { class: 'mo-empty' }, h('p', null, text), h('div', { class: 'sheet-actions' }, ...btns))); }
const btn = (label, fn, cls) => h('button', { type: 'button', class: 'btn ' + (cls || ''), onclick: fn }, label);
function tableToggle(kind, makeHtml) {
  const on = !!M.table[kind], host = h('div', { class: 'mo-table' });
  if (on) host.innerHTML = makeHtml();
  const b = h('button', { type: 'button', class: 'btn small quiet', 'aria-expanded': String(on), onclick: () => { M.table[kind] = !on; render(true); } }, on ? 'Hide table' : 'Show as table');
  return h('div', { class: 'mo-tablewrap' }, b, host);
}

/* Overview */
const COMPARE = [['prev', 'Last month'], ['year', 'This year'], ['start', 'Since start']];
/* The earlier recorded month a choice stands for. "This year" starts from the last month recorded before the year began. */
function compareWith(key, last) {
  const l = recorded(), i = l.findIndex(r => r.month === last.month), before = l.slice(0, Math.max(0, i));
  if (!before.length) return null;
  if (key === 'prev') return before[before.length - 1];
  if (key === 'start') return before[0];
  if (key === 'year') { const y = last.month.slice(0, 4), old = before.filter(r => r.month.slice(0, 4) < y); return old.length ? old[old.length - 1] : before[0]; }
  return before.find(r => r.month === key) || null;
}
function changeNote(ch) {
  const moved = (ch.parts.find(p => p.key === 'property') || { amount: 0 }).amount, liquid = (ch.parts.find(p => p.key === 'liquid') || { amount: 0 }).amount, out = [];
  if (moved > 0 && liquid < 0) out.push(usd(moved) + ' went towards your home.');
  if (ch.costs > 0) out.push(usd(ch.costs) + ' was spent on property costs.');
  return out.join(' ');
}
function compareControl(last) {
  const earlier = recorded().filter(r => r.month < last.month).reverse(), other = !COMPARE.some(c => c[0] === M.cmp);
  const sel = h('select', { class: 'mo-cmp-sel' + (other ? ' on' : ''), 'aria-label': 'Compare with another month' }, h('option', { value: '' }, window.innerWidth < 560 ? 'Pick' : 'Pick month'), earlier.map(r => h('option', { value: r.month }, monthLabel(r.month))));
  sel.value = other ? M.cmp : '';
  sel.addEventListener('change', () => { M.cmp = sel.value || 'prev'; render(true); const s = document.querySelector('.mo-cmp-sel'); if (s) s.focus(); });
  return h('div', { class: 'tabs mo-cmp', role: 'group', 'aria-label': 'Compare with' }, COMPARE.map(([k, l]) =>
    h('button', { type: 'button', class: 'tab', 'data-cmp': k, 'aria-pressed': String(M.cmp === k), onclick: () => { M.cmp = k; render(true); const b = document.querySelector('[data-cmp="' + k + '"]'); if (b) b.focus(); } }, l)), sel);
}
function viewOverview() {
  const last = lastRec(), out = h('div', { class: 'mo-view' });
  if (!last) {
    out.append(emptyState('Add your first month to see your net worth.', btn('Update balances', () => openMonthForm(), 'primary'), btn('Add accounts', () => openAccountsList())));
    return out;
  }
  let base = compareWith(M.cmp, last);
  if (!base && prevOf(last)) { M.cmp = 'prev'; base = prevOf(last); }   // the chosen month was deleted
  const ch = base ? calc().change(M.data, base.month, last.month) : null, note = ch ? changeNote(ch) : '';
  const pct = ch && base.total > 0 ? ch.total / base.total * 100 : null;
  const gaps = M.hist.filter(r => !r.recorded).length;
  out.append(card(
    headline('Net worth, ' + monthLong(last.month), usd(last.total),
      ch ? chip(flat(ch.total) ? 0 : ch.total, flat(ch.total) ? 'No change' : usd(Math.abs(ch.total)) + (pct == null ? '' : ' (' + signed(pct) + ')')) : null, ch ? h('span', { class: 'mo-vs' }, 'compared with ' + monthLabel(base.month)) : null),
    note ? h('p', { class: 'sec-note' }, note) : null,
    h('div', { class: 'mo-chart-head' }, base ? compareControl(last) : null),
    h('div', { class: 'mo-chart', id: 'moChart' }), h('div', { class: 'mo-readout', id: 'moReadout' }, h('p', { class: 'muted' }, HINT)),
    gaps ? h('p', { class: 'sec-note' }, plural(gaps, 'month has', 'months have') + ' no figures. A change in grey is since the last month that has some.') : null,
    tableToggle('overview', () => mc().table({ kind: 'overview', history: M.hist }))));
  out.append(h('div', { class: 'mo-two' }, madeOfBlock(last, prevOf(last)), monthsBlock()));
  return out;
}
const units = n => n.toLocaleString('en-US', { maximumFractionDigits: 8 });
/* What an account holds, one line each, with the units bought or sold since the month before. */
function holdingLines(a, last, base) {
  const of = r => { const m = r && M.data.months.find(x => x.id === r.month); return m && m.holdings[a.id] || []; }, was = of(base);
  return of(last).map(x => {
    const old = was.find(y => y.name === x.name), d = old ? Number((x.units - old.units).toFixed(8)) : 0;
    return h('span', { class: 'muted mo-sub-t' }, (x.name ? x.name + ': ' : '') + units(x.units) + (x.units === 1 ? ' unit' : ' units') + (d ? ' (' + (d > 0 ? '+' : '\u2212') + units(Math.abs(d)) + ')' : ''));
  });
}
/* What net worth is made of: a row for each group with its share and its change; the accounts inside open with a tap. */
function madeOfBlock(last, base) {
  const partOf = (r, k) => (k === 'reserved' || k === 'property' ? r[k] : r.groups && r.groups[k]) || 0;
  const change = (d, fresh) => h('span', { class: 'mo-chg' }, !base ? null : fresh ? chip(0, 'New', 'plain') : flat(d) ? chip(0, 'No change', 'plain') : chip(d, usd(Math.abs(d)), 'plain'));
  const rows = mc().parts(last).map(p => {
    const list = M.data.accounts.filter(a => a.group === p.key && isOpenIn(a, last.month) && last.byAccount && Object.prototype.hasOwnProperty.call(last.byAccount, a.id)).sort(byOrder)
      .map(a => { const now = last.byAccount[a.id], was = base && base.byAccount ? base.byAccount[a.id] : null; return { a, now, was, held: holdingLines(a, last, base) }; });
    if (!p.v && !list.length) return null;
    const more = list.length > 1 || list.some(x => x.held.length), id = 'moPart-' + p.key, open = more && !!M.open[p.key];
    const bar = h('span', { class: 'mo-part-bar' }, h('i')); bar.firstChild.style.width = p.width + '%';
    const line = [h('span', { class: 'mo-part-n' }, h('b', null, p.label), p.share ? h('span', { class: 'mo-part-s' }, p.share) : null), h('span', { class: 'mo-num' }, usd(p.v)),
      change(base ? p.v - partOf(base, p.key) : 0, list.length > 0 && list.every(x => x.was == null)), h('span', { class: 'mo-part-v', 'aria-hidden': 'true' }), p.share ? bar : null];
    const inside = more ? h('ul', { class: 'mo-part-in', id, hidden: open ? null : '' }, list.map(x => h('li', null, h('span', { class: 'mo-li-name' }, x.a.name, x.held), h('span', { class: 'mo-num' }, usd(x.now)), change(x.now - x.was, x.was == null)))) : null;
    return h('li', null, more ? h('button', { type: 'button', class: 'mo-part', 'aria-expanded': String(open), 'aria-controls': id, onclick: ev => {
      const on = !M.open[p.key]; M.open[p.key] = on; inside.hidden = !on; ev.currentTarget.setAttribute('aria-expanded', String(on));
    } }, line) : h('div', { class: 'mo-part' }, line), inside);
  });
  return card(secHead('What it is made of', btn('Manage', () => openAccountsList(), 'small quiet')), base ? h('p', { class: 'sec-note' }, 'Arrows show the change from ' + monthLabel(base.month) + '.') : null,
    h('ul', { class: 'mo-parts' }, rows));
}
function monthsBlock() {
  const list = recorded().slice().reverse(), many = list.length > 4 && !M.allMonths, shown = many ? list.slice(0, 4) : list;
  return card(secHead('Monthly history', list.length > 4 ? btn(many ? 'Show all ' + list.length : 'Show fewer', () => { M.allMonths = many; render(true); }, 'small quiet') : null),
    h('ul', { class: 'mo-list' }, shown.map(r => h('li', null, h('span', { class: 'mo-li-name' }, monthLabel(r.month), r.note ? h('span', { class: 'muted mo-sub-t' }, r.note) : null),
      h('span', { class: 'mo-num' }, usd(r.total)), h('button', { type: 'button', class: 'btn small quiet', 'aria-label': 'Edit ' + monthLabel(r.month), onclick: () => openMonthForm({ month: r.month }) }, 'Edit')))));
}
const HINT = 'Point at or touch the chart to see exact figures.', HINT_SWIPE = 'Touch a month to see exact figures. Swipe, or drag the bar, for earlier months.';
const hint = () => { const s = document.querySelector('#moChart .mc-scroll'); return s && s.scrollWidth > s.clientWidth + 2 ? HINT_SWIPE : HINT; };
function readoutRows(el, title, rows) {
  el.replaceChildren(h('p', { class: 'mo-ro-t' }, title), h('dl', { class: 'mo-ro' }, rows.map(r => h('div', null, h('dt', null, r[0]), h('dd', null, r[1])))));
}
const changeText = (d, from) => d === 0 ? 'No change' : (d > 0 ? '+' : '\u2212') + usd(Math.abs(d)) + (from > 0 ? ' (' + signed(d / from * 100) + ')' : '');
function overviewReadout(months, i) {
  const el = $('moReadout'); if (!el) return;
  if (i == null) el.style.minHeight = el.offsetHeight + 'px';   // keep the height: what is below must not jump from under the pointer
  if (i == null && !learned('figures')) { el.replaceChildren(h('p', { class: 'muted' }, hint())); return; }
  const m = months[i == null ? months.length - 1 : i]; if (!m) return;   // at rest: the hint until it has been used, then the latest month
  const row = M.hist.find(r => r.month === m.month), was = row && row.recorded ? prevOf(row) : null;
  if (row && row.recorded) readoutRows(el, monthLabel(m.month), [['Cash', usd(row.groups.cash)], ['Investments', usd(row.groups.investments)], ['CPF', usd(row.groups.cpf)]].concat(row.reserved ? [['Set aside', usd(row.reserved)]] : [], row.property ? [['Home', usd(row.property)]] : [], [['Net worth', usd(row.total)]], was ? [['Change', changeText(row.total - was.total, was.total) + ' from ' + monthLabel(was.month)]] : []));
  else el.replaceChildren(h('p', { class: 'mo-ro-t' }, monthLabel(m.month)), h('p', { class: 'muted' }, 'No figures were recorded for this month.'));
}

/* Property */
function viewProperty() {
  const p = theProperty(), out = h('div', { class: 'mo-view' });
  if (!p) { out.append(emptyState('Add your property to see how much is paid and what is next.', btn('Add property', () => openPropertyForm(), 'primary'))); return out; }
  const r = calc().property(M.data, p.id, M.now), last = lastRec();
  if (!r) return out;
  const paid = r.paid != null ? r.paid : r.paidCash + r.paidCpf + r.paidLoan;
  const bar = { paidCash: r.paidCash, paidCpf: r.paidCpf, setAside: last ? last.reserved : 0, loan: r.paidLoan, price: r.price };
  const barBox = h('div', { class: 'mo-bar' }); barBox.innerHTML = mc().propertyBar(bar);
  out.append(card(
    headline(p.name || 'Property', r.pctPaid + '% paid', h('span', { class: 'mo-vs' }, usd(paid) + ' of ' + usd(r.price))),
    barBox,
    tableToggle('property', () => mc().table(Object.assign({ kind: 'property' }, bar))),
    r.worth === paid && !r.loanBalance ? null : h('div', { class: 'mo-stats' }, stat('Counted in net worth', usd(r.worth)), r.loanBalance ? stat('Bank loan balance', usd(r.loanBalance)) : null),
    h('div', { class: 'sheet-actions' }, btn('Edit property', () => openPropertyForm(p.id), 'small'), btn('Market estimates', () => openSeriesForm(p.id, 'values'), 'small'), btn('Loan balances', () => openSeriesForm(p.id, 'loanBalances'), 'small'))));
  const steps = r.schedule.filter(x => x.kind !== 'cost'), costs = r.schedule.filter(x => x.kind === 'cost');
  const nextPay = (steps.find(x => !x.paid) || {}).id;
  /* the booking and the keys are dates on the same timeline as the payments */
  const line = steps.map(x => ({ at: x.paid && x.date ? x.date : x.due ? x.due + '-99' : '9999', el: stepRow(x, x.paid ? 'done' : x.id === nextPay ? 'next' : 'later') }));
  const keysAt = p.keysOn || (p.keysExpected ? p.keysExpected + '-99' : '');
  if (keysAt) { const i = line.findIndex(x => x.at > keysAt); line.splice(i < 0 ? line.length : i, 0, { el: dateRow(p.keysOn ? 'Welcome home' : 'Keys expected', p.keysOn ? dayLabel(p.keysOn) : monthLong(p.keysExpected)) }); }
  if (p.bookedOn) line.unshift({ el: dateRow('New home secured', dayLabel(p.bookedOn)) });
  out.append(card(secHead('Payments'),
    line.length ? h('ol', { class: 'mo-steps' }, line.map(x => x.el)) : null, steps.length ? null : h('p', { class: 'muted' }, 'No payments yet. Add the ones you have made and the ones you expect.')));
  if (r.issues.length) out.append(h('div', { class: 'banner mo-note' }, h('p', null, plural(r.issues.length, 'payment is', 'payments are') + ' marked as paid without a date, so ' + (r.issues.length === 1 ? 'it is' : 'they are') + ' not counted yet. Open it and add the date.')));
  out.append(card(secHead('Costs', h('span', { class: 'mo-num' }, usd(costs.filter(x => x.paid).reduce((a, x) => a + x.amount, r.interest)))), h('p', { class: 'sec-note' }, 'Already spent, loan interest included. Not counted in net worth.'),
    h('ol', { class: 'mo-steps' }, costs.map(x => stepRow(x, x.paid ? 'done' : 'later')), interestRow(p, r))));
  return out;
}
const factRow = (a, b) => h('div', null, h('dt', null, a), h('dd', null, b));
const dateRow = (name, when) => h('li', { class: 'mo-step mile' }, h('span', { class: 'mo-step-n' }, name), h('span', { class: 'mo-mile-d' }, when));
const SRC = { cash: 'Cash', cpf: 'CPF', loan: 'Bank loan' };
function stepRow(x, kind) {
  const when = x.paid ? (x.date ? dayLabel(x.date) : 'Date to be confirmed') : x.due ? 'Expected ' + monthLong(x.due) : 'Date to be confirmed';
  const state = kind === 'done' ? 'Paid' : kind === 'next' ? 'Next' : 'Later';
  return h('li', { class: 'mo-step ' + kind }, h('span', { class: 'mo-step-t' }, h('span', { class: 'mo-step-n' }, x.label || (x.kind === 'cost' ? 'Cost' : 'Payment')), h('span', { class: 'muted' }, when + ', ' + (SRC[x.source] || ''))),
    h('span', { class: 'mo-num' }, usd(x.amount)), h('span', { class: 'mo-step-c' }, h('span', { class: 'mo-chip ' + (kind === 'done' ? 'up' : kind === 'next' ? 'next' : 'no') }, state)),
    h('button', { type: 'button', class: 'btn small quiet', 'aria-label': 'Edit ' + (x.label || 'payment'), onclick: () => openPaymentForm({ id: x.id }) }, 'Edit'));
}
/* Loan interest: what the owner has typed from the bank statements, one row for all of it. */
function interestRow(p, r) {
  const l = p.interest.filter(e => e.month <= M.now), some = l.length > 0, span = some ? monthLabel(l[0].month) + (l.length > 1 ? ' to ' + monthLabel(l[l.length - 1].month) : '') : '';
  return h('li', { class: 'mo-step ' + (some ? 'done' : 'later') }, h('span', { class: 'mo-step-t' }, h('span', { class: 'mo-step-n' }, 'Loan interest'), h('span', { class: 'muted' }, some ? span : 'Add what your bank has charged')),
    some ? h('span', { class: 'mo-num' }, usd(r.interest)) : null, h('span', { class: 'mo-step-c' }, some ? h('span', { class: 'mo-chip up' }, 'Paid') : null),
    h('button', { type: 'button', class: 'btn small quiet', 'aria-label': (some ? 'Edit' : 'Add') + ' loan interest', onclick: () => openSeriesForm(p.id, 'interest') }, some ? 'Edit' : 'Add'));
}

/* A hint goes once the thing it explains has been done on this device. Nothing but a mark is kept. */
const learned = k => { try { return localStorage.getItem('hintSeen-' + k) === '1'; } catch (e) { return false; } };
const learn = k => { try { localStorage.setItem('hintSeen-' + k, '1'); } catch (e) {} };

/* Salary */
/* A row with its bar: a raise or a bonus. The bar is the share of the largest amount in the list. */
function payRow(o) {
  const bar = h('span', { class: 'mo-pay-bar' + (o.now ? ' now' : '') }); bar.style.width = (o.top ? o.amount / o.top * 100 : 0).toFixed(1) + '%';
  return h('li', null, h('button', { type: 'button', class: 'mo-pay', 'aria-label': o.say + (o.pct ? ', ' + (o.pct > 0 ? 'up ' : 'down ') + Math.abs(o.pct) + '%' : ''), onclick: o.open },
    h('span', { class: 'mo-pay-t' }, h('b', null, o.name), h('span', { class: 'muted mo-sub-t' }, o.sub)),
    h('span', { class: 'mo-pay-track' }, bar), h('span', { class: 'mo-num' }, usd(o.amount)), h('span', { class: 'mo-pay-c' }, pctChip(o.pct, 'Start')), h('span', { class: 'mo-pay-e', 'aria-hidden': 'true' }, 'Edit')));
}
function viewSalary() {
  const out = h('div', { class: 'mo-view' }), e = calc().earnings(M.data, M.now), ys = e.years;
  if (!ys.length) {
    out.append(emptyState('Add your pay to see how it has grown.', btn('Add pay', () => openSalaryForm(), 'primary'), btn('Add bonus', () => openBonusForm())));
    return out;
  }
  const y = ys.find(x => x.year === M.year) || ys[ys.length - 1], bonus = y.bonusCash + y.bonusShares, ongoing = y.partial && y.year === +M.now.slice(0, 4);
  const before = ys.find(x => x.year === y.year - 1), none = y.partial ? (ongoing ? 'So far this year' : 'Part year') : before && before.partial ? 'First full year' : 'First year';
  /* a year without a bonus record is a gap in the figures, not a bonus of nothing */
  const noBonus = !bonus && !M.data.bonuses.some(b => b.paidOn.slice(0, 4) === String(y.year) && b.paidOn <= M.now), had = before && before.bonusCash + before.bonusShares > 0;
  const bonusTile = noBonus ? h('div', { class: 'mo-tile' }, h('span', { class: 'mo-stat-l' }, 'Bonus'), h('span', { class: 'mo-none' }, y === ys[ys.length - 1] ? 'Not added yet' : 'None added'))
    : null;
  const tile = (label, value, p, word) => h('div', { class: 'mo-tile' }, h('span', { class: 'mo-stat-l' }, label), h('span', { class: 'mo-stat-v' }, usd(value)), value || p != null ? pctChip(p, word) : null);
  out.append(card(headline('Total pay, ' + y.year, usd(y.total), pctChip(y.changePct, none), y.changePct == null ? null : h('span', { class: 'mo-vs' }, 'compared with ' + (y.year - 1) + (noBonus && had ? '. No bonus added for ' + y.year + '.' : ''))),
    h('div', { class: 'mo-tiles' }, tile('Base pay', y.base, y.baseChangePct, none), bonusTile || tile(y.bonusShares ? 'Bonus, cash and shares' : 'Bonus', bonus, y.bonusChangePct, y.changePct != null ? 'First bonus' : none)),
    h('div', { class: 'mo-chart', id: 'moChart' }),
    h('p', { class: 'sec-note mo-cap' }, (learned('year') ? '' : 'Select a year to compare it with the year before. ') + 'The percentage above each bar is the change in total pay.' + (e.steps.some(s => s.title) ? ' The arrows show your role at the time.' : '') + (ys.some(x => x.partial) ? ' Part year: not all twelve months are included.' : '')),
    tableToggle('salary', () => mc().table({ kind: 'salary', earnings: e }))));
  const steps = e.steps.slice().reverse(), top = steps.reduce((a, s) => Math.max(a, s.monthly), 0);
  const plan = promotionPlan(), todo = plan.filter(x => x.todo);
  out.append(card(secHead('Monthly base pay', btn(steps.length ? 'Add raise' : 'Add pay', () => openSalaryForm(), 'small quiet')),
    steps.length ? h('ul', { class: 'mo-pays' }, steps.map((s, i) => payRow({ name: s.title || 'Pay', sub: 'from ' + monthLabel(s.from), amount: s.monthly, top, now: !i, pct: s.changePct,
      say: 'Edit pay from ' + monthLabel(s.from) + ': ' + (s.title || 'Pay') + ', ' + usd(s.monthly) + ' a month', open: () => openSalaryForm(M.data.salary.filter(x => x.from === s.from).pop().id) }))) : h('p', { class: 'muted' }, 'No pay added.'),
    steps.length > 1 ? h('div', { class: 'sheet-actions' }, btn('Change raise months', () => openRaiseMonths(), 'small'),
      todo.length ? btn(todo.some(x => x.todo === 'add') ? 'Add promotions to Journey' : 'Update promotions on Journey', () => openPromotions(), 'small') : null) : null));
  /* each bonus against the one before it of the same kind: cash with cash, shares with shares */
  const bon = M.data.bonuses.slice().sort((a, b) => a.paidOn < b.paidOn ? 1 : -1), most = bon.reduce((a, b) => Math.max(a, b.amount), 0);
  const gain = (b, i) => { const p = bon.slice(i + 1).find(x => x.kind === b.kind); return p && p.amount > 0 ? Math.round((b.amount - p.amount) / p.amount * 1000) / 10 : null; };
  out.append(card(secHead('Bonuses', btn('Add bonus', () => openBonusForm(), 'small quiet')),
    bon.length ? h('p', { class: 'sec-note' }, 'Each bonus is compared with the one before it.') : null,
    bon.length ? h('ul', { class: 'mo-pays' }, bon.map((b, i) => payRow({ name: monthLabel(b.paidOn), sub: b.kind === 'shares' ? 'Shares' : 'Cash', amount: b.amount, top: most, now: !i, pct: gain(b, i),
      say: 'Edit bonus from ' + monthLabel(b.paidOn) + (b.kind === 'shares' ? ', in shares' : '') + ': ' + usd(b.amount), open: () => openBonusForm(b.id) }))) : h('p', { class: 'muted' }, 'No bonuses added.')));
  return out;
}

/* A scroll bar that is always there: an iPad hides its own until the chart is touched. */
function scrollBar(sc, months) {
  const over = sc.scrollWidth - sc.clientWidth, el = h('input', { type: 'range', class: 'mo-scroll', min: '0', max: String(over), step: '1', 'aria-label': 'Scroll through the months' });
  el.style.setProperty('--thumb', Math.max(12, Math.round(sc.clientWidth / sc.scrollWidth * 100)) + '%');
  const sync = () => {
    const seen = months.filter(m => m.x >= sc.scrollLeft && m.x <= sc.scrollLeft + sc.clientWidth);
    el.value = String(Math.round(sc.scrollLeft));
    if (seen.length) el.setAttribute('aria-valuetext', monthLabel(seen[0].month) + ' to ' + monthLabel(seen[seen.length - 1].month));
  };
  el.addEventListener('input', () => { sc.scrollLeft = +el.value; });
  el.addEventListener('keydown', ev => {   // a key press moves one month, not one pixel
    const d = ev.key === 'ArrowLeft' || ev.key === 'ArrowDown' ? -1 : ev.key === 'ArrowRight' || ev.key === 'ArrowUp' ? 1 : 0; if (!d) return;
    ev.preventDefault(); sc.scrollLeft += d * (sc.scrollWidth / months.length);
  });
  return { el, sync };
}

/* ---------- drawing the charts: at the width they have, again when the width or the colours change ---------- */
function drawCharts() {
  const box = $('moChart');
  if (M.detach) { M.detach(); M.detach = null; }
  if (!box || !M.data) return;
  const w = Math.floor(box.clientWidth) || 320;
  M.drawn = w;
  try {
    if (M.sub === 'overview') {
      const res = mc().overview({ history: M.hist, width: w, compare: lastRec() ? (compareWith(M.cmp, lastRec()) || {}).month : '' });
      box.innerHTML = res.legend + '<div class="mc-scroll">' + res.svg + '</div>';
      const svg = box.querySelector('svg.mc-overview'), sc = box.querySelector('.mc-scroll');
      const over = sc.scrollWidth - sc.clientWidth, bar = over > 2 ? scrollBar(sc, res.months) : null;
      if (bar) box.append(bar.el);
      sc.scrollLeft = sc.scrollWidth - sc.clientWidth - M.scroll;   // the latest month first; a redraw keeps the place
      sc.addEventListener('scroll', () => { if (sc.isConnected) M.scroll = Math.max(0, sc.scrollWidth - sc.clientWidth - sc.scrollLeft); if (bar) bar.sync(); }, { passive: true });
      if (bar) bar.sync();
      overviewReadout(res.months, null); $('moReadout').style.minHeight = '';
      if (svg) M.detach = mc().attachReadout(svg, { months: res.months, onMove: i => {
        if (i != null) learn('figures');
        overviewReadout(res.months, i);
        const x = i == null ? null : res.months[i].x;   // arrow keys: bring the month into view
        if (x != null && (x < sc.scrollLeft + 20 || x > sc.scrollLeft + sc.clientWidth - 20)) sc.scrollLeft = x - sc.clientWidth / 2;
      } });
      box.onclick = box.onkeydown = null;
    } else if (M.sub === 'salary') {
      const e = calc().earnings(M.data, M.now), ys = e.years, res = mc().salary({ earnings: e, width: w, selected: M.year == null && ys.length ? ys[ys.length - 1].year : M.year });
      box.innerHTML = res.svg;
      const pick = year => { learn('year'); M.year = year; render(true); const g = document.querySelector('#moChart .mc-sel'); if (g) g.focus(); };
      const barOf = ev => ev.target.closest && ev.target.closest('.mc-bar');
      box.onclick = ev => { const g = barOf(ev); if (g) pick(+g.getAttribute('data-year')); };
      box.onkeydown = ev => {
        const g = barOf(ev); if (!g) return;
        const i = ys.findIndex(y => y.year === +g.getAttribute('data-year')), to = ev.key === 'ArrowLeft' ? i - 1 : ev.key === 'ArrowRight' ? i + 1 : ev.key === 'Home' ? 0 : ev.key === 'End' ? ys.length - 1 : ev.key === 'Enter' || ev.key === ' ' ? i : null;
        if (to === null) return;
        ev.preventDefault(); if (ys[to]) pick(ys[to].year);
      };
    }
  } catch (e) { box.replaceChildren(h('p', { class: 'muted' }, 'The chart could not be drawn.')); }
}

/* ---------- form: update a month ---------- */
function openMonthForm(o) {
  o = o || {};
  if (!M.data) return;
  if (!M.data.accounts.length) {
    openSheet('Update balances', [h('p', null, 'Add your accounts first. Then you can record what each one holds.'), actions(cancelBtn('Not now'), sp(), btn('Add an account', () => openAccountForm(null, { back: () => openMonthForm(o), keep: true }), 'primary'))], { keep: !!o.keep });
    return;
  }
  const d = o.draft || {};
  const monthF = monthField('Month', { value: o.month || d.month || curMonth() });
  const asOfBox = h('div', { class: 'mo-asof' }), accBox = h('div', { class: 'mo-accts' }), info = h('p', { class: 'sec-note' }), total = h('p', { class: 'mo-total' });
  const noteF = textField('Note (optional)', { max: 200, value: d.note || '' });
  const st = statusLine();
  const F = { month: '', rows: new Map(), asOf: null };
  const priorOf = month => { const l = recorded().filter(r => r.month < month); return l.length ? l[l.length - 1] : null; };
  const holds = () => { const t = {}; F.holds.forEach((x, id) => { t[id] = x.texts(); }); return t; };
  function updateTotal() {
    const bal = {}; let ok = true;
    F.rows.forEach((f, id) => { const r = parseAmount(f.input.value, { negative: true }); if (!r.ok || r.blank) ok = false; else bal[id] = r.cents; });
    if (!ok || !F.rows.size) { total.textContent = 'Enter every balance to see the total.'; total.className = 'mo-total muted'; return; }
    try {
      const months = M.data.months.filter(x => x.id !== F.month).concat([{ id: F.month, balances: bal, asOf: '', note: '' }]);
      const dd = Object.assign({}, M.data, { properties: [], payments: [], months });
      const rows = calc().history(dd, F.month > M.now ? F.month : M.now), row = rows.find(r => r.month === F.month);
      const prev = rows.filter(r => r.recorded && r.month < F.month).pop();
      let t = 'Total ' + usd(row.total);
      if (prev) { const ch = calc().change(dd, prev.month, F.month); if (ch) t += ch.total > 0 ? ', up ' + usd(ch.total) : ch.total < 0 ? ', down ' + usd(-ch.total) : ', no change'; }
      total.textContent = t; total.className = 'mo-total';
    } catch (e) { total.textContent = ''; }
  }
  let totalT = 0;
  const soonTotal = () => { clearTimeout(totalT); totalT = setTimeout(updateTotal, 150); };   // works out the whole history: not on every key
  let draftOn = !!o.draft;
  function load(month, texts, heldTexts) {
    F.month = month;
    const dv = draftOn ? d.vals : null, dd0 = draftOn ? d : null; draftOn = false;
    const existing = M.data.months.find(m => m.id === month), prior = priorOf(month);
    const maxDay = month === M.now ? dayNow() : month + '-' + pad2(lastDayOf(month));
    let day = existing ? (existing.asOf || month + '-' + pad2(lastDayOf(month))) : maxDay;
    if (day > maxDay) day = maxDay;
    if (dd0 && dd0.asOf && dd0.month === month && dd0.asOf.slice(0, 7) === month && dd0.asOf <= maxDay) day = dd0.asOf;
    F.asOf = dayField('Balances as of', { value: day, min: month + '-01', max: maxDay, 
      minMsg: 'Choose a day in ' + monthLong(month) + '.', maxMsg: month === M.now ? 'Balances cannot be taken on a day that has not happened yet.' : 'Choose a day in ' + monthLong(month) + '.' });
    asOfBox.replaceChildren(F.asOf.el);
    info.textContent = (existing ? monthLabel(month) + ' is already recorded. You are editing it.' : prior ? 'Last month\u2019s balances are filled in. Change what has moved.' : 'Enter what each account holds.') + ' Payments made after the date above are counted next month.';
    F.rows = new Map(); F.holds = new Map(); accBox.replaceChildren();
    const accts = openAccountsIn(month);
    GROUPS.forEach(([g, label]) => {
      const list = accts.filter(a => a.group === g); if (!list.length) return;
      const fs = h('fieldset', { class: 'mo-grp' }, h('legend', null, label), g === 'reserved' ? h('p', { class: 'sec-note' }, 'Reserved for a payment that has not been made. Counted in your net worth, not in savings.') : null);
      list.forEach(a => {
        const typed = texts && texts[a.id] != null ? texts[a.id] : dv && dv[a.id] != null ? dv[a.id] : null;
        const start = existing ? existing.balances[a.id] : prior && prior.byAccount ? prior.byAccount[a.id] : undefined;
        const f = amountField(a.name, { cents: typeof start === 'number' ? start : null, negative: g === 'cash', cls: 'mo-line' });
        if (typed != null) f.input.value = typed;
        f.onType = soonTotal; f.input.addEventListener('blur', updateTotal);
        F.rows.set(a.id, f);
        if (g !== 'investments') { fs.append(f.el); return; }
        const src = existing || (prior && M.data.months.find(x => x.id === prior.month)), was = heldTexts || (dd0 && dd0.holds) || {};
        const held = holdingsField(a.name, was[a.id] || ((src && src.holdings[a.id]) || []).map(x => ({ name: x.name, units: units(x.units) })));
        F.holds.set(a.id, held); fs.append(h('div', { class: 'mo-hwrap' }, f.el, held.el));
      });
      accBox.append(fs);
    });
    if (!texts && !dd0) noteF.input.value = existing ? existing.note || '' : '';
    loadedSig = acctSig();
    updateTotal();
  }
  let del = null;
  const texts = () => { const t = {}; F.rows.forEach((f, id) => { t[id] = f.input.value; }); return t; };
  const acctSig = () => openAccountsIn(F.month).map(a => a.id + '|' + a.name + '|' + a.group).join('/');
  let loadedSig = '';
  const monthChanged = () => { const m = monthF.read(); if (m && m !== F.month) { load(m, null); if (del) del.hidden = F.month !== o.month; } };
  monthF.sel.addEventListener('change', monthChanged);
  monthF.yr.addEventListener('input', () => { if (/^\d{4}$/.test(monthF.yr.value.trim())) monthChanged(); });
  load(monthF.read() || curMonth(), null);

  del = h('button', { type: 'button', class: 'btn danger' }, 'Delete ' + (o.month ? monthLabel(o.month) : ''));
  const saveB = saveBtn('Save');
  del.addEventListener('click', async () => {
    const m = o.month;                                    // the month this form was opened for, never the one now in the picker
    if (!m || !M.data.months.some(x => x.id === m)) return;
    closeSheet(); await removeRecord('months', m, 'Month deleted.').catch(() => {});
  });
  const manage = btn('Add or change accounts', () => {
    const snap = { month: F.month, vals: texts(), holds: holds(), note: noteF.input.value, asOf: F.asOf.input.value };
    openAccountsList({ back: () => openMonthForm({ draft: snap, keep: true }), keep: true });
  }, 'small quiet mo-left');
  const form = formEl([
    grid(monthF.el, asOfBox), info, accBox, manage, noteF.el, st.el,
    actions(total, o.month ? del : null, sp(), cancelBtn(), saveB)
  ], async () => {
    const month = monthF.read(); if (!month) return;
    if (month > curMonth()) { setErr(monthF, 'Choose the current month or an earlier one.'); return; }
    if (month !== F.month) load(month, null);
    const day = F.asOf.read(); if (day == null) return;
    const bal = Object.assign({}, (M.data.months.find(m => m.id === month) || { balances: {} }).balances);
    let bad = null;
    F.rows.forEach((f, id) => { const r = f.read(); if (r == null) { if (!bad) bad = f; } else bal[id] = r.cents; });
    const old = M.data.months.find(m => m.id === month), keep = Object.assign({}, old ? old.holdings : {});
    F.holds.forEach((x, id) => { const l = x.read(); if (l == null) { if (!bad) bad = x; } else if (l.length) keep[id] = l; else delete keep[id]; });
    if (bad) { bad.input.focus(); return; }
    await guarded(st, [saveB], async () => {
      await savePath('months', month, { balances: bal, holdings: keep, asOf: day === month + '-' + pad2(lastDayOf(month)) ? '' : day, note: noteF.read() || '' });
      closeSheet(); return true;
    });
  });
  openSheet('Update balances', [form], { keep: !!o.keep, onData: () => {
    if (!sh.open) return;
    if (acctSig() === loadedSig) { updateTotal(); return; }
    const t = texts(), u = holds(), day = F.asOf.input.value; load(F.month, t, u); F.asOf.input.value = day;
  } });
}

/* ---------- accounts ---------- */
const GROUP_OPTS = GROUPS.map(g => [g[0], g[1]]);
function openAccountsList(o) {
  o = o || {};
  const nodes = [];
  const all = M.data.accounts.slice().sort(byOrder);
  GROUPS.forEach(([g, label]) => {
    const list = all.filter(a => a.group === g); if (!list.length) return;
    nodes.push(h('div', { class: 'mo-group' }, h('h3', { class: 'mo-group-h' }, label), h('ul', { class: 'mo-list' }, list.map((a, i) => h('li', null,
      h('span', { class: 'mo-li-name' }, a.name, a.closedFrom ? h('span', { class: 'muted mo-sub-t' }, 'Closed from ' + monthLabel(a.closedFrom)) : null),
      list.length < 2 ? null : h('button', { type: 'button', class: 'btn small quiet', 'aria-label': 'Move ' + a.name + ' up', disabled: i === 0, onclick: () => moveAccount(list, i, -1, o) }, '\u2191'),
      list.length < 2 ? null : h('button', { type: 'button', class: 'btn small quiet', 'aria-label': 'Move ' + a.name + ' down', disabled: i === list.length - 1, onclick: () => moveAccount(list, i, 1, o) }, '\u2193'),
      h('button', { type: 'button', class: 'btn small quiet', 'aria-label': 'Edit ' + a.name, onclick: () => openAccountForm(a.id, { back: () => openAccountsList(o), keep: true }) }, 'Edit'))))));
  });
  if (!all.length) nodes.push(h('p', { class: 'muted' }, 'No accounts yet. Add the places where you keep money, such as a bank account or an investment account.'));
  nodes.push(actions(sp(), h('button', { type: 'button', class: 'btn', onclick: () => closeSheet() }, 'Done'), btn('Add an account', () => openAccountForm(null, { back: () => openAccountsList(o), keep: true }), 'primary')));
  openSheet('Accounts', nodes, { keep: !!o.keep, stay: !!o.stay, onClose: o.back, onData: () => { if (sh.open) openAccountsList(Object.assign({}, o, { keep: true, stay: true })); } });
}
async function moveAccount(list, i, dir, o) {
  const j = i + dir; if (j < 0 || j >= list.length) return;
  const order = list.map((a, k) => k * 10);
  [order[i], order[j]] = [order[j], order[i]];
  try {
    for (let k = 0; k < list.length; k++) if (list[k].order !== order[k]) await savePath('accounts', list[k].id, accountData(list[k], { order: order[k] }));
  } catch (e) {}
}
const accountData = (a, over) => Object.assign({ name: a.name, group: a.group, grows: a.grows, order: a.order, closedFrom: a.closedFrom || '' }, over || {});
function openAccountForm(id, o) {
  o = o || {};
  const a = id ? M.data.accounts.find(x => x.id === id) : null;
  const nameF = textField('Name', { max: 40, value: a ? a.name : '', required: true, reqMsg: 'Give this account a name.' });
  const groupF = selectField('Group', GROUP_OPTS, a ? a.group : 'cash');
  const setHelp = h('p', { class: 'sec-note' }, 'Set aside for property: Reserved for a payment that has not been made. Counted in your net worth, not in savings.');
  const st = statusLine(), saveB = saveBtn('Save');
  const back = () => { if (o.back) o.back(); else closeSheet(); };
  const showHelp = () => { setHelp.hidden = groupF.read() !== 'reserved'; };
  groupF.input.addEventListener('change', showHelp); showHelp();
  const extra = [];
  if (a) {
    const closeMonth = monthField('Close from', { value: curMonth() });
    const confirmBox = h('div');
    if (a.closedFrom) {
      extra.push(h('div', { class: 'mo-close' }, h('p', null, 'Closed from ' + monthLabel(a.closedFrom) + '. Its history is kept.'),
        btn('Reopen account', async () => { try { await savePath('accounts', a.id, accountData(a, { closedFrom: '' })); back(); } catch (e) { st.set('Could not save. Try again.'); } })));
    } else {
      extra.push(h('div', { class: 'mo-close' }, h('p', null, 'Close account. Its history is kept, and you can reopen it at any time.'), closeMonth.el, confirmBox,
        btn('Close account', () => {
          const m = closeMonth.read(); if (!m) return;
          const prior = recorded().filter(r => r.month <= m).pop(), bal = prior && prior.byAccount && prior.byAccount[a.id] ? prior.byAccount[a.id] : 0;
          const later = M.data.months.some(x => x.id >= m && x.balances[a.id]);
          const doClose = async () => {
            try {
              for (const mo of M.data.months.filter(x => x.id >= m && x.balances[a.id])) await savePath('months', mo.id, { balances: Object.assign({}, mo.balances, { [a.id]: 0 }), holdings: mo.holdings, asOf: mo.asOf, note: mo.note });
              await savePath('accounts', a.id, accountData(a, { closedFrom: m })); back();
            } catch (e) { st.set('Could not save. Try again.'); }
          };
          if (!bal && !later) { doClose(); return; }
          confirmBox.replaceChildren(h('p', { class: 'status', role: 'alert' }, a.name + ' still holds ' + usd(bal) + '. Closing it records 0 from ' + monthLabel(m) + '.'),
            actions(btn('Keep open', () => confirmBox.replaceChildren(), 'small'), btn('Record 0 and close', doClose, 'small danger')));
        }, 'danger')));
    }
  }
  const form = formEl([nameF.el, groupF.el, setHelp, ...extra, st.el, actions(sp(), h('button', { type: 'button', class: 'btn', onclick: back }, 'Cancel'), saveB)], async () => {
    const name = nameF.read(); if (name == null) { nameF.input.focus(); return; }
    if (M.data.accounts.some(x => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) { setErr(nameF, 'You already have an account with this name.'); nameF.input.focus(); return; }
    await guarded(st, [saveB], async () => {
      const order = a ? a.order : M.data.accounts.reduce((m, x) => Math.max(m, x.order), -10) + 10;
      await savePath('accounts', id || newId('a'), { name, group: groupF.read(), grows: !!(a && a.grows), order, closedFrom: a ? a.closedFrom || '' : '' });
      back(); return true;
    });
  });
  openSheet(a ? 'Edit account' : 'Add an account', [form], { keep: !!o.keep });
}

/* ---------- property ---------- */
function openPropertyForm(id) {
  const p = id ? M.data.properties.find(x => x.id === id) : null;
  const nameF = textField('Name', { max: 60, value: p ? p.name : '', required: true, reqMsg: 'Give the property a name.' });
  const priceF = amountField('Price', { cents: p ? p.price : null });
  const bookF = dayField('Booked on', { value: p ? p.bookedOn : '' });
  const keysOnF = dayField('Keys received on', { value: p ? p.keysOn : '', optional: true, help: 'Leave empty until you have the keys.' });
  const keysExpF = monthField('Keys expected in', { value: p ? p.keysExpected : '', blank: 'Not set' });
  const loanC = checkField('I have a bank loan', { checked: !!(p && p.loan) });
  const rateF = pctField('Interest rate a year (%)', { value: p && p.loan ? p.loan.ratePct : '', lo: 0, hi: 30 });
  const termF = intField('Loan term in months', { value: p && p.loan ? p.loan.termMonths : '', lo: 1, hi: 600, help: 'For example, 300 for 25 years.' });
  const loanBox = h('div', { class: 'mo-loan' }, grid(rateF.el, termF.el), h('p', { class: 'sec-note' }, 'Used to work out your loan balance between bank statements.'));
  const showLoan = () => { loanBox.hidden = !loanC.input.checked; };
  loanC.input.addEventListener('change', showLoan); showLoan();
  const st = statusLine(), saveB = saveBtn('Save');
  const form = formEl([grid(nameF.el, priceF.el, bookF.el, keysExpF.el), keysOnF.el, loanC.el, loanBox, st.el, actions(sp(), cancelBtn(), saveB)], async () => {
    const name = nameF.read(), price = priceF.read(), booked = bookF.read(), keysOn = keysOnF.read(), keysExp = keysExpF.read();
    let rate = null, term = null;
    if (loanC.read()) { rate = rateF.read(); term = termF.read(); }
    if (name == null || price == null || booked == null || keysOn == null || keysExp == null || (loanC.read() && (rate == null || term == null))) return;
    if (price.cents <= 0) { setErr(priceF, 'Enter the price of the property.'); return; }
    await guarded(st, [saveB], async () => {
      await savePath('properties', id || newId('h'), { name, price: price.cents, bookedOn: booked, keysOn, keysExpected: keysOn ? '' : keysExp, values: p ? p.values : [], loan: loanC.read() ? { ratePct: rate, termMonths: term } : null,
        loanBalances: p ? p.loanBalances : [], interest: p ? p.interest : [], payFrom: p ? p.payFrom : '' });
      closeSheet(); return true;
    });
  });
  openSheet(p ? 'Edit property' : 'Add property', [form]);
}
function openPaymentForm(o) {
  o = o || {};
  const p = o.id ? M.data.payments.find(x => x.id === o.id) : null, prop = p ? p.propertyId : o.propertyId;
  const keep = o.keepFrom || {};
  const labelF = textField('Name', { max: 60, value: p ? p.label : '', required: true, reqMsg: 'Name this payment, for example Stage 2.' });
  const kindF = choiceField('What is it?', [['price', 'Part of the price'], ['cost', 'A cost']], p ? p.kind : keep.kind || 'price', { help: 'Costs are stamp duty, legal fees and the like. They do not count towards the price.' });
  const amtF = amountField('Amount', { cents: p ? p.amount : null });
  const srcF = choiceField('Paid from', [['cash', 'Cash'], ['cpf', 'CPF'], ['loan', 'Bank loan']], p ? p.source : keep.source || 'cash');
  const paidF = choiceField('Status', [['no', 'Expected'], ['yes', 'Paid']], p ? (p.paid ? 'yes' : 'no') : keep.paid || 'no');
  const dateF = dayField('Date paid', { value: p ? p.date : '', max: dayNow(), maxMsg: 'Choose a day that has happened.', optional: true, help: 'A payment marked as paid without a date is not counted yet.' });
  const dueF = monthField('Expected in', { value: p ? p.due : keep.due || '', blank: 'Not set' });
  const sync = () => { dateF.el.hidden = paidF.read() !== 'yes'; dueF.el.hidden = paidF.read() === 'yes'; };
  paidF.input.addEventListener('change', sync); sync();
  const st = statusLine(); if (keep.msg) st.set(keep.msg, true);
  const saveB = saveBtn('Save'), againB = h('button', { type: 'button', class: 'btn quiet mo-again' }, 'Save and add another');
  const collect = () => {
    const label = labelF.read(), amt = amtF.read(), date = paidF.read() === 'yes' ? dateF.read() : '', due = paidF.read() === 'yes' ? '' : dueF.read();
    if (label == null || amt == null || date == null || due == null) return null;
    if (amt.cents <= 0) { setErr(amtF, 'Enter an amount above 0.'); return null; }
    return { propertyId: prop, date, due, label, amount: amt.cents, source: srcF.read(), accountId: p && srcF.read() !== 'loan' ? p.accountId : '', kind: kindF.read(), paid: paidF.read() === 'yes' };
  };
  const del = h('button', { type: 'button', class: 'btn danger' }, 'Delete');
  del.addEventListener('click', async () => { closeSheet(); await removeRecord('payments', p.id, 'Payment deleted.').catch(() => {}); });
  const doSave = async again => {
    const rec = collect(); if (!rec) return;
    await guarded(st, [saveB, againB], async () => {
      await savePath('payments', p ? p.id : newId('y'), rec);
      if (again) openPaymentForm({ propertyId: prop, keep: true, keepFrom: { kind: rec.kind, source: rec.source, paid: rec.paid ? 'yes' : 'no', due: rec.due, msg: 'Saved. Add the next payment.' } });
      else closeSheet();
      return true;
    });
  };
  againB.addEventListener('click', () => doSave(true));
  const form = formEl([kindF.el, grid(labelF.el, amtF.el), srcF.el, paidF.el, dateF.el, dueF.el, st.el, actions(p ? del : againB, sp(), cancelBtn(), saveB)], () => doSave(false));
  openSheet(p ? 'Edit payment' : 'Add payment', [form], { keep: !!o.keep });
}
/* A list of months with an amount each: market estimates, loan balances, loan interest. */
const SERIES = {
  values: { key: 'value', title: 'Market estimates', label: 'Estimated value', note: 'Add what the property is worth, month by month. After you get the keys, Altitude counts the latest estimate.' },
  loanBalances: { key: 'balance', title: 'Loan balances', label: 'Balance', note: 'Type the balance from your bank statement. Altitude uses the latest one.' },
  interest: { key: 'amount', title: 'Loan interest', label: 'Interest paid', total: true, past: true, note: 'Type the interest from your bank statement. You can enter it month by month, or a whole year in one row.' }
};
const addMonths = (m, n) => { const i = +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1 + n; return Math.floor(i / 12) + '-' + pad2(i % 12 + 1); };
function openSeriesForm(propId, field) {
  const p = M.data.properties.find(x => x.id === propId); if (!p) return;
  const S = SERIES[field], key = S.key, rows = [], list = h('div', { class: 'mo-rows' }), st = statusLine(), saveB = saveBtn('Save'), total = S.total ? h('p', { class: 'mo-total' }) : null;
  const sum = () => {
    if (!total) return;
    const l = rows.map(r => parseAmount(r.a.input.value)), ok = l.every(r => r.ok);
    total.textContent = !rows.length ? 'No interest entered' : ok ? 'Total ' + usd(l.reduce((s, r) => s + r.cents, 0)) : 'Enter every amount to see the total.'; total.className = 'mo-total' + (ok && rows.length ? '' : ' muted');
  };
  /* a new row takes the month after the last one, or the latest free month */
  const nextMonth = () => {
    const used = rows.map(r => /^\d{4}$/.test(r.m.yr.value) && r.m.sel.value ? r.m.yr.value + '-' + pad2(r.m.sel.value) : ''), last = used[used.length - 1];
    let m = last ? addMonths(last, 1) : curMonth();
    if (m > curMonth() || used.includes(m)) { m = curMonth(); while (used.includes(m)) m = addMonths(m, -1); }
    return m;
  };
  const addRow = e => {
    const m = monthField('Month', { value: e ? e.month : nextMonth() }), a = amountField(S.label, { cents: e ? e[key] : null });
    const row = { m, a, el: h('div', { class: 'mo-row' }, m.el, a.el, h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove this row', onclick: () => { rows.splice(rows.indexOf(row), 1); row.el.remove(); sum(); } }, icon('x', 18))) };
    a.onType = sum; rows.push(row); list.append(row.el); sum(); return row;
  };
  p[field].forEach(addRow); if (!rows.length) addRow(null);
  const form = formEl([h('p', { class: 'sec-note' }, S.note), h('div', { class: 'mo-rowhead', 'aria-hidden': 'true' }, h('span', null, 'Month'), h('span', null, 'Year'), h('span', null, S.label)),
    list, btn('Add a row', () => addRow(null).a.input.focus(), 'small quiet mo-left'), st.el, actions(total, sp(), cancelBtn(), saveB)], async () => {
    const out = []; let bad = false;
    rows.forEach(r => {
      const m = r.m.read(), a = r.a.read(); if (m == null || a == null || a.blank) { bad = true; return; }
      if (S.past && m > curMonth()) { setErr(r.m, 'Choose the current month or an earlier one.'); bad = true; return; }
      out.push({ month: m, [key]: a.cents });
    });
    if (bad) return;
    if (new Set(out.map(x => x.month)).size !== out.length) { st.set('Each month can only appear once.'); return; }
    out.sort((x, y) => x.month < y.month ? -1 : 1);
    await guarded(st, [saveB], async () => {
      const rec = Object.assign({}, p); delete rec.id; rec[field] = out;
      await savePath('properties', p.id, rec); closeSheet(); return true;
    });
  });
  openSheet(S.title, [form]);
}

/* ---------- pay and bonuses ---------- */
function openSalaryForm(id) {
  const s = id ? M.data.salary.find(x => x.id === id) : null;
  const fromF = monthField('From', { value: s ? s.from : '' }), titleF = textField('Role', { max: 60, value: s ? s.title : '', placeholder: 'For example, Manager' });
  const amtF = amountField('Monthly base pay', { cents: s ? s.monthly : null }), noteF = textField('Note (optional)', { max: 200, value: s ? s.note : '' });
  const st = statusLine(), saveB = saveBtn('Save'), del = h('button', { type: 'button', class: 'btn danger' }, 'Delete');
  del.addEventListener('click', async () => { closeSheet(); await removeRecord('salary', s.id, 'Pay record deleted.').catch(() => {}); });
  const form = formEl([grid(fromF.el, amtF.el), titleF.el, noteF.el, st.el, actions(s ? del : null, sp(), cancelBtn(), saveB)], async () => {
    const from = fromF.read(), amt = amtF.read();
    if (from == null || amt == null) return;
    const other = M.data.salary.find(x => x.from === from && x.id !== id);
    if (other) { setErr(fromF, 'You already have pay from ' + monthLabel(from) + (other.title ? ' (' + other.title + ')' : '') + '. Edit that one, or choose another month.'); fromF.sel.focus(); return; }
    await guarded(st, [saveB], async () => { await savePath('salary', id || newId('s'), { from, title: titleF.read() || '', monthly: amt.cents, note: noteF.read() || '' }); closeSheet(); return true; });
  });
  openSheet(s ? 'Edit pay' : M.data.salary.length ? 'Add raise' : 'Add pay', [form]);
}
/* Every raise in one list, to correct the months together. */
function openRaiseMonths() {
  const st = statusLine(), saveB = saveBtn('Save'), info = h('p', { class: 'sec-note', role: 'status' });
  const rows = M.data.salary.slice().sort((a, b) => a.from < b.from ? 1 : -1).map(s => {
    const m = monthField((s.title || 'Pay') + ' from ' + monthLabel(s.from), { value: s.from });
    return { s, m, el: h('div', { class: 'mo-mrow' }, h('span', { class: 'mo-li-name' }, s.title || 'Pay', h('span', { class: 'muted mo-sub-t' }, usd(s.monthly) + ' a month')), m.el) };
  });
  const jan = rows.filter(r => r.m.sel.value === '1');
  const move = jan.length ? btn('Move all January raises to March', () => {
    jan.forEach(r => { if (r.m.sel.value === '1') { r.m.sel.value = '3'; setErr(r.m, ''); } });
    info.textContent = plural(jan.length, 'raise', 'raises') + ' moved to March. Save to keep the change.'; saveB.focus(); move.hidden = true;
  }, 'small mo-left') : null;
  const form = formEl([h('p', { class: 'sec-note' }, 'Set the month each raise started. Pay for the year is worked out from these months.'), move, info,
    h('div', { class: 'mo-mrows' }, rows.map(r => r.el)), st.el, actions(sp(), cancelBtn(), saveB)], async () => {
    const at = rows.map(r => r.m.read()); if (at.some(m => m == null)) return;
    const twice = rows.find((r, i) => at.indexOf(at[i]) !== i);
    if (twice) { setErr(twice.m, 'Another raise already has this month.'); twice.m.sel.focus(); return; }
    await guarded(st, [saveB], async () => {
      for (let i = 0; i < rows.length; i++) { const s = rows[i].s; if (at[i] !== s.from) await savePath('salary', s.id, { from: at[i], title: s.title, monthly: s.monthly, note: s.note }); }
      closeSheet(); return true;
    });
  });
  openSheet('Change raise months', [form]);
}
/* Promotions in the pay records against the career moments on the Journey. todo: 'add', 'move' (its month has changed) or ''. */
function promotionPlan() {
  const ev = H.career.list(), used = new Set();
  return calc().promotions(M.data).map(p => {
    const own = ev.find(e => e.id === p.id);
    if (own) return Object.assign({ was: own.date, todo: own.date === p.date ? '' : 'move' }, p);
    const same = ev.find(e => !used.has(e.id) && e.id.indexOf('promo-') !== 0 && e.type === p.type && e.date.slice(0, 4) === p.date.slice(0, 4));
    if (same) used.add(same.id);
    return Object.assign({ was: same ? same.date : '', todo: same ? '' : 'add' }, p);
  });
}
function openPromotions() {
  const st = statusLine(), plan = promotionPlan(), adding = plan.some(p => p.todo === 'add'), saveB = saveBtn(adding ? 'Add to Journey' : 'Update');
  const rows = plan.map(p => ({ p, c: p.todo ? checkField(p.title + ', ' + monthLabel(p.date), { checked: true, help: p.todo === 'move' ? 'Moves from ' + monthLabel(p.was) + '.' : null }) : null }));
  const form = formEl([h('p', { class: 'sec-note' }, 'Adds each one to the Career chart as a moment. Only the role and the month are copied, never your pay. Journey is not encrypted.'),
    h('div', { class: 'mo-view mo-picks' }, rows.map(r => r.c ? r.c.el : h('p', { class: 'sec-note' }, r.p.title + ': already on your Journey, ' + monthLabel(r.p.was) + '.'))), st.el, actions(sp(), cancelBtn(), saveB)], async () => {
    const pick = rows.filter(r => r.c && r.c.read()).map(r => r.p);
    if (!pick.length) { st.set('Choose at least one.'); return; }
    await guarded(st, [saveB], async () => {
      for (const p of pick) await (p.todo === 'move' ? H.career.move(p) : H.career.add(p));
      render(true);
      openSheet('Journey updated', [h('p', null, plural(pick.length, 'moment is', 'moments are') + ' now on your Career chart. Open one there to add its story or change how high it sits.'),
        actions(sp(), h('button', { type: 'button', class: 'btn', onclick: () => closeSheet() }, 'Done'), btn('Open Journey', () => { closeSheet(); H.career.open(); }, 'primary'))], { keep: true });
      return true;
    });
  });
  openSheet('Promotions on your Journey', [form]);
}
function openBonusForm(id) {
  const b = id ? M.data.bonuses.find(x => x.id === id) : null;
  const monthF = monthField('Paid in', { value: b ? b.paidOn : '' }), amtF = amountField('Amount', { cents: b ? b.amount : null });
  const kindF = choiceField('Paid as', [['cash', 'Cash'], ['shares', 'Shares']], b ? b.kind : 'cash'), noteF = textField('Note (optional)', { max: 200, value: b ? b.note : '' });
  const st = statusLine(), saveB = saveBtn('Save'), del = h('button', { type: 'button', class: 'btn danger' }, 'Delete');
  del.addEventListener('click', async () => { closeSheet(); await removeRecord('bonuses', b.id, 'Bonus deleted.').catch(() => {}); });
  const form = formEl([grid(monthF.el, amtF.el), kindF.el, noteF.el, st.el, actions(b ? del : null, sp(), cancelBtn(), saveB)], async () => {
    const paidOn = monthF.read(), amt = amtF.read();
    if (paidOn == null || amt == null) return;
    await guarded(st, [saveB], async () => { await savePath('bonuses', id || newId('b'), { paidOn, amount: amt.cents, kind: kindF.read(), note: noteF.read() || '' }); closeSheet(); return true; });
  });
  openSheet(b ? 'Edit bonus' : 'Add bonus', [form]);
}
/* ---------- load figures from a file: {altitudeMoney: 1, data: {...}} as in docs/money-contract.md ---------- */
const FILE_COLLS = ['accounts', 'months', 'properties', 'payments', 'salary', 'bonuses'];
const BAD_FILE = 'That file does not hold Altitude figures, so nothing was changed.';
const bare = r => { const d = Object.assign({}, r); delete d.id; return d; };
const sameRec = (a, b) => { const s = v => v && typeof v === 'object' ? (Array.isArray(v) ? '[' + v.map(s) + ']' : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + s(v[k])) + '}') : JSON.stringify(v); return s(a) === s(b); };
/* Checks the whole file before anything is saved: one bad record refuses the file. */
function readFigures(text) {
  let j; try { j = JSON.parse(text); } catch (e) { return { msg: BAD_FILE }; }
  if (!j || typeof j !== 'object' || j.altitudeMoney !== 1 || !j.data || typeof j.data !== 'object' || Array.isArray(j.data)) return { msg: BAD_FILE };
  if (FILE_COLLS.some(c => j.data[c] !== undefined && !Array.isArray(j.data[c]))) return { msg: BAD_FILE };
  const c = calc().clean(j.data);
  if (c.skipped.length) return { msg: plural(c.skipped.length, 'record in this file is', 'records in this file are') + ' not valid, so nothing was changed.' };
  const recs = [];
  FILE_COLLS.forEach(k => c.data[k].forEach(r => recs.push({ path: k + '/' + r.id, data: bare(r) })));
  return recs.length ? { data: c.data, recs } : { msg: BAD_FILE };
}
function openImport() {
  const st = statusLine(), box = h('div', { class: 'mo-view' }), input = h('input', { type: 'file', id: nid('f'), accept: '.json,application/json', hidden: true });
  const choose = btn('Choose a file', () => input.click(), 'primary'), done = cancelBtn('Cancel');
  let reading = 0;
  input.addEventListener('change', async () => {
    const f = input.files && input.files[0], run = ++reading; input.value = ''; box.replaceChildren(); st.set('');
    if (!f) return;
    let r; try { r = f.size > 2 * 1024 * 1024 ? { msg: BAD_FILE } : readFigures(await f.text()); } catch (e) { r = { msg: BAD_FILE }; }
    if (run !== reading || !sh.open) return;
    if (r.msg) { st.set(r.msg); return; }
    show(r);
  });
  function show(r) {
    const d = r.data, months = d.months.map(m => m.id).sort(), rows = calc().history(d, M.now).filter(x => x.recorded), last = rows[rows.length - 1];
    const have = new Map(); FILE_COLLS.forEach(c => { listColl(c).forEach(x => have.set(c + '/' + x.id, bare(x))); M.data[c].forEach(x => have.set(c + '/' + x.id, bare(x))); });   // the checked record, so a field added later is not a difference
    const todo = r.recs.filter(x => !have.has(x.path) || !sameRec(have.get(x.path), x.data)), replaced = todo.filter(x => have.has(x.path)).length;
    const facts = [['Accounts', d.accounts.length], ['Months', months.length ? months.length + ' (' + monthLabel(months[0]) + ' to ' + monthLabel(months[months.length - 1]) + ')' : 0], ['Properties', d.properties.length], ['Payments and costs', d.payments.length],
      ['Pay records', d.salary.length], ['Bonuses', d.bonuses.length]].filter(x => x[1]);
    if (last) facts.push(['Net worth in ' + monthLabel(last.month), usd(last.total)]);
    const load = btn('Load these figures', () => guarded(st, [load, choose], async () => {
      for (let i = 0; i < todo.length; i++) { st.set('Saving ' + (i + 1) + ' of ' + todo.length + '\u2026', true); const [tc, ti] = todo[i].path.split('/'); await savePath(tc, ti, todo[i].data); }
      closeSheet(); return true;
    }), 'primary');
    box.replaceChildren(h('dl', { class: 'mo-facts' }, facts.map(x => factRow(x[0], String(x[1])))),
      h('p', { class: 'sec-note' }, !todo.length ? 'Everything in this file is already here.' : replaced ? plural(replaced, 'record', 'records') + ' you already have will be replaced by the file. The rest of your figures stay.' : 'Nothing you already have will be replaced.'),
      todo.length ? actions(sp(), load) : null);
    choose.className = 'btn';
  }
  openSheet('Load figures from a file', [h('p', { class: 'sec-note' }, 'Choose a figures file made for Altitude. You can check what is in it first. Nothing is saved until you confirm.'),
    h('p', { class: 'sec-note' }, 'The file itself is not encrypted. Delete it once your figures are loaded.'), input, box, st.el, actions(sp(), done, choose)]);
}

/* ---------- lock, passphrase, erase ---------- */
function openSecurity() {
  openSheet('Lock and security', [
    h('p', null, 'Locking asks for your passphrase again on this device. Your figures stay saved.'),
    actions(btn('Lock Wealth on this device', async () => { closeSheet(); try { await M.money.lock(); } catch (e) {} refreshData(); render(true); }, 'primary')),
    h('div', { class: 'st-sec' }, h('h3', null, 'Passphrase'), actions(btn('Change passphrase', () => openChangePass({ keep: true })))),
    h('div', { class: 'st-sec' }, h('h3', null, 'Forgotten or no longer needed'), actions(btn('Erase all Wealth data', () => openErase({ keep: true }), 'danger'))),
    actions(sp(), cancelBtn('Close'))
  ]);
}
function openChangePass(o) {
  const a = passField('Current passphrase', 'current-password'), b = passField('New passphrase', 'new-password'), c = passField('Type the new passphrase again', 'new-password');
  const st = statusLine(), saveB = h('button', { type: 'submit', class: 'btn primary' }, 'Change passphrase');
  const nk = h('input', { type: 'checkbox', id: nid('nk') });
  const newKey = h('div', { class: 'mo-check' }, nk, h('label', { for: nk.id }, h('strong', null, 'Also replace the encryption key'), h('span', { class: 'sec-note' },
    ' Do this if someone may know your old passphrase. Your figures are encrypted again with a new key, so the old passphrase opens nothing you save from now on. Copies kept in your repository’s history stay as they were.')));
  const form = formEl([a.el, b.el, c.el, h('p', { class: 'sec-note' }, RULE), newKey, h('p', { class: 'sec-note mo-warn' }, WARN), st.el, actions(sp(), cancelBtn(), saveB)], async () => {
    if (st.busy) return;
    let x = a.take(), y = b.take(), z = c.take();
    if (!x) { st.set('Enter your current passphrase.'); return; }
    if (y.normalize('NFKC').trim().length < (window.AltitudeMoney.MIN_PASS || 10)) { x = y = z = ''; st.set(RULE); return; }
    if (y !== z) { x = y = z = ''; st.set('The two passphrases do not match.'); return; }
    st.busy = true; saveB.disabled = true; saveB.textContent = 'Changing\u2026'; st.set('');
    await frame();
    try { await M.money.changePassphrase(x, y, { newKey: nk.checked }); st.busy = false; x = y = z = ''; openSheet(nk.checked ? 'Passphrase and key changed' : 'Passphrase changed', [h('p', null, 'Use the new passphrase when you unlock Wealth on your other devices.' + (nk.checked ? ' They will ask for it again.' : '')), actions(sp(), btn('Done', () => closeSheet(), 'primary'))], { keep: true }); return; }
    catch (e) { st.set(e && e.code === 'wrong' ? WRONG : e && e.code === 'weak' ? RULE : e && e.code === 'sync_first' ? CANNOT_SYNC : 'Could not change the passphrase. Try again.'); }
    x = y = z = ''; st.busy = false; saveB.disabled = false; saveB.textContent = 'Change passphrase';
  });
  openSheet('Change passphrase', [form], { keep: !!(o && o.keep) });
}
function openErase(o) {
  const step1 = () => openSheet('Erase all Wealth data', [
    h('p', null, 'Erase all Wealth data. This removes your figures from every device and cannot be undone.'),
    h('p', { class: 'sec-note' }, 'This removes your accounts and monthly balances, your property, payments and loan details, your pay records and bonuses, and the passphrase that protects them.'),
    h('p', { class: 'sec-note' }, 'Encrypted copies may remain in backup files you saved and in the history of your GitHub repository. They cannot be read without your passphrase.'),
    h('p', { class: 'sec-note' }, 'Your career and life moments and photos are not touched.'),
    actions(sp(), cancelBtn(), btn('Continue', step2, 'danger'))
  ], { keep: true });
  const step2 = () => openSheet('Erase everything?', [
    h('p', null, 'Everything listed will be erased now, here and on every device that syncs. This cannot be undone.'),
    h('p', { class: 'status', id: 'moEraseMsg', role: 'alert' }),
    actions(sp(), cancelBtn('Keep my data'), btn('Erase all Wealth data', async () => {
      try { await M.money.erase(); } catch (e) { const m = $('moEraseMsg'); if (m) m.textContent = 'Could not erase. Try again.'; return; }
      closeSheet(); refreshData(); M.msg = ''; render(true);
    }, 'danger'))
  ], { keep: true });
  step1();
}

/* ---------- share without amounts ---------- */
/* Only AltitudeCalc.shape output (index numbers), years and percentages go to AltitudeMoneyCharts.shared. */
/* The parts of a whole on the scale of the whole: where the whole starts is 100. */
function onScale(whole, part) {
  const base = whole.find(v => typeof v === 'number' && v !== 0);
  return base === undefined ? part.map(v => v == null ? null : 0) : calc().shape([base].concat(part)).slice(1);
}
function sharedPicture(kind, width) {
  if (kind === 'salary') {
    let ys = calc().earnings(M.data, M.now).years;
    if (ys.length > 1 && ys[0].partial) ys = ys.slice(1);   // growth is measured from the first full year
    if (!ys.length) return null;
    const tot = ys.map(y => y.total);
    return mc().shared({ kind: 'salary', width, shape: {
      years: ys.map(y => y.year), total: calc().shape(tot), base: onScale(tot, ys.map(y => y.base)),
      change: ys.map(y => y.partial || y.changePct == null ? null : y.changePct), partial: ys.map(y => !!y.partial) } });
  }
  const rows = M.hist, rec = rows.filter(r => r.recorded);
  if (!rec.length) return null;
  const first = rows.findIndex(r => r.recorded), list = rows.slice(first);
  const tot = list.map(r => r.recorded ? r.total : null), n = list.length;
  const shape = { months: list.map(r => r.month), net: calc().shape(tot), savings: onScale(tot, list.map(r => r.recorded ? r.liquid : null)),
    property: onScale(tot, list.map(r => r.recorded ? r.total - r.liquid : null)) };
  return mc().shared({ kind: 'overview', width, shape });
}
/* The picture is drawn at the colours of the page, so the styles are copied into the drawing before it becomes an image. */
function svgToImageXml(svgText) {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true'); host.inert = true;
  host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none';
  host.innerHTML = svgText; document.body.append(host);
  try {
    const svg = host.querySelector('svg'), clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const src = svg.querySelectorAll('*'), dst = clone.querySelectorAll('*');
    const props = ['fill', 'fill-opacity', 'stroke', 'stroke-opacity', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-size', 'font-weight', 'letter-spacing', 'paint-order', 'text-anchor', 'color'];   // not visibility: the place it is drawn in is hidden
    src.forEach((s, i) => {
      const cs = getComputedStyle(s); let st = '';
      props.forEach(p => { const v = cs.getPropertyValue(p); if (v) st += p + ':' + v + ';'; });
      dst[i].setAttribute('style', st + 'font-family:system-ui,-apple-system,"Segoe UI",sans-serif;');
    });
    return { xml: new XMLSerializer().serializeToString(clone), W: +svg.getAttribute('width') || svg.getBoundingClientRect().width, Hh: +svg.getAttribute('height') || svg.getBoundingClientRect().height };
  } finally { host.remove(); }
}
async function pictureBlob(kind, svgText, heading) {
  const { xml, W, Hh } = svgToImageXml(svgText);
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('img')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml); });
  const root = getComputedStyle(document.documentElement), cv = n => root.getPropertyValue(n).trim() || '#14202B';
  const pad = 28, headH = 64, ff = 'system-ui,-apple-system,"Segoe UI",sans-serif';
  const cw = W + pad * 2, ch = Hh + headH + pad * 2, sc = 2;
  const c = document.createElement('canvas'); c.width = Math.floor(cw * sc); c.height = Math.floor(ch * sc);
  const g = c.getContext('2d'); g.scale(sc, sc);
  g.fillStyle = getComputedStyle(document.body).backgroundColor; g.fillRect(0, 0, cw, ch);
  g.fillStyle = cv('--ink'); g.font = '700 28px ' + ff; g.fillText(heading, pad, pad + 30);
  g.beginPath(); if (g.roundRect) g.roundRect(pad, pad + headH, W, Hh, 16); else g.rect(pad, pad + headH, W, Hh);
  g.fillStyle = cv('--surface'); g.fill(); g.strokeStyle = cv('--line'); g.stroke();
  g.drawImage(img, pad, pad + headH, W, Hh);
  return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('png')), 'image/png'));
}
function openShare() {
  if (!M.data) return;
  const kinds = [['trend', 'Net worth trend', !!lastRec()], ['salary', 'Pay growth', calc().earnings(M.data, M.now).years.length > 0]].filter(k => k[2]);
  if (!kinds.length) { openSheet('Share without amounts', [h('p', null, 'Add your first month to share a picture of your trend.'), actions(sp(), cancelBtn('Close'))]); return; }
  let kind = kinds[0][0]; const st = statusLine(), prev = h('div', { class: 'mo-share-prev' });
  const show = () => {
    prev.replaceChildren();
    try { const r = sharedPicture(kind, Math.min(560, Math.max(280, ($('moSheet').firstElementChild.clientWidth || 360) - 40))); if (r && r.svg) prev.innerHTML = r.svg; } catch (e) { prev.append(h('p', { class: 'muted' }, 'The picture could not be drawn.')); }
  };
  const radios = h('fieldset', { class: 'field' }, h('legend', null, 'What to share'), h('div', { class: 'row2' }, kinds.map(k => {
    const id = nid('k'), inp = h('input', { type: 'radio', class: 'sr', name: 'mokind', id, value: k[0] }); inp.checked = k[0] === kind;
    inp.addEventListener('change', () => { kind = k[0]; show(); });
    return h('div', null, inp, h('label', { class: 'tt', for: id }, k[1]));
  })));
  const save = h('button', { type: 'button', class: 'btn primary' }, 'Save picture');
  save.addEventListener('click', async () => {
    if (st.busy) return; st.busy = true; save.disabled = true; st.set('Preparing the picture\u2026', true);
    try {
      const r = sharedPicture(kind, 720), blob = await pictureBlob(kind, r.svg, kind === 'salary' ? 'Pay growth' : 'Net worth trend');
      const res = await H.saveFile('altitude-' + (kind === 'salary' ? 'pay' : 'trend') + '-' + H.ymd() + '.png', blob);
      st.set(res === 'cancelled' ? 'Not saved.' : res === 'again' ? 'Ready. Tap Save picture again.' : 'Picture ready.', res !== 'cancelled');
    } catch (e) { st.set('Could not make the picture.'); }
    st.busy = false; save.disabled = false;
  });
  openSheet('Share without amounts', [
    h('p', { class: 'sec-note' }, 'The picture shows the trend and percentages only. Dollar amounts are never included.'),
    h('p', { class: 'sec-note' }, 'Someone who knows one of your figures could work out the others.'),
    radios, prev, st.el, actions(sp(), cancelBtn('Close'), save)
  ]);
  show();
}

/* ---------- header buttons, Settings, start ---------- */
function hideMoney() {
  setHidden(true); H.leave();
  const t = document.querySelector('#tabs .tab[aria-selected="true"]'); if (t) t.focus();
}
let shareTouched = false;
function head(active) {
  const bar = $('topActions'); if (!bar) return;
  const share = $('btnShare'); let b = $('btnMoHide');
  if (!active) {
    if (b) b.remove();
    if (shareTouched) { share.hidden = false; shareTouched = false; }
    return;
  }
  if (!b) { b = h('button', { type: 'button', class: 'tbtn', id: 'btnMoHide', 'aria-label': 'Hide Wealth', title: 'Hide Wealth on this device', onclick: hideMoney }, icon('eyeoff', 20), h('span', null, 'Hide')); bar.insertBefore(b, share); }
  share.hidden = !(M.phase === 'ready' && M.money.status().state === 'open'); shareTouched = true;
}
function settings(el) {
  if (!el) return;
  el.replaceChildren();
  const bk = $('stBackMoney'); if (bk) { bk.textContent = available() ? 'Your Wealth figures are included, encrypted. To read them after a restore you need your passphrase.' : ''; bk.hidden = !available(); }
  if (!isHidden() || !H.state.db || H.state.snapshot) { el.hidden = true; return; }
  el.hidden = false;
  el.append(h('h3', null, 'Wealth'), h('p', { class: 'sec-note' }, 'Wealth is hidden on this device.'),
    h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => { setHidden(false); el.hidden = true; el.replaceChildren(); H.refreshTabs(); } }, 'Show Wealth')));
}
/* ---------- locks itself ----------
   After 15 minutes away (the app in the background, closed, or not touched) Wealth locks: the working keys are cleared
   from this device and the passphrase is needed again. The time of the last use is kept on this device only. */
const IDLE_MS = 15 * 60 * 1000, ACT_KEY = 'altitude-money-active';
let bootIdle = false, lastTouch = 0;
function touchActive(force) {
  const t = Date.now(); if (!force && t - lastTouch < 20000) return;
  lastTouch = t; try { localStorage.setItem(ACT_KEY, String(t)); } catch (e) {}
}
function idleTooLong() { let t = 0; try { t = +localStorage.getItem(ACT_KEY) || 0; } catch (e) {} return t > 0 && Date.now() - t > IDLE_MS; }
async function autoLock(known) {
  if (M.phase !== 'ready' || !M.money || M.money.status().state !== 'open' || !(known || idleTooLong())) return;
  try { await M.money.lock(); } catch (e) {}
  M.msg = ''; refreshData(); if (sh.open) closeSheet(true);
  render(H.state.money);
}
function init(host) {
  H = host;
  bootIdle = idleTooLong();       // read before this visit's first tap counts as use
  ['pointerdown', 'keydown'].forEach(t => document.addEventListener(t, () => touchActive(), { capture: true, passive: true }));
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') { touchActive(true); return; }
    await autoLock(); touchActive(true);
    if (M.data && M.now !== curMonth() && !sh.open) { refreshData(); render(H.state.money); }   // a new month began while away
  });
  setInterval(() => { if (document.visibilityState !== 'visible') return; autoLock(); if (M.data && M.now !== curMonth() && !sh.open) { refreshData(); render(H.state.money); } }, 60000);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && sh.open) { ev.preventDefault(); closeSheet(); } });
  let rt; window.addEventListener('resize', () => {
    clearTimeout(rt); rt = setTimeout(() => { const b = $('moChart'); if (H.state.money && b && Math.abs(b.clientWidth - M.drawn) > 2) drawCharts(); }, 150);
  });
  try { const mq = window.matchMedia('(prefers-color-scheme: dark)'); const f = () => { if (H.state.money && $('moChart')) drawCharts(); }; if (mq.addEventListener) mq.addEventListener('change', f); window.addEventListener('altitude-theme', f); } catch (e) {}
}

window.AltitudeMoneyUI = { init, available, head, render, openShare, settings };
})();
