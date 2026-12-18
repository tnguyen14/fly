# Flight credit tracking

## Scope

Track flight transactions and airline credits, based on the Flights
spreadsheet: how flights are funded and paid for, how credits are created and
used, how much remains on each credit, and when credits expire. Reconcile
credit inventory and outstanding obligations between funding and payment
sources.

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
+-------------+                    +-------------+
|   Account   |<-------------------|    Entry    |
+-------------+ 1             0..* +-------------+
                  creditAccount      ^ 1     | 0..*
                  debitAccount       |       |
                                     |       |
                       createdFrom   |       |   usedCreditId
                                     |       |
                                     | 0..1  v 0..1
                                   +-------------+
                                   |   Credit    |
                                   +-------------+
```

- Arrows point from the model that stores the field to the model it
  references.
- The number at each end of a line is how many records of the model at that
  end relate to one record at the other end.

| Model       | One record                                                      | Sheet source                                        | Status                                                |
| ----------- | --------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------- |
| Flight      | One reservation                                                 | Trips tab, one row                                  | Defined in [flights-data.md](flights-data.md)         |
| Transaction | One purchase, cancel, exchange, transfer or currency adjustment | Credits tab, rows sharing date, type and eTicket    | Proposed                                              |
| Entry       | One movement of money between two accounts                      | Credits tab, one row                                | Proposed                                              |
| Credit      | One airline-issued credit                                       | Credits tab, Used Credit and Created Credit columns | Proposed                                              |
| Account     | A card, funding account or airline credit pool                  | Credits tab, Credit and Debit columns               | Open, see [Account definitions](#account-definitions) |

### Flight

Defined in [flights-data.md](flights-data.md). Related fields in the Trips tab:

| Trips column  | Relation to the credit models                                      |
| ------------- | ------------------------------------------------------------------ |
| USD           | Equals the sum of the entries of the flight's purchase transaction |
| Credit Expiry | Equals `expirationDate` of the credit used to pay for the flight   |

### Transaction

One record per transaction, containing one or more entries. A purchase paid
with two airline credits and a card is one transaction with three entries.
The transaction amount is the sum of its entries.

| Field         | Description                                                      |
| ------------- | ---------------------------------------------------------------- |
| transactionId | Sequential integer, see [Ids](#ids)                              |
| date          | Transaction date                                                 |
| type          | Purchase, Cancel, Exchange, Transfer or CurrencyAdjustment       |
| purpose       | Commute or Travel                                                |
| pnr           | Reservation code (PNR) from the airline                          |
| flightRef     | Reference to a flight, see [Flight reference](#flight-reference) |
| eTicketNumber | Ticket number, string                                            |
| entries       | Nonempty list of entries                                         |
| notes         | Optional                                                         |

Each purpose has a default funding account: Commute → PNC, Travel → Travel.
The default fills in new records only. It is not used to recalculate
historical records or balances.

#### Ids

- Transaction and credit ids are sequential integers, unique within their
  collection, immutable and never reused.
- The storage layer allocates ids and rejects duplicates, including under
  concurrent writes. Clients do not choose the next id from the current
  maximum.

### Entry

| Field         | Description                                        |
| ------------- | -------------------------------------------------- |
| entryId       | Integer, unique within its transaction, not reused |
| creditAccount | Source account                                     |
| debitAccount  | Destination account                                |
| amount        | Positive integer USD cents                         |
| foreignAmount | Optional, see [Money](#money)                      |
| usedCreditId  | Credit id, when the entry uses an airline credit   |

An entry is referenced as `<transactionId>:<entryId>`, e.g. `1042:2`. The
reference is globally unique and is not stored on the entry.

Account roles by transaction type:

| Type               | creditAccount | debitAccount   | Sheet example             |
| ------------------ | ------------- | -------------- | ------------------------- |
| Purchase           | Payment       | Funding        | Delta Amex → PNC          |
| Cancel, Exchange   | Funding       | Airline credit | PNC → Delta Credits - PNC |
| Transfer           | Funding       | Payment        | PNC → Delta Amex          |
| CurrencyAdjustment | To decide     | To decide      |                           |

### Credit

One record per credit the airline issues.

- When the airline keeps the credit number after a partial use (United),
  later entries reference the same record.
- When the airline issues the remainder under a new number (Delta, American),
  a new record is created, with `createdFrom` set to the entry that used the
  parent credit.

Stored fields:

| Field          | Description                                      |
| -------------- | ------------------------------------------------ |
| creditId       | Sequential integer, see [Ids](#ids)              |
| airline        | Issuing airline                                  |
| creditNumber   | Airline-issued number, string                    |
| purpose        | Purpose the credit belongs to                    |
| fundingAccount | Account that owns the credit's value             |
| issuedDate     | Date issued                                      |
| expirationDate | Expiration date, if known                        |
| originalAmount | Value at issuance, integer USD cents             |
| foreignAmount  | Optional original value in currency minor units  |
| createdFrom    | Composite reference to the entry that created it |
| notes          | Optional                                         |

- A residual credit keeps the purpose and funding account of its parent.
- A residual credit's parent is found through its `createdFrom` entry's
  `usedCreditId`. No separate parent reference is stored.
- A credit can be used for a different purpose or funding account than its
  own.

Derived values, not stored:

| Value     | Definition                                                                                                       |
| --------- | ---------------------------------------------------------------------------------------------------------------- |
| Used in   | Distinct transactions with an entry whose `usedCreditId` is this credit                                          |
| Remaining | `originalAmount` − amounts of entries using it − `originalAmount` of residual credits created from those entries |
| Status    | Available, consumed or expired, from remaining amount and `expirationDate`                                       |

A negative remaining amount or a reference to a missing credit is an
inconsistency.

For foreign-denominated credits, the remaining native-currency value is
derived the same way where native amounts are recorded. The effect of
exchange-rate differences on the USD balance is part of
[Currency adjustment accounting](#currency-adjustment-accounting).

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

### Account

| Kind           | Holds                                         | Examples                              |
| -------------- | --------------------------------------------- | ------------------------------------- |
| Funding        | Money financially responsible for expenses    | PNC, Travel, Savings                  |
| Payment        | Instrument used to pay                        | Delta Amex, Cash                      |
| Airline credit | Credit value, per airline and funding account | Delta Credits - PNC, UA Credits - PNC |

How accounts are represented is open, see
[Account definitions](#account-definitions).

## Balance views

All derived.

| View                     | Definition                                                                          | Sheet equivalent                                   |
| ------------------------ | ----------------------------------------------------------------------------------- | -------------------------------------------------- |
| Credit inventory         | Remaining credit by airline, purpose and funding account, excluding expired credits | —                                                  |
| Credit account balances  | Net debits minus credits of each airline credit account, including expired amounts  | Delta Credits - PNC, American Credits - PNC, …     |
| Funding/payment balances | Amounts outstanding per funding/payment account pair, net of refunds and transfers  | Delta Amex receivable, PNC payable, Travel payable |
| Expenses                 | Flight expenses by transaction purpose; transfers excluded                          | Trips summary tables                               |

Default purpose-to-funding mappings are not used in these calculations.

## Examples

Transaction and credit ids are illustrative. Tables show dollars; stored
amounts are cents.

### Delta, residual credits with new numbers (from the sheet)

Delta commute transactions from 12/2/2026 to 12/14/2026.

```text
501 Cancel G26PNT --$198.40--> Credit 11
502 Cancel HLFHN5 --$158.40--> Credit 12

