/* Altitude money calculations. Implements docs/money-contract.md.
 *
 * Pure functions: no DOM, no storage, no clock (the current month is always passed in), and the input is
 * never changed. Amounts are whole cents. Rounding is half away from zero, done in one place (roundCents).
 * The loan keeps fractions of a cent inside and rounds only what it returns, so errors do not add up.
 *
 * Classic script: in a browser it defines window.AltitudeCalc; under Node it is module.exports.
 * No dependencies.
 *
 * Choices where the contract is open:
 *  - history() runs from the first recorded month to the last recorded month, but not past `now`.
 *  - A repayment in month t is worked out on the balance at the end of t-1; loan payments dated in t are
 *    added afterwards. The first loan payment's month has no repayment (the term starts the month after).
 *  - change(): other = total + costs (everything except the property costs); costs is a positive number.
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
  var COLLS = ['accounts', 'months', 'properties', 'payments', 'salary', 'bonuses'];   // older data may also hold `plan` and `settings`: left alone, not read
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

  /* Holdings: {accountId: [{name, units}]}. A bad line is dropped, as with balances. */
  function cleanHoldings(src) {
    var out = {};
    if (isRec(src)) Object.keys(src).forEach(function (k) {
      if (!idOf(k) || !Array.isArray(src[k])) return;
      var l = [];
      src[k].slice(0, 100).forEach(function (x) {
        var u = isRec(x) ? field(x, 'units') : null;
        if (typeof u === 'number' && isFinite(u) && u > 0 && u <= 1e12) l.push({ name: str(field(x, 'name'), 40), units: u });
      });
      if (l.length) setOwn(out, k, l);
    });
    return out;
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
    return { rec: { id: id, balances: balances, holdings: cleanHoldings(field(o, 'holdings')), asOf: asOf, note: str(field(o, 'note'), NOTE_CAP) } };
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
      values: cleanSeries(field(o, 'values'), 'value'), loan: loan, loanBalances: cleanSeries(field(o, 'loanBalances'), 'balance'), interest: cleanSeries(field(o, 'interest'), 'amount'), payFrom: payFrom } };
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

  var CLEANERS = { accounts: cleanAccount, months: cleanMonth, properties: cleanProperty, payments: cleanPayment, salary: cleanSalary, bonuses: cleanBonus };

  function emptyData() {
    return { accounts: [], months: [], properties: [], payments: [], salary: [], bonuses: [] };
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
    if (st.s === null && draws > 0) st.s = t;
    st.B += draws;
    if (typed !== null && typed !== undefined) st.B = Math.max(0, typed);
    return res;
  }

  function payIdx(p) { return p.date ? mIdx(p.date) : null; }

  // Month-by-month state of one property up to endIdx. at(i) gives the state at the end of month i, except in a
  // month listed in `cutoffs` (month index -> day), where it gives the state on that day: later payments and
  // keys are left out (the next month picks them up).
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
    var rows = [], cum = { paidPrice: 0, paidCash: 0, paidCpf: 0, paidLoan: 0, costs: 0 }, vp = 0;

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
        }
        for (j = 0; j < list.length; j++) { add(cum, list[j]); if (list[j].source === 'loan') draws += list[j].amount; }
        var step = loanStep(sim, i, draws, typedNow);
        rows.push(partial || mkRow(cum, sim, step, keysIdx !== null && i >= keysIdx, estimate));
      }
    }
    return {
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
    if (first === null) return { rows: rows, cutoffs: cutoffs };
    var payBy = groupByProperty(d.payments);
    var lines = d.properties.map(function (pr) { return propTimeline(pr, payBy.get(pr.id) || [], last, cutoffs); });
    /* what the owner paid towards a home, and what it was for: counted in the first recorded month that includes it */
    var prices = new Map(), dues = [];
    d.properties.forEach(function (pr) { prices.set(pr.id, pr.price); });
    d.payments.forEach(function (p) { if (p.paid && p.date && p.kind === 'price' && p.source !== 'loan' && prices.has(p.propertyId)) dues.push(p); });
    function paidSince(i, cut) {
      var now = dues.filter(function (p) { var k = payIdx(p); return k < i || (k === i && (!cut || p.date <= cut)); });
      if (!now.length) return null;
      dues = dues.filter(function (p) { return now.indexOf(p) < 0; });
      var sum = 0, price = 0, ids = new Set(), big = now[0];
      now.forEach(function (p) { sum += p.amount; if (p.amount > big.amount) big = p; if (!ids.has(p.propertyId)) { ids.add(p.propertyId); price += prices.get(p.propertyId); } });
      return { count: now.length, label: big.label, pct: price > 0 ? round1(sum / price * 100) : null };
    }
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
      var property = 0, homePaid = 0, homeValued = false;
      for (var j = 0; j < lines.length; j++) { var at = lines[j].at(i); property += at.worth; homePaid += at.paidCash + at.paidCpf; homeValued = homeValued || at.valued; }
      var liquid = groups.cash + groups.investments + groups.cpf;
      rows.push({ month: month, recorded: true, liquid: liquid, reserved: reserved, property: property, total: liquid + reserved + property, homePaid: homePaid, homeValued: homeValued, homeFor: paidSince(i, cutoffs.get(i)), groups: groups, byAccount: by, note: m.note, issues: issues });
    }
    return { rows: rows, cutoffs: cutoffs };
  }

  function history(data, now) { return buildHistory(clean(data).data, now).rows; }

  /* ---------- promotions ---------- */
  // Every change of role in the pay records, for the Journey. Leaving a contract or an internship is a start, not a promotion.
  function promotions(data) {
    var out = [], role = '';
    clean(data).data.salary.slice().sort(function (a, b) { return a.from < b.from ? -1 : a.from > b.from ? 1 : 0; }).forEach(function (s) {
      if (!s.title || s.title === role) return;
      if (role) {
        var start = /^(contract(or)?|intern(ship)?|temp(orary)?|trainee)\b/i.test(role);
        out.push({ id: ('promo-' + s.id).slice(0, 80), date: s.from, type: start ? 'role' : 'promotion', title: (start ? 'Started as ' : 'Promoted to ') + s.title });
      }
      role = s.title;
    });
    return out;
  }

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
    d.properties.forEach(function (p) { p.interest.forEach(function (e) { var k = mIdx(e.month); if (k > lo && k <= hi) costs += e.amount; }); });   // typed loan interest is a cost too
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
      prop.values.concat(prop.loanBalances, prop.interest).forEach(function (e) { endIdx = Math.max(endIdx, mIdx(e.month)); });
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
      toPay: Math.max(0, prop.price - paid), pctPaid: prop.price > 0 ? (paid >= prop.price ? 100 : Math.min(99.99, Math.round(paid / prop.price * 10000) / 100)) : 0,
      costs: s.costs, interest: prop.interest.reduce(function (a, e) { return mIdx(e.month) <= endIdx ? a + e.amount : a; }, 0), loanBalance: s.loanBal, worth: s.worth, schedule: schedule, issues: issues
    };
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

  /* ---------- a property kept in parts ----------
     One encrypted record holds about 14 KB. A property typed month by month for many years outgrows it, so its oldest
     years move into parts, one per year: properties/<id>--y<year>, {partOf, year, values, loanBalances, interest}.
     joinProperties() puts them back together before clean(); splitProperty() is what a save writes. */
  var SERIES = ['values', 'loanBalances', 'interest'], PART_RE = /^(.+)--y(\d{4})$/, PART_BUDGET = 9000;
  function bytes(v) { var s = JSON.stringify(v); return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length * 3; }
  function partOf(id) { var m = typeof id === 'string' ? PART_RE.exec(id) : null; return m ? m[1] : null; }
  function joinProperties(list) {
    if (!Array.isArray(list)) return [];
    var mains = [], parts = {};
    list.forEach(function (o) {
      if (!isRec(o)) return;
      var pid = partOf(o.id);
      if (pid && o.partOf === pid) (parts[pid] = parts[pid] || []).push(o); else mains.push(o);
    });
    return mains.map(function (o) {
      var ps = parts[o.id]; if (!ps) return o;
      var out = Object.assign({}, o);
      SERIES.forEach(function (k) {
        var by = new Map();
        ps.forEach(function (p) { if (Array.isArray(p[k])) p[k].forEach(function (e) { if (isRec(e) && typeof e.month === 'string') by.set(e.month, e); }); });
        if (Array.isArray(o[k])) o[k].forEach(function (e) { if (isRec(e) && typeof e.month === 'string') by.set(e.month, e); });   // the main record wins
        out[k] = Array.from(by.values()).sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : 0; });
      });
      return out;
    });
  }
  /* -> {main, parts: [{id, data}]}. The main record keeps everything when it fits; otherwise whole years move out, oldest first. */
  function splitProperty(id, data, budget) {
    var max = budget || PART_BUDGET, main = Object.assign({}, data), parts = [];
    delete main.id;
    if (bytes(main) <= max) return { main: main, parts: parts };
    var years = {};
    SERIES.forEach(function (k) { (Array.isArray(main[k]) ? main[k] : []).forEach(function (e) { if (isRec(e) && typeof e.month === 'string') years[e.month.slice(0, 4)] = 1; }); });
    var list = Object.keys(years).sort();
    for (var i = 0; i < list.length && bytes(main) > max; i++) {
      var y = list[i], part = { partOf: id, year: y };
      SERIES.forEach(function (k) {
        var all = Array.isArray(main[k]) ? main[k] : [];
        part[k] = all.filter(function (e) { return isRec(e) && String(e.month).slice(0, 4) === y; });
        main[k] = all.filter(function (e) { return !(isRec(e) && String(e.month).slice(0, 4) === y); });
      });
      parts.push({ id: id + '--y' + y, data: part });
    }
    if (bytes(main) > max || (parts.length && !ID_RE.test(parts[0].id))) { var e = new Error('This record is too large'); e.code = 'too_large'; throw e; }
    return { main: main, parts: parts };
  }

  return { clean: clean, history: history, change: change, earnings: earnings, property: property, promotions: promotions, shape: shape,
    joinProperties: joinProperties, splitProperty: splitProperty, partOf: partOf };
});
