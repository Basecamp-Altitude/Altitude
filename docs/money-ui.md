# Wealth: design and wording

Figures here are made up. Calculations: `docs/money-contract.md`. House rules: `CLAUDE.md` (existing tokens, fonts and components; works at 390 px, on an iPad and on a desktop, light and dark).

## Principles

1. Every view answers one question, in this order: one headline figure, the change and what it is compared with, one chart, then details. Overview: "Where do I stand?" Property: "How much is paid, and what is next?" Salary: "How has my pay grown?"
2. Colour means the same thing everywhere. Blue is the only data colour: the darkest is savings, cash and base pay; the middle one property, CPF and bonus; the lightest is set aside. Green and orange are only for rises and falls, always with an arrow and a word or sign.
3. One scale per chart, never two axes. Bars start at zero. A line is fitted to its figures so that movement shows; on Overview every point carries its total instead of an axis.
4. Money that moved is not money lost. When a change includes a transfer into property, a note under the headline says so.
5. Missing data is shown as missing: a gap in the chart and a short note, never a zero or a guess.
6. Exact figures on demand: axis labels are short ($250k); tapping or pointing at a month shows full figures.
7. One main action for each view, at the right of the row of sections. Everything else is a quiet text button.

## Colours

| Token | Light | Dark | Use |
|---|---|---|---|
| `--m-total` | `#1E3A8A` | `#C7D7FB` | Overview chart: net worth including the home, arrows |
| `--m-cash` | `#4C8DF6` | `#4C8DF6` | Overview chart: cash, investments and CPF; at 7% the space that is the home |
| `--m-save` | `#1D4ED8` | `#2F62DB` | savings and investments, base pay, paid from cash |
| `--m-prop`, `--m-save-2` | `#6690F0` | `#739AF2` | property, bonus, paid from CPF |
| `--m-aside` | `#C9D8FB` | `#2B416F` | set aside, not yet paid |
| `--m-rest` | `#DDE3EB` | `#364352` | still to pay |
| `--good` | `#0B7A55` | `#4FD1A5` | a rise |
| `--down` | | | a fall |

The first two were checked together, in both modes, for colour blindness and for contrast with the card.

## Structure

The app bar holds the two areas, **Journey** and **Wealth**, then sync, Hide (Wealth only), Share and Settings. On a phone these are icons with labels for screen readers. The row under it holds the sections and the main action. Journey: **All**, **Career**, **Life**, with Add moment. Wealth: **Overview** (Update balances), **Property** (Add payment), **Salary** (Add raise).

- The app never opens on Wealth, whatever was open last and whatever the address says.
- **Hide** removes Wealth from this device until it is switched on again in Settings ("Show Wealth"). While hidden, the two areas are not shown and nothing mentions Wealth apart from that setting.
- Wealth never appears in the Journey views, pictures or text.

### Overview
Headline: net worth of the last recorded month, with a chip such as "▲ $37,000 (+12.8%)" and "compared with Nov 2026". It opens on the month before. The reader can choose another month to compare with: Last month, This year (from the last month recorded before the year began, or the first record), Since start, or any recorded month. The chart marks that month with a hollow dot.

The chart has two lines. Navy is net worth including the home. Blue is the same without the home: cash, investments, CPF and money set aside (the key names all four). They are one line until the home is bought; the very light space between them is the home, with no entry in the key. An arrow from blue to navy marks the first payment ("New home secured", "Downpayment (15%)", "$120k") and later ones of at least a fifth of the largest. A payment has the name its owner gave it and its share of the price; several in one month read "Downpayment" at the purchase, "Home payments" later. When the value changes to a market estimate the chart says so. Every month shows both totals, and under it the change on the recorded month before, always of the navy line, so buying a home does not look like a loss. A change across missing months is grey. A phone shows six whole months, an iPad about twelve; earlier ones are reached by swiping inside the chart, and the latest comes first. A scroll bar under the chart always shows when there is more to see (an iPad hides its own). The months are never squeezed to fit. Moments are not marked here.

Then one list, "What it is made of": cash savings, investments, CPF, set aside and home, each with its share, its amount, its change on the recorded month before (whatever month the headline is compared with) and one bar, all in a single blue, so there are no shades to match. Changes are marked as under the graph: green arrow up, orange arrow down, amount in plain ink. A group with more than one account, or with units held, has an arrow and opens with a tap to show its accounts; one account alone needs no second line. Beside it (under it on a phone) is the monthly history. An investment account can list the units it holds (a name and a number each, kept with the month and filled in from the month before), shown under its name with the change. Units are for reference only and are not part of any calculation.

