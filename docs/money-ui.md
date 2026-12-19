# Money tab: design and wording

Figures here are made up. Calculations: `docs/money-contract.md`. House rules: `CLAUDE.md` (existing tokens, fonts and components; works at 390 px, on an iPad and on a desktop, light and dark).

## Principles

1. Every view answers one question, in this order: one headline figure, one sentence on what changed, one chart, then details. Overview: "Where do I stand?" Property: "How much is paid, and what is next?" Salary: "How has my pay grown?"
2. Colour means the same thing everywhere: blue is savings, investments and pay; gold is property. Growth and falls are told in words and with a sign, never by red and green alone.
3. One scale per chart, never two axes. Charts start at zero (or below it, if a value is negative).
4. Money that moved is not money lost. When a large change is mostly a transfer into property, the sentence under the headline says so.
5. Missing data is shown as missing: a gap in the chart and a short note, never a zero or a guess.
6. Exact figures on demand: axis labels are short ($250k); tapping or pointing at a month shows full figures.

## Colours (new tokens)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--m-save` | `#1D4ED8` | `#5B8DEF` | savings and investments, base pay |
| `--m-save-2` | `#93B0F2` | `#2F4F8F` | bonus |
| `--m-prop` | `#B7791F` | `#C98A1B` | property |
| `--m-prop` at 60% | | | property paid from CPF |
| dashed `--m-prop` outline | | | set aside, not yet paid |

## Structure

A fourth tab, **Money**, after Both. Inside it a second, smaller row: **Overview**, **Property**, **Salary**, **Plan**. The header buttons become **Update month** and **Share**; Add a moment and Edit title are hidden here.

- The app never opens on Money, whatever was open last and whatever the address says. It opens on the last other tab.
- **Hide Money** (in the Money tab's header row) removes the tab on this device until it is switched on again in Settings ("Show the Money tab"). While hidden, nothing on the page mentions it apart from that setting.
- Money never appears in the Career, Life or Both views, pictures or text.

### Overview
Headline: net worth of the last recorded month. Sentence: "Up $1,500 since October" / "Down $1,500 since October" / "No change since October"; if costs or a move into property explain most of it, add for example "$80,000 moved into property." Chart: stacked areas, savings and investments at the bottom (blue), property including set aside on top (gold); the top edge is net worth, drawn as a 2 px ink line. After "Today" the forecast: a grey band from low to high with a dotted middle line. Range buttons: 1 year, 5 years, All (history and forecast take at most half the width each). Markers for promotions and role changes from Career and for property dates sit on a thin strip above the plot, not on the line; they open that moment. Below: the accounts by group with their latest balance and change.

### Property
Headline: percentage of the price paid. Sentence: "$200,000 of $1,000,000". One segmented bar: cash, CPF, set aside (dashed), bank loan. Then the steps in order: done (tick), next (clock), later; unknown dates read "Date to be confirmed". Costs are listed apart: "Already spent. Not counted in net worth."

### Salary
Headline: total earned in the latest year. Sentence: "Up 17% from 2025", or for a running year "So far in 2026". Two charts sharing one year axis: bars per year (base, bonus on top), and under them monthly base pay as steps with role names where the title changes. Incomplete years carry the note "Part year".

### Plan
Two lists, **Money in** and **Money out**, each item with its account, amount, how often, start and end. Below: the three growth rates and the length of the forecast. A warning panel comes first when cash or CPF would run short: "Cash would run short in March 2031 by about $4,000 (low estimate)." When items are missing: "The forecast is incomplete: 2 property payments have no expected date."

## Wording

Sentence case. Short, calm and exact. "You" and "your". No exclamation marks, no blame, no jargon without a plain word beside it. Months as "Dec 2026". Dollars without cents, except in forms. Minus signs are real minus signs (−).

| Place | Text |
|---|---|
| First visit, heading | Keep your finances beside your journey |
| First visit, text | Your figures are encrypted on this device before they sync. Choose a passphrase that only you know. |
| Passphrase rule | Use at least 10 characters. A few unrelated words work well. |
| Passphrase warning | If you forget this passphrase, nobody can recover your figures. Keep a copy somewhere safe. |
| Buttons | Set passphrase / Unlock |
| Passphrases differ | The two passphrases do not match. |
| Locked, heading | Money is locked on this device |
| Locked, text | Enter your passphrase. You only need to do this once on each device. |
| Wrong passphrase | That passphrase is not correct. Try again. |
| Cannot sync yet | Altitude must sync before Money can be set up. Check your connection and try again. |
| Other device's data | Some figures were saved with a different passphrase. Enter it to bring them together. |
| Empty overview | Add your first month to see your net worth. |
| Month form, heading | Update month |
| Month form, text | Last month's balances are filled in. Change what has moved. |
| As-of field | Balances as of |
| As-of help | Payments made after this date are counted next month. |
| Total line in the form | Total $50,000, up $1,000 |
| Account, closing | Close account. Its history is kept, and you can reopen it at any time. |
| Set aside group | Set aside for property |
| Set aside help | Reserved for a payment that has not been made. Counted in your net worth, not in savings. |
| Forecast note | An estimate based on your plan and growth rates. Actual results will differ. |
| Growth rates | Low, Middle, High (yearly growth, before any new money) |
| Share, heading | Share without amounts |
| Share, text | The picture shows the trend and percentages only. Dollar amounts are never included. |
| Share, caution | Someone who knows one of your figures could work out the others. |
| Share, caption in the picture | Index: first month = 100 |
| Load from a file | Choose a figures file made for Altitude. You can check what is in it first. Nothing is saved until you confirm. / The file itself is not encrypted. Delete it once your figures are loaded. |
| Unsaved | Saving… / Saved / Could not save. Try again. |
| Two versions | Two versions of Dec 2026 were saved on different devices. Choose one to keep. |
| Forgotten passphrase | Erase all money data. This removes your figures from every device and cannot be undone. Encrypted copies may remain in backup files you saved and in the history of your GitHub repository. They cannot be read without your passphrase. |

## Accessibility

Every chart has a text alternative and a table ("Show as table"). Areas are named at their ends or in a legend with their value, never by colour alone. Pointing, touching and the arrow keys all move the month readout. Targets are at least 44 px. Figures use tabular numerals.
