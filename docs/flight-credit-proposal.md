# Flight credit tracking

## Goals

Track flight transactions and airline credits, taking inspiration from the Flights spreadsheet. Record how flights are funded, how credits are created and used, how much remains on each credit, and when credits expire. Calculate accounting balances by account and reconcile them with credit inventory.

## Transactions

One record per transaction (purchase, cancellation, exchange or transfer). A transaction can contain multiple accounting entries, representing its payment sources or other transfers of value.

| Field | Description |
| --- | --- |
| transactionId | Stable internal identifier |
| date | Transaction date |
| type | Purchase, Cancel, Exchange or Transfer |
| reservation | Confirmation code, if applicable |
| flightRef | Flight reference, if applicable |
| eTicketNumber | Ticket number, if applicable |
| entries | List of accounting entries |
| notes | Optional additional information |

Each entry has the following fields:

| Field | Description |
| --- | --- |
| entryId | Stable identifier unique within the transaction |
| creditAccount | Source account |
| debitAccount | Destination account |
| amount | Monetary amount |
| usedCreditId | Credit ID, if the entry uses an airline credit |

The transaction amount is derived by summing its entries. A purchase paid with two credits and a card is one transaction with three entries.

An entry is referenced using a composite identifier, such as `T01:E01`, consisting of its transaction ID and local entry ID. This allows a direct lookup of the parent transaction and the specific entry without storing separate references. Entry IDs must remain stable when entries are reordered; they must not be array indexes. IDs must not contain the reference separator.

## Flight Credits

One record per issued airline credit. Repeated partial redemptions of the same credit do not create new records.

| Field | Description |
| --- | --- |
| creditId | Stable internal identifier |
| airline | Issuing airline |
| creditNumber | Airline-issued identifier |
| fundingAccount | Account to which the credit belongs |
| issuedDate | Date the credit was issued |
| expirationDate | Expiration date, if known |
| originalAmount | Value at issuance |
| createdFrom | Composite reference to the entry that generated the credit |
| remainingAmount | Calculated balance |
| usedIn | Calculated list of transactions that reference this credit |
| status | Calculated: available, consumed or expired |
| notes | Optional additional information |

Created From is a stored reference to an accounting entry. Used In is derived by finding transactions with entries whose usedCreditId matches this credit. No separate parent transaction or parent credit reference is needed: both can be obtained by resolving the entry identified by createdFrom. A cancellation entry has no usedCreditId; a residual credit's origin entry references the credit it replaced.

Credit numbers and ticket numbers are strings, preserving leading zeros. Monetary calculations use exact decimals or integer cents.

## Relationships and balances

A transaction can create multiple credits and use multiple credits through its entries. A credit can be used in multiple transactions. Each entry can use at most one credit and can create zero or more credits.

For each credit:

    uses = all entries referencing this credit via usedCreditId
    residuals = credits whose createdFrom references any of those entries
    remainingAmount = originalAmount
                      - sum(uses.amount)
                      - sum(residuals.originalAmount)

The residual deduction closes the original credit when the airline replaces it with a new credit. When the original identifier remains valid, there is no residual credit record and only the amount used is deducted.

Accounting balances are calculated from the credit and debit accounts of each entry. A residual credit changes the identity of outstanding credit value, not the net accounting amount.

## Examples

All identifiers and amounts are illustrative.

### American / Delta: residual credit receives a new number

Cancel a $250 flight, use its credit to buy a $180 flight, then use the $70 residual credit plus $130 on a card to buy a $200 flight.

| Transaction | Type | Entry | Credit account | Debit account | Amount | Used credit |
| --- | --- | --- | --- | --- | ---: | --- |
| T1 | Cancel | E1 | PNC | DL Credits - PNC | $250 | — |
| T2 | Purchase | E1 | DL Credits - PNC | PNC | $180 | C1 |
| T3 | Purchase | E1 | DL Credits - PNC | PNC | $70 | C2 |
| T3 | Purchase | E2 | Delta Amex | PNC | $130 | — |

T3 is one transaction record with two nested entries. The table expands entries for readability.

| Credit | Original amount | Created From | Used In | Remaining |
| --- | ---: | --- | --- | ---: |
| C1 | $250 | T1:E1 | T2 | $0 |
| C2 | $70 | T2:E1 | T3 | $0 |

After T2, C1 has a zero balance ($250 - $180 - $70), and C2 has $70. After T3, both are consumed. The accounting credit balance is $250 - $180 - $70 = $0.

Following C2's createdFrom reference identifies T2, entry E1, and the original credit C1 through E1's usedCreditId.

### United: partial use retains the same credit number

Cancel a $500 flight and use the credit across three purchases.

| Transaction | Type | Entry | Credit account | Debit account | Amount | Used credit |
| --- | --- | --- | --- | --- | ---: | --- |
| U1 | Cancel | E1 | PNC | UA Credits - PNC | $500 | — |
| U2 | Purchase | E1 | UA Credits - PNC | PNC | $100 | C3 |
| U3 | Purchase | E1 | UA Credits - PNC | PNC | $150 | C3 |
| U4 | Purchase | E1 | UA Credits - PNC | PNC | $80 | C3 |

| Credit | Original amount | Created From | Used In | Remaining |
| --- | ---: | --- | --- | ---: |
| C3 | $500 | U1:E1 | U2, U3, U4 | $170 |

The same credit is referenced each time. No additional credit records are created.

### Multiple credits and a card in one transaction

A $300 purchase uses $100 from C4, $150 from C5, and $50 on a card. The transaction contains three entries (other transaction metadata omitted):

```json
{
  "transactionId": "T4",
  "type": "Purchase",
  "entries": [
    {
      "entryId": "E1",
      "creditAccount": "AA Credits - PNC",
      "debitAccount": "PNC",
      "amount": 100,
      "usedCreditId": "C4"
    },
    {
      "entryId": "E2",
      "creditAccount": "AA Credits - PNC",
      "debitAccount": "PNC",
      "amount": 150,
      "usedCreditId": "C5"
    },
    {
      "entryId": "E3",
      "creditAccount": "Delta Amex",
      "debitAccount": "PNC",
      "amount": 50
    }
  ]
}
```

If C4 originally held $120 and a new $20 residual credit C6 is issued, C6 stores `createdFrom: "T4:E1"`. C4 then has a zero balance ($120 - $100 - $20), independently of the other payment sources.

## Balance views

The model can calculate outstanding credits by airline and funding account, individual credit balances and expiration dates, account receivables and payables, and discrepancies between accounting and credit inventory.

For reconciliation, compare the sum of remaining credit amounts (including expired balances still recorded in the ledger) with net accounting debits minus credits for the corresponding credit account. Available inventory excludes expired credits. Negative balances and missing references indicate data inconsistencies.
