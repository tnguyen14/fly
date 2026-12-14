# Flights data

The Flights page reads flights from the lists API
(`https://lists.cloud.tridnguyen.com`), stored as items in the list with
type `flights` and name `tri`. Each item is one flight segment.

## Flight item

| Field               | Type         | Required | Example                      | Description                                                   |
| ------------------- | ------------ | -------- | ---------------------------- | ------------------------------------------------------------- |
| `id`                | string       | yes      | `2027-01-19-DL-BOS-JFK-0605` | Flight ref (see [Item id](#item-id))                          |
| `date`              | string       | yes      | `2027-01-19`                 | Departure date, local to the departure airport, `YYYY-MM-DD`  |
| `sched_dep`         | string       | yes      | `06:05`                      | Scheduled departure time, local, 24-hour `HH:MM`              |
| `airline`           | `Airline`    | yes      | `DL`                         | Operating carrier                                             |
| `from`              | string       | yes      | `BOS`                        | IATA code of the departure airport                            |
| `to`                | string       | yes      | `JFK`                        | IATA code of the arrival airport                              |
| `status`            | `Status`     | yes      | `booked`                     | Whether the flight has been flown                             |
| `travel_type`       | `TravelType` | yes      | `commute`                    | Purpose of the trip                                           |
| `class_purchased`   | `Cabin`      | yes      | `economy`                    | Cabin booked                                                  |
| `class_flown`       | `Cabin`      | no       | `premium_economy`            | Cabin flown, only when it differs from `class_purchased`      |
| `comp_upgrade`      | boolean      | no       | `true`                       | Upgraded for free (complimentary upgrade)                     |
| `upgrade_cert`      | string       | no       | `GUC`                        | Certificate used for the upgrade                              |
| `usd_cents`         | integer      | no       | `14740`                      | Cash paid for this segment, in cents                          |
| `points`            | integer      | no       | `44200`                      | Miles or points paid for this segment                         |
| `accruals`          | integer      | no       | `700`                        | Miles earned for this segment                                 |
| `purchased_on`      | string       | no       | `2026-11-29`                 | Purchase date, `YYYY-MM-DD`                                   |
| `credit_expires_on` | string       | no       | `2027-09-23`                 | Date the travel credit from this ticket expires, `YYYY-MM-DD` |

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

## Enums

Fields typed with an enum take one of these values.

### `Airline`

IATA codes of the airlines flown. Flying a new airline means adding its code
here first.

| Value | Airline         |
| ----- | --------------- |
| `AA`  | American        |
| `AC`  | Air Canada      |
| `AS`  | Alaska          |
| `B6`  | JetBlue         |
| `BA`  | British Airways |
| `CI`  | China Airlines  |
| `DL`  | Delta           |
| `HA`  | Hawaiian        |
| `KE`  | Korean Air      |
| `LH`  | Lufthansa       |
| `NH`  | ANA             |
| `OZ`  | Asiana          |
| `SQ`  | Singapore       |
| `UA`  | United          |

### `Status`

| Value    | Meaning                   |
| -------- | ------------------------- |
| `open`   | Planned, not ticketed yet |
| `booked` | Ticketed, not flown yet   |
| `flown`  | Flown                     |

A flight goes from `open` to `booked` once it's ticketed, and then to `flown`.
When a flight is cancelled, its item is deleted.

### `TravelType`

| Value     | Meaning            |
| --------- | ------------------ |
| `commute` | Commuting for work |
| `travel`  | Any other trip     |

### `Cabin`

| Value             | Meaning         |
| ----------------- | --------------- |
| `economy`         | Economy         |
| `premium_economy` | Premium Economy |
| `business`        | Business        |
| `first`           | First           |

## Derived values

These values are computed when they're needed and are never stored.

| Value        | From                                  |
| ------------ | ------------------------------------- |
| Day of week  | `date`                                |
| Year         | `date`                                |
| Advance days | `date` − `purchased_on`               |
| Cabin flown  | `class_flown`, else `class_purchased` |
