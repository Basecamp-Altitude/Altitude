/* Altitude money calculations. Implements docs/money-contract.md.
 *
 * Pure functions: no DOM, no storage, no clock (the current month is always passed in), and the input is
 * never changed. Amounts are whole cents. Rounding is half away from zero, done in one place (roundCents).
 * A forecast keeps fractions of a cent inside and rounds only what it returns, so errors do not add up.
 *
 * Classic script: in a browser it defines window.AltitudeCalc; under Node it is module.exports.
 * No dependencies.
 *
 * Choices where the contract is open:
 *  - history() runs from the first recorded month to the last recorded month, but not past `now`.
 *  - A repayment in month t is worked out on the balance at the end of t-1; loan payments dated in t are
 *    added afterwards. The first loan payment's month has no repayment (the term starts the month after).
 *  - change(): other = total + costs (everything except the property costs); costs is a positive number.
 *  - forecast shortfalls[].amount is the size of the shortfall, a positive number.
 *  - A recorded month with an asOf day sees only payments (and keys) dated on or before that day.
 *  - shape(): see the comment above shape().
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.AltitudeCalc = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /* ---------- constants ---------- */
  var MAX_AMOUNT = 1e13;
  var MAX_ITEMS = 200000;        // records read per collection
  var MAX_SKIPPED = 1000;        // entries kept in `skipped`
  var NAME_CAP = 120, NOTE_CAP = 2000;
  var ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
  var MONTH_RE = /^(\d{4})-(\d{2})$/;
  var DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var GROUPS = ['cash', 'investments', 'cpf', 'reserved'];
  var SOURCES = ['cash', 'cpf', 'loan'];
  var KINDS = ['price', 'cost'];
  var COLLS = ['accounts', 'months', 'properties', 'payments', 'salary', 'bonuses', 'plan'];
  var CASES = ['low', 'mid', 'high'];
  var DEFAULT_RATES = { low: 0, mid: 4, high: 8 };
  var DEFAULT_YEARS = 10;
  var BAD = { bad: true };       // marks an invalid optional field

  /* ---------- small helpers ---------- */
  var hasOwn = Object.prototype.hasOwnProperty;

  // The one rounding rule: to whole cents, halves away from zero. `+ 0` turns -0 into 0.
  function roundCents(x) { return (x < 0 ? -Math.round(-x) : Math.round(x)) + 0; }
  function round1(x) { return roundCents(x * 10) / 10; }

  function isRec(v) { return typeof v === 'object' && v !== null && !Array.isArray(v); }
  function field(o, k) { return isRec(o) && hasOwn.call(o, k) ? o[k] : undefined; }
  // Assign without ever touching the prototype, even for keys such as __proto__.
  function setOwn(o, k, v) { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); return o; }

  function daysIn(y, m) { return m === 2 ? ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28) : (m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31); }
  function isMonth(s) {
    if (typeof s !== 'string') return false;
    var m = MONTH_RE.exec(s);
    return !!m && +m[1] >= 1900 && +m[1] <= 2200 && +m[2] >= 1 && +m[2] <= 12;
  }
  function isDay(s) {
    if (typeof s !== 'string') return false;
    var m = DAY_RE.exec(s);
    return !!m && +m[1] >= 1900 && +m[1] <= 2200 && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= daysIn(+m[1], +m[2]);
  }
  function mIdx(s) { return +s.slice(0, 4) * 12 + (+s.slice(5, 7) - 1); }
  function idxM(i) { var y = Math.floor(i / 12), m = i - y * 12 + 1; return ('000' + y).slice(-4) + '-' + (m < 10 ? '0' : '') + m; }

  function str(v, cap) { return typeof v === 'string' ? v.slice(0, cap) : ''; }
  function idOf(v) { return typeof v === 'string' && ID_RE.test(v) ? v : null; }
  function amountOk(v) { return typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= MAX_AMOUNT; }
  function norm0(v) { return v === 0 ? 0 : v; }

  // Optional fields: '' or missing is empty; anything else must be valid or the record is bad.
  function optMonth(v) { return v === undefined || v === '' ? '' : isMonth(v) ? v : BAD; }
  function optDay(v) { return v === undefined || v === '' ? '' : isDay(v) ? v : BAD; }
  function optId(v) { return v === undefined || v === '' ? '' : idOf(v) || BAD; }

  /* ---------- clean ---------- */
  function fail(why) { return { why: why }; }
  function anyBad(list) { for (var i = 0; i < list.length; i++) if (list[i] === BAD) return true; return false; }

  function cleanAccount(o) {
    var id = idOf(field(o, 'id')); if (!id) return fail('bad id');
    var group = field(o, 'group'); if (GROUPS.indexOf(group) < 0) return fail('bad group');
    var order = field(o, 'order');
    order = typeof order === 'number' && isFinite(order) && Math.abs(order) <= 1e9 ? norm0(order) : 0;
    var closedFrom = optMonth(field(o, 'closedFrom')); if (closedFrom === BAD) return fail('bad closedFrom');
    return { rec: { id: id, name: str(field(o, 'name'), NAME_CAP), group: group, grows: field(o, 'grows') === true, order: order, closedFrom: closedFrom } };
  }

  function cleanMonth(o) {
    var id = field(o, 'id'); if (!isMonth(id)) return fail('bad id');
    var balances = {}, src = field(o, 'balances');
    if (isRec(src)) {
      var keys = Object.keys(src);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i], v = src[k];
        if (idOf(k) && amountOk(v)) setOwn(balances, k, norm0(v));
      }
    }
    var asOf = field(o, 'asOf');
    asOf = isDay(asOf) && asOf.slice(0, 7) === id ? asOf : ''; // outside its own month: dropped
    return { rec: { id: id, balances: balances, asOf: asOf, note: str(field(o, 'note'), NOTE_CAP) } };
  }

  // [{month, <k2>: cents}] with bad entries dropped, one per month (last wins), oldest first.
  function cleanSeries(arr, k2) {
    var byMonth = new Map();
    if (Array.isArray(arr)) {
      var n = Math.min(arr.length, MAX_ITEMS);
      for (var i = 0; i < n; i++) {
        var e = arr[i], m = field(e, 'month'), v = field(e, k2);
        if (isMonth(m) && amountOk(v)) byMonth.set(m, norm0(v));
      }
    }
    var out = [];
    byMonth.forEach(function (v, m) { var e = { month: m }; e[k2] = v; out.push(e); });
    out.sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : 0; });
    return out;
  }

  function cleanProperty(o) {
    var id = idOf(field(o, 'id')); if (!id) return fail('bad id');
    var price = field(o, 'price'); if (!amountOk(price)) return fail('bad price');
    var bookedOn = field(o, 'bookedOn'); if (!isDay(bookedOn)) return fail('bad bookedOn');
    var keysOn = optDay(field(o, 'keysOn')), keysExpected = optMonth(field(o, 'keysExpected')), payFrom = optId(field(o, 'payFrom'));
    if (anyBad([keysOn, keysExpected, payFrom])) return fail('bad keys or payFrom');
    var loan = null, l = field(o, 'loan');
    if (l !== undefined && l !== null) {
      var rate = field(l, 'ratePct'), term = field(l, 'termMonths');
      if (!(typeof rate === 'number' && isFinite(rate) && rate >= 0 && rate <= 100) || !(Number.isInteger(term) && term >= 1 && term <= 1200)) return fail('bad loan');
      loan = { ratePct: norm0(rate), termMonths: term };
    }
    return { rec: { id: id, name: str(field(o, 'name'), NAME_CAP), price: norm0(price), bookedOn: bookedOn, keysOn: keysOn, keysExpected: keysExpected,
      values: cleanSeries(field(o, 'values'), 'value'), loan: loan, loanBalances: cleanSeries(field(o, 'loanBalances'), 'balance'), payFrom: payFrom } };
  }

  function cleanPayment(o) {
    var id = idOf(field(o, 'id')), propertyId = idOf(field(o, 'propertyId'));
    if (!id) return fail('bad id'); if (!propertyId) return fail('bad propertyId');
    var amount = field(o, 'amount'), source = field(o, 'source'), kind = field(o, 'kind');
    if (!amountOk(amount)) return fail('bad amount');
    if (SOURCES.indexOf(source) < 0) return fail('bad source');
    if (KINDS.indexOf(kind) < 0) return fail('bad kind');
    var date = optDay(field(o, 'date')), due = optMonth(field(o, 'due')), accountId = optId(field(o, 'accountId'));
    if (anyBad([date, due, accountId])) return fail('bad date, due or accountId');
    return { rec: { id: id, propertyId: propertyId, date: date, due: due, label: str(field(o, 'label'), NAME_CAP), amount: norm0(amount), source: source,
      accountId: accountId, kind: kind, paid: field(o, 'paid') === true } };
  }

  function cleanSalary(o) {
    var id = idOf(field(o, 'id')); if (!id) return fail('bad id');
    var from = field(o, 'from'), monthly = field(o, 'monthly');
    if (!isMonth(from)) return fail('bad from'); if (!amountOk(monthly)) return fail('bad monthly');
    return { rec: { id: id, from: from, title: str(field(o, 'title'), NAME_CAP), monthly: norm0(monthly), note: str(field(o, 'note'), NOTE_CAP) } };
  }

  function cleanBonus(o) {
    var id = idOf(field(o, 'id')); if (!id) return fail('bad id');
    var paidOn = field(o, 'paidOn'), amount = field(o, 'amount'), kind = field(o, 'kind');
    if (!isMonth(paidOn)) return fail('bad paidOn'); if (!amountOk(amount)) return fail('bad amount');
    if (kind !== 'cash' && kind !== 'shares') return fail('bad kind');
    return { rec: { id: id, paidOn: paidOn, amount: norm0(amount), kind: kind, note: str(field(o, 'note'), NOTE_CAP) } };
  }

  function cleanPlan(o) {
    var id = idOf(field(o, 'id')); if (!id) return fail('bad id');
    var accountId = idOf(field(o, 'accountId')), dir = field(o, 'dir'), every = field(o, 'every'), amount = field(o, 'amount'), start = field(o, 'start');
    if (!accountId) return fail('bad accountId'); if (dir !== 'in' && dir !== 'out') return fail('bad dir');
    if (every !== 'month' && every !== 'year') return fail('bad every');
    if (!amountOk(amount)) return fail('bad amount'); if (!isMonth(start)) return fail('bad start');
    var end = optMonth(field(o, 'end')); if (end === BAD) return fail('bad end');
    return { rec: { id: id, label: str(field(o, 'label'), NAME_CAP), accountId: accountId, dir: dir, amount: norm0(amount), every: every, start: start, end: end } };
  }

  function cleanSettings(o) {
    var rates = {}, src = field(o, 'rates');
    CASES.forEach(function (c) {
      var v = field(src, c);
      rates[c] = typeof v === 'number' && isFinite(v) && v > -100 && v <= 1000 ? norm0(v) : DEFAULT_RATES[c];
    });
    var years = field(o, 'years');
    return { rates: rates, years: Number.isInteger(years) && years >= 1 && years <= 30 ? years : DEFAULT_YEARS };
  }

  var CLEANERS = { accounts: cleanAccount, months: cleanMonth, properties: cleanProperty, payments: cleanPayment, salary: cleanSalary, bonuses: cleanBonus, plan: cleanPlan };

  function emptyData() {
    return { accounts: [], months: [], properties: [], payments: [], salary: [], bonuses: [], plan: [], settings: cleanSettings(null) };
  }

  // Checked copies only. Never throws. Running it on its own output gives the same data.
  function clean(raw) {
    var out = { data: emptyData(), skipped: [] };
    function skip(coll, id, why) { if (out.skipped.length < MAX_SKIPPED) out.skipped.push({ coll: coll, id: id, why: why }); }
    try {
      if (!isRec(raw)) return out;
      COLLS.forEach(function (coll) {
        var arr = field(raw, coll);
        if (!Array.isArray(arr)) return;
        var map = new Map(), n = Math.min(arr.length, MAX_ITEMS);
        for (var i = 0; i < n; i++) {
          var item = arr[i], shownId = '';
          try {
            var rawId = field(item, 'id');
            shownId = typeof rawId === 'string' ? rawId.slice(0, 80) : '';
            var r = CLEANERS[coll](item);
            if (r.why) { skip(coll, shownId, r.why); continue; }
            if (map.has(r.rec.id)) skip(coll, r.rec.id, 'duplicate id, the later one is kept');
            map.set(r.rec.id, r.rec);
          } catch (e) { skip(coll, shownId, 'unreadable'); }
        }
        if (arr.length > n) skip(coll, '', 'too many records, the rest ignored');
        out.data[coll] = Array.from(map.values());
      });
      out.data.settings = cleanSettings(field(raw, 'settings'));
    } catch (e) { /* return what was cleaned so far */ }
    return out;
  }

  /* ---------- property and loan engine ---------- */
  // One step of the loan, month t. Repayment is worked out on the balance at the end of t-1, so loan payments
  // dated in t come after it. The term starts the month after the first loan payment (or typed balance).
  function loanStep(st, t, draws, typed) {
    var res = { interest: 0, repayment: 0, principal: 0 };
    if (st.loan && st.s !== null && t > st.s && st.B > 0) {
      var n = Math.max(1, st.s + st.loan.termMonths - t + 1), r = st.loan.ratePct / 1200, B = st.B, interest = B * r, principal;
      if (n === 1) principal = B;
      else principal = (r === 0 ? B / n : B * r / (1 - Math.pow(1 + r, -n))) - interest;
      if (principal > B) principal = B;
      if (principal < 0) principal = 0;
      st.B = B - principal;
      res.interest = interest; res.principal = principal; res.repayment = interest + principal;
    }
    if (st.s === null && draws > 0) st.s = t;      // the first loan payment may lie in the forecast
    st.B += draws;
    if (typed !== null && typed !== undefined) st.B = Math.max(0, typed);
    return res;
  }

  function payIdx(p) { return p.date ? mIdx(p.date) : null; }

  // Month-by-month state of one property up to endIdx. at(i) gives the state at the end of month i, except in a
  // month listed in `cutoffs` (month index -> day), where it gives the state on that day: later payments and
  // keys are left out (the next month picks them up). `sim` is the loan state after endIdx (on the cutoff day
  // if endIdx has one).
  function propTimeline(prop, pays, endIdx, cutoffs) {
    var ZERO = { paidPrice: 0, paidCash: 0, paidCpf: 0, paidLoan: 0, costs: 0, loanBal: 0, interest: 0, repayment: 0, principal: 0, worth: 0, value: 0, valued: false };
    var byMonth = new Map(), typed = new Map(), base = Infinity, firstDraw = null, firstTyped = null, i, p;
    function see(idx) { if (idx <= endIdx && idx < base) base = idx; }
    for (i = 0; i < pays.length; i++) {
      p = pays[i];
      var pi = p.paid ? payIdx(p) : null;
      if (pi === null || pi > endIdx) continue;
      see(pi);
      if (!byMonth.has(pi)) byMonth.set(pi, []);
      byMonth.get(pi).push(p);
      if (p.source === 'loan' && (firstDraw === null || pi < firstDraw)) firstDraw = pi;
    }
    prop.loanBalances.forEach(function (e) { var k = mIdx(e.month); if (k <= endIdx) { typed.set(k, e.balance); see(k); if (firstTyped === null || k < firstTyped) firstTyped = k; } });
    prop.values.forEach(function (e) { see(mIdx(e.month)); });
    var keysIdx = prop.keysOn ? mIdx(prop.keysOn) : null;
    if (keysIdx !== null) see(keysIdx);

    var sim = { loan: prop.loan, s: firstDraw === null ? firstTyped : firstTyped === null ? firstDraw : Math.min(firstDraw, firstTyped), B: 0 };
    var rows = [], cum = { paidPrice: 0, paidCash: 0, paidCpf: 0, paidLoan: 0, costs: 0 }, vp = 0, finalSim = null;

    function add(c, p) {
      if (p.kind === 'price') {
        c.paidPrice += p.amount;
        if (p.source === 'cash') c.paidCash += p.amount; else if (p.source === 'cpf') c.paidCpf += p.amount; else c.paidLoan += p.amount;
      } else c.costs += p.amount;
    }
    function mkRow(c, st, step, keysReached, estimate) {
      var loanBal = roundCents(st.B), value = keysReached && estimate !== null ? estimate : c.paidPrice;
      return { paidPrice: c.paidPrice, paidCash: c.paidCash, paidCpf: c.paidCpf, paidLoan: c.paidLoan, costs: c.costs, loanBal: loanBal,
        interest: step.interest, repayment: step.repayment, principal: step.principal, worth: value - loanBal, value: value, valued: keysReached && estimate !== null };
    }

    if (base !== Infinity) {
      for (i = base; i <= endIdx; i++) {
        var list = byMonth.get(i) || [], cut = cutoffs ? cutoffs.get(i) : undefined, j, draws = 0, typedNow = typed.has(i) ? typed.get(i) : null;
        while (vp < prop.values.length && mIdx(prop.values[vp].month) <= i) vp++;
        var estimate = vp > 0 ? prop.values[vp - 1].value : null, partial = null;
        if (cut) {
          var simP = Object.assign({}, sim), cumP = Object.assign({}, cum), drawsP = 0;
          for (j = 0; j < list.length; j++) if (list[j].date <= cut) { add(cumP, list[j]); if (list[j].source === 'loan') drawsP += list[j].amount; }
          var stepP = loanStep(simP, i, drawsP, typedNow);
          var keysP = keysIdx !== null && (i > keysIdx || (i === keysIdx && prop.keysOn <= cut));
          partial = mkRow(cumP, simP, stepP, keysP, estimate);
          if (i === endIdx) finalSim = simP;
        }
        for (j = 0; j < list.length; j++) { add(cum, list[j]); if (list[j].source === 'loan') draws += list[j].amount; }
        var step = loanStep(sim, i, draws, typedNow);
        rows.push(partial || mkRow(cum, sim, step, keysIdx !== null && i >= keysIdx, estimate));
      }
    }
    return {
      base: base, sim: finalSim || sim,
      at: function (idx) {
        if (rows.length === 0 || idx < base) return ZERO;
        return rows[Math.min(idx, base + rows.length - 1) - base];
      }
    };
  }

  function groupByProperty(payments) {
    var m = new Map();
    payments.forEach(function (p) { if (!m.has(p.propertyId)) m.set(p.propertyId, []); m.get(p.propertyId).push(p); });
    return m;
  }

  /* ---------- history ---------- */
  function accountInfo(d) {
    var byId = new Map();
    d.accounts.forEach(function (a) { byId.set(a.id, { acct: a, closedIdx: a.closedFrom ? mIdx(a.closedFrom) : null }); });
    return byId;
  }

  function buildHistory(d, now) {
    var accts = accountInfo(d), recorded = new Map(), first = null, last = null, cutoffs = new Map();
    var cap = isMonth(now) ? mIdx(now) : Infinity;
    d.months.forEach(function (m) {
      var k = mIdx(m.id);
      if (k > cap) return;
      recorded.set(k, m);
      if (m.asOf) cutoffs.set(k, m.asOf);
      if (first === null || k < first) first = k;
      if (last === null || k > last) last = k;
    });
    var rows = [];
    if (first === null) return { rows: rows, first: null, last: null };
    var payBy = groupByProperty(d.payments);
    var lines = d.properties.map(function (pr) { return propTimeline(pr, payBy.get(pr.id) || [], last, cutoffs); });
    for (var i = first; i <= last; i++) {
      var m = recorded.get(i), month = idxM(i);
      if (!m) {
        rows.push({ month: month, recorded: false, liquid: null, reserved: null, property: null, total: null, groups: { cash: null, investments: null, cpf: null }, byAccount: null, note: '', issues: [] });
        continue;
      }
      var groups = { cash: 0, investments: 0, cpf: 0 }, reserved = 0, by = {}, issues = [];
      d.accounts.forEach(function (a) {
        var info = accts.get(a.id), v = 0;
        if (!(info.closedIdx !== null && i >= info.closedIdx) && hasOwn.call(m.balances, a.id)) v = m.balances[a.id];
        setOwn(by, a.id, v);
        if (a.group === 'reserved') reserved += v; else groups[a.group] += v;
      });
      Object.keys(m.balances).forEach(function (k) { if (!accts.has(k)) issues.push({ type: 'missingAccount', accountId: k }); });
      var property = 0;
      for (var j = 0; j < lines.length; j++) property += lines[j].at(i).worth;
      var liquid = groups.cash + groups.investments + groups.cpf;
      rows.push({ month: month, recorded: true, liquid: liquid, reserved: reserved, property: property, total: liquid + reserved + property, groups: groups, byAccount: by, note: m.note, issues: issues });
    }
    return { rows: rows, first: first, last: last, cutoffs: cutoffs };
  }

  function history(data, now) { return buildHistory(clean(data).data, now).rows; }

  /* ---------- change ---------- */
  // Between two recorded months. other = total + costs: everything that is not property costs (saving, income,
  // growth, market moves). costs is positive. Returns null if either month is not recorded.
  // Costs are counted the way history counts them: a cost dated after a month's asOf day belongs to the next month.
  function change(data, monthA, monthB) {
    var d = clean(data).data;
    if (!isMonth(monthA) || !isMonth(monthB)) return null;
    var H = buildHistory(d, null), ra = null, rb = null;
    H.rows.forEach(function (r) { if (r.month === monthA) ra = r; if (r.month === monthB) rb = r; });
    if (!ra || !rb || !ra.recorded || !rb.recorded) return null;
    var a = mIdx(monthA), b = mIdx(monthB), lo = Math.min(a, b), hi = Math.max(a, b), costs = 0;
    function seen(p, at) { // is the payment inside the balances of recorded month `at`?
      var k = payIdx(p), cut = H.cutoffs.get(at);
      return k < at || (k === at && (!cut || p.date <= cut));
    }
    d.payments.forEach(function (p) {
      if (!p.paid || p.kind !== 'cost' || !p.date) return;
      if (seen(p, hi) && !seen(p, lo)) costs += p.amount;
    });
    if (b < a) costs = -costs;
    var total = rb.total - ra.total;
    return {
      total: total,
      parts: [{ key: 'liquid', amount: rb.liquid - ra.liquid }, { key: 'reserved', amount: rb.reserved - ra.reserved }, { key: 'property', amount: rb.property - ra.property }],
      costs: costs, other: total + costs
    };
  }

  /* ---------- earnings ---------- */
  function earnings(data, now) {
    var d = clean(data).data, out = { years: [], steps: [] };
    // Salary records by month; for the same month the later record wins.
    var byFrom = new Map();
    d.salary.forEach(function (s) { byFrom.set(s.from, s); });
    var recs = Array.from(byFrom.values()).sort(function (a, b) { return a.from < b.from ? -1 : a.from > b.from ? 1 : 0; });
    recs.forEach(function (s, i) {
      var prev = i > 0 ? recs[i - 1] : null;
      out.steps.push({ from: s.from, to: i + 1 < recs.length ? idxM(mIdx(recs[i + 1].from) - 1) : null, monthly: s.monthly, title: s.title,
        changePct: prev && prev.monthly > 0 ? round1((s.monthly - prev.monthly) / prev.monthly * 100) : null });
    });
    if (!isMonth(now)) return out;
    var nowIdx = mIdx(now), nowYear = Math.floor(nowIdx / 12), years = new Map();
    function year(y) { if (!years.has(y)) years.set(y, { year: y, base: 0, bonusCash: 0, bonusShares: 0, total: 0, partial: false, changePct: null, baseChangePct: null, bonusChangePct: null }); return years.get(y); }
    var firstIdx = recs.length ? mIdx(recs[0].from) : null, k = 0;
    if (firstIdx !== null) {
      for (var i = firstIdx; i <= nowIdx; i++) {
        while (k + 1 < recs.length && mIdx(recs[k + 1].from) <= i) k++;
        year(Math.floor(i / 12)).base += recs[k].monthly;
      }
    }
    d.bonuses.forEach(function (b) {
      var bi = mIdx(b.paidOn);
      if (bi > nowIdx) return;
      var y = year(Math.floor(bi / 12));
      if (b.kind === 'cash') y.bonusCash += b.amount; else y.bonusShares += b.amount;
    });
    var list = Array.from(years.values()).sort(function (a, b) { return a.year - b.year; });
    list.forEach(function (y) {
      y.total = y.base + y.bonusCash + y.bonusShares;
      y.partial = (y.year === nowYear && nowIdx % 12 !== 11) || (firstIdx !== null && y.year === Math.floor(firstIdx / 12) && firstIdx % 12 !== 0);
    });
    list.forEach(function (y, i) {
      var prev = i > 0 && list[i - 1].year === y.year - 1 ? list[i - 1] : null;
      if (!prev || prev.partial || y.partial) return;
      function pct(a, b) { return a > 0 ? round1((b - a) / a * 100) : null; }
      y.changePct = pct(prev.total, y.total); y.baseChangePct = pct(prev.base, y.base); y.bonusChangePct = pct(prev.bonusCash + prev.bonusShares, y.bonusCash + y.bonusShares);
    });
    out.years = list;
    return out;
  }

  /* ---------- property ---------- */
  function property(data, id, now) {
    var d = clean(data).data, prop = null;
    d.properties.forEach(function (p) { if (p.id === id) prop = p; });
    if (!prop) return null;
    var pays = d.payments.filter(function (p) { return p.propertyId === prop.id; });
    var endIdx;
    if (isMonth(now)) endIdx = mIdx(now);
    else { // no valid month given: everything recorded so far
      endIdx = 0;
      pays.forEach(function (p) { var k = p.paid ? payIdx(p) : null; if (k !== null && k > endIdx) endIdx = k; });
      prop.values.concat(prop.loanBalances).forEach(function (e) { endIdx = Math.max(endIdx, mIdx(e.month)); });
      if (prop.keysOn) endIdx = Math.max(endIdx, mIdx(prop.keysOn));
    }
    var s = propTimeline(prop, pays, endIdx, null).at(endIdx), paid = s.paidCash + s.paidCpf + s.paidLoan, issues = [];
    pays.forEach(function (p) { if (p.paid && !p.date) issues.push({ type: 'paidWithoutDate', paymentId: p.id }); });
    function key(p) { return p.date || (p.due ? p.due + '-01' : null); }
    var schedule = pays.map(function (p, i) { return { p: p, k: key(p), i: i }; }).sort(function (a, b) {
      if (a.k === null || b.k === null) return a.k === b.k ? a.i - b.i : a.k === null ? 1 : -1;
      return a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i;
    }).map(function (e) { return e.p; });
    return {
      price: prop.price, paidCash: s.paidCash, paidCpf: s.paidCpf, paidLoan: s.paidLoan,
      toPay: Math.max(0, prop.price - paid), pctPaid: prop.price > 0 ? round1(paid / prop.price * 100) : 0,
      costs: s.costs, loanBalance: s.loanBal, worth: s.worth, schedule: schedule, issues: issues
    };
  }

  /* ---------- forecast ---------- */
  // Payments marked paid but dated after the last recorded month's asOf day are not in its balances. They are
  // taken out of their account in the first forecast month (a payment with no account is reported in issues).
  // Paid payments dated in a later month fall in that month.
  function forecast(data, now) {
    var d = clean(data).data;
    var out = { start: null, months: [], low: [], mid: [], high: [], shortfalls: [], issues: [] };
    var seen = new Set();
    function issue(type, key, id) { var tag = type + '|' + id; if (seen.has(tag)) return; seen.add(tag); var e = { type: type }; e[key] = id; out.issues.push(e); }

    var H = buildHistory(d, now), lastRow = null;
    for (var r = H.rows.length - 1; r >= 0; r--) if (H.rows[r].recorded) { lastRow = H.rows[r]; break; }
    if (!lastRow) { out.issues.push({ type: 'noData' }); return out; }
    var startIdx = mIdx(lastRow.month), N = d.settings.years * 12, startCut = H.cutoffs.get(startIdx) || '';
    out.start = lastRow.month;
    for (var k = 1; k <= N; k++) out.months.push(idxM(startIdx + k));

    var accts = accountInfo(d), payBy = groupByProperty(d.payments);
    function closedAt(id, t) { var a = accts.get(id); return !a || (a.closedIdx !== null && t >= a.closedIdx); }

    // Property states at the start (as of the last recorded day), and the payments that fall inside the forecast.
    var cuts = startCut ? new Map([[startIdx, startCut]]) : null;
    var props = d.properties.map(function (pr) {
      var tl = propTimeline(pr, payBy.get(pr.id) || [], startIdx, cuts);
      var s0 = tl.at(startIdx);
      // Once there is a market estimate after the keys it is held as it is, so the forecast starts where history ends.
      return { prop: pr, paidPrice: s0.valued ? s0.value : s0.paidPrice, valued: s0.valued, sim: tl.sim };
    });
    var propState = new Map(props.map(function (ps) { return [ps.prop.id, ps]; }));
    var events = new Map(); // month index -> [{p}]
    d.payments.forEach(function (p) {
      if (!propState.has(p.propertyId)) { issue('missingProperty', 'paymentId', p.id); return; }
      var t;
      if (p.paid) {
        var pi = payIdx(p);
        if (pi === null) { issue('paidWithoutDate', 'paymentId', p.id); return; }
        if (pi < startIdx || (pi === startIdx && (!startCut || p.date <= startCut))) return; // already in the recorded balances
        t = pi === startIdx ? startIdx + 1 : pi;
      } else {
        if (!p.due) { issue('noDueMonth', 'paymentId', p.id); return; }
        t = mIdx(p.due);
        if (isMonth(now) && t < mIdx(now)) issue('overdue', 'paymentId', p.id);
        if (t <= startIdx) t = startIdx + 1;
      }
      if (p.source !== 'loan' && !accts.has(p.accountId)) { issue('noAccount', 'paymentId', p.id); return; }
      if (t > startIdx + N) return;
      if (!events.has(t)) events.set(t, []);
      events.get(t).push(p);
    });
    d.plan.forEach(function (it) { if (!accts.has(it.accountId)) issue('missingAccount', 'planId', it.id); });

    CASES.forEach(function (c) {
      var g = Math.pow(1 + d.settings.rates[c] / 100, 1 / 12), bal = new Map(), flagged = new Set();
      d.accounts.forEach(function (a) { bal.set(a.id, lastRow.byAccount[a.id] || 0); });
      var sims = props.map(function (ps) { return { ps: ps, sim: Object.assign({}, ps.sim), paid: ps.paidPrice }; });
      var simOf = new Map(sims.map(function (s) { return [s.ps.prop.id, s]; }));
      for (var i = 1; i <= N; i++) {
        var t = startIdx + i;
        d.accounts.forEach(function (a) {
          if (closedAt(a.id, t)) bal.set(a.id, 0); else if (a.grows) bal.set(a.id, bal.get(a.id) * g);
        });
        d.plan.forEach(function (it) {
          var si = mIdx(it.start);
          if (!accts.has(it.accountId) || t < si || (it.end && t > mIdx(it.end))) return;
          if (it.every === 'year' && (t - si) % 12 !== 0) return;
          if (closedAt(it.accountId, t)) { issue('planOnClosedAccount', 'planId', it.id); return; }
          bal.set(it.accountId, bal.get(it.accountId) + (it.dir === 'in' ? it.amount : -it.amount));
        });
        var draws = new Map();
        (events.get(t) || []).forEach(function (p) {
          var s = simOf.get(p.propertyId);
          if (p.source !== 'loan') {
            if (closedAt(p.accountId, t)) { issue('paymentOnClosedAccount', 'paymentId', p.id); return; }
            bal.set(p.accountId, bal.get(p.accountId) - p.amount);
          } else draws.set(p.propertyId, (draws.get(p.propertyId) || 0) + p.amount);
          if (p.kind === 'price' && !s.ps.valued) s.paid += p.amount;
        });
        var repayment = 0, interest = 0, property = 0;
        sims.forEach(function (s) {
          var step = loanStep(s.sim, t, draws.get(s.ps.prop.id) || 0, null);
          if (step.repayment > 0) {
            var from = s.ps.prop.payFrom;
            if (from && !closedAt(from, t)) bal.set(from, bal.get(from) - step.repayment);
            else issue('noRepaymentAccount', 'propertyId', s.ps.prop.id);
          }
          repayment += step.repayment; interest += step.interest;
          property += roundCents(s.paid - s.sim.B);
        });
        var liquid = 0, reserved = 0, by = {};
        d.accounts.forEach(function (a) {
          var v = roundCents(bal.get(a.id));
          setOwn(by, a.id, v);
          if (a.group === 'reserved') reserved += v; else liquid += v;
          if (v < 0 && !flagged.has(a.id)) { flagged.add(a.id); out.shortfalls.push({ case: c, accountId: a.id, month: idxM(t), amount: -v }); }
        });
        out[c].push({ liquid: liquid, reserved: reserved, property: property, total: liquid + reserved + property, byAccount: by,
          repayment: roundCents(repayment), interest: roundCents(interest) });
      }
    });
    return out;
  }

  /* ---------- shape ---------- */
  // The series as index numbers, so the picture can be shared without any amount. The first non-zero value is
  // 100. For a negative first value the index is 100 + change / |first| * 100, so a rise still shows as a rise.
  // Values before it that are zero come out as 0 (positive base) or 200 (negative base). Nulls and anything
  // that is not a finite number stay null. A series with no non-zero value gives all nulls.
  function shape(series) {
    if (!Array.isArray(series)) return [];
    var base = null, i, v;
    for (i = 0; i < series.length && base === null; i++) { v = series[i]; if (typeof v === 'number' && isFinite(v) && v !== 0) base = v; }
    return series.map(function (v) {
      if (typeof v !== 'number' || !isFinite(v) || base === null) return null;
      return round1(100 + (v - base) / Math.abs(base) * 100);
    });
  }

  return { clean: clean, history: history, change: change, earnings: earnings, property: property, forecast: forecast, shape: shape };
});
