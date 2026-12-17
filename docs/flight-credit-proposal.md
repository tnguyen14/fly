# Flight credit tracking

Track how each flight is paid for, which airline credits exist, how much is
left on each, and when they expire, the way the Credits tab of the Flights
sheet does today. Also reconcile what funding accounts (PNC, Travel, Savings)
owe the cards that paid for their flights.

The doc reads top to bottom: the picture first, then how it maps to the sheet,
then one real chain of credits followed through every model. Field-by-field
details are in the [Reference](#reference) at the end.

## 1. The picture

Five models. A **transaction** happens to a **flight** and is made of
**entries**. Each entry moves money from one **account** to another. An entry
can create a **credit**, spend one, or both.

```mermaid
erDiagram
    FLIGHT ||--o{ TRANSACTION : "is bought, cancelled or exchanged by"
    TRANSACTION ||--|{ ENTRY : "is made of"
    ACCOUNT ||--o{ ENTRY : "money leaves (creditAccount)"
    ACCOUNT ||--o{ ENTRY : "money arrives (debitAccount)"
    ENTRY ||--o| CREDIT : "creates (createdFrom)"
    CREDIT ||--o{ ENTRY : "is spent by (usedCreditId)"
```

| Model       | One record is                                                   | In the sheet today                                             | State                                       |
| ----------- | --------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------- |
| Flight      | One reservation, usually a one-way trip                         | One row of the **Trips** tab                                   | Exists ([flights-data.md](flights-data.md)) |
| Transaction | One event: a purchase, cancel, exchange, transfer or adjustment | The **Credits** rows that share a date, type and eTicket       | Proposed                                    |
| Entry       | One movement of money between two accounts                      | One row of the **Credits** tab                                 | Proposed                                    |
| Credit      | One airline credit (eCredit, travel certificate)                | The text in **Used Credit** / **Created Credit**               | Proposed                                    |
| Account     | A place money sits: a card, a funding account, a credit pool    | The names in **Credit** / **Debit**, and the totals at the top | Open ([decision 1](#1-account-definitions)) |

What changes from the sheet, in three moves:

1. Rows for the same purchase are grouped into one transaction. HP7SUM's five
   rows on 12/14 become one transaction with five entries.
2. A credit stops being a label repeated on several rows and becomes a record
   of its own. The label `121326-45.00-070327` already holds three of its
   fields: issued 12/13/26, $45.00, expires 7/3/27.
3. Everything that's a sum (amount left on a credit, which transactions used
   it, the receivable and payable totals at the top) is computed, not typed.

## 2. From the sheet to the models

### Credits tab

| Sheet column                                                                 | Becomes                                               |
| ---------------------------------------------------------------------------- | ----------------------------------------------------- |
| Date                                                                         | `Transaction.date`                                    |
| Type                                                                         | `Transaction.type`                                    |
| Reservation                                                                  | `Transaction.reservation`                             |
| Flight Ref                                                                   | `Transaction.flightRef`, pointing at a Flight         |
| eTicket Number                                                               | `Transaction.eTicketNumber`                           |
| Notes                                                                        | `Transaction.notes`                                   |
| Credit                                                                       | `Entry.creditAccount` (where the money comes from)    |
| Debit                                                                        | `Entry.debitAccount` (where the money goes)           |
| Amount                                                                       | `Entry.amount`, in cents                              |
| Used Credit, Used Credit #                                                   | `Entry.usedCreditId`, pointing at a Credit record     |
| Created Credit, Created Credit #                                             | A new Credit record whose `createdFrom` is this entry |
| Totals at the top (Delta Amex receivable, PNC payable, Delta Credits - PNC…) | [Balance views](#balance-views), computed             |

### Trips tab

The Trips tab is already the Flight model. Two of its columns tie it to the
credit models:

| Trips column  | Relation                                                            |
| ------------- | ------------------------------------------------------------------- |
| USD           | Matches the sum of the entries of the flight's purchase transaction |
| Credit Expiry | Matches `expirationDate` of the credit the flight was paid with     |

## 3. One chain of credits, followed through every model

Three Delta commute cancellations and purchases from December 2026, as they
are in the sheet. Circles are credits, boxes are transactions.

```mermaid
flowchart LR
    T1["Cancel G26PNT · 12/2<br/>Dec 2 LGA→BOS"] -- "creates $198.40" --> A(("Credit 11<br/>$198.40"))
    T2["Cancel HLFHN5 · 12/9<br/>Dec 9 JFK→BOS"] -- "creates $158.40" --> B(("Credit 12<br/>$158.40"))
    A -- "$153.40" --> P1["Purchase G5YCDR · 12/13<br/>Jan 27 LGA→BOS, $153.40"]
    P1 -- "residual $45.00" --> C(("Credit 13<br/>$45.00"))
    B -- "$102.40" --> P2["Purchase G6WIH2 · 12/13<br/>Jan 11 BOS→JFK, $147.40"]
    C -- "$45.00" --> P2
    P2 -- "residual $56.00" --> D(("Credit 14<br/>$56.00"))
    D -- "$56.00" --> P3["Purchase HP7SUM · 12/14<br/>Jan 6 JFK→FCO, Travel"]
```

The same chain as records. Transaction and credit ids are illustrative.

**Transactions and their entries**

| Txn | Type     | Reservation | Flight ref             | Entry | Credit account (from) | Debit account (to)  |  Amount | Uses credit  |
| --- | -------- | ----------- | ---------------------- | ----- | --------------------- | ------------------- | ------: | ------------ |
| 501 | Cancel   | G26PNT      | 120226-DL-LGA-BOS-1800 | 1     | PNC                   | Delta Credits - PNC | $198.40 | —            |
| 502 | Cancel   | HLFHN5      | 120926-DL-JFK-BOS-1730 | 1     | PNC                   | Delta Credits - PNC | $158.40 | —            |
| 503 | Purchase | G5YCDR      | 012727-DL-LGA-BOS-1800 | 1     | Delta Credits - PNC   | PNC                 | $153.40 | 11           |
| 504 | Purchase | G6WIH2      | 011127-DL-BOS-JFK-0605 | 1     | Delta Credits - PNC   | PNC                 | $102.40 | 12           |
|     |          |             |                        | 2     | Delta Credits - PNC   | PNC                 |  $45.00 | 13           |
| 505 | Purchase | HP7SUM      | 010627-DL-JFK-FCO-2025 | 1     | Delta Amex            | Travel              | $123.70 | —            |
|     |          |             |                        | 2     | Delta Credits - PNC   | Travel              |  $56.00 | 14           |
|     |          |             |                        | 3–5   | Delta Credits - PNC   | Travel              | $474.80 | three others |

**Credits**

| Credit | Airline number | Purpose | Funding | Original | Expires  | Created from | Used in (computed) | Left (computed) |
| ------ | -------------- | ------- | ------- | -------: | -------- | ------------ | ------------------ | --------------: |
| 11     | 0062477785678  | Commute | PNC     |  $198.40 | 7/3/27   | 501:1        | 503                |              $0 |
| 12     | 0062472253476  | Commute | PNC     |  $158.40 | 10/26/27 | 502:1        | 504                |              $0 |
| 13     | 0060544469428  | Commute | PNC     |   $45.00 | 7/3/27   | 503:1        | 504                |              $0 |
| 14     | 0060544591614  | Commute | PNC     |   $56.00 | 7/3/27   | 504:1        | 505                |              $0 |

Things to notice:

- **Delta gives a residual a new number.** Credit 11 isn't "partly used",
  it's closed: $198.40 − $153.40 spent − $45.00 moved to credit 13 = $0.
- **One purchase can spend several credits.** G6WIH2 is one transaction with
  two entries, each pointing at its own credit.
- **"Created from" points at an entry, not a transaction.** `504:1` says
  credit 14 came from the entry that spent credit 12, so the parent credit is
  found without storing it.
- **The Trips tab agrees.** Jan 11 BOS→JFK shows $147.40 ($102.40 + $45.00)
  and a credit expiry of 7/3/2027, the expiry of credit 13.
- **Credit 14 crosses funding.** It's a Commute credit funded by PNC, spent on
  a Travel purchase. How PNC gets that $56 back is
  [open decision 3](#3-cross-funding-credit-usage).

## 4. A credit's life

```mermaid
stateDiagram-v2
    [*] --> Available: a Cancel or Exchange entry creates it
    Available --> Available: partly spent, airline keeps the number (United)
    Available --> Consumed: fully spent, or the rest moved to a new residual credit (Delta, American)
    Available --> Expired: expiration date passes with money left
    Consumed --> [*]
    Expired --> [*]
```

**Left on a credit** = original amount − amounts of entries that spent it −
original amounts of residual credits created from those entries.

A negative balance, or an entry pointing at a credit that doesn't exist, means
the data is inconsistent.

## 5. Accounts: who pays, who owns, why

Three questions about every dollar, which the sheet answers with the Credit
and Debit columns and the Travel type column:

| Question           | Concept        | Examples                         |
| ------------------ | -------------- | -------------------------------- |
| Why was it spent?  | Purpose        | Commute, Travel                  |
| Whose money is it? | Funding source | PNC, Travel, Savings             |
| What paid for it?  | Payment source | Delta Amex, Cash, airline credit |

Each purpose has a default funding source: Commute → PNC, Travel → Travel.
The default only fills in new records. A credit stores its own purpose and
funding account, so changing a default never rewrites history, and a residual
inherits both from its parent.

Which account is "from" and which is "to" depends on the transaction type:

| Type               | From (creditAccount)                                   | To (debitAccount)         | Sheet example             |
| ------------------ | ------------------------------------------------------ | ------------------------- | ------------------------- |
| Purchase           | Payment source (card, credit)                          | Funding source            | Delta Amex → PNC          |
| Cancel, Exchange   | Funding source                                         | Airline credit pool       | PNC → Delta Credits - PNC |
| Transfer           | Funding source                                         | Payment source it settles | PNC → Delta Amex          |
| CurrencyAdjustment | Open ([decision 4](#4-currency-adjustment-accounting)) |                           |                           |

### Balance views

All computed. These replace the totals at the top of the Credits tab.

| View                     | Answers                                                                                           | Sheet today                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Credit inventory         | How much credit is left, by airline, purpose and funding account. Excludes expired credits.       | —                                                   |
| Credit pool balance      | Ledger balance of each airline credit account. Compare to inventory, expired amounts included.    | Delta Credits - PNC, American Credits - PNC…        |
| Funding/payment balances | What each funding source owes each payment source, net of refunds and transfers, tracked per pair | Delta Amex receivable, PNC payable, Travel payable… |
| Expenses                 | Flight spend by purpose. Transfers are settlements, not spend.                                    | Trips summary tables                                |

Default purpose-to-funding mappings never enter these calculations.

## 6. Open decisions

Each one sits on a line of the picture in [section 1](#1-the-picture).

| #   | Decision                                                            | Where in the picture      |
| --- | ------------------------------------------------------------------- | ------------------------- |
| 1   | [Account definitions](#1-account-definitions)                       | Account box               |
| 2   | [Flight reference](#2-flight-reference)                             | Flight → Transaction line |
| 3   | [Cross-funding credit usage](#3-cross-funding-credit-usage)         | Credit → Entry line       |
| 4   | [Currency adjustment accounting](#4-currency-adjustment-accounting) | Entry and Account         |

### 1. Account definitions

Should accounts be explicitly defined with stable identifiers, or derived from
purpose, payment sources and funding sources?

Explicit accounts make valid references and account identity clear, but
require maintaining account definitions, potentially including combinations
such as Delta Credits - PNC. Derived accounts could avoid enumerating
combinations by representing airline credit accounts structurally (airline
plus actual funding source), while still needing stable identities for funding
and payment sources. No account registry or derived-key format has been
chosen.

### 2. Flight reference

Should a transaction reference a stable flight id, or use the existing
semantic reference (e.g. `120726-DL-BOS-JFK-0605`) to look up a flight?

A stable id avoids changing references if flight details change. A semantic
reference is readable and compatible with the current approach, but may
change or be ambiguous after schedule changes. Note that flight items in the
lists API now use ids shaped `2026-12-07-DL-BOS-JFK-0605`
([flights-data.md](flights-data.md#item-id)), set once at creation, while the
sheet's Flight Ref is `MMDDYY-…`. Neither representation is selected yet.

### 3. Cross-funding credit usage

A $200 Travel purchase paid with $70 of a Commute credit owned by PNC and $130
on Delta Amex reduces PNC's credit inventory by $70. If funding sources are
settled independently, Travel should owe PNC $70 and Delta Amex $130. The
accounting rule that creates the inter-funding obligation, and tells it apart
from same-funding redemption, is undecided. Credit 14 in
[section 3](#3-one-chain-of-credits-followed-through-every-model) is a real
case. Any residual credit keeps its original purpose and funding account.

### 4. Currency adjustment accounting

Determine the accounts and transaction references used for gains and losses,
including foreign-denominated credit balances, so the adjustment reconciles
without double-counting. Also settle the required purpose and flight-related
metadata for CurrencyAdjustment and Transfer transactions.

## Reference

### Transaction

| Field         | Description                                                                         |
| ------------- | ----------------------------------------------------------------------------------- |
| transactionId | Unique, stable integer identifier                                                   |
| date          | Transaction date                                                                    |
| type          | Purchase, Cancel, Exchange, Transfer or CurrencyAdjustment                          |
| purpose       | Purpose of the flight-related transaction                                           |
| reservation   | Confirmation code                                                                   |
| flightRef     | Reference to a flight; representation undecided ([decision 2](#2-flight-reference)) |
| eTicketNumber | Ticket number                                                                       |
| entries       | Nonempty list of entries                                                            |
| notes         | Optional additional information                                                     |

The transaction amount is the sum of its entries. Required fields depend on
the type:

| Field                      | Purchase  | Cancel    | Exchange  | Transfer     | CurrencyAdjustment |
| -------------------------- | --------- | --------- | --------- | ------------ | ------------------ |
| ID, date, type, entries    | Required  | Required  | Required  | Required     | Required           |
| Reservation, eTicketNumber | Required  | Required  | Required  | Not required | To decide          |
| Purpose                    | Required  | Required  | Required  | To decide    | To decide          |
| Flight reference           | To decide | To decide | To decide | Not required | To decide          |

### Entry

| Field         | Description                                              |
| ------------- | -------------------------------------------------------- |
| entryId       | Stable integer identifier, unique within its transaction |
| creditAccount | Source account                                           |
| debitAccount  | Destination account                                      |
| amount        | Positive integer USD cents                               |
| foreignAmount | Optional original currency amount (see [Money](#money))  |
| usedCreditId  | Credit id, when the entry spends an airline credit       |

Credit and debit account roles reverse for refunds and transfers; they are not
always the payment source and funding source.

### Credit

One record per credit the airline issues. When the airline keeps the number
after a partial use (United), later transactions point at the same record.
When it issues a residual under a new number (Delta, American), create a new
record.

| Field          | Description                                              |
| -------------- | -------------------------------------------------------- |
| creditId       | Unique, stable integer identifier                        |
| airline        | Issuing airline                                          |
| creditNumber   | Airline-issued number (string, keeps leading zeros)      |
| purpose        | Purpose the credit belongs to                            |
| fundingAccount | Account that owns the credit's value                     |
| issuedDate     | Date the credit was issued                               |
| expirationDate | Expiration date, if known                                |
| originalAmount | Value at issuance in integer USD cents                   |
| foreignAmount  | Optional original value in currency minor units          |
| createdFrom    | Composite reference to the entry that created the credit |
| notes          | Optional additional information                          |

Computed, never stored:

- **Used in**: distinct transactions with entries whose `usedCreditId` is this credit.
- **Left**: see [A credit's life](#4-a-credits-life).
- **Status**: available, consumed or expired, from balance and expiration.

For foreign-denominated credits, the remaining native-currency value can be
computed the same way where native amounts are recorded. How exchange-rate
differences affect the USD balance is part of
[decision 4](#4-currency-adjustment-accounting).

### Identifiers

Transactions and credits use sequential integer ids rather than UUIDs. Ids are
unique within their collection, immutable and never reused. The storage layer
must allocate ids safely and reject duplicates, including under concurrent
writes; clients must not pick the next id from the current maximum.

Entry ids are unique within a transaction, stable across reordering and not
reused. An entry is referenced as `<transactionId>:<entryId>`, e.g. `1042:2`,
which is globally unique and resolves directly to the transaction and entry.
The composite reference isn't stored on the entry. Ticket numbers and credit
numbers are strings, to keep leading zeros.

### Money

All base amounts are integer USD cents. An optional foreign amount has an ISO
currency code and an integer in that currency's minor units (not always
hundredths).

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
has no minor units. Exchange rates are computed from the two amounts, not
stored.

### More examples

Ids and amounts are illustrative. Tables show dollars; stored amounts are
cents. Account labels are conceptual, not a decision about accounts.

#### United: partial use keeps the same number

Cancel a $500 flight and use the credit across three purchases.

| Txn | Type     | Entry | From             | To               | Amount | Uses credit |
| --- | -------- | ----- | ---------------- | ---------------- | -----: | ----------- |
| 201 | Cancel   | 1     | PNC              | UA Credits - PNC |   $500 | —           |
| 202 | Purchase | 1     | UA Credits - PNC | PNC              |   $100 | 3           |
| 203 | Purchase | 1     | UA Credits - PNC | PNC              |   $150 | 3           |
| 204 | Purchase | 1     | UA Credits - PNC | PNC              |    $80 | 3           |

Credit 3 has originalAmount 50000, createdFrom `201:1`, used in 202, 203 and
204, and $170 left.

#### Several payment sources in one purchase

A $300 commute purchase uses $100 from credit 4, $150 from credit 5 and $50
on a card.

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

If credit 4 held $120 and a $20 residual is issued, the new credit's
createdFrom is `301:1`, which identifies both the source entry and credit 4.

#### Funding and payment reconciliation

A $250 commute purchase on Delta Amex makes PNC owe Delta Amex $250. A $250
transfer from PNC to Delta Amex settles it.

| Txn | Type     | From       | To         | Amount |
| --- | -------- | ---------- | ---------- | -----: |
| 401 | Purchase | Delta Amex | PNC        |   $250 |
| 402 | Transfer | PNC        | Delta Amex |   $250 |

The transfer neither reverses nor adds to the commute expense. What's owed is
tracked per account pair, not netted across all accounts.

#### Currency adjustment

A EUR 200 flight costs $220 at purchase and gets a full EUR 200 refund worth
$210: a $10 currency loss. A $230 refund would be a $10 gain. Both use the
type CurrencyAdjustment, with positive cents and direction set by the
accounts. The adjustment must account for the difference without counting a
second gain or loss on top of the purchase and refund. Posting accounts and
the related transaction reference are [decision 4](#4-currency-adjustment-accounting).
