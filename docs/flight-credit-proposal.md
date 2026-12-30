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
+-------------+ 0..*          0..* +-------------+
                    flightRefs            | 1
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

| Field               | Description                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------- |
| transactionId       | Id prefixed with `tr-`, e.g. `tr-501`                                                     |
| date                | Transaction date                                                                          |
| type                | Purchase, Cancel, Exchange, Transfer or WriteOff                                          |
| purpose             | `commute` or `travel`; on Purchase, Cancel, Exchange, and a WriteOff that corrects a card |
| flightRefs          | List of flight item ids, e.g. `["2027-01-19-DL-BOS-JFK-0605"]`                            |
| ticketNumber        | Ticket number, string                                                                     |
| points              | Optional, miles or points used, integer                                                   |
| entries             | Nonempty list of entries                                                                  |
| relatedTransactions | Optional list of related transaction ids                                                  |
| notes               | Optional                                                                                  |

- On a Purchase, Cancel or Exchange, every entry's `expenses:flight` account
  matches the transaction's `purpose`.
- `flightRefs` lists every flight the transaction covers. A one-way ticket has
  one and a round-trip ticket has two. A Transfer or WriteOff has none.
- An Exchange references the original flight. If it moves to another flight, it
  references the original and the new one.
- A flight's cost comes from the transactions that reference it. When they
  cover several flights, each flight's share is in its own `usd_cents`.
- `relatedTransactions` optionally links a transaction to related
  transactions for further exploration, e.g. a Transfer to the purchases it
  paid, or a refund to its purchase. Balances don't depend on it.
- `points` is separate from the money and not part of any balance. The entries
  are what was paid along with them, usually fees.
- On an Exchange, `points` is the new total for the flight and replaces its
  earlier points; it is not a difference to add or subtract. A flight's `points`
  is therefore that of its latest Exchange with points, or else of its
  Purchase. If only the points changed, the Exchange has one entry with
  `amount` 0.

### Entry

One movement of money: `amount` leaves the `credit` account and arrives in the
`debit` account.

