# Money contract

How the Wealth area (called money in the code) stores and calculates. All figures in this repo are made up. Real figures exist only encrypted, in the private data repo and on the owner's devices.

Amounts are whole **cents** (integers, at most 1e13 either way). Months are `YYYY-MM`, days `YYYY-MM-DD`. Every field arriving from storage is checked; a bad document is skipped, never guessed at.

## Records (after decryption)

`data = {accounts, months, properties, payments, salary, bonuses, plan, settings}`. Each is an array of objects with an `id`, except `settings` (one object).

| Collection | Fields |
|---|---|
| `accounts` | `name`, `group`: `cash` / `investments` / `cpf` / `reserved`, `grows` (bool: growth rates apply), `order`, `closedFrom` (month or `''`: from that month the account is out of the form and counts as 0) |
| `months` | id is the month. `balances`: `{accountId: cents}`, `asOf` (the day the balances were taken, or `''` for the last day of the month), `note` |
| `properties` | `name`, `price`, `bookedOn` (day), `keysOn` (day or `''`), `keysExpected` (month or `''`), `values`: `[{month, value}]` market estimates, `loan`: `{ratePct, termMonths}` or `null`, `loanBalances`: `[{month, balance}]` actual balances typed by the owner, `payFrom` (accountId for repayments) |
| `payments` | `propertyId`, `date` (day, or `''` if unknown), `due` (expected month, or `''`), `label`, `amount`, `source`: `cash` / `cpf` / `loan`, `accountId` (or `''`), `kind`: `price` / `cost`, `paid` (bool) |
| `salary` | `from` (month), `title`, `monthly`, `note` |
| `bonuses` | `paidOn` (month), `amount`, `kind`: `cash` / `shares`, `note` |
| `plan` | `label`, `accountId`, `dir`: `in` / `out`, `amount`, `every`: `month` / `year`, `start`, `end` (month or `''`) |
| `settings` | `rates`: `{low, mid, high}` yearly % (may be negative), `years` (forecast length, 1 to 30) |

## Rules

- **Liquid** = cash + investments + cpf accounts. **Set aside** = `reserved` accounts. They count in net worth but not in liquid.
- **Property** in a month: before the keys, the `price` payments paid by the end of that month minus the loan balance. From the month of `keysOn`, the latest market estimate up to that month (if none: the price payments paid so far) minus the loan balance. Costs (`kind: cost`) are money spent, never part of the property's worth.
- **Loan balance** in a month: the latest typed balance up to that month plus `loan` payments paid after it, minus principal repaid since; with no typed balance, the sum of `loan` payments paid so far minus principal repaid.
- **Repayment**: the level payment that clears the current balance over the remaining term (term starts in the month after the first loan payment) at `ratePct`/12 a month. It is recalculated after each new loan payment. Interest = balance x monthly rate, the rest is principal. At 0% it is balance / remaining months.
- **Net worth** = liquid + set aside + property. It may be negative.
- A month that was not recorded is a **gap**. It is never filled in and never drawn as zero.
- A payment marked paid without a date counts in no month and is listed under `issues`.

- **As-of day**: balances are often taken in the middle of a month. A payment made after that day is still in the balances, so counting it as property too would count the money twice. In a recorded month, payments (and keys) count only if dated on or before `asOf`. An `asOf` outside its own month is dropped.

## Earnings by year

Base pay actually earned: for every month from the first salary record to the current month, the rate in force that month. Plus bonuses by the month paid, cash and shares apart. The current year runs up to and including the current month and is marked `partial` until December. The first year is `partial` if the first record starts after January. Yearly changes compare full years only.

## Forecast

Starts from the last recorded month and goes month by month for `settings.years`, three times (low, mid, high):

1. accounts with `grows` grow by `(1 + r/100)^(1/12) - 1`;
2. plan items are added or taken out (`year` items in the month of `start`); closed accounts are skipped;
3. unpaid property payments fall in their `due` month: `cash` / `cpf` ones come out of `accountId`, `loan` ones raise the loan balance;
4. the loan repayment comes out of `payFrom`.

The property is valued at price paid in. Once history uses a market estimate (after the keys), that estimate is held as it is, so the forecast starts where history ends; estimates are never projected. A payment whose `due` month is before the current month is reported as `overdue` and falls in the first forecast month. An account may go below zero: it is not clamped, and the first month it happens is reported in `shortfalls`. Unpaid payments without a `due` month, and any payment without an account, are left out and reported in `issues`, so the page can say that the forecast is incomplete.

## money-calc.js

Pure functions, no DOM, no storage, no clock (the current month is passed in). Works in the browser (`window.AltitudeCalc`) and in Node (`module.exports`), like `store.js`.

```js
clean(raw)                    // -> {data, skipped:[{coll, id, why}]}: checked copies only
history(data, now)            // -> [{month, recorded, liquid, reserved, property, total, groups:{cash, investments, cpf}, byAccount, note}] oldest first, gaps included with recorded:false and null figures
change(data, monthA, monthB)  // -> {total, parts:[{key:'liquid'|'reserved'|'property', amount}], costs, other}: parts add up to total; costs = property costs paid in between
earnings(data, now)           // -> {years:[{year, base, bonusCash, bonusShares, total, partial, changePct|null, baseChangePct|null, bonusChangePct|null}], steps:[{from, to, monthly, title, changePct|null}]}
property(data, id, now)       // -> {price, paidCash, paidCpf, paidLoan, toPay, pctPaid, costs, loanBalance, worth, schedule:[payments in date or due order, unknown last]}
forecast(data, now)           // -> {start, months:[...], low, mid, high: [{liquid, reserved, property, total, byAccount, repayment, interest}], shortfalls:[{case, accountId, month, amount}], issues:[...]}
shape(series)                 // -> the series as index numbers (first non-zero recorded value = 100), one decimal, nulls kept: the only form in which money may leave the app
```

## Figures file

`{"altitudeMoney": 1, "data": {...}}`, with `data` as above, loads many records at once (Wealth, "Load figures from a file"). One invalid record refuses the whole file. Records with the same id are replaced, others stay. The file is plain text, so it never belongs in a repo.

## Encrypted storage (money-store.js)

- Documents live in the ordinary store under `money/<id>`, so they sync, merge and back up like everything else, but hold only `{v, k, c}`: version, key id, ciphertext. Ids are an HMAC of the record's path, so not even the month shows.
- A random 256-bit master key encrypts the records (AES-256-GCM, fresh 96-bit IV each time, padded to 256-byte steps). The record's own path is inside the ciphertext and checked against the id.
- The master key is stored wrapped under a key derived from the passphrase (PBKDF2-SHA-256, 600,000 rounds, random salt) in `money/key-<id>`. Nobody can recover the data without the passphrase.
- A device that has been opened keeps the working keys as non-extractable CryptoKeys in IndexedDB. The passphrase and the raw master key are never stored, logged, synced or exported.
