# Flights data

The Flights page reads flights from the lists API
(`https://lists.cloud.tridnguyen.com`), stored as items in the list with
type `flights` and name `tri`. Each item is one flight segment.

## Flight item

| Field               | Type    | Required | Example                      | Description                                                   |
| ------------------- | ------- | -------- | ---------------------------- | ------------------------------------------------------------- |
| `id`                | string  | yes      | `2027-01-19-DL-BOS-JFK-0605` | Flight ref (see [Item id](#item-id))                          |
| `date`              | string  | yes      | `2027-01-19`                 | Departure date, local to the departure airport, `YYYY-MM-DD`  |
| `sched_dep`         | string  | yes      | `06:05`                      | Scheduled departure time, local, 24-hour `HH:MM`              |
| `airline`           | string  | yes      | `DL`                         | IATA airline code of the operating carrier                    |
| `from`              | string  | yes      | `BOS`                        | IATA code of the departure airport                            |
| `to`                | string  | yes      | `JFK`                        | IATA code of the arrival airport                              |
| `status`            | enum    | yes      | `booked`                     | `booked` or `flown`                                           |
| `travel_type`       | enum    | yes      | `commute`                    | `commute` or `travel`                                         |
| `class_purchased`   | enum    | yes      | `economy`                    | Cabin booked (see [Cabins](#cabins))                          |
| `class_flown`       | enum    | no       | `premium_economy`            | Cabin flown, only when it differs from `class_purchased`      |
| `comp_upgrade`      | boolean | no       | `true`                       | Upgraded for free (complimentary upgrade)                     |
| `upgrade_cert`      | string  | no       | `GUC`                        | Certificate used for the upgrade                              |
| `usd_cents`         | integer | no       | `14740`                      | Cash paid for this segment, in cents                          |
| `points`            | integer | no       | `44200`                      | Miles or points paid for this segment                         |
| `accruals`          | integer | no       | `700`                        | Miles earned for this segment                                 |
| `purchased_on`      | string  | no       | `2026-11-29`                 | Purchase date, `YYYY-MM-DD`                                   |
| `credit_expires_on` | string  | no       | `2027-09-23`                 | Date the travel credit from this ticket expires, `YYYY-MM-DD` |

Optional fields are left out when they have no value, so they are never
stored as `null` or `""`. A missing number counts as 0.

Money is stored in cents so that sums come out exact.

### Item id

The id is made of the flight's date, airline, from, to and departure time:
`<date>-<airline>-<from>-<to>-<HHMM>`. It is unique, because one airline
doesn't fly the same route twice at the same minute, and you can read it
without looking up the item.

The catch is that the id changes when a schedule change or rebooking
changes any of those fields. That takes a delete and a create rather than an
update. Schedule changes are rare enough that the readable id is still worth
it.

### Cabins

`economy`, `premium_economy`, `business`, `first`

### Status

A flight is `booked` until it has been flown, and then it becomes `flown`.
When a flight is cancelled, its item is deleted.

## Derived values

These values are computed when they're needed and are never stored.

| Value        | From                                  |
| ------------ | ------------------------------------- |
| Day of week  | `date`                                |
| Year         | `date`                                |
| Advance days | `date` − `purchased_on`               |
| Cabin flown  | `class_flown`, else `class_purchased` |

## Reading and writing

All calls need an Auth0 access token with the audience
`https://lists.cloud.tridnguyen.com`, belonging to an admin or editor of the
list.

- **Read all:** `GET /flights/tri/items`. The page loads every flight in one
  call (a few hundred items), then sorts and groups them in the browser. That
  avoids Firestore composite indexes, which a filter combined with an order
  would need.
- **Add:** `POST /flights/tri/items`, with the full item including its `id`.
- **Update:** `PATCH /flights/tri/items/:id`, with only the changed fields,
  e.g. `{"status": "flown", "accruals": 700}`.
- **Delete:** `DELETE /flights/tri/items/:id`.
- **Bulk load:** `POST /flights/tri/items/bulk`, with an array of items. It
  overwrites any item that has the same id.

## Page views

- **Upcoming:** flights with `status = booked`, newest first.
- **Flown:** flights with `status = flown`, grouped by year, newest first.
- **Summary:** the Upcoming and Flown flights, each grouped by year, then
  `travel_type`, then `airline`. Each group shows the number of flights and
  the sums of `usd_cents`, `points` and `accruals`.

## Moving data from the Flights sheet

A one-time script reads the Trips tab through the sheets API
(`/flights/pending` and `/flights/completed`), converts each row and writes
all the flights with the bulk endpoint. It runs as a dry run first, which
lists the rows that don't convert. Because the bulk endpoint overwrites
items by id, the script can be run again safely.

| Sheet column    | Field               | Conversion                             |
| --------------- | ------------------- | -------------------------------------- |
| Date            | `date`              | `1/19/2027` → `2027-01-19`             |
| Sched. Dep.     | `sched_dep`         | `6:05 AM` → `06:05`                    |
| Airline         | `airline`           | as is                                  |
| From, To        | `from`, `to`        | as is                                  |
| Flown           | `status`            | `Y` → `flown`, blank → `booked`        |
| Travel type     | `travel_type`       | `Commute` → `commute`                  |
| Class Purchased | `class_purchased`   | `Premium Economy` → `premium_economy`  |
| Class Flown     | `class_flown`       | same; left out when equal to purchased |
| Comp. Upgrade   | `comp_upgrade`      | any value → `true`                     |
| Cert.           | `upgrade_cert`      | as is                                  |
| USD             | `usd_cents`         | `$147.40` → `14740`                    |
| Points          | `points`            | `44,200` → `44200`                     |
| Accruals        | `accruals`          | as is                                  |
| Purchase date   | `purchased_on`      | `11/29/2026` → `2026-11-29`            |
| Credit Expiry   | `credit_expires_on` | `9/23/2027` → `2027-09-23`             |
| Day             |                     | dropped (derived)                      |
| Advance days    |                     | dropped (derived)                      |

Once the page reads from the lists API, flights are added and updated there,
and the sheet is kept only as a read-only archive.