| Field         | Description                                             |
| ------------- | ------------------------------------------------------- |
| entryId       | Integer, unique within its transaction, not reused      |
| credit        | Account the money leaves                                |
| debit         | Account the money arrives in                            |
| amount        | Integer USD cents: positive, or 0 on points Exchanges   |
| foreignAmount | Optional, see [Money](#money)                           |
| usedCreditId  | Credit id, when `credit` is an `assets:credit:` account |

An entry is referenced as `<transactionId>:<entryId>`, e.g. `tr-501:1`. The
reference is globally unique and is not stored on the entry.

Rules by transaction type:

| Type                       | credit                                                   | debit                                                     |
| -------------------------- | -------------------------------------------------------- | --------------------------------------------------------- |
| Purchase                   | `liabilities:card:*`, `assets:credit:*` or `assets:cash` | `expenses:flight:<purpose>`                               |
| Cancel, Exchange           | `expenses:flight:<purpose>`                              | `assets:credit:<airline>:<purpose>` or the card refunded  |
| Transfer                   | `assets:funding:*`                                       | `liabilities:card:*`, `assets:funding:*` or `assets:cash` |
| WriteOff                   | `assets:credit:*` or `expenses:flight:*`                 | `expenses:loss:*`                                         |
| WriteOff (gain)            | `income:gain:currency`                                   | `expenses:flight:*`                                       |
| WriteOff (card correction) | `equity:adjustment` or `liabilities:card:*`              | `liabilities:card:*` or `equity:adjustment`               |

- A Cancel or Exchange that issues a credit debits
  `assets:credit:<airline>:<purpose>`, using the cancelled flight's airline
  and purpose.
- A WriteOff records a loss, a gain or a card correction:
  - Expired credit: credit `assets:credit:*`, debit
    `expenses:loss:expired-credit`, with `usedCreditId` set to the credit.
  - Currency loss: credit `expenses:flight:<purpose>`, debit
    `expenses:loss:currency`. A currency gain is the reverse, through
    `income:gain:currency`. `relatedTransactions` lists the purchase and
    refund.
  - Card correction: moves an amount between the card and `equity:adjustment`,
    without a payment. It changes the card balance, and what the WriteOff's
    `purpose` owes, by the same amount. Debiting the card lowers both;
    crediting it raises both. It can be a second entry on a currency loss or
    gain, to clear the difference from the card.
- A Transfer usually has one entry. It has more when it settles more than one
  account at once, e.g. one entry per card paid.

### Credit

One record per credit the airline issues.

| Field          | Description                                                             |
| -------------- | ----------------------------------------------------------------------- |
| creditId       | Id prefixed with `cr-`, e.g. `cr-11`                                    |
| airline        | `Airline` value from [flights-data](flights-data.md#airline), e.g. `DL` |
| creditNumber   | Airline-issued number, string                                           |
| purpose        | `commute` or `travel`                                                   |
| issuedDate     | Date issued                                                             |
| expirationDate | Expiration date, if known                                               |
| originalAmount | Value at issuance, integer USD cents                                    |
| foreignAmount  | Optional original value in currency minor units                         |
| createdFrom    | Composite reference to the entry that created it                        |
| notes          | Optional                                                                |

- A credit belongs to the account `assets:credit:<airline>:<purpose>`.
- `createdFrom` is the entry that issued the credit: a Cancel or Exchange
  entry, or a Purchase entry whose used credit's remainder was issued as a new
  credit.
- A credit can be used for a different purpose than its own. The purchase's
  purpose then owes the credit's purpose the amount used, settled by a
  Transfer between their funding sources.

Derived values, not stored:

| Value     | Definition                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------- |
| Used in   | Distinct transactions with an entry whose `usedCreditId` is this credit                                 |
| Remaining | `originalAmount` − amounts of entries using it − `originalAmount` of credits created from those entries |
| Status    | Available, consumed, expired or written off                                                             |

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

## Storage

Transactions and credits each have their own list in the lists API:

| List               | Items        | `id`                             |
| ------------------ | ------------ | -------------------------------- |
| `fly/transactions` | Transactions | The `transactionId`, e.g. `tr-1` |
| `fly/credits`      | Credits      | The `creditId`, e.g. `cr-1`      |

Entries are stored inside their transaction, in `entries`. Accounts are not
stored in a list; they are defined in the code.

## Accounts

An account name is a path, `<kind>:<group>:<name>[:<sub>]`, and a balance can
be read at any level of the path, e.g. `assets:credit` (all credits),
`assets:credit:DL` (Delta) or `assets:credit:DL:commute` (one pool). The kind
is one of `assets` (value held), `liabilities` (amounts owed), `expenses`
(amounts spent, by reason), `income` (gains) or `equity` (opening balances
and adjustments).

| Account                             | Meaning                                          |
| ----------------------------------- | ------------------------------------------------ |
| `assets:funding:pnc`                | PNC                                              |
| `assets:funding:travel`             | Travel account                                   |
| `assets:funding:savings`            | Savings account                                  |
| `assets:cash`                       | Cash                                             |
| `assets:credit:<airline>:<purpose>` | Airline credits, e.g. `assets:credit:DL:commute` |
| `liabilities:card:delta-amex`       | Delta Amex card                                  |
| `expenses:flight:commute`           | Flights for commuting                            |
| `expenses:flight:travel`            | Flights for any other trip                       |
| `expenses:loss:expired-credit`      | Credits that expired unused                      |
| `expenses:loss:currency`            | Currency losses                                  |
| `income:gain:currency`              | Currency gains                                   |
| `equity:opening`                    | Opening balances when importing the sheet        |
| `equity:adjustment`                 | Corrections with no payment behind them          |

An `assets:credit` account exists for each airline and purpose that has a
credit. The other accounts are a fixed list; a new card or funding source is
added to it.

## Balances

An account's balance is its debits minus its credits. The balances of all
accounts sum to zero. Liability and income balances are usually negative.

| Balance               | From                                                                                                                                                                                                                            | Sheet equivalent                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Card balance          | `liabilities:card:*`                                                                                                                                                                                                            | Delta Amex receivable                              |
| Owed on the card      | Each purpose's charges on the card, less its refunds, its card corrections and the Transfers to the card from its funding account. Transfers between funding accounts are left out, unless the same Transfer also pays the card | PNC payable, Travel payable                        |
| Credit pools          | `assets:credit:<airline>:<purpose>`                                                                                                                                                                                             | Delta Credits - PNC, … (grouped by funding source) |
| Outstanding credits   | What is left on the credits of each pool that have not expired; less than the pool if a credit expired with money left                                                                                                          | —                                                  |
| Unsettled balances    | Each purpose's card purchases and credit used from another purpose's pool, against Transfers from its funding account and its card corrections; shows the accounts whose totals don't match, with the difference                | —                                                  |
| Currency gain or loss | `expenses:loss:currency`, `income:gain:currency`                                                                                                                                                                                | —                                                  |

## Examples

Transaction and credit ids are illustrative. Tables show dollars; stored
amounts are cents.

### Delta, remainders issued as new credits (from the sheet)

Delta commute transactions from 12/2/2026 to 12/14/2026.

```text
tr-501 Cancel G26PNT --$198.40--> cr-11
tr-502 Cancel HLFHN5 --$158.40--> cr-12

cr-11 --$153.40--> tr-503 Purchase G5YCDR
                         |
                         +--new credit $45.00--> cr-13

cr-12 --$102.40--> tr-504 Purchase G6WIH2
cr-13 --$45.00---> tr-504 Purchase G6WIH2
                         |
                         +--new credit $56.00--> cr-14

cr-14 --$56.00---> tr-505 Purchase HP7SUM
```

Transactions:

| Txn    | Type     | Flight ref                 | Entry | credit                      | debit                    |  Amount | usedCreditId  |
| ------ | -------- | -------------------------- | ----- | --------------------------- | ------------------------ | ------: | ------------- |
| tr-501 | Cancel   | 2026-12-02-DL-LGA-BOS-1800 | 1     | expenses:flight:commute     | assets:credit:DL:commute | $198.40 | —             |
| tr-502 | Cancel   | 2026-12-09-DL-JFK-BOS-1730 | 1     | expenses:flight:commute     | assets:credit:DL:commute | $158.40 | —             |
| tr-503 | Purchase | 2027-01-27-DL-LGA-BOS-1800 | 1     | assets:credit:DL:commute    | expenses:flight:commute  | $153.40 | cr-11         |
| tr-504 | Purchase | 2027-01-11-DL-BOS-JFK-0605 | 1     | assets:credit:DL:commute    | expenses:flight:commute  | $102.40 | cr-12         |
|        |          |                            | 2     | assets:credit:DL:commute    | expenses:flight:commute  |  $45.00 | cr-13         |
| tr-505 | Purchase | 2027-01-06-DL-JFK-FCO-2025 | 1     | liabilities:card:delta-amex | expenses:flight:travel   | $123.70 | —             |
|        |          |                            | 2     | assets:credit:DL:commute    | expenses:flight:travel   |  $56.00 | cr-14         |
|        |          |                            | 3–5   | assets:credit:DL:commute    | expenses:flight:travel   | $474.80 | other credits |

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

| Txn    | Type     | Entry | credit                | debit              | Amount | relatedTransactions |
| ------ | -------- | ----- | --------------------- | ------------------ | -----: | ------------------- |
| tr-506 | Transfer | 1     | assets:funding:travel | assets:funding:pnc | $56.00 | tr-505              |

### United, partial use keeps the same number

| Txn    | Type     | Entry | credit                   | debit                    | Amount | usedCreditId |
| ------ | -------- | ----- | ------------------------ | ------------------------ | -----: | ------------ |
| tr-201 | Cancel   | 1     | expenses:flight:commute  | assets:credit:UA:commute |   $500 | —            |
| tr-202 | Purchase | 1     | assets:credit:UA:commute | expenses:flight:commute  |   $100 | cr-3         |
| tr-203 | Purchase | 1     | assets:credit:UA:commute | expenses:flight:commute  |   $150 | cr-3         |
| tr-204 | Purchase | 1     | assets:credit:UA:commute | expenses:flight:commute  |    $80 | cr-3         |

cr-3: originalAmount 50000, createdFrom `tr-201:1`, used in tr-202, tr-203
and tr-204, remaining $170.

### Expired credit

If cr-3's $170 expires unused:

| Txn    | Type     | Entry | credit                   | debit                        | Amount | usedCreditId |
| ------ | -------- | ----- | ------------------------ | ---------------------------- | -----: | ------------ |
| tr-205 | WriteOff | 1     | assets:credit:UA:commute | expenses:loss:expired-credit |   $170 | cr-3         |

cr-3's status becomes written off, and `assets:credit:UA:commute` drops by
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
      "credit": "assets:credit:AA:commute",
      "debit": "expenses:flight:commute",
      "amount": 10000,
      "usedCreditId": "cr-4"
    },
    {
      "entryId": 2,
      "credit": "assets:credit:AA:commute",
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

If cr-4 held $120 and the $20 remainder is issued as a new credit, that credit
has createdFrom `tr-301:1`.

### Purchase settlement

| Txn    | Type     | Entry | credit                      | debit                       | Amount | relatedTransactions |
| ------ | -------- | ----- | --------------------------- | --------------------------- | -----: | ------------------- |
| tr-401 | Purchase | 1     | liabilities:card:delta-amex | expenses:flight:commute     |   $250 | —                   |
| tr-402 | Transfer | 1     | assets:funding:pnc          | liabilities:card:delta-amex |   $250 | tr-401              |

- After tr-401, delta-amex has a $250 credit balance (owed).
- tr-402 pays it from pnc and settles tr-401.
- A refund to the card that is not transferred back stays as a debit balance
  on delta-amex, netted against later purchases.

### Foreign currency refund

| Txn    | Type     | Entry | credit                      | debit                       | Amount | foreignAmount | relatedTransactions |
| ------ | -------- | ----- | --------------------------- | --------------------------- | -----: | ------------- | ------------------- |
| tr-601 | Purchase | 1     | liabilities:card:delta-amex | expenses:flight:travel      |   $220 | EUR 200       | —                   |
| tr-602 | Cancel   | 1     | expenses:flight:travel      | liabilities:card:delta-amex |   $210 | EUR 200       | tr-601              |

- After tr-602, `expenses:flight:travel` nets to $10, and delta-amex is owed
  $10.
- tr-603 moves the $10 to the currency loss account:

| Txn    | Type     | Entry | credit                 | debit                  | Amount | relatedTransactions |
| ------ | -------- | ----- | ---------------------- | ---------------------- | -----: | ------------------- |
| tr-603 | WriteOff | 1     | expenses:flight:travel | expenses:loss:currency |    $10 | tr-601, tr-602      |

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