Credit 11 --$153.40--> 503 Purchase G5YCDR
                         |
                         +--residual $45.00--> Credit 13

Credit 12 --$102.40--> 504 Purchase G6WIH2
Credit 13 --$45.00---> 504 Purchase G6WIH2
                         |
                         +--residual $56.00--> Credit 14

Credit 14 --$56.00---> 505 Purchase HP7SUM
```

Transactions:

| Txn | Date  | Type     | PNR    | Flight ref             | Entry | creditAccount       | debitAccount        |  Amount | usedCreditId  |
| --- | ----- | -------- | ------ | ---------------------- | ----- | ------------------- | ------------------- | ------: | ------------- |
| 501 | 12/2  | Cancel   | G26PNT | 120226-DL-LGA-BOS-1800 | 1     | PNC                 | Delta Credits - PNC | $198.40 | —             |
| 502 | 12/9  | Cancel   | HLFHN5 | 120926-DL-JFK-BOS-1730 | 1     | PNC                 | Delta Credits - PNC | $158.40 | —             |
| 503 | 12/13 | Purchase | G5YCDR | 012727-DL-LGA-BOS-1800 | 1     | Delta Credits - PNC | PNC                 | $153.40 | 11            |
| 504 | 12/13 | Purchase | G6WIH2 | 011127-DL-BOS-JFK-0605 | 1     | Delta Credits - PNC | PNC                 | $102.40 | 12            |
|     |       |          |        |                        | 2     | Delta Credits - PNC | PNC                 |  $45.00 | 13            |
| 505 | 12/14 | Purchase | HP7SUM | 010627-DL-JFK-FCO-2025 | 1     | Delta Amex          | Travel              | $123.70 | —             |
|     |       |          |        |                        | 2     | Delta Credits - PNC | Travel              |  $56.00 | 14            |
|     |       |          |        |                        | 3–5   | Delta Credits - PNC | Travel              | $474.80 | other credits |

Credits:

| Credit | creditNumber  | Purpose | Funding | Original | Expires  | createdFrom | Used in | Remaining |
| ------ | ------------- | ------- | ------- | -------: | -------- | ----------- | ------- | --------: |
| 11     | 0062477785678 | Commute | PNC     |  $198.40 | 7/3/27   | 501:1       | 503     |        $0 |
| 12     | 0062472253476 | Commute | PNC     |  $158.40 | 10/26/27 | 502:1       | 504     |        $0 |
| 13     | 0060544469428 | Commute | PNC     |   $45.00 | 7/3/27   | 503:1       | 504     |        $0 |
| 14     | 0060544591614 | Commute | PNC     |   $56.00 | 7/3/27   | 504:1       | 505     |        $0 |

- Credit 11 remaining: $198.40 − $153.40 − $45.00 (credit 13) = $0.
- Transaction 504 total, $147.40, equals the Trips USD for Jan 11 BOS→JFK.
- Credit 14 is a Commute/PNC credit used on a Travel purchase, a case of
  [Cross-funding credit usage](#cross-funding-credit-usage).

### United, partial use keeps the same number

| Txn | Type     | Entry | creditAccount    | debitAccount     | Amount | usedCreditId |
| --- | -------- | ----- | ---------------- | ---------------- | -----: | ------------ |
| 201 | Cancel   | 1     | PNC              | UA Credits - PNC |   $500 | —            |
| 202 | Purchase | 1     | UA Credits - PNC | PNC              |   $100 | 3            |
| 203 | Purchase | 1     | UA Credits - PNC | PNC              |   $150 | 3            |
| 204 | Purchase | 1     | UA Credits - PNC | PNC              |    $80 | 3            |

Credit 3: originalAmount 50000, createdFrom `201:1`, used in 202, 203, 204,
remaining $170.

### Multiple payment sources

A $300 commute purchase: $100 from credit 4, $150 from credit 5, $50 on a
card.

```json
{
  "transactionId": 301,
  "type": "Purchase",
  "purpose": "commute",
  "entries": [
    {
      "entryId": 1,
      "creditAccount": "aa-pnc",
      "debitAccount": "pnc",
      "amount": 10000,
      "usedCreditId": 4
    },
    {
      "entryId": 2,
      "creditAccount": "aa-pnc",
      "debitAccount": "pnc",
      "amount": 15000,
      "usedCreditId": 5
    },
    {
      "entryId": 3,
      "creditAccount": "delta-amex",
      "debitAccount": "pnc",
      "amount": 5000
    }
  ]
}
```

If credit 4 held $120 and a $20 residual is issued, the new credit has
createdFrom `301:1`.

### Funding and payment reconciliation

| Txn | Type     | creditAccount | debitAccount | Amount |
| --- | -------- | ------------- | ------------ | -----: |
| 401 | Purchase | Delta Amex    | PNC          |   $250 |
| 402 | Transfer | PNC           | Delta Amex   |   $250 |

- 401 creates a $250 PNC payable and a $250 Delta Amex receivable.
- 402 settles it. It does not change the commute expense.
- Obligations are tracked per account pair, not netted across all accounts.

### Currency adjustment

- A EUR 200 flight costs $220 at purchase. A full EUR 200 refund worth $210
  is a $10 loss; worth $230, a $10 gain.
- Both use type CurrencyAdjustment, with positive USD cents and direction set
  by the accounts.
- The purchase ($220) and refund ($210) already leave $10 unrecovered in the
  ledger. The adjustment classifies that $10 as a currency loss. It does not
  add a further $10 loss on top of it.
- Posting accounts and the related transaction reference are open, see
  [Currency adjustment accounting](#currency-adjustment-accounting).

## Money

- Base amounts are integer USD cents.
- An optional foreign amount has an ISO currency code and an integer in that
  currency's minor units.
- Exchange rates are derived from the two amounts and not stored.

```json
{
  "entryId": 1,
  "creditAccount": "delta-amex",
  "debitAccount": "travel",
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

| Decision                                                          | Affects                     |
| ----------------------------------------------------------------- | --------------------------- |
| [Account definitions](#account-definitions)                       | Account                     |
| [Flight reference](#flight-reference)                             | Transaction → Flight        |
| [Cross-funding credit usage](#cross-funding-credit-usage)         | Entry → Credit, Account     |
| [Currency adjustment accounting](#currency-adjustment-accounting) | Entry, Account, Transaction |

### Account definitions

Question: define accounts explicitly with stable identifiers, or derive them
from purpose, payment sources and funding sources?

| Option   | Pros                                                                   | Cons                                                                                |
| -------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Explicit | Valid references and account identity are clear                        | Account definitions to maintain, including combinations such as Delta Credits - PNC |
| Derived  | Airline credit accounts need no enumeration (airline + funding source) | Funding and payment sources still need stable identities                            |

No account registry or derived-key format is chosen.

### Flight reference

Question: reference a stable flight id, or the semantic reference (e.g.
`120726-DL-BOS-JFK-0605`)?

| Option    | Pros                                     | Cons                                                  |
| --------- | ---------------------------------------- | ----------------------------------------------------- |
| Stable id | Unaffected by changes to flight details  | Not readable                                          |
| Semantic  | Readable, matches the sheet's Flight Ref | Can change or become ambiguous after schedule changes |

Flight items in the lists API use ids of the form `2026-12-07-DL-BOS-JFK-0605`,
set once at creation ([flights-data.md](flights-data.md#item-id)). The sheet's
Flight Ref uses `MMDDYY-…`.

A cancelled flight's item is deleted from the flights list
([flights-data.md](flights-data.md#status)), so a Cancel transaction's
`flightRef` would point to a missing flight. `pnr` stays on the transaction
for that reason.

### Cross-funding credit usage

A $200 Travel purchase paid with $70 of a Commute credit owned by PNC and
$130 on Delta Amex reduces PNC's credit inventory by $70. If funding sources
are settled independently, Travel owes PNC $70 and Delta Amex $130.

Undecided: the accounting rule that creates the inter-funding obligation, and
how it is distinguished from same-funding redemption.

### Currency adjustment accounting

Undecided:

- Accounts and transaction references for gains and losses, including
  foreign-denominated credit balances, without double-counting.
- Required purpose and flight metadata for CurrencyAdjustment and Transfer
  transactions.
