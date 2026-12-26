# Flight credits migration

A proposed approach for moving the Credits tab of the "Flights" Google Sheet
into the `fly/transactions` and `fly/credits` lists, in the model described in
[flight-credit-proposal.md](flight-credit-proposal.md). It follows the same
pattern as the [flights migration](flights-migration.md): a one-time script,
dry runs until the report is clean, then one write.

## Source

The Credits tab, as of Dec 26, 2026:

| Item                  | Count                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| Rows                  | 2,094, dated Sep 2023 to Dec 2026                                                                  |
| Types                 | Purchase 1,286, Cancel 491, Transfer 237, Exchange 65, Wash 6, Currency Loss 5, Refund 3, Credit 1 |
| Created credit labels | 678 (e.g. `120226-198.40-070327`)                                                                  |
| Distinct flight refs  | 765, of which 302 are in Trips; most of the rest are cancelled flights                             |

The summary cells at the top of the tab are sums over every row, e.g.
`Delta Amex receivable` = rows crediting Delta Amex − rows debiting it.
Summing the rows reproduces each cell exactly, so migrating the full history
lets the result be checked against them.

## Approach

```text
 Sheets API          convert + check       bulk POST
 Credits rows --+--> transactions -------> fly/transactions
 Trips rows ----+    credits ------------> fly/credits
 fly/trips -----+    cancelled flights --> fly/trips
                     report
```

1. Read. Fetch the Credits rows from the sheets API and the flight items
   from `fly/trips`.
2. Group. Rows with the same date, type and eTicket Number form one
   transaction. A row without an eTicket Number (Transfer, Currency Loss) is
   its own transaction. Each row becomes one entry. The transaction's
   `flightRefs` lists the flight of each row, without duplicates.
