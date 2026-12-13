# Flight credit tracking

## Goals

Track flight transactions and airline credits, taking inspiration from the Flights spreadsheet. Record how flights are funded and paid for, how credits are created and used, how much remains on each credit, and when credits expire. Reconcile credit inventory and outstanding obligations between funding and payment sources.

## Purpose, funding and payment

| Concept | Meaning | Examples |
| --- | --- | --- |
| Purpose | Reason for the expense | Commute, Travel |
| Funding source | Account financially responsible for the expense | PNC, Travel, Savings |
| Payment source | Instrument used to pay for the expense | Delta Amex, Cash, airline credit |

Each purpose has a default funding source. For example, Commute defaults to PNC and Travel defaults to Travel. The mapping is a default for new records, not a rule for recalculating historical records. Actual funding accounts are recorded in accounting entries and flight credits. Changing a default does not change existing ownership or historical balances.

Purpose and funding account are separate attributes of a flight credit. A credit may be used for a different purpose or funding source. A replacement residual retains the original credit's purpose and funding account.

How accounts themselves are represented is an open design decision (see below).

## Transactions

One record per transaction, containing one or more accounting entries. A purchase funded with two airline credits and a card is one transaction with three entries.

| Field | Description |
| --- | --- |
| transactionId | Unique, stable integer identifier |
| date | Transaction date |
| type | Purchase, Cancel, Exchange, Transfer or CurrencyAdjustment |
| purpose | Purpose of the flight-related transaction |
| reservation | Confirmation code |
| flightRef | Reference used to identify a flight; representation undecided |
| eTicketNumber | Ticket number |
| entries | Nonempty list of accounting entries |
| notes | Optional additional information |

Required fields depend on transaction type. The proposed validation is:

| Field | Purchase | Cancel | Exchange | Transfer | CurrencyAdjustment |
| --- | --- | --- | --- | --- | --- |
| ID, date, type, entries | Required | Required | Required | Required | Required |
| Reservation, eTicketNumber | Required | Required | Required | Not required | To decide |
| Purpose | Required | Required | Required | To decide | To decide |
| Flight reference | To decide | To decide | To decide | Not required | To decide |

The exact flight reference format and its validation remain open.

### Accounting entries

| Field | Description |
| --- | --- |
| entryId | Stable integer identifier unique within its transaction |
| creditAccount | Source account |
| debitAccount | Destination account |
| amount | Positive integer USD cents |
| foreignAmount | Optional original currency amount, as described below |
| usedCreditId | Credit ID, when an entry consumes an airline credit |

The transaction amount is derived by summing its entries. Credit and debit account roles reverse for refunds and transfers; they are not always equivalent to payment source and funding source.

### Identifiers

The proposed readable identifier scheme uses sequential integer IDs for transactions and flight credits, rather than UUIDs. IDs are unique within their respective collections, immutable, and never reused. The storage layer must allocate IDs safely and reject duplicates, including concurrent writes. Clients must not independently choose the next ID using the current maximum.

Entry IDs are unique within a transaction, stable across reordering, and not reused. An entry's composite reference is the transaction ID and entry ID separated by a colon, for example `1042:2`. This is globally unique among entries because the transaction ID is unique and the entry ID is unique within it. A reference can be resolved directly to the parent transaction and its entry. The composite reference need not be stored separately on the entry.

### Monetary amounts

All base amounts, including credit original amounts, are integer USD cents. Optional foreign amounts use an ISO currency code and an integer in that currency's minor units (not necessarily hundredths).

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

This records $196.42 and EUR 180.25. JPY 20000 would be stored as 20000, since JPY has no fractional minor units. Exchange rates can be derived from the two amounts; they are not stored separately.

## Flight Credits

One record per issued airline credit. When a credit retains its identifier after partial redemption, as in the United scenario, subsequent transactions reference the same credit record. When an airline issues a replacement residual under a new identifier, create a new credit record.

### Stored fields

| Field | Description |
| --- | --- |
| creditId | Unique, stable integer identifier |
| airline | Issuing airline |
| creditNumber | Airline-issued identifier (string) |
| purpose | Purpose to which the credit belongs |
| fundingAccount | Actual account owning the credit's value |
| issuedDate | Date the credit was issued |
| expirationDate | Expiration date, if known |
| originalAmount | Value at issuance in integer USD cents |
| foreignAmount | Optional original value in currency minor units |
| createdFrom | Composite reference to the entry that generated the credit |
| notes | Optional additional information |

Credit numbers and ticket numbers are strings, preserving leading zeros. Purpose and funding account are stored independently to preserve historical ownership when defaults change.

A residual credit's origin entry identifies the previous credit via usedCreditId. No separate parent transaction or parent credit reference is necessary.

### Derived values (not stored)

- Used In: list of distinct transactions with entries referencing the credit via usedCreditId.
- Remaining amount: originalAmount minus the USD amounts consumed by those entries minus the original USD amounts of residual credits created from those entries.
- Status: available, consumed or expired, based on balance and expiration. Negative balances or missing references indicate inconsistencies.

For foreign-denominated credits, the remaining native-currency value can similarly be derived from native-currency uses and residuals where those values are recorded. How exchange-rate differences affect the USD carrying balance remains to be settled alongside CurrencyAdjustment accounting.

## Examples

All identifiers and amounts are illustrative. Tables show amounts in dollars for readability; stored amounts are integer cents. Account labels below are conceptual, not a decision about the account schema.

