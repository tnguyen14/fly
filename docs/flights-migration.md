# Flights migration

The script moves the existing flights from the Trips tab of
the "Flights" Google Sheet into the `flights/tri` list, in the structure
described in [flights-data.md](flights-data.md).

Each Trips row represents one reservation, including any connections.
Use the first departure and final destination.

## Running the migration

Run `node --use-env-proxy scripts/migrate-flights.js` with Node 24.5 or newer.
Only `SHEETS_TOKEN` is needed for the dry run. Keep the generated JSON private.
After reviewing the report and getting approval, append `--write` and supply
`LISTS_TOKEN`. The script fetches the rows again and refuses to write if
any are rejected or the converted items differ from the saved dry run.
It reads the destination back and checks every item after the bulk write.

## Approach

A one-time Node script, `scripts/migrate-flights.js`, does the move in three
steps:

1. **Read.** Fetch the Trips rows from the sheets API (`/flights/pending` and
   `/flights/completed`). The API already returns each row keyed by its
   column header and skips rows that have no date, airline, route or
   departure time.
2. **Convert.** Turn each row into a flight item (see
   [Column mapping](#column-mapping)) and check it against the data
   structure. A row that fails a check is rejected with the reason, and
   nothing is guessed.
3. **Write.** Send every converted item in one call to
   `POST /flights/tri/items/bulk`.

The script runs as a dry run by default. A dry run writes the converted
items to `flights-migration.json` and prints a report, but sends nothing.
`--write` sends the items.

The bulk endpoint replaces items that have the same id. Running the script
again therefore updates the same items instead of adding copies, so the
migration can be repeated until the report is clean.

## Column mapping

| Sheet column    | Field               | Conversion                                                          |
| --------------- | ------------------- | ------------------------------------------------------------------- |
| Date            | `date`              | `1/19/2027` → `2027-01-19`                                          |
| Sched. Dep.     | `sched_dep`         | `6:05 AM` → `06:05`                                                 |
| Airline         | `airline`           | must be an `Airline` value                                          |
| PNR             | `pnr`               | omit when blank or the column is absent                             |
| From, To        | `from`, `to`        | must be codes in `airports.json`                                    |
| Flown, Flag     | `status`            | Flown `Y` → `flown`, otherwise Flag `I` → `intended`, else `booked` |
| Travel type     | `travel_type`       | `Commute` → `commute`, `Travel` → `travel`                          |
| Class Purchased | `class_purchased`   | `Premium Economy` → `premium_economy`                               |
| Class Flown     | `class_flown`       | same as above; left out when equal to purchased                     |
| Comp. Upgrade   | `comp_upgrade`      | any value → `true`; blank → left out                                |
| Cert.           | `upgrade_cert`      | as is; blank → left out                                             |
| USD             | `usd_cents`         | `$1,147.40` → `114740`; blank → left out                            |
| Points          | `points`            | `44,200` → `44200`; blank → left out                                |
| Accruals        | `accruals`          | `1,000` → `1000`; blank → left out                                  |
| Purchase date   | `purchased_on`      | `11/29/2026` → `2026-11-29`; blank → left out                       |
| Credit Expiry   | `credit_expires_on` | `9/23/2027` → `2027-09-23`; blank → left out                        |

`id` is built from the converted `date`, `airline`, `from`, `to` and
`sched_dep`.

The Day and Advance days columns aren't copied, because both are derived.
Trips contains ticketed reservations, so no row becomes `open`.

## Report

The API filters incomplete rows and omits sheet row numbers. Compare the
reported totals against the sheet to check coverage.

The dry run prints:

- **Rejected rows:** the API group and position, its date and route, and why it was
  rejected. Examples are an unknown airline, an airport not in
  `airports.json`, a date or time that doesn't parse, an unknown cabin or
  travel type, or a Flown value other than `Y` or blank.
- **Duplicate ids:** two rows that produce the same id. Both are rejected,
  since writing them would keep only one.
- **Booked or intended flights in the past:** rows not marked flown whose date has
  passed. They are listed so they can be marked
  flown in the sheet first.
- **Totals:** for each year and status, the number of flights and the sums
  of USD, Points and Accruals. These should match the sheet's pivot tables.

Rejected rows are fixed in the sheet and the dry run is repeated until
there are none.

## Cutover

1. Run dry runs and fix the sheet until the report has no rejected rows or
   duplicates and the totals match the pivot tables.
2. Stop editing the sheet.
3. Run with `--write`.
4. Read the list back (`GET /flights/tri/items`) and compare its count and
   totals with the dry run.
5. From then on, flights are changed only in the list. The sheet stays as a
   read-only archive.

## Credentials

The script needs two Auth0 access tokens, passed as environment variables.
`SHEETS_TOKEN` is for `https://sheets.cloud.tridnguyen.com`, to read the
sheet. `LISTS_TOKEN` is for `https://lists.cloud.tridnguyen.com`, and must
belong to an admin or editor of `flights/tri`, to write. Neither is stored
in the repo.
