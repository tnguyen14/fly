# Flight credit tracking

## Scope

Track flight transactions and airline credits, based on the Flights
spreadsheet: how flights are paid for and funded, how credits are created and
used, how much remains on each credit, and when credits expire. Reconcile
what is owed between cards, funding sources and purposes.

## Models

### Overview

```text
+-------------+                    +-------------+
|   Flight    |<-------------------| Transaction |
+-------------+ 0..1          0..* +-------------+
                    flightRef             | 1
                                          |
                                          |
                                          | 1..*
                                   +-------------+
                                   |    Entry    |---> credit: Account
                                   +-------------+---> debit: Account
                                     ^ 1     | 0..*
                                     |       |
                       createdFrom   |       |   usedCreditId
                                     |       |
                                     | 0..1  v 0..1
                                   +-------------+
                                   |   Credit    |
                                   +-------------+
```

The number at each end of a line is how many records of the model at that end
relate to one record at the other end. Flight is defined in
[flights-data.md](flights-data.md). Accounts are listed in
[Accounts](#accounts).

### Transaction

One record per transaction, containing one or more entries. A purchase paid
with two airline credits and a card is one transaction with three entries.
The transaction amount is the sum of its entries.

| Field         | Description                                       |
| ------------- | ------------------------------------------------- |
| transactionId | Id prefixed with `tr-`, e.g. `tr-501`             |
| date          | Transaction date                                  |
| type          | Purchase, Cancel, Exchange, Transfer or WriteOff  |
| flightRef     | Flight item id, e.g. `2027-01-19-DL-BOS-JFK-0605` |
| eTicketNumber | Ticket number, string                             |
| entries       | Nonempty list of entries                          |
| references    | Optional list of related transaction ids          |
| notes         | Optional                                          |

- A transaction's purpose is the `expenses:flight:<purpose>` account its
  entries debit (Purchase) or credit (Cancel, Exchange).
- `references` links a transaction to related transactions, e.g. a Transfer to
  the purchases it settles, or a refund to its purchase.
- The PNR comes from the referenced flight.
- A cancelled flight is kept with status `cancelled`, so a Cancel
  transaction's `flightRef` points to it. This requires adding `cancelled` to
  the flight `Status` enum in [flights-data.md](flights-data.md#status), which
  today deletes cancelled flights.

### Entry

One movement of money: `amount` leaves the `credit` account and arrives in the
`debit` account, as in the sheet's Credit and Debit columns.

| Field         | Description                                             |
| ------------- | ------------------------------------------------------- |
| entryId       | Integer, unique within its transaction, not reused      |
| credit        | Account the money leaves                                |
| debit         | Account the money arrives in                            |
| amount        | Positive integer USD cents                              |
| foreignAmount | Optional, see [Money](#money)                           |
| usedCreditId  | Credit id, when `credit` is an `assets:credit:` account |

An entry is referenced as `<transactionId>:<entryId>`, e.g. `tr-501:1`. The
reference is globally unique and is not stored on the entry.

Rules by transaction type:

| Type             | credit                                                   | debit                                                    |
| ---------------- | -------------------------------------------------------- | -------------------------------------------------------- |
| Purchase         | `liabilities:card:*`, `assets:credit:*` or `assets:cash` | One `expenses:flight:<purpose>` for all entries          |
| Cancel, Exchange | One `expenses:flight:<purpose>` for all entries          | `assets:credit:<airline>:<purpose>` or the card refunded |
| Transfer         | `assets:funding:*`                                       | `liabilities:card:*` or `assets:funding:*`               |
| WriteOff         | `assets:credit:*`                                        | `expenses:loss:expired-credit`                           |

- A Cancel or Exchange that issues a credit debits
  `assets:credit:<airline>:<purpose>`, using the cancelled flight's airline
  and purpose.
- A WriteOff clears the remaining amount of an expired credit, with
  `usedCreditId` set to that credit.
- A Transfer usually has one entry. It has more when it settles more than one
  account at once, e.g. one entry per card paid.

### Credit

One record per credit the airline issues.

| Field          | Description                                      |
| -------------- | ------------------------------------------------ |
| creditId       | Id prefixed with `cr-`, e.g. `cr-11`             |
| airline        | Issuing airline                                  |
| creditNumber   | Airline-issued number, string                    |
| purpose        | `commute` or `travel`                            |
| issuedDate     | Date issued                                      |
| expirationDate | Expiration date, if known                        |
| originalAmount | Value at issuance, integer USD cents             |
| foreignAmount  | Optional original value in currency minor units  |
| createdFrom    | Composite reference to the entry that created it |
| notes          | Optional                                         |

- A credit belongs to the account `assets:credit:<airline>:<purpose>`.
- A credit is created by a Cancel or Exchange entry that debits that account,
  or as the residual of a purchase entry that used another credit.
- A residual credit keeps the airline and purpose of its parent.
- A residual credit's parent is found through its `createdFrom` entry's
  `usedCreditId`. No separate parent reference is stored.
- A credit can be used for a different purpose than its own. The purchase's
  purpose then owes the credit's purpose the amount used, settled by a
  Transfer between their funding sources that references the purchase.

Derived values, not stored:

| Value     | Definition                                                                                                       |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| Used in   | Distinct transactions with an entry whose `usedCreditId` is this credit                                          |
| Remaining | `originalAmount` − amounts of entries using it − `originalAmount` of residual credits created from those entries |
| Status    | Available, consumed, expired or written off                                                                      |

A negative remaining amount or a reference to a missing credit is an
inconsistency.

Status transitions:

```text
  created by a Cancel or Exchange entry
                 |
                 v
          +-------------+   partial use,
          |  Available  |<--+ same number
          +-------------+---+
            |         |
  fully used, or      expirationDate passed
  remainder issued    with amount remaining
  as a new credit     |
            |         v
            |    +---------+    WriteOff    +-------------+
            |    | Expired |--------------->| Written off |
            |    +---------+                +-------------+
            v
     +----------+
     | Consumed |
     +----------+
```

## Accounts

Accounts are grouped into five kinds. An account name is a path,
`<kind>:<group>:<name>[:<sub>]`, and a balance can be read at any level of the
path, e.g. `assets:credit` (all credits), `assets:credit:delta` (Delta) or
`assets:credit:delta:commute` (one pool).

| Kind          | Holds                    | Normal balance |
| ------------- | ------------------------ | -------------- |
| `assets`      | Value held               | Debit          |
| `liabilities` | Amounts owed             | Credit         |
| `expenses`    | Amounts spent, by reason | Debit          |
| `income`      | Gains                    | Credit         |
| `equity`      | Opening balances         | Credit         |

Accounts:

| Account                             | Meaning                                             |
| ----------------------------------- | --------------------------------------------------- |
| `assets:funding:pnc`                | PNC                                                 |
| `assets:funding:travel`             | Travel account                                      |
| `assets:funding:savings`            | Savings account                                     |
| `assets:cash`                       | Cash                                                |
| `assets:credit:<airline>:<purpose>` | Airline credits, e.g. `assets:credit:delta:commute` |
| `liabilities:card:delta-amex`       | Delta Amex card                                     |
| `expenses:flight:commute`           | Flights for commuting                               |
| `expenses:flight:travel`            | Flights for any other trip                          |
| `expenses:loss:expired-credit`      | Credits that expired unused                         |
| `expenses:loss:currency`            | Currency losses, if recorded                        |
| `income:gain:currency`              | Currency gains, if recorded                         |
| `equity:opening`                    | Opening balances when importing the sheet           |

An `assets:credit` account exists for each airline and purpose that has a
credit. The other accounts are a fixed list; a new card or funding source is
added to it.

## Balances

An account's balance is its debits minus its credits. The balances of all
accounts sum to zero.

| Balance                        | From                                                                                         | Sheet equivalent                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Card balance                   | `liabilities:card:*`                                                                         | Delta Amex receivable                              |
| Credit pools                   | `assets:credit:<airline>:<purpose>`                                                          | Delta Credits - PNC, … (grouped by funding source) |
| Credit inventory               | Credit pools, excluding expired credits not yet written off                                  | —                                                  |
| Expenses                       | `expenses:flight:*`                                                                          | Trips summary tables                               |
| Funding paid out               | `assets:funding:*`                                                                           | —                                                  |
| Unsettled purchases by purpose | Purchases on a card that no Transfer references                                              | PNC payable, Travel payable                        |
| Cross-purpose                  | Per pair of purposes: credit used by one purpose from another's pool − transfers settling it | —                                                  |
| Currency gain or loss          | A refund compared with its referenced purchase, same `foreignAmount`, different `amount`     | —                                                  |

## Examples

Transaction and credit ids are illustrative. Tables show dollars; stored
amounts are cents.

### Delta, residual credits with new numbers (from the sheet)

Delta commute transactions from 12/2/2026 to 12/14/2026.

```text
tr-501 Cancel G26PNT --$198.40--> cr-11
tr-502 Cancel HLFHN5 --$158.40--> cr-12

cr-11 --$153.40--> tr-503 Purchase G5YCDR
                         |
                         +--residual $45.00--> cr-13

cr-12 --$102.40--> tr-504 Purchase G6WIH2
cr-13 --$45.00---> tr-504 Purchase G6WIH2
                         |
                         +--residual $56.00--> cr-14

cr-14 --$56.00---> tr-505 Purchase HP7SUM
```

Transactions:

| Txn    | Type     | Flight ref                 | Entry | credit                      | debit                       |  Amount | usedCreditId  |
| ------ | -------- | -------------------------- | ----- | --------------------------- | --------------------------- | ------: | ------------- |
| tr-501 | Cancel   | 2026-12-02-DL-LGA-BOS-1800 | 1     | expenses:flight:commute     | assets:credit:delta:commute | $198.40 | —             |
| tr-502 | Cancel   | 2026-12-09-DL-JFK-BOS-1730 | 1     | expenses:flight:commute     | assets:credit:delta:commute | $158.40 | —             |
| tr-503 | Purchase | 2027-01-27-DL-LGA-BOS-1800 | 1     | assets:credit:delta:commute | expenses:flight:commute     | $153.40 | cr-11         |
| tr-504 | Purchase | 2027-01-11-DL-BOS-JFK-0605 | 1     | assets:credit:delta:commute | expenses:flight:commute     | $102.40 | cr-12         |
|        |          |                            | 2     | assets:credit:delta:commute | expenses:flight:commute     |  $45.00 | cr-13         |
| tr-505 | Purchase | 2027-01-06-DL-JFK-FCO-2025 | 1     | liabilities:card:delta-amex | expenses:flight:travel      | $123.70 | —             |
|        |          |                            | 2     | assets:credit:delta:commute | expenses:flight:travel      |  $56.00 | cr-14         |
|        |          |                            | 3–5   | assets:credit:delta:commute | expenses:flight:travel      | $474.80 | other credits |

Credits:

| Credit | creditNumber  | Purpose | Original | Expires  | createdFrom | Used in | Remaining |
| ------ | ------------- | ------- | -------: | -------- | ----------- | ------- | --------: |
| cr-11  | 0062477785678 | commute |  $198.40 | 7/3/27   | tr-501:1    | tr-503  |        $0 |
| cr-12  | 0062472253476 | commute |  $158.40 | 10/26/27 | tr-502:1    | tr-504  |        $0 |
| cr-13  | 0060544469428 | commute |   $45.00 | 7/3/27   | tr-503:1    | tr-504  |        $0 |
| cr-14  | 0060544591614 | commute |   $56.00 | 7/3/27   | tr-504:1    | tr-505  |        $0 |

- cr-11 remaining: $198.40 − $153.40 − $45.00 (cr-13) = $0.
- tr-504 total, $147.40, equals the Trips USD for Jan 11 BOS→JFK.
- cr-14 is a commute credit used on a travel purchase, so travel owes commute
  $56.00. tr-506 settles it:

| Txn    | Type     | Entry | credit                | debit              | Amount | references |
| ------ | -------- | ----- | --------------------- | ------------------ | -----: | ---------- |
| tr-506 | Transfer | 1     | assets:funding:travel | assets:funding:pnc | $56.00 | tr-505     |

### United, partial use keeps the same number

| Txn    | Type     | Entry | credit                       | debit                        | Amount | usedCreditId |
| ------ | -------- | ----- | ---------------------------- | ---------------------------- | -----: | ------------ |
| tr-201 | Cancel   | 1     | expenses:flight:commute      | assets:credit:united:commute |   $500 | —            |
| tr-202 | Purchase | 1     | assets:credit:united:commute | expenses:flight:commute      |   $100 | cr-3         |
| tr-203 | Purchase | 1     | assets:credit:united:commute | expenses:flight:commute      |   $150 | cr-3         |
| tr-204 | Purchase | 1     | assets:credit:united:commute | expenses:flight:commute      |    $80 | cr-3         |

cr-3: originalAmount 50000, createdFrom `tr-201:1`, used in tr-202, tr-203
and tr-204, remaining $170.

### Expired credit

If cr-3's $170 expires unused:

| Txn    | Type     | Entry | credit                       | debit                        | Amount | usedCreditId |
| ------ | -------- | ----- | ---------------------------- | ---------------------------- | -----: | ------------ |
| tr-205 | WriteOff | 1     | assets:credit:united:commute | expenses:loss:expired-credit |   $170 | cr-3         |

cr-3's status becomes written off, and `assets:credit:united:commute` drops by
$170.

### Multiple payment sources

A $300 commute purchase: $100 from cr-4, $150 from cr-5, $50 on a card.

```json
{
  "transactionId": "tr-301",
  "type": "Purchase",
  "entries": [
    {
      "entryId": 1,
      "credit": "assets:credit:american:commute",
      "debit": "expenses:flight:commute",
      "amount": 10000,
      "usedCreditId": "cr-4"
    },
    {
      "entryId": 2,
      "credit": "assets:credit:american:commute",
      "debit": "expenses:flight:commute",
      "amount": 15000,
      "usedCreditId": "cr-5"
    },
    {
      "entryId": 3,
      "credit": "liabilities:card:delta-amex",
      "debit": "expenses:flight:commute",
      "amount": 5000
    }
  ]
}
```

If cr-4 held $120 and a $20 residual is issued, the new credit has
createdFrom `tr-301:1`.

### Purchase settlement

| Txn    | Type     | Entry | credit                      | debit                       | Amount | references |
| ------ | -------- | ----- | --------------------------- | --------------------------- | -----: | ---------- |
| tr-401 | Purchase | 1     | liabilities:card:delta-amex | expenses:flight:commute     |   $250 | —          |
| tr-402 | Transfer | 1     | assets:funding:pnc          | liabilities:card:delta-amex |   $250 | tr-401     |

- After tr-401, delta-amex has a $250 credit balance (owed).
- tr-402 pays it from pnc and settles tr-401.
- A refund to the card that is not transferred back stays as a debit balance
  on delta-amex, netted against later purchases.

### Foreign currency refund

| Txn    | Type     | Entry | credit                      | debit                       | Amount | foreignAmount | references |
| ------ | -------- | ----- | --------------------------- | --------------------------- | -----: | ------------- | ---------- |
| tr-601 | Purchase | 1     | liabilities:card:delta-amex | expenses:flight:travel      |   $220 | EUR 200       | —          |
| tr-602 | Cancel   | 1     | expenses:flight:travel      | liabilities:card:delta-amex |   $210 | EUR 200       | tr-601     |

- `expenses:flight:travel` nets to $10, and delta-amex is owed $10.
- The $10 is the currency loss, derived from tr-602 and tr-601.

## Money

- Base amounts are integer USD cents.
- An optional foreign amount has an ISO currency code and an integer in that
  currency's minor units.
- Exchange rates are derived from the two amounts and not stored.

```json
{
  "entryId": 1,
  "credit": "liabilities:card:delta-amex",
  "debit": "expenses:flight:travel",
  "amount": 19642,
  "foreignAmount": {
    "currency": "EUR",
    "amount": 18025
  }
}
```

This records $196.42 and EUR 180.25. JPY 20000 is stored as 20000, since JPY
has no minor units.

## Open decisions

### Currency gains and losses

Currency gains and losses are derived. Undecided: whether to also record them,
by moving the difference from `expenses:flight:<purpose>` to
`expenses:loss:currency` or `income:gain:currency`.
