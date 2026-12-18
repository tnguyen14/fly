# Flight credit tracking

## Scope

Track flight transactions and airline credits, based on the Flights
spreadsheet: how flights are funded and paid for, how credits are created and
used, how much remains on each credit, and when credits expire. Reconcile
credit inventory and outstanding obligations between purposes, funding
sources and payment accounts.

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
                                   |   Credit    |---> purpose: Purpose
                                   +-------------+
```

The number at each end of a line is how many records of the model at that end
relate to one record at the other end. Flight is defined in
[flights-data.md](flights-data.md). Account and Purpose are [types](#types).

### Transaction

One record per transaction, containing one or more entries. A purchase paid
with two airline credits and a card is one transaction with three entries.
The transaction amount is the sum of its entries.

| Field         | Description                                       |
| ------------- | ------------------------------------------------- |
| transactionId | Id prefixed with `tr-`, e.g. `tr-501`             |
| date          | Transaction date                                  |
| type          | Purchase, Cancel, Exchange or Transfer            |
| flightRef     | Flight item id, e.g. `2027-01-19-DL-BOS-JFK-0605` |
| eTicketNumber | Ticket number, string                             |
| entries       | Nonempty list of entries                          |
| references    | Optional list of related transaction ids          |
| notes         | Optional                                          |

- A transaction's purpose is the purpose account its entries debit
  (Purchase) or credit (Cancel, Exchange).
- `references` links a transaction to related transactions, e.g. a Transfer to
  the purchases it settles.
- The PNR comes from the referenced flight.
- A cancelled flight is kept with status `cancelled`, so a Cancel
  transaction's `flightRef` points to it. This requires adding `cancelled` to
  the flight `Status` enum in [flights-data.md](flights-data.md#status), which
  today deletes cancelled flights.

### Entry

One movement of money: `amount` leaves the `credit` account and arrives in the
`debit` account, as in the sheet's Credit and Debit columns.

| Field         | Description                                          |
| ------------- | ---------------------------------------------------- |
| entryId       | Integer, unique within its transaction, not reused   |
| credit        | `Account` the money leaves                           |
| debit         | `Account` the money arrives in                       |
| amount        | Positive integer USD cents                           |
| foreignAmount | Optional, see [Money](#money)                        |
| usedCreditId  | Credit id, when `credit` is `payment:airline-credit` |

An entry is referenced as `<transactionId>:<entryId>`, e.g. `tr-501:1`. The
reference is globally unique and is not stored on the entry.

Rules by transaction type:

| Type             | credit          | debit                             | Constraint                          |
| ---------------- | --------------- | --------------------------------- | ----------------------------------- |
| Purchase         | Payment account | Purpose                           | All entries debit the same purpose  |
| Cancel, Exchange | Purpose         | Payment account                   | All entries credit the same purpose |
| Transfer         | Funding source  | Payment account or funding source | —                                   |

- On a Cancel or Exchange, the debit is `payment:airline-credit` when the
  airline issues a credit, or the card when it refunds to the card.
- A Transfer usually has one entry. It has more when it settles more than one
  account at once, e.g. one entry per card paid.

### Credit

One record per credit the airline issues.

| Field          | Description                                      |
| -------------- | ------------------------------------------------ |
| creditId       | Id prefixed with `cr-`, e.g. `cr-11`             |
| airline        | Issuing airline                                  |
| creditNumber   | Airline-issued number, string                    |
| purpose        | `Purpose`                                        |
| issuedDate     | Date issued                                      |
| expirationDate | Expiration date, if known                        |
| originalAmount | Value at issuance, integer USD cents             |
| foreignAmount  | Optional original value in currency minor units  |
| createdFrom    | Composite reference to the entry that created it |
| notes          | Optional                                         |

- A credit is created by a Cancel or Exchange entry that debits
  `payment:airline-credit`, or as the residual of a purchase entry that used
  another credit.
- A residual credit keeps the purpose of its parent.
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
| Status    | Available, consumed or expired, from remaining amount and `expirationDate`                                       |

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
            |         |
            v         v
     +----------+  +---------+
     | Consumed |  | Expired |
     +----------+  +---------+
```

## Types

### Account

An account is written `<kind>:<value>`, e.g. `purpose:commute`, `funding:pnc`
or `payment:delta-amex`.

| Kind      | Holds                               | Values                                 |
| --------- | ----------------------------------- | -------------------------------------- |
| `purpose` | Expenses, by reason for the expense | `commute`, `travel`                    |
| `funding` | Money that settles purchases        | `pnc`, `travel`, `savings`             |
| `payment` | Instrument used to pay              | `delta-amex`, `cash`, `airline-credit` |

`payment:airline-credit` stands for airline credits. The specific credit is
the entry's `usedCreditId`, or the credit created from the entry.

### Purpose

| Value     | Meaning            |
| --------- | ------------------ |
| `commute` | Commuting for work |
| `travel`  | Any other trip     |

A credit pool is the set of credits with the same `airline` and `purpose`,
e.g. Delta Credits - Commute. It is not stored.

## Balance views

All derived from entries: an account's balance is its debits minus its
credits.

| View                     | Definition                                                                                   | Sheet equivalent                                   |
| ------------------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Credit inventory         | Remaining credit by airline and purpose, excluding expired credits                           | —                                                  |
| Credit pool balances     | Remaining credit by airline and purpose, including expired credits                           | Delta Credits - PNC, … (grouped by funding source) |
| Payment account balances | Balance of each `payment` account other than `airline-credit`                                | Delta Amex receivable                              |
| Purpose balances         | Balance of each `purpose` account, net of transfers that reference its transactions          | PNC payable, Travel payable                        |
| Cross-purpose balances   | Per pair of purposes: credit used by one purpose from another's pool − transfers settling it | —                                                  |
| Expenses                 | Flight expenses by purpose; transfers excluded                                               | Trips summary tables                               |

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

