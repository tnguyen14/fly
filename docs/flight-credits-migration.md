# Flight credits migration

A proposed approach for moving the Credits tab of the "Flights" Google Sheet
into the `flight-credits/tri` list, in the model described in
[flight-credit-proposal.md](flight-credit-proposal.md). It follows the same
pattern as the [flights migration](flights-migration.md): a one-time script,
dry runs until the report is clean, then one write.

## Source

The Credits tab, as of Dec 18, 2026:

| Item                  | Count                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| Rows                  | 2,090, dated Sep 2023 to Dec 2026                                                                  |
| Types                 | Purchase 1,283, Cancel 488, Transfer 237, Exchange 65, Wash 8, Currency Loss 5, Refund 3, Credit 1 |
| Created credit labels | 678 (e.g. `120226-198.40-070327`)                                                                  |
| Distinct flight refs  | 764, of which 339 are in Trips; most of the rest are cancelled flights                             |

The summary cells at the top of the tab are sums over every row, e.g.
`Delta Amex receivable` = rows crediting Delta Amex − rows debiting it.
Summing the rows reproduces each cell exactly, so migrating the full history
lets the result be checked against them.

## Scope

All rows are migrated, from Sep 2023. Nothing is summarized into opening
balances, except credits used in the sheet but never created in it (one
label, `063024-30.01`), which get a credit created from an `equity:opening`
entry.

## Storage

One list, `flight-credits/tri` (`/flight-credits/tri/items`), holds both
models as items:

| Item        | id     | Fields                                         |
| ----------- | ------ | ---------------------------------------------- |
| Transaction | `tr-N` | Transaction fields, with `entries` as an array |
| Credit      | `cr-N` | Credit fields                                  |

The id prefix tells the two apart. Accounts are not stored; the fixed list
lives in the fly code. Numbers are assigned in date order, then sheet order
(bottom to top) for rows on the same date.

## Approach

```text
 Sheets API          convert + check            flight-credits/tri
 Credits rows ---> transactions, credits ---> POST .../items/bulk
 Trips rows    |   report                 |
 flights/tri --+                          +-> flights/tri (cancelled flights)
```

1. Read. Fetch the Credits rows from the sheets API and the flight items
   from `flights/tri`.
2. Group. Rows with the same date, type and eTicket Number form one
   transaction. A row without an eTicket Number (Transfer, Currency Loss) is
   its own transaction. Each row becomes one entry.
3. Convert. Map accounts, purpose and credits as below. A row that can't be
   converted is rejected with the reason; nothing is guessed.
