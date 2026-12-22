# Adding and editing flights

A proposal for adding and editing flights from the Flights page. The items
are stored in the lists API as described in
[flights-data.md](flights-data.md). Design mockups (laptop and phone):
https://claude.ai/artifact/T5SUEn5o4FDXZN9XKzZr3x

## Where it opens

- **Add flight**: a button next to the Flights heading opens an empty form.
- **Edit**: clicking a row in the flights table, or its pencil button, opens
  the same form filled in for that reservation. The row stays highlighted
  while it's being edited.
- On a laptop the form is a panel on the right, and the table stays in view.
  While it's open, the Summary sidebar moves below the table. On a phone the
  form takes the whole screen, with Cancel and Save at the top.

## The form

The fields, in order. Labels match the flights table where it has the same
column.

| Field                      | Input                                                  | Stored as                      |
| -------------------------- | ------------------------------------------------------ | ------------------------------ |
| Status                     | Segmented buttons: Watching, Booked, Flown             | `status`                       |
| Intended                   | Checkbox, shown only when the status is Booked         | `intended`                     |
| PNR, USD                   | Side by side: text (upper case), amount in dollars     | `pnr`, `usd_cents`             |
| Date, Departs (local)      | Side by side: date, 24-hour time                       | `date`, `sched_dep`            |
| Airline, Flight no.        | Side by side: `Airline` dropdown, number               | `airline`, `flight_number`     |
| From, To                   | Side by side: airport pickers, see below               | `from`, `to`                   |
| Travel type                | Two buttons: 🏢 Commute, 🧳 Travel                     | `travel_type`                  |
| Cabin purchased            | Cabin pills (Econ, P. Econ, Biz, First)                | `class_purchased`              |
| Cabin flown                | Cabin pills, same as purchased until another is picked | `class_flown`                  |
| Comp. upgrade, Certificate | Shown only when Cabin flown differs from purchased     | `comp_upgrade`, `upgrade_cert` |
| Points, Accruals           | Side by side: whole numbers                            | `points`, `accruals`           |
| Purchased on               | Date, today by default for a new flight                | `purchased_on`                 |
| Credit expires             | Date                                                   | `credit_expires_on`            |

- **From and To** take only values of the `Airport` enum, the codes in
  `airports.json`. Typing a code or a city name lists matching airports; the
  field shows the airport pill and city. For a reservation with
  connections, From is the first departure and To the final destination.
- **Cabin flown** follows Cabin purchased until a different cabin is picked.
  `class_flown` is only stored when it differs, as the spec says.
- **USD** is typed in dollars and stored in cents.
- **Cancel reservation…** at the bottom of the edit form sets the status to
  `cancelled` after a confirmation. The reservation then drops out of the
  list, as cancelled ones are hidden.
- On a phone, **Save and add return** saves and opens a new form with From
  and To swapped, keeping the airline, travel type and PNR.

## Saving

- **Add**: `POST /flights/tri/items`. The id
  (`<date>-<airline>-<from>-<to>-<HHMM>`) is built from the form and shown
  above it before saving. The API answers 409 when that id already exists;
  the form then offers to open the existing reservation.
- **Edit**: `PATCH /flights/tri/items/<id>` with only the fields that
  changed. The id never changes; a schedule change updates `date` or
  `sched_dep`.
- **Clearing a field** sends `null`. The API merges a PATCH into the stored
  item, so leaving a field out would keep its old value. The page already
  treats `null` as empty.
- Enum values (`Airline`, `Airport`, `Status`, `TravelType`, `Cabin`) are
  checked against `lib/flights.js` and `airports.json` before writing.
- After a save, the table and summaries update from the saved item without
  reloading the page.

The lists API already allows `PATCH` and `DELETE` from tridnguyen.com, so it
needs no changes.

## Follow-ups

These come with the implementation, not this proposal:

- Existing items: `status: "intended"` becomes `status: "booked"` with
  `intended: true`, and `status: "open"` becomes `status: "watching"`.
- `lib/flights.js` and `main.js` switch to the new statuses and read
  `intended` for the Intended summary and the Status column.