| Txn    | Date  | Type     | Flight ref                 | Entry | credit                 | debit                  |  Amount | usedCreditId  |
| ------ | ----- | -------- | -------------------------- | ----- | ---------------------- | ---------------------- | ------: | ------------- |
| tr-501 | 12/2  | Cancel   | 2026-12-02-DL-LGA-BOS-1800 | 1     | purpose:commute        | payment:airline-credit | $198.40 | —             |
| tr-502 | 12/9  | Cancel   | 2026-12-09-DL-JFK-BOS-1730 | 1     | purpose:commute        | payment:airline-credit | $158.40 | —             |
| tr-503 | 12/13 | Purchase | 2027-01-27-DL-LGA-BOS-1800 | 1     | payment:airline-credit | purpose:commute        | $153.40 | cr-11         |
| tr-504 | 12/13 | Purchase | 2027-01-11-DL-BOS-JFK-0605 | 1     | payment:airline-credit | purpose:commute        | $102.40 | cr-12         |
|        |       |          |                            | 2     | payment:airline-credit | purpose:commute        |  $45.00 | cr-13         |
| tr-505 | 12/14 | Purchase | 2027-01-06-DL-JFK-FCO-2025 | 1     | payment:delta-amex     | purpose:travel         | $123.70 | —             |
|        |       |          |                            | 2     | payment:airline-credit | purpose:travel         |  $56.00 | cr-14         |
|        |       |          |                            | 3–5   | payment:airline-credit | purpose:travel         | $474.80 | other credits |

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

| Txn    | Type     | Entry | credit         | debit       | Amount | references |
| ------ | -------- | ----- | -------------- | ----------- | -----: | ---------- |
| tr-506 | Transfer | 1     | funding:travel | funding:pnc | $56.00 | tr-505     |

### United, partial use keeps the same number

| Txn    | Type     | Entry | credit                 | debit                  | Amount | usedCreditId |
| ------ | -------- | ----- | ---------------------- | ---------------------- | -----: | ------------ |
| tr-201 | Cancel   | 1     | purpose:commute        | payment:airline-credit |   $500 | —            |
| tr-202 | Purchase | 1     | payment:airline-credit | purpose:commute        |   $100 | cr-3         |
| tr-203 | Purchase | 1     | payment:airline-credit | purpose:commute        |   $150 | cr-3         |
| tr-204 | Purchase | 1     | payment:airline-credit | purpose:commute        |    $80 | cr-3         |

cr-3: originalAmount 50000, createdFrom `tr-201:1`, used in tr-202, tr-203
and tr-204, remaining $170.

### Multiple payment accounts

A $300 commute purchase: $100 from cr-4, $150 from cr-5, $50 on a card.

```json
{
  "transactionId": "tr-301",
  "type": "Purchase",
  "entries": [
    {
      "entryId": 1,
      "credit": "payment:airline-credit",
      "debit": "purpose:commute",
      "amount": 10000,
      "usedCreditId": "cr-4"
    },
    {
      "entryId": 2,
      "credit": "payment:airline-credit",
      "debit": "purpose:commute",
      "amount": 15000,
      "usedCreditId": "cr-5"
    },
    {
      "entryId": 3,
      "credit": "payment:delta-amex",
      "debit": "purpose:commute",
      "amount": 5000
    }
  ]
}
```

If cr-4 held $120 and a $20 residual is issued, the new credit has
createdFrom `tr-301:1`.

### Purchase settlement

| Txn    | Type     | Entry | credit             | debit              | Amount | references |
| ------ | -------- | ----- | ------------------ | ------------------ | -----: | ---------- |
| tr-401 | Purchase | 1     | payment:delta-amex | purpose:commute    |   $250 | —          |
| tr-402 | Transfer | 1     | funding:pnc        | payment:delta-amex |   $250 | tr-401     |

- tr-401: delta-amex pays $250 for commute. delta-amex is owed $250.
- tr-402: pnc pays delta-amex $250 and settles tr-401.
- A refund to the card that is not transferred back stays as a balance on
  delta-amex, netted against later purchases.

### Foreign currency refund

| Txn    | Type     | Entry | credit             | debit              | Amount | foreignAmount |
| ------ | -------- | ----- | ------------------ | ------------------ | -----: | ------------- |
| tr-601 | Purchase | 1     | payment:delta-amex | purpose:travel     |   $220 | EUR 200       |
| tr-602 | Cancel   | 1     | purpose:travel     | payment:delta-amex |   $210 | EUR 200       |

- travel's net expense is $10, and delta-amex is owed $10.
- The $10 is the currency loss. It is derived from tr-602 referencing tr-601
  with the same `foreignAmount` and a different `amount`.

## Money

- Base amounts are integer USD cents.
- An optional foreign amount has an ISO currency code and an integer in that
  currency's minor units.
- Exchange rates are derived from the two amounts and not stored.

```json
{
  "entryId": 1,
  "credit": "payment:delta-amex",
  "debit": "purpose:travel",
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

### Write-offs

Expired credits stay in credit pool balances. Undecided: whether to add a
WriteOff transaction type that moves an expired credit's remaining amount out
of the pool, and which account it debits.