### American / Delta: residual credit receives a new number

Cancel a $250 commute flight, use its credit to buy a $180 flight, then use the $70 residual credit plus $130 on a card to buy a $200 flight.

| Transaction | Type | Entry | Credit account | Debit account | Amount | Used credit |
| --- | --- | --- | --- | --- | ---: | --- |
| 101 | Cancel | 1 | PNC | DL Credits - PNC | $250 | — |
| 102 | Purchase | 1 | DL Credits - PNC | PNC | $180 | 1 |
| 103 | Purchase | 1 | DL Credits - PNC | PNC | $70 | 2 |
| 103 | Purchase | 2 | Delta Amex | PNC | $130 | — |

Transaction 103 contains two nested entries.

| Credit | Purpose | Funding | Original amount | Created From | Used In (derived) | Remaining (derived) |
| --- | --- | --- | ---: | --- | --- | ---: |
| 1 | Commute | PNC | $250 | 101:1 | 102 | $0 |
| 2 | Commute | PNC | $70 | 102:1 | 103 | $0 |

After transaction 102, credit 1 is closed ($250 - $180 - $70) and credit 2 holds $70. After transaction 103, both are consumed. The accounting credit balance is $250 - $180 - $70 = $0.

### United: partial use retains the same credit number

Cancel a $500 flight and use the credit across three purchases.

| Transaction | Type | Entry | Credit account | Debit account | Amount | Used credit |
| --- | --- | --- | --- | --- | ---: | --- |
| 201 | Cancel | 1 | PNC | UA Credits - PNC | $500 | — |
| 202 | Purchase | 1 | UA Credits - PNC | PNC | $100 | 3 |
| 203 | Purchase | 1 | UA Credits - PNC | PNC | $150 | 3 |
| 204 | Purchase | 1 | UA Credits - PNC | PNC | $80 | 3 |

Credit 3 has originalAmount 50000, createdFrom "201:1", derived Used In [202, 203, 204] and remainingAmount 17000.

### Multiple payment sources

A $300 commute purchase uses $100 from credit 4, $150 from credit 5, and $50 on a card. Other transaction metadata is omitted for clarity.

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

If credit 4 originally held $120 and a replacement residual of $20 is issued, the new credit stores createdFrom "301:1", preserving the exact source entry and parent credit.

### Funding and payment reconciliation

A $250 commute purchase charged to Delta Amex creates a $250 payable for PNC and a corresponding receivable for Delta Amex. A $250 transfer from PNC to Delta Amex settles that obligation.

| Transaction | Type | Credit account | Debit account | Amount |
| --- | --- | --- | --- | ---: |
| 401 | Purchase | Delta Amex | PNC | $250 |
| 402 | Transfer | PNC | Delta Amex | $250 |

The transfer does not reverse or increase the commute expense. Obligations between funding and payment sources must be tracked by account pair, not just netted across all accounts.

### Currency adjustment

A EUR 200 flight costs $220 at purchase and receives a full EUR 200 refund worth $210. The $10 difference is a currency loss. If the refund is $230 instead, it is a $10 gain.

Both cases use the transaction type CurrencyAdjustment, with positive integer USD cents and the direction determined by the accounting entries. The adjustment must classify or settle the difference without counting a second gain or loss in addition to the purchase and refund. The exact posting accounts and related transaction reference are not yet agreed.

## Balance views

- Credit inventory: aggregate derived credit balances by airline, purpose, actual funding account, or combinations of these dimensions. Available inventory excludes expired credits.
- Accounting credit balances: net debits minus credits for the relevant airline credit accounts. Compare these against nominal inventory, including expired amounts still recorded in the ledger.
- Funding/payment reconciliation: outstanding amounts between each funding and payment source, net of refunds and transfers; aggregate by funding source for payables and by payment source for receivables.
- Expense classification: group flight expenses by transaction purpose; transfers are settlements, not flight expenses.

Default purpose-to-funding mappings do not enter historical balance calculations.

## Open design decisions

### Account definitions

Should accounts be explicitly defined with stable identifiers, or derived from purpose, payment sources and funding sources?

Explicit accounts make valid references and account identity clear, but require maintaining account definitions, potentially including combinations such as Delta Credits - PNC. Derived accounts could avoid enumerating combinations by representing airline credit accounts structurally (airline plus actual funding source), while still needing stable identities for funding and payment sources. No account registry or derived-key format has been chosen.

### Flight reference

Should a flight transaction reference a stable flight ID in a flight data structure, or use the existing semantic reference (e.g. 120726-DL-BOS-JFK-0605) to look up a flight?

A stable ID avoids changing references if flight details change. A semantic reference is readable and compatible with the current approach, but may change or be ambiguous after schedule changes. The choice depends on how flights are identified and stored in fly. Neither representation is selected yet.

### Cross-funding credit usage

A $200 Travel purchase paid with $70 of a Commute credit owned by PNC and $130 on Delta Amex reduces PNC's credit inventory by $70. If funding sources are independently settled, Travel should owe PNC $70 and Delta Amex $130. The exact accounting rule that creates the inter-funding obligation, and distinguishes this from same-funding credit redemption, remains undecided. Any residual credit retains its original purpose and funding account.

### Currency adjustment accounting

Determine the accounts and transaction references used for gains and losses, including foreign-denominated credit balances, so the adjustment reconciles without double-counting. Also settle the required purpose and flight-related metadata for CurrencyAdjustment and Transfer transactions.