### Property
Headline: percentage of the price paid, and "$200,000 of $1,000,000". One segmented bar with amounts and shares (two decimals): cash, CPF, set aside, bank loan, still to pay. Then the payments, each marked Paid, Next or Later; unknown dates read "Date to be confirmed". The booking ("New home secured") and the keys ("Keys expected", then "Welcome home") stand in the same list as dates without an amount, not under the bar. Costs are listed apart: "Already spent. Not counted in net worth." The Costs card ends with loan interest: one row for all of it, typed by the owner month by month or a year at a time, and part of the costs total. It is never estimated.

### Salary
Headline: total pay of the chosen year (the latest at first) and its change from the year before. Two tiles give the same for base pay and bonus. One bar for each year (base, bonus on top) with the change in total pay above it; a tap or the arrow keys choose a year, which gets a light band behind it (every bar keeps its full colours, the ones in the key). A year without a bonus record says "Not added yet" (or "None added" for an earlier year), never $0. Changes are given only between two full years. Under the years, one arrow for each role, from its first month to the next role, all on one line with the names over them; on a narrow screen a name of two words takes two lines. The note under the graph is small and italic and uses the full width. Then monthly base pay, one row for each raise, newest first; each ends in "Edit" and a tap anywhere on it opens it. "Change raise months" lists every raise with its month, to correct them together. "Add promotions to Journey" copies each change of role to the Career chart as a moment: role and month only, never pay, and only after a yes; it is hidden when there is nothing to add or move. Each box has its own Add button, so this section has no main action. Then the bonuses in the same rows, each compared with the one before it of the same kind.

## Hints
A line that explains a gesture goes once the gesture has been used on the device (`hintSeen-…` in localStorage, a mark and nothing else). Under the Overview chart the latest month's figures then take its place.

## Forms
One style for all. Fields that belong together stand side by side (one under the other on a phone). Two or three choices are buttons, not a list. Dollar fields start with "$" and show cents only when there are any. Balances are one line for each account, name left and amount right. The buttons, and a total where there is one, stay in view at the bottom. A form opens with the focus on its title, so no keyboard covers it.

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
| Locked, heading | Wealth is locked on this device |
| Locked, text | Enter your passphrase. You only need to do this once on each device. |
| Wrong passphrase | That passphrase is not correct. Try again. |
| Cannot sync yet | Altitude must sync before Wealth can be set up. Check your connection and try again. |
| Other device's data | Some figures were saved with a different passphrase. Enter it to bring them together. |
| Empty overview | Add your first month to see your net worth. |
| Month form, heading | Update balances |
| Month form, text | Last month's balances are filled in. Change what has moved. |
| As-of field | Balances as of |
| As-of help | Payments made after this date are counted next month. |
| Total line in the form | Total $50,000, up $1,000 |
| Account, closing | Close account. Its history is kept, and you can reopen it at any time. |
| Set aside group | Set aside for property |
| Set aside help | Reserved for a payment that has not been made. Counted in your net worth, not in savings. |
| Share, heading | Share without amounts |
| Share, text | The picture shows the trend and percentages only. Dollar amounts are never included. |
| Share, caution | Someone who knows one of your figures could work out the others. |
| Share, caption in the picture | Index: first month = 100 |
| Load from a file | Choose a figures file made for Altitude. You can check what is in it first. Nothing is saved until you confirm. / The file itself is not encrypted. Delete it once your figures are loaded. |
| Unsaved | Saving… / Saved / Could not save. Try again. |
| Two versions | Two versions of Dec 2026 were saved on different devices. Choose one to keep. |
| Forgotten passphrase | Erase all Wealth data. This removes your figures from every device and cannot be undone. Encrypted copies may remain in backup files you saved and in the history of your GitHub repository. They cannot be read without your passphrase. |

## Accessibility

Every chart has a text alternative and a table ("Show as table"). Areas are named at their ends or in a legend with their value, never by colour alone. Pointing, touching and the arrow keys all move the month readout. Targets are at least 44 px. Figures use tabular numerals.
