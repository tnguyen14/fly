# Flight credit tracking — draft proposal

Status: Draft for discussion. No implementation or data migration is proposed in this PR.

## Goals

Preserve the existing financial ledger (purchases, cancellations, exchanges and transfers), track individual airline credits, trace their origins and redemptions, calculate outstanding balances and expiration dates, and reconcile credit inventory against accounting by airline and funding account. Avoid a third manually maintained movement table.

## Proposed model

### Transactions

One row per accounting entry/payment source, with a stable internal ID.

| Field | Type / meaning |
| --- | --- |
| transactionId | String, primary key |
| date | Calendar date, YYYY-MM-DD |
| type | Purchase, Cancel, Exchange, Transfer; Expire and Adjustment proposed |
| creditAccount | Source account, following existing ledger convention |
| debitAccount | Destination account |
| amount | Nonnegative exact monetary amount |
| currency | ISO currency code, initially USD |
| reservation | Optional confirmation code, string |
| flightRef | Optional reference to flight |
| eTicketNumber | Optional string, preserve leading zeros |
| usedCreditId | Nullable FK to Flight Credits |
| notes | Optional text |

A purchase funded by multiple credits or a card and a credit is recorded as multiple rows, as today. Each row references at most one consumed credit. A future optional booking/event ID can group related rows without changing their accounting meaning.

### Flight Credits

One row per issued credit instrument or separately identifiable issuance, not per use.

| Field | Type / meaning |
| --- | --- |
| creditId | Stable internal string, primary key |
| airline | Issuing airline code |
| creditNumber | Airline-issued identifier, string; nullable if unknown |
| fundingAccount | Account owning the value |
| issuedDate | Calendar date |
| expirationDate | Nullable calendar date, not inferred if unknown |
| originalAmount | Exact positive monetary amount at issuance |
| currency | ISO currency code |
| createdFrom | FK to issuing transaction; nullable for unresolved imported origins |
| notes | Optional text |
| remainingAmount | Derived, not edited |
| usedIn | Derived list of transaction IDs referencing this credit |
| status | Derived: available, consumed, expired or needs review |

Created From is a stored reference; Used In is a reverse lookup, not a comma-separated field to maintain. Use internal IDs rather than airline numbers as primary keys. Airline numbers may repeat or be unavailable. Monetary calculations should use integer minor units or exact decimals, not binary floating-point arithmetic.

## Relationships and balance calculation

- A transaction can create zero or more credits.
- A transaction row can consume at most one credit.
- A credit can be consumed by zero or more transaction rows.
- For a credit-funded purchase that creates residual credits, all residuals linked to that exact payment row are assumed to come from its usedCreditId. Do not link a residual to an unrelated cash/card row.
- A cancellation or exchange that creates fresh value without consuming an existing credit links its issued credit to the cancellation/exchange row.

For each credit:

    usedRows = transactions where usedCreditId == creditId
    remaining = originalAmount
                - sum(accounting amounts consuming this credit)
                - sum(original amounts of residual credits created from those consuming rows)

The second deduction closes the original instrument when a replacement is issued, without double-counting residual value at the account level. An unchanged credit number (United-style) has no replacement row and only the redeemed amount is deducted. Expiration alone changes availability, not the recorded nominal balance; if a write-off is booked, record an Expire transaction referencing the credit and include its amount in consumption. Adjustment semantics for upward corrections need a decision before implementation.

A negative remaining balance is a validation error, not silently clamped. A zero balance is consumed/closed. Positive balance with a known past expiration is expired; missing dates or ambiguous references are flagged for review.

## Worked examples (synthetic)

### American / Delta: residual credit receives a new identifier

Transactions (USD; DL credit account shown as DL-PNC):

| ID | Type | Credit account | Debit account | Amount | Used credit |
| --- | --- | --- | --- | ---: | --- |
| T1 | Cancel | PNC | DL-PNC | 250 | — |
| T2 | Purchase | DL-PNC | PNC | 180 | C1 |
| T3 | Purchase | DL-PNC | PNC | 70 | C2 |
| T4 | Purchase | Card | PNC | 130 | — |