4. Check. Run the checks in [Report](#report).
5. Write. Dry run by default, writing `flight-credits-migration.json`.
   `--write` sends all items in one bulk call, refuses if the list is not
   empty, and reads the list back to compare.

Because ids are numbered, a fix in the sheet can shift them. Writing only to
an empty list avoids leaving stale items. To redo a write, clear the list
first.

## Mapping

### Transaction type

| Sheet type    | Transaction | Notes                                                   |
| ------------- | ----------- | ------------------------------------------------------- |
| Purchase      | Purchase    |                                                         |
| Cancel        | Cancel      | Debit `Delta Amex` = refund to the card                 |
| Refund        | Cancel      | Refund to the card                                      |
| Exchange      | Exchange    | $0 rows are dropped and listed                          |
| Transfer      | Transfer    | Rows crediting `Delta Amex` (2) are rejected, see below |
| Currency Loss | WriteOff    | Loss or gain by direction                               |
| Wash          | —           | Rejected, see below                                     |
| Credit        | —           | Rejected, see below                                     |

### Accounts

| Sheet value                                                  | Account                                                                                                    |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `Delta Amex`                                                 | `liabilities:card:delta-amex`                                                                              |
| `PNC`, `Travel`, `Savings` on a Transfer                     | `assets:funding:pnc`, `…:travel`, `…:savings`                                                              |
| `PNC`, `Travel`, `Savings` on a Purchase, Cancel or Exchange | `expenses:flight:<purpose>`                                                                                |
| `Cash`                                                       | `assets:cash`                                                                                              |
| `<Airline> Credits - PNC`                                    | `assets:credit:<code>:commute`                                                                             |
| `<Airline> Credits - Travel`                                 | `assets:credit:<code>:travel`                                                                              |
| blank, with a Used Credit                                    | `assets:credit:<flight airline>:<purpose>`, e.g. JetBlue credits (`B6`), which have no column in the sheet |
| blank, otherwise                                             | `expenses:flight:<purpose>` on a Cancel; rejected elsewhere                                                |

Airline names map to codes: Delta `DL`, United `UA`, American `AA`.

### Purpose

Purpose comes from the flight's `travel_type`. Without a flight item, it
comes from the sheet's funding column: `PNC` → `commute`, `Travel` or
`Savings` → `travel`. A row whose funding column disagrees with the flight
is listed, not rejected, since a commute credit can pay for a travel flight.

### Flight ref

`010627-DL-JFK-FCO-2025` → `2027-01-06-DL-JFK-FCO-2025`. A ref with no
flight item is handled as decided in
[Open questions](#open-questions). A ref that matches a flight on the same
date and route at a different time is listed.

### Other fields

| Column         | Field          | Conversion                          |
| -------------- | -------------- | ----------------------------------- |
| Date           | `date`         | `2026-12-14`; blank → rejected (13) |
| Amount         | entry `amount` | `$123.70` → `12370`                 |
| eTicket Number | `ticketNumber` | as is, trimmed                      |
| Reservation    | —              | already `pnr` on the flight         |
| Notes          | `notes`        | as is                               |

### Credits

One credit per distinct Created Credit label.

| Source                         | Credit field                                     |
| ------------------------------ | ------------------------------------------------ |
| Label `MMDDYY-amount[-MMDDYY]` | `issuedDate`, `originalAmount`, `expirationDate` |
| Created Credit #               | `creditNumber`                                   |
| Entry's debit account          | `airline`, `purpose`                             |
| The row                        | `createdFrom`                                    |
| Flight's `credit_expires_on`   | `expirationDate` when the label has none         |

- A Used Credit label sets the entry's `usedCreditId` to the credit with that
  label.
- A Purchase row with a Created Credit whose number differs from the used
  credit's is a remainder: a new credit created from that entry.
- When the number is the same (United partial use), no new credit is created.
  The new label is an alias for the same credit, and its amount must equal
  the credit's remaining amount.
- For a Cancel or Exchange, the label amount must equal the row amount.

## Report

The dry run prints:

- Rejected rows, with the sheet position, date, type, amount and reason.
- Duplicate created credit labels (9), with the rows that create them.
- Credits whose remaining amount goes negative, and used labels with no
  matching credit.
- Purchases whose total differs from the flight's `usd_cents`.
- Flight refs with no flight item, and near matches.
- Credits past `expirationDate` with an amount remaining, as candidates for
  WriteOff transactions (not created by the script).
- Balances compared with the sheet's summary cells:

| Computed                      | Sheet cell                   |                   Today |
| ----------------------------- | ---------------------------- | ----------------------: |
| `liabilities:card:delta-amex` | Delta Amex receivable        |                 $354.89 |
| `assets:credit:AA:commute`    | American Credits - PNC       |                 $717.61 |
| other `assets:credit:*` pools | Delta / United Credits cells |                   $0.00 |
| Unsettled by funding source   | PNC, Travel, Savings payable | $167.79, $187.10, $0.00 |

Fix rejected rows in the sheet and repeat until the report is clean.

## Cutover

1. Dry runs until there are no rejected rows and the balances match.
2. Stop editing the Credits tab.
3. Run with `--write`.
4. From then on, transactions and credits change only in the list.

## Open questions

1. Cancelled flights. About 410 refs are cancelled flights that Trips no
   longer has. flights-data.md keeps cancelled flights so transactions can
   reference them. Proposed: the script creates `cancelled` items in
   `flights/tri` for them, with date, airline, route and time from the ref,
   `pnr` from Reservation, `travel_type` from the purpose, `usd_cents` and
   `purchased_on` from the purchase. Class purchased is not in the Credits
   tab, so `class_purchased` would become optional for `cancelled` items.
2. Settlement. The sheet's payables are net amounts per funding source (card
   purchases with that funding column − Transfers from it to the card).
   Transfers pay lump sums and are not linked to purchases. The model finds
   unsettled purchases through Transfer `relatedTransactions`, and has no
   funding source on a Purchase. Options:
   - Add an optional `funding` field (`assets:funding:*`) to Purchase, Cancel
     and Exchange, filled from the funding column, and compute what each
     funding source owes by netting. Transfers stay unlinked.
   - Keep the model as is, and have the script link each Transfer to the
     oldest unsettled card purchases of the same funding source.
   - Keep Transfers unlinked and drop the per-funding-source balance, keeping
     only the card balance.
3. Rows with no matching type (Credits tab row numbers):
   - Wash, undated: 1797, 1798, 1816, 1828, 1829, 1923, 2002, 2032. Several
     equal a card charge or refund next to them, e.g. 2002 ($347.20) equals 2003
     and 2004 together.
   - Credit: 1932, a $100 one-time card credit added to Delta Credits - PNC.
   - Transfers from Delta Amex: 976 (to PNC, $77) and 1640 (to Travel,
     $228.52). The model's Transfer rules don't allow a card as the source.
   - Currency Loss from Delta Credits - Travel with no credit named: 1948, 1950.
