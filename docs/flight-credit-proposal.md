# Flight credit tracking

## Scope

Track flight transactions and airline credits, based on the Flights
spreadsheet: how flights are funded and paid for, how credits are created and
used, how much remains on each credit, and when credits expire. Reconcile
credit inventory and outstanding obligations between funding sources and
payment accounts.

## Models

### Overview

```text
+-------------+                    +-------------+
|   Flight    |<-------------------| Transaction |---> purpose: Purpose
+-------------+ 0..1          0..* +-------------+---> fundingSource: FundingSource
                    flightRef             | 1
                                          |
                                          |
                                          | 1..*
                                   +-------------+
                                   |    Entry    |---> paymentAccount: PaymentAccount
                                   +-------------+
                                     ^ 1     | 0..*
                                     |       |
                       createdFrom   |       |   usedCreditId
                                     |       |
                                     | 0..1  v 0..1
                                   +-------------+
                                   |   Credit    |---> fundingSource: FundingSource
                                   +-------------+
```

The number at each end of a line is how many records of the model at that end
relate to one record at the other end. Flight is defined in
[flights-data.md](flights-data.md). Purpose, FundingSource and PaymentAccount
are [types](#types).

### Transaction

One record per transaction, containing one or more entries. A purchase paid
with two airline credits and a card is one transaction with three entries.
The transaction amount is the sum of its entries.

| Field         | Description                                                |
| ------------- | ---------------------------------------------------------- |
| transactionId | Id prefixed with `txn-`, e.g. `txn-501`                    |
| date          | Transaction date                                           |
| type          | Purchase, Cancel, Exchange, Transfer or CurrencyAdjustment |
| purpose       | `Purpose`                                                  |
| fundingSource | `FundingSource`                                            |
| flightRef     | Flight item id, e.g. `2027-01-19-DL-BOS-JFK-0605`          |
| eTicketNumber | Ticket number, string                                      |
| entries       | Nonempty list of entries                                   |
| references    | Optional list of related transaction ids                   |
| notes         | Optional                                                   |

- `fundingSource` defaults from `purpose` (see [Purpose](#purpose)).
- `references` links a transaction to related transactions, e.g. a Transfer to
  the purchases it settles, or a CurrencyAdjustment to its purchase and
  refund.
- The PNR comes from the referenced flight.
- A cancelled flight is kept with status `cancelled`, so a Cancel
  transaction's `flightRef` points to it. This requires adding `cancelled` to
  the flight `Status` enum in [flights-data.md](flights-data.md#status), which
  today deletes cancelled flights.

### Entry

| Field          | Description                                        |
| -------------- | -------------------------------------------------- |
| entryId        | Integer, unique within its transaction, not reused |
| paymentAccount | `PaymentAccount`                                   |
| amount         | Positive integer USD cents                         |
| foreignAmount  | Optional, see [Money](#money)                      |
| usedCreditId   | Credit id, when the entry uses an airline credit   |

An entry is referenced as `<transactionId>:<entryId>`, e.g. `txn-501:1`. The
reference is globally unique and is not stored on the entry.

Direction of money by transaction type:

| Type               | From                          | To                                          | Sheet example             |
| ------------------ | ----------------------------- | ------------------------------------------- | ------------------------- |
| Purchase           | Entry's `paymentAccount`      | Transaction's `fundingSource`               | Delta Amex → PNC          |
| Cancel, Exchange   | Transaction's `fundingSource` | Entry's `paymentAccount` (`airline-credit`) | PNC → Delta Credits - PNC |
| Transfer           | Transaction's `fundingSource` | Entry's `paymentAccount`                    | PNC → Delta Amex          |
| CurrencyAdjustment | To decide                     | To decide                                   |                           |

All entries of a transaction share the transaction's `fundingSource`.

### Credit

One record per credit the airline issues.

| Field          | Description                                      |
| -------------- | ------------------------------------------------ |
| creditId       | Id prefixed with `cr-`, e.g. `cr-11`             |
| airline        | Issuing airline                                  |
| creditNumber   | Airline-issued number, string                    |
| purpose        | `Purpose`                                        |
| fundingSource  | `FundingSource` that owns the credit's value     |
| issuedDate     | Date issued                                      |
| expirationDate | Expiration date, if known                        |
| originalAmount | Value at issuance, integer USD cents             |
| foreignAmount  | Optional original value in currency minor units  |
| createdFrom    | Composite reference to the entry that created it |
| notes          | Optional                                         |

- A credit is created by a Cancel or Exchange entry, or as the residual of a
  purchase entry that used another credit.
- A residual credit keeps the purpose and funding source of its parent.
- A residual credit's parent is found through its `createdFrom` entry's
  `usedCreditId`. No separate parent reference is stored.
- A credit can be used for a different purpose or funding source than its
  own.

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

### Purpose

| Value     | Meaning            | Default funding source |
| --------- | ------------------ | ---------------------- |
| `commute` | Commuting for work | `pnc`                  |
| `travel`  | Any other trip     | `travel`               |

The default fills in new records only. It is not used to recalculate
historical records or balances.

### FundingSource

Money financially responsible for an expense.

| Value     | Meaning         |
| --------- | --------------- |
| `pnc`     | PNC             |
| `travel`  | Travel account  |
| `savings` | Savings account |

### PaymentAccount

Instrument used to pay.

| Value            | Meaning                                                                      |
| ---------------- | ---------------------------------------------------------------------------- |
| `delta-amex`     | Delta Amex card                                                              |
| `cash`           | Cash                                                                         |
| `airline-credit` | An airline credit: the entry's `usedCreditId`, or the credit created from it |

An airline credit pool in the sheet, such as Delta Credits - PNC, is the set
of credits with that `airline` and `fundingSource`. It is not stored.

## Balance views

All derived.

| View                     | Definition                                                                                    | Sheet equivalent                                   |
| ------------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Credit inventory         | Remaining credit by airline, purpose and funding source, excluding expired credits            | —                                                  |
| Credit pool balances     | Remaining credit by airline and funding source, including expired credits                     | Delta Credits - PNC, American Credits - PNC, …     |
| Funding/payment balances | Amounts outstanding per funding source and payment account pair, net of refunds and transfers | Delta Amex receivable, PNC payable, Travel payable |
| Expenses                 | Flight expenses by transaction purpose; transfers excluded                                    | Trips summary tables                               |

Default purpose-to-funding mappings are not used in these calculations.

## Examples

Transaction and credit ids are illustrative. Tables show dollars; stored
amounts are cents.

### Delta, residual credits with new numbers (from the sheet)

Delta commute transactions from 12/2/2026 to 12/14/2026.

```text
txn-501 Cancel G26PNT --$198.40--> cr-11
txn-502 Cancel HLFHN5 --$158.40--> cr-12

cr-11 --$153.40--> txn-503 Purchase G5YCDR
                         |
                         +--residual $45.00--> cr-13

cr-12 --$102.40--> txn-504 Purchase G6WIH2
cr-13 --$45.00---> txn-504 Purchase G6WIH2
                         |
                         +--residual $56.00--> cr-14

cr-14 --$56.00---> txn-505 Purchase HP7SUM
```

Transactions:

| Txn     | Date  | Type     | Flight ref                 | Funding | Entry | Payment account |  Amount | usedCreditId  |
| ------- | ----- | -------- | -------------------------- | ------- | ----- | --------------- | ------: | ------------- |
| txn-501 | 12/2  | Cancel   | 2026-12-02-DL-LGA-BOS-1800 | pnc     | 1     | airline-credit  | $198.40 | —             |
| txn-502 | 12/9  | Cancel   | 2026-12-09-DL-JFK-BOS-1730 | pnc     | 1     | airline-credit  | $158.40 | —             |
| txn-503 | 12/13 | Purchase | 2027-01-27-DL-LGA-BOS-1800 | pnc     | 1     | airline-credit  | $153.40 | cr-11         |
| txn-504 | 12/13 | Purchase | 2027-01-11-DL-BOS-JFK-0605 | pnc     | 1     | airline-credit  | $102.40 | cr-12         |
|         |       |          |                            |         | 2     | airline-credit  |  $45.00 | cr-13         |
| txn-505 | 12/14 | Purchase | 2027-01-06-DL-JFK-FCO-2025 | travel  | 1     | delta-amex      | $123.70 | —             |
|         |       |          |                            |         | 2     | airline-credit  |  $56.00 | cr-14         |
|         |       |          |                            |         | 3–5   | airline-credit  | $474.80 | other credits |

Credits:

| Credit | creditNumber  | Purpose | Funding | Original | Expires  | createdFrom | Used in | Remaining |
| ------ | ------------- | ------- | ------- | -------: | -------- | ----------- | ------- | --------: |
| cr-11  | 0062477785678 | commute | pnc     |  $198.40 | 7/3/27   | txn-501:1   | txn-503 |        $0 |
| cr-12  | 0062472253476 | commute | pnc     |  $158.40 | 10/26/27 | txn-502:1   | txn-504 |        $0 |
| cr-13  | 0060544469428 | commute | pnc     |   $45.00 | 7/3/27   | txn-503:1   | txn-504 |        $0 |
| cr-14  | 0060544591614 | commute | pnc     |   $56.00 | 7/3/27   | txn-504:1   | txn-505 |        $0 |

- cr-11 remaining: $198.40 − $153.40 − $45.00 (cr-13) = $0.
- txn-504 total, $147.40, equals the Trips USD for Jan 11 BOS→JFK.
- cr-14 is a commute/pnc credit used on a travel purchase, a case of
  [Cross-funding credit usage](#cross-funding-credit-usage).

### United, partial use keeps the same number

| Txn     | Type     | Funding | Entry | Payment account | Amount | usedCreditId |
| ------- | -------- | ------- | ----- | --------------- | -----: | ------------ |
| txn-201 | Cancel   | pnc     | 1     | airline-credit  |   $500 | —            |
| txn-202 | Purchase | pnc     | 1     | airline-credit  |   $100 | cr-3         |
| txn-203 | Purchase | pnc     | 1     | airline-credit  |   $150 | cr-3         |
| txn-204 | Purchase | pnc     | 1     | airline-credit  |    $80 | cr-3         |

cr-3: originalAmount 50000, createdFrom `txn-201:1`, used in txn-202, txn-203
and txn-204, remaining $170.

### Multiple payment accounts

A $300 commute purchase: $100 from cr-4, $150 from cr-5, $50 on a card.

```json
{
  "transactionId": "txn-301",
  "type": "Purchase",
  "purpose": "commute",
  "fundingSource": "pnc",
  "entries": [
    {
      "entryId": 1,
      "paymentAccount": "airline-credit",
      "amount": 10000,
      "usedCreditId": "cr-4"
    },
    {
      "entryId": 2,
      "paymentAccount": "airline-credit",
      "amount": 15000,
      "usedCreditId": "cr-5"
    },
    {
      "entryId": 3,
      "paymentAccount": "delta-amex",
      "amount": 5000
    }
  ]
}
```

If cr-4 held $120 and a $20 residual is issued, the new credit has
createdFrom `txn-301:1`.

### Funding and payment reconciliation

| Txn     | Type     | Funding | Payment account | Amount | references |
| ------- | -------- | ------- | --------------- | -----: | ---------- |
| txn-401 | Purchase | pnc     | delta-amex      |   $250 | —          |
| txn-402 | Transfer | pnc     | delta-amex      |   $250 | txn-401    |

- txn-401 creates a $250 pnc payable and a $250 delta-amex receivable.
- txn-402 settles it. It does not change the commute expense.
- Obligations are tracked per funding source and payment account pair, not
  netted across all of them.

### Currency adjustment

- A EUR 200 flight costs $220 at purchase. A full EUR 200 refund worth $210
  is a $10 loss; worth $230, a $10 gain.
- Both use type CurrencyAdjustment, with positive USD cents.
- The purchase ($220) and refund ($210) already leave $10 unrecovered. The
  adjustment classifies that $10 as a currency loss.
- The adjustment's `references` lists the purchase and refund.
- Where the gain or loss is recorded is open, see
  [Currency adjustment accounting](#currency-adjustment-accounting).

## Money

- Base amounts are integer USD cents.
- An optional foreign amount has an ISO currency code and an integer in that
  currency's minor units.
- Exchange rates are derived from the two amounts and not stored.

```json
{
  "entryId": 1,
  "paymentAccount": "delta-amex",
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

| Decision                                                          | Affects                 |
| ----------------------------------------------------------------- | ----------------------- |
| [Cross-funding credit usage](#cross-funding-credit-usage)         | Entry → Credit, funding |
| [Currency adjustment accounting](#currency-adjustment-accounting) | Transaction, Entry      |

### Cross-funding credit usage

A $200 travel purchase paid with $70 of a commute credit owned by pnc and
$130 on delta-amex reduces pnc's credit inventory by $70. If funding sources
are settled independently, travel owes pnc $70 and delta-amex $130.

Undecided: the rule that creates the obligation between funding sources, and
how it is distinguished from using a credit of the same funding source.

### Currency adjustment accounting

Undecided:

- Where gains and losses are recorded, without double-counting.
- Direction of money for CurrencyAdjustment entries.
- Required purpose and flight metadata for CurrencyAdjustment and Transfer
  transactions.