Flight Credits:

| ID | Original | Created From | Used In (derived) | Remaining |
| --- | ---: | --- | --- | ---: |
| C1 | 250 | T1 | T2 | 0 |
| C2 | 70 | T2 | T3 | 0 |

After T2, C1 is zero (250 - 180 - 70); C2 holds 70. After T3 both are zero. T3 and T4 together fund a 200 flight. The accounting credit balance is 250 - 180 - 70 = 0.

### United: partial use retains the same credit number

| Transaction | Type | Amount | Used credit |
| --- | --- | ---: | --- |
| U1 | Cancel | 500 | — |
| U2 | Purchase | 100 | C3 |
| U3 | Purchase | 150 | C3 |
| U4 | Purchase | 80 | C3 |

C3 has originalAmount 500, createdFrom U1, derived usedIn [U2, U3, U4], and remainingAmount 170. No new credit is issued for partial use. Both accounting and inventory show 170.

### Multiple funding sources

A 300 purchase funded with two credits (100 and 150) and 50 on a card uses three transaction rows linked to the same booking. Each credit-funded row references its own credit. Any residual is linked to the specific row that generated it.

## Reconciliation and validation

Compare nominal credit inventory balances by airline, funding account and currency against net accounting debits minus credits for the same credit account. Separately report available and expired-but-not-written-off balances. Existing card receivables, reimbursements and account payable formulas remain independent of inventory.

Validate unique internal IDs, references, account/currency alignment, creation before use (allow same-day events), positive amounts, nonnegative balances, residual attribution, duplicate airline numbers requiring review, and discrepancies between accounting and inventory. Do not assume all airline policies follow the examples; represent actual issuance behavior.

## Migration and application integration

1. Assign stable transaction IDs to existing ledger rows, preserving source row references for audit.
2. Parse legacy composite credit labels into issue date, amount and expiration fields; preserve raw values for review when ambiguous.
3. Create one credit record per issuance and link createdFrom to its issuing row. Match usedCreditId using airline number, airline, chronology and context; do not blindly join on number alone.
4. Flag unknown origins, unmatched redemptions, possible duplicate or reused numbers, and unexplained amount differences. Do not invent data or silently correct the historical ledger.
5. Reconcile per account and validate sample lifecycles before cutover. Keep the old sheet unchanged during migration.
6. Consider a read-only signed-in credit inventory in fly first, followed by controlled editing through the existing authenticated Sheets API once its capabilities are confirmed.

The fly site is published through GitHub Pages; sign-in in browser code is not a data security boundary. Real transactions, credit numbers, reservation codes, tokens and spreadsheet identifiers must not be committed or bundled into static assets. Fetch private data only through an API that enforces authorization. Examples here are synthetic.

## Open questions

- Should the two tables remain in Google Sheets long-term, or become a backend data model?
- How should manual adjustments, refunds, expired credit write-offs, and changes in funding ownership be represented?
- Can a single airline operation combine credits into a residual whose source cannot be attributed to one payment row? If so, revisit an explicit movement/allocation table rather than encoding ambiguous lineage.
- How should airline-specific book-by versus travel-by deadlines and unknown expiration dates be represented?
- What API write/atomicity and concurrency guarantees are available when recording a purchase and its residual together?

## Acceptance criteria for future implementation

- Cancellation issues a credit and reconciles to the ledger.
- Replacement redemption closes the original and exposes only the residual.
- Repeated partial redemptions retain a single credit record and the correct balance.
- Mixed-payment purchases preserve per-source accounting and credit lineage.
- Expired credits are excluded from available inventory without hiding unreconciled nominal value.
- Invalid references, over-redemption and ambiguous historical data are surfaced.
- No private user data is included in the public site or repository.
