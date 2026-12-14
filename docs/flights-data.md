# Flights data: proposal

Status: proposal. Nothing here is built yet.

Flights move off the "Flights" Google Sheet (Trips tab, read by the sheets
API) into the lists API, as items in the list `flights/tri`.

## Scope

- Flights only. The Credits ledger stays in the sheet.
- Cancelled flights are deleted, as they are today.
- The Flag ("I") column isn't carried over. It may come back later as a new
  attribute.
- The Miles tab and `miles/miles.json` can go away later, because distance
  can be computed from the airport lat/lon in `airports.json`.

## Flight item

There is one item per flight segment. Money is stored in integer cents,
dates as `YYYY-MM-DD`, and times as local `HH:MM` (24h) at the departure
airport.

| Field               | Type             | Notes                                            |
| ------------------- | ---------------- | ------------------------------------------------ |
| `id`                | string           | Flight ref, e.g. `2027-01-19-DL-BOS-JFK-0605`    |
| `date`              | date             | Local departure date                             |
| `sched_dep`         | time             | Scheduled departure, `HH:MM`                     |
| `airline`           | enum             | IATA airline code                                |
| `from`, `to`        | string           | IATA airport codes, must be in `airports.json`   |
| `status`            | enum             | `booked` · `flown`                               |
| `travel_type`       | enum             | `commute` · `travel`                             |
| `class_purchased`   | enum             | Cabin                                            |
| `class_flown`       | enum, nullable   | Cabin; null when it's the same as purchased      |
| `comp_upgrade`      | boolean          |                                                  |
| `upgrade_cert`      | string, nullable | e.g. `GUC`                                       |
| `usd_cents`         | integer          | Cash paid                                        |
| `points`            | integer          | Miles or points paid                             |
| `accruals`          | integer          | Miles earned                                     |
| `purchased_on`      | date, nullable   |                                                  |
| `credit_expires_on` | date, nullable   | Expiry of the credit if this ticket is cancelled |

The id has a fixed format (date, airline, from, to, departure time), so
re-importing gives the same ids. It's also the Flight Ref format the Credits
tab already uses, so flights can still be matched to credits.

### Derived, not stored

| Sheet column | Derived from                     |
| ------------ | -------------------------------- |
| Day          | weekday of `date`                |
| Year         | year of `date`                   |
| Advance days | `date` − `purchased_on`          |
| Flown (Y)    | `status = flown`                 |
| Miles        | great-circle distance of from/to |
| Cabin flown  | `class_flown ?? class_purchased` |

### Enums

- **airline:** AA, AC, AS, B6, BA, CI, DL, HA, KE, LH, NH, OZ, SQ, UA. This
  is checked in code next to the airline colors, so adding one is a one-line
  change.
- **cabin:** `economy` · `premium_economy` · `business` · `first`
- **travel_type:** `commute` · `travel`
- **status:** `booked` · `flown`

## How the page uses it

- **Upcoming:** `status = booked`, newest first.
- **Flown by year:** `status = flown`, grouped by the year of `date`.
- **Summary · Flown:** flown flights grouped by year, then travel type, then
  airline, showing the count and the sums of `usd_cents`, `points` and
  `accruals`. This is the same as the sheet's pivot table.
- **Summary · Upcoming:** the same grouping over booked flights. It covers
  all booked flights until the flag attribute is added.

At a few hundred flights, the page can load every item in one call
(`GET /flights/tri/items`) and do the grouping in the browser.

## Storage

The lists API (`https://lists.cloud.tridnguyen.com`) stores data in
Firestore, keeps it in list type `flights` with list name `tri`, and checks
the Auth0 token against the list's admins and editors. The fly site would
request tokens for that audience instead of the sheets API.

## Migration

1. **Import script:** read Trips from the sheets API, convert each row
   (dates to ISO, `$161.40` to `16140`, `Flown = Y` to `flown`, class names
   to enums), build the flight ref id, and send everything to
   `POST /flights/tri/items/bulk`. Make it a dry run by default and list the
   rows that don't convert. Because items with the same id are overwritten,
   it's safe to re-run.
2. **Switch the page:** have Flights read from the lists API, with the same
   table and summaries.
3. **Editing:** add and update flights through the lists API, and later from
   the page. From this point the sheet is no longer the source of truth.
4. **Freeze the sheet:** keep it read-only as an archive.