3. Convert. Map accounts, purpose and credits as in [Mapping](#mapping), and
   the listed rows as in [Special cases](#special-cases). A row that can't be
   converted is rejected with the reason; nothing is guessed.
   Ids are numbered in date order, then sheet order (bottom to top) for rows
   on the same date.
4. Check. Run the checks in [Report](#report).
5. Write. Dry run by default, writing `flight-credits-migration.json`.
   `--write` refuses if `fly/transactions` or `fly/credits` is not empty,
   sends one bulk call to each, and reads both back to compare.

Because ids are numbered, a fix in the sheet can shift them. Writing only to
empty lists avoids leaving stale items. To redo a write, or if one of the two
calls fails, clear both lists first.

## Mapping

### Transaction type

| Sheet type    | Transaction | Notes                                                                     |
| ------------- | ----------- | ------------------------------------------------------------------------- |
| Purchase      | Purchase    |                                                                           |
| Cancel        | Cancel      | Debit `Delta Amex` = refund to the card                                   |
| Refund        | Cancel      | Refund to the card                                                        |
| Exchange      | Exchange    | $0 rows are dropped and listed, as is the $0 Purchase in row 981          |
| Transfer      | Transfer    | See [Train payment](#train-payment) and [Split transfer](#split-transfer) |
| Currency Loss | WriteOff    | See [Currency losses](#currency-losses)                                   |
| Wash          | WriteOff    | See [Wash rows](#wash-rows)                                               |
| Credit        | —           | See [Card credit](#card-credit)                                           |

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

Purpose comes from the sheet's funding column on the row: `PNC` →
`commute`, `Travel` or `Savings` → `travel`. Where the row's column is blank
(e.g. a Cancel credited from blank), it comes from the other rows of the same
transaction, then from the flight's `travel_type`. A row whose purpose
differs from the flight's `travel_type` is listed, not rejected (10 rows
among purchases matched to Trips).

### Settlement

Transfers are migrated as they are, without `relatedTransactions`. A
Transfer from `assets:funding:pnc` pays for `commute`, and one from
`assets:funding:travel` or `assets:funding:savings` pays for `travel`. What
each purpose owes is its card purchases − card refunds − Transfers from its
funding accounts to the card, plus or minus its card corrections. This is the
same netting as the sheet's payable cells.

### Flight ref

A flight ref like `010627-DL-JFK-FCO-2025` only finds the flight item. The
transaction's `flightRefs` has that item's id, e.g.
`2027-01-06-DL-JFK-FCO-2025`. Refs are upper-cased first (rows 258 and 296 have
`lGA`). The first rule that applies is used:

1. A flight has the same id, or the same date, airline, route and time. Both
   are checked because a flight whose time is edited in the app keeps its id.
   Two flights were edited this way, and each gets the ticket for its new time
   as well as the cancelled ticket for its old time:
   - `2024-09-06-DL-LGA-BOS-2000`, now 18:59: rows 1605, 1603 and 1553, net
     $88.48.
   - `2024-10-11-AC-BOS-YHZ-1815`, now 18:10: rows 1578, 1638 and 1579, net
     $226.88.
2. The ref has a Cancel, Exchange or Refund row: a cancelled flight item is
   created (see [Cancelled flights](#cancelled-flights)).
3. Exactly one flight has the same date, airline and route at another time:
   the ref is linked to it. 20 refs match this way, all confirmed. Row
   1153 is an exception, see [Round trips](#round-trips).
4. Otherwise the ref is listed. The refs settled so far are in
   [Corrected flight refs](#corrected-flight-refs) and
   [Flights before Trips](#flights-before-trips), which are checked first.

### Cancelled flights

After the [sheet fixes](#sheet-fixes), 419 flight refs have a Cancel, Exchange or Refund row and are not in Trips. The
script creates a `cancelled` item in `fly/trips` for each, so
transactions can reference it. [Corrected flight refs](#corrected-flight-refs)
adds four, and drops the one from row 1847's flight ref:

| Field                                              | Source                                                |
| -------------------------------------------------- | ----------------------------------------------------- |
| `id`, `date`, `airline`, `from`, `to`, `sched_dep` | The flight ref                                        |
| `status`                                           | `cancelled`                                           |
| `pnr`                                              | Reservation; blank → left out                         |
| `travel_type`                                      | The purchase's purpose                                |
| `usd_cents`                                        | Sum of the purchase's entries; no purchase → left out |
| `purchased_on`                                     | The purchase's date; no purchase → left out           |
| `class_purchased`                                  | `economy`, since the Credits tab has no cabin         |

These items go in one bulk call to `fly/trips`, which replaces items with the
same id, and are listed in the report.

### Other fields

| Column         | Field          | Conversion                                                        |
| -------------- | -------------- | ----------------------------------------------------------------- |
| Date           | `date`         | `2026-12-14`; blank → rejected, except on [Wash rows](#wash-rows) |
| Amount         | entry `amount` | `$123.70` → `12370`                                               |
| eTicket Number | `ticketNumber` | trimmed, without spaces or dashes                                 |
| Reservation    | —              | already `pnr` on the flight                                       |
| Notes          | `notes`        | as is                                                             |

### Credits

One credit per distinct pair of Created Credit label and number. Labels alone
repeat: 9 are shared by more than one row.

| Source                             | Credit field                             |
| ---------------------------------- | ---------------------------------------- |
| The row's date                     | `issuedDate`                             |
| Label `MMDDYY-amount[-MMDDYY][-n]` | `originalAmount`, `expirationDate`       |
| Created Credit #                   | `creditNumber`                           |
| Entry's debit account              | `airline`, `purpose`                     |
| The row                            | `createdFrom`                            |
| Flight's `credit_expires_on`       | `expirationDate` when the label has none |

- The label's first date differs from the row's date on about 15 rows, all
  typos or a day or two apart, so the row's date is used. The script lists them.
- `-n` tells apart credits with the same date and amount. An expiration date
  that doesn't exist (`043126` on row 694) is left out and listed.
- A Used Credit label and number set the entry's `usedCreditId` to the credit
  with the same pair. If only the number matches, the number is used and the
  row is listed (row 1726).
- A Purchase row with a Created Credit whose number differs from the used
  credit's is a remainder: a new credit created from that entry.
- When the number is the same (United partial use), no new credit is created.
  The new label is an alias for the same credit, and its amount must equal
  the credit's remaining amount.
- For a Cancel or Exchange, the label amount must equal the row amount.

## Special cases

Rows that don't follow the mapping above.

### Wash rows

Wash rows were entered to make balances match and have no payment behind
them. Each becomes a WriteOff with one entry between `equity:adjustment`
and `liabilities:card:delta-amex`:

| Row  | Credit              | Debit               |  Amount | Purpose |
| ---- | ------------------- | ------------------- | ------: | ------- |
| 1801 | `equity:adjustment` | card                |  $54.99 | commute |
| 1830 | card                | `equity:adjustment` |  $70.00 | commute |
| 1831 | card                | `equity:adjustment` |  $72.00 | travel  |
| 1925 | `equity:adjustment` | card                | $291.80 | commute |
| 2005 | `equity:adjustment` | card                | $347.20 | commute |
| 2036 | `equity:adjustment` | card                |   $1.61 | travel  |

- Purpose follows the funding column. Rows 1830 and 1831 have none, so they
  take the purpose of the refund they offset (rows 1835 and 1836, and 1832).
- Row numbers are as of Dec 26, 2026. New rows are added at the top of the
  sheet and shift them, so the script finds these rows by type, accounts and
  amount.
- The rows are undated. Each takes the date of the nearest dated row, or the
  row below on a tie, and `notes` says the date is estimated.

### Train payment

Row 979 is a $77 train payment on the card, recorded as a Transfer from Delta
Amex to PNC. It is not a flight transaction and is left out. Row 971, the
$260.91 Transfer from PNC to Delta Amex on 2025-08-27, repaid it, so row 971
is migrated as $183.91. The balances still match the sheet.

### Split transfer

Rows 1642 and 1643 (2024-07-29) are one payment from PNC, partly to Delta
Amex and partly to Travel. They become one Transfer with two entries:

| Entry | Credit               | Debit                         |  Amount |
| ----- | -------------------- | ----------------------------- | ------: |
| 1     | `assets:funding:pnc` | `liabilities:card:delta-amex` |  $66.92 |
| 2     | `assets:funding:pnc` | `assets:funding:travel`       | $228.52 |

Entry 2 lowers what commute owes and raises what travel owes. The sheet's
payable cells include it through these two rows, but leave out the other
Transfers between PNC and Travel, which settle credit used across purposes.
The comparison with those cells does the same.

### Round trips

Each of these is one transaction with both flights in `flightRefs`:

| Rows          | Type     |   Total | Flights                                                    |
| ------------- | -------- | ------: | ---------------------------------------------------------- |
| 1226 and 1227 | Purchase | $197.97 | `2025-03-27-DL-BOS-BWI-1715`, `2025-03-31-DL-BWI-BOS-1936` |
| 1092 and 1091 | Purchase | $446.97 | `2025-09-11-DL-BOS-LAX-1630`, `2025-09-20-DL-LAX-BOS-1100` |
| 1154 and 1153 | Purchase | $479.79 | `2025-10-24-B6-BOS-PUJ-0700`, `2025-10-27-B6-PUJ-BOS-1725` |
| 1142          | Cancel   | $469.79 | `2025-10-24-B6-BOS-PUJ-0700`, `2025-10-27-B6-PUJ-BOS-1725` |
| 1141          | Purchase | $384.79 | `2025-10-24-B6-BOS-PUJ-0700`, `2025-10-27-B6-PUJ-BOS-1225` |

- Rows 1226 and 1227 have the flight ref `032725-DL-BOS-BWI-BOS`, which has
  no departure time and names no single flight.
- Row 1092's flight ref has the time 17:00. The flight left at 16:30.
- Rows 1141 and 1142 only name the outbound flight. Row 1141 is the
  replacement ticket for the one cancelled in row 1142.
- `2025-10-27-B6-PUJ-BOS-1725` is created as a cancelled flight. The 12:25
  flight replaced it.

### Corrected flight refs

These purchases have a flight ref that doesn't match their flight. Their
transactions reference the flight below instead:

| Rows          | Flight ref in the sheet  | Flights                                                    |
| ------------- | ------------------------ | ---------------------------------------------------------- |
| 648           | `091126-DL-MEL-BOS-1000` | `2026-09-11-DL-MEL-LAX-1000`, `2026-09-11-DL-LAX-BOS-1050` |
| 783           | `012626-DL-BOS-JFK-0600` | `2026-01-27-DL-BOS-JFK-0600`                               |
| 795           | `060126-DL-DAD-BOS-2255` | `2026-06-01-KE-DAD-BOS-2255`, same as row 796              |
| 1060          | `081425-DL-BOS-OSL-1845` | `2025-08-14-DL-BOS-OSL-1650`, exchanged for $0 in row 981  |
| 1435 and 1436 | `010925-DL-JFK-BOS-2100` | `2025-01-09-DL-LGA-BOS-1800`                               |
| 1526          | `120224-DL-BOS-EWR-0615` | `2024-12-02-DL-BOS-JFK-0600`                               |
| 1780          | `062024-DL-BOS-EWR-0625` | `2024-06-20-DL-BOS-LGA-1700`                               |

These purchases were cancelled or exchanged, but the Cancel or Exchange row
has a different flight ref or none. A cancelled flight item is created from
the purchase's flight ref, and both transactions reference it:

| Purchase rows | Flight ref               | Cancel or Exchange row | Match                                                            |
| ------------- | ------------------------ | ---------------------- | ---------------------------------------------------------------- |
| 669 to 671    | `062226-AA-BOS-JFK-0610` | 665                    | Exchanged on the same reservation, SZHLJQ                        |
| 1889          | `061824-UA-BOS-EWR-0600` | 1880                   | Its credit number is the purchase's reservation, FV4MT4; $159.10 |
| 1891 and 1892 | `051924-DL-BOS-LGA-1500` | 1847                   | Same ticket, 0062231502177; row 1847's flight ref says JFK       |
| 2039          | `060924-DL-YHZ-BOS-1500` | 1953                   | Same ticket, 0062200776109                                       |

### Flights before Trips

Trips starts in January 2024. Five purchases are for earlier flights, so the
script creates a `flown` item in `fly/trips` for each:

| Rows          | Flight                       | `usd_cents` |
| ------------- | ---------------------------- | ----------: |
| 2099          | `2023-10-30-DL-BOS-LGA-0600` |        7890 |
| 2097 and 2098 | `2023-12-05-DL-BOS-LGA-0700` |       11890 |
| 2096          | `2023-12-07-DL-LGA-BOS-2100` |        8890 |
| 2064          | `2023-12-20-DL-JFK-BOS-2059` |        9390 |
| 2091          | `2023-12-27-DL-BOS-LGA-0700` |       12890 |

All five are `commute`, with `class_purchased` `economy`. The other fields
come from the purchase, as for [cancelled flights](#cancelled-flights).

### Currency losses

Three rows become a WriteOff debiting `expenses:loss:currency`:

| Row  | Credit                    | Amount | `usedCreditId`                       |
| ---- | ------------------------- | -----: | ------------------------------------ |
| 1672 | `expenses:flight:travel`  | $14.29 | —                                    |
| 1950 | `assets:credit:DL:travel` |  $5.23 | $272.83 credit, number 0062200014751 |
| 1952 | `assets:credit:DL:travel` |  $6.51 | $358.31 credit, number 0062200776109 |

The sheet doesn't name a credit for rows 1950 and 1952. Each amount is what
is missing from that credit after its use and remainder, so both credits end
at $0.

Rows 280 and 318 even out a refund that differs slightly from its purchase,
and also change the card balance. Each becomes one WriteOff for travel with
two entries: the currency loss or gain, and a card correction so that the
balances match the sheet exactly.

| Row | Entry | Credit                        | Debit                         | Amount | `relatedTransactions` |
| --- | ----- | ----------------------------- | ----------------------------- | -----: | --------------------- |
| 280 | 1     | `expenses:flight:travel`      | `expenses:loss:currency`      |  $0.12 | rows 396 and 281      |
| 280 | 2     | `equity:adjustment`           | `liabilities:card:delta-amex` |  $0.12 |                       |
| 318 | 1     | `income:gain:currency`        | `expenses:flight:travel`      |  $0.60 | rows 349 and 319      |
| 318 | 2     | `liabilities:card:delta-amex` | `equity:adjustment`           |  $0.60 |                       |

### Card credit

Row 1934 is a $100 one-time credit from the card, used in full the same day by
row 1933. It is treated as cash: row 1933 credits `assets:cash` instead of
`assets:credit:DL:commute`, with row 1934's note on its transaction. Row 1934
is left out, and no credit record is created.

### JetBlue credit

The JetBlue bookings on reservations YSWSJP and SBDVRU were for two
travelers, and each traveler had $85.00 of credit left. The sheet records one
traveler. The other $85.00 is treated as cash: it is row 813, part of the
$163.48 paid for reservation IXBLDN, and credits `assets:cash` although its
Credit cell is blank. Row 814 is the $78.48 paid from the recorded credit.

JetBlue keeps one running balance, so the labels of the later rows hold the
whole balance, not the amount of the row: row 806 refunds $163.48 and creates
`122425-170.00-041326`. For JetBlue rows, each refund creates a credit for the
amount refunded, and a purchase uses the oldest credit first, with one entry
per credit used:

| Row  | Type     |  Amount | Balance after |
| ---- | -------- | ------: | ------------: |
| 1142 | Cancel   | $469.79 |       $469.79 |
| 1141 | Purchase | $384.79 |        $85.00 |
| 814  | Purchase |  $78.48 |         $6.52 |
| 806  | Cancel   | $163.48 |       $170.00 |
| 805  | Purchase | $133.49 |        $36.51 |
| 797  | Cancel   | $133.49 |       $170.00 |
| 722  | Purchase | $118.49 |        $51.51 |
| 694  | Cancel   | $118.49 |       $170.00 |
| 619  | Purchase | $170.00 |         $0.00 |

The balances from row 814 on match JetBlue's emails. JetBlue credited $10.00
less than the $479.79 paid (rows 1153 and 1154). The $10.00 stays in the cost
of the trip, without a WriteOff.

## Report

The dry run prints:

- Rejected rows, with the sheet position, date, type, amount and reason.
- Rows that create the same credit label and number (717 and 724).
- Credits whose remaining amount goes negative, and used labels with no
  matching credit.
- Purchases whose total differs from the `usd_cents` of their flights, added
  up.
- Flight refs with no flight item, and refs linked to a flight at another
  time.
- Credits past `expirationDate` with an amount remaining, as candidates for
  WriteOff transactions (not created by the script).
- Balances compared with the sheet's summary cells:

| Computed                          | Sheet cell                   |  On Dec 26, 2026 |
| --------------------------------- | ---------------------------- | ---------------: |
| `liabilities:card:delta-amex`     | Delta Amex receivable        |          $302.08 |
| `assets:credit:AA:commute`        | American Credits - PNC       |        $1,017.61 |
| other `assets:credit:*` pools     | Delta / United Credits cells |            $0.00 |
| Owed by purpose (commute, travel) | PNC payable, Travel payable  | $350.68, −$48.60 |

Fix rejected rows in the sheet and repeat until the report is clean.

## Cutover

1. Dry runs until there are no rejected rows and the balances match.
2. Stop editing the Credits tab.
3. Run with `--write`.
4. From then on, transactions and credits change only in the lists.

## Sheet fixes

A scan of all 2,094 rows on Dec 26, 2026 checked types, accounts, dates,
amounts, flight refs, tickets and credit links. All dates are filled in except
on the Wash rows, and every used credit has a matching created credit. These
cells need a fix in the sheet:

| Row         | Column     | Now                      | Change to                | From                                                                                   |
| ----------- | ---------- | ------------------------ | ------------------------ | -------------------------------------------------------------------------------------- |
| 516 and 517 | Flight Ref | `070826-DL-LGA-BOS-180`  | `070826-DL-LGA-BOS-1800` | Rows 447 and 462, same reservation                                                     |
| 799         | Date       | 2026-12-30               | 2025-12-30               | Guess: the rows around it are Dec 29 and 31, 2025; it repays row 807 of 2025-12-24     |
| 852         | eTicket    | `062382916015`           | `0062382916015`          | Delta tickets start with 006 and have 13 digits                                        |
| 919         | Flight Ref | `012026-DL-BOS-JFK-060`  | `012026-DL-BOS-JFK-0600` | Rows 936 and 937, same reservation                                                     |
| 1517        | Flight Ref | blank                    | `111324-DL-BOS-LGA-0700` | Delta's receipt: $98.48 credit (row 1518) and $5.00 card                               |
| 1517        | eTicket    | blank                    | `0062269460521`          | Same receipt                                                                           |
| 1545        | eTicket    | `0012174762060`          | `0012172617849`          | American's cancellation email for IRUXQT; the current value is row 1544's ticket       |
| 1769        | Flight Ref | `060524-UA-BOS-EWR-0600` | `071424-UA-SEA-EWR-2347` | Rows 1767 to 1772 then add up to the $670.32 refunded in row 1746; without it, $571.84 |
| 1769        | eTicket    | `0162391839907`          | `0162395798384`          | Same                                                                                   |
| 1999        | Flight Ref | `032424-DL-BOS-JFK-072`  | `032424-DL-BOS-JFK-1920` | Delta's receipt: 7:20pm                                                                |

None of these change a balance.

## Open questions

1. Row 1527 refunds $279.47 for ticket 0067142464174
   (`092024-DL-LGA-MSP-1810`), but no row records its purchase. Delta's email
   confirms the cancellation on 2024-09-20. Without a purchase row, the
   refund lowers travel's cost by $279.47. The script migrates it as it is.
