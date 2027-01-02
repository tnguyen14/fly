# Flights data

A proposed structure for storing flights in the lists API
(`https://lists.cloud.tridnguyen.com`), as items in the list with type
`fly` and name `trips`. Each item is one reservation, usually a one-way
trip, which can include connecting flights.

## Flight item

| Field                 | Type         | Required | Example                      | Description                                                     |
| --------------------- | ------------ | -------- | ---------------------------- | --------------------------------------------------------------- |
| `id`                  | string       | yes      | `2027-01-19-DL-BOS-JFK-0605` | Flight ref (see [Item id](#item-id))                            |
| `date`                | string       | yes      | `2027-01-19`                 | Date of the first departure, local to its airport, `YYYY-MM-DD` |
| `sched_dep`           | string       | yes      | `06:05`                      | Scheduled time of the first departure, local, 24-hour `HH:MM`   |
| `airline`             | `Airline`    | yes      | `DL`                         | Airline the reservation is with                                 |
| `flight_number`       | string       | no       | `2105`                       | Number of the first flight, without the airline code            |
| `pnr`                 | string       | no       | `JEAQ3N`                     | Reservation code (PNR) from the airline                         |
| `from`                | `Airport`    | yes      | `BOS`                        | Origin airport                                                  |
| `to`                  | `Airport`    | yes      | `JFK`                        | Final destination airport                                       |
| `status`              | `Status`     | yes      | `booked`                     | Reservation status                                              |
| `intended`            | boolean      | no       | `true`                       | Picked for travel, only for `booked` reservations               |
| `monitoring`          | boolean      | no       | `true`                       | Being monitored, only for `open` or `booked` reservations       |
| `travel_type`         | `TravelType` | yes      | `commute`                    | Purpose of the trip                                             |
| `class_purchased`     | `Cabin`      | yes      | `economy`                    | Cabin booked                                                    |
| `class_flown`         | `Cabin`      | no       | `premium_economy`            | Cabin flown, only when it differs from `class_purchased`        |
| `upgrade`             | `Upgrade`    | no       | `GUC`                        | How the flight was upgraded, left out when it wasn't            |
| `usd_cents`           | integer      | no       | `14740`                      | Cash paid, in cents, until the flight has transactions          |
| `reference_usd_cents` | integer      | no       | `14740`                      | Price to compare current fares with, in cents                   |
| `points`              | integer      | no       | `44200`                      | Miles or points paid for the reservation                        |
| `accruals`            | integer      | no       | `700`                        | Miles earned for the reservation                                |
| `purchased_on`        | string       | no       | `2026-11-29`                 | Purchase date, `YYYY-MM-DD`                                     |
| `credit_expires_on`   | string       | no       | `2027-09-23`                 | Date the travel credit from this ticket expires, `YYYY-MM-DD`   |

Money is stored in integer cents.

### Item id

The id is made of the reservation's date, airline, from, to and departure
time: `<date>-<airline>-<from>-<to>-<HHMM>`.

The id is set once, when the item is created. A schedule change updates
`sched_dep` (or `date`) on the same item, so afterwards the id can show the
original departure time.

Booking a flight again after cancelling it adds a new item, since each item is
one reservation. Its id ends in `-2`, then `-3` and so on, such as
`2027-01-19-DL-BOS-JFK-0605-2`. The cancelled item stays as it is, with its own
`pnr`, for the transactions that refer to it.

## Enums

Fields typed with an enum take one of these values. The lists API stores
items as given and doesn't check them, so the enums are defined in the fly
code, which checks values before writing and maps them to display labels.

### `Airline`

IATA codes of the airlines flown. Flying a new airline means adding its code
here first.

| Value | Airline           |
| ----- | ----------------- |
| `AA`  | American          |
| `AC`  | Air Canada        |
| `AF`  | Air France        |
| `AK`  | AirAsia           |
| `AM`  | Aeromexico        |
| `AS`  | Alaska            |
| `AV`  | Avianca           |
| `B6`  | JetBlue           |
| `BA`  | British Airways   |
| `CI`  | China Airlines    |
| `DL`  | Delta             |
| `HA`  | Hawaiian          |
| `KE`  | Korean Air        |
| `LH`  | Lufthansa         |
| `MH`  | Malaysia Airlines |
| `NH`  | ANA               |
| `OZ`  | Asiana            |
| `SQ`  | Singapore         |
| `UA`  | United            |
| `VN`  | Vietnam Airlines  |

### `Airport`

IATA airport codes. The values are the codes in `airports.json`, the
airport list the site already uses, rather than a list kept by hand.

### `Status`

| Value       | Meaning                 |
| ----------- | ----------------------- |
| `open`      | Not ticketed yet        |
| `booked`    | Ticketed, not flown yet |
| `flown`     | Flown                   |
| `cancelled` | Cancelled               |

Ticketing changes `open` to `booked`, and `booked` becomes `flown`
after travel.
When a flight is cancelled, its status becomes `cancelled` and the item is
kept, so transactions can reference it.

### Intended

`intended` is a separate yes/no on a `booked` reservation: ticketed and
currently picked for travel. It can be switched on and off as plans change
without changing the status. It isn't stored on other statuses (sent as
`null` when a reservation stops being `booked`).

### Monitoring

`monitoring` is a separate yes/no on an `open` or `booked` reservation that is
being monitored. It can be switched on and off without changing the status,
and stays on when an `open` reservation is `booked`. It isn't stored on other
statuses (sent as `null` when a reservation is flown or cancelled).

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

### `Upgrade`

| Value  | Meaning                      |
| ------ | ---------------------------- |
| `comp` | Complimentary upgrade        |
| `GUC`  | Global Upgrade Certificate   |
| `RUC`  | Regional Upgrade Certificate |

## Derived values

These values are computed when they're needed and are never stored.

| Value        | From                                  |
| ------------ | ------------------------------------- |
| Day of week  | `date`                                |
| Year         | `date`                                |
| Advance days | `date` − `purchased_on`               |
| Cabin flown  | `class_flown`, else `class_purchased` |
