// Flight records, as stored in the lists API (list type `flights`, list name
// `tri`). Shared by the Flights page and scripts/import-flights.js.
//
// One item per flight segment. Only facts are stored; Day, Year and Advance
// days are worked out from them (see the helpers below). Cancelled flights
// are deleted, not kept.
//
// @typedef {Object} Flight
// @property {string} id           Flight ref, e.g. "2027-01-19-DL-BOS-JFK-0605"
//                                 (date, airline, from, to, departure time).
// @property {string} date         Local departure date, YYYY-MM-DD.
// @property {string} sched_dep    Scheduled local departure time, HH:MM (24h).
// @property {string} airline      IATA airline code, e.g. "DL".
// @property {string} from         IATA airport code.
// @property {string} to           IATA airport code.
// @property {"booked"|"flown"} status
// @property {"commute"|"travel"|null} travel_type
// @property {Cabin|null} class_purchased
// @property {Cabin|null} class_flown   Null when it's the same as purchased.
// @property {boolean} comp_upgrade
// @property {string|null} upgrade_cert e.g. "GUC".
// @property {number} usd_cents    Cash paid, in cents.
// @property {number} points       Award miles or points paid.
// @property {number} accruals     Miles earned.
// @property {string|null} purchased_on      YYYY-MM-DD.
// @property {string|null} credit_expires_on YYYY-MM-DD.
//
// @typedef {"economy"|"premium_economy"|"business"|"first"} Cabin

export const LISTS_API = "https://lists.cloud.tridnguyen.com";
export const FLIGHTS_LIST = "flights/tri";

export const STATUSES = ["booked", "flown"];
export const TRAVEL_TYPES = ["commute", "travel"];
export const CABINS = ["economy", "premium_economy", "business", "first"];

// ---- Derived fields ----

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// YYYY-MM-DD as a UTC date, so the weekday doesn't shift with the time zone.
function utcDate(iso) {
  const m = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Date.UTC(m[1], m[2] - 1, m[3])) : null;
}

/** "Mon", "Tue", … for the flight's date. */
export function dayOf(flight) {
  const d = utcDate(flight.date);
  return d ? DAY_NAMES[d.getUTCDay()] : "";
}

/** "2027" for the flight's date. */
export const yearOf = (flight) => String(flight.date ?? "").slice(0, 4);

/** Days between purchase and departure, or null. */
export function advanceDays(flight) {
  const flown = utcDate(flight.date);
  const bought = utcDate(flight.purchased_on);
  return flown && bought ? Math.round((flown - bought) / 86400000) : null;
}

/** Cabin actually flown: class_flown, else class_purchased. */
export const cabinFlown = (flight) =>
  flight.class_flown ?? flight.class_purchased;

/** Flight ref used as the item id. */
export const flightId = ({ date, airline, from, to, sched_dep }) =>
  [date, airline, from, to, String(sched_dep ?? "").replace(":", "")].join("-");

/** Newest first, by date then departure time. */
export const byNewest = (a, b) =>
  `${b.date} ${b.sched_dep}`.localeCompare(`${a.date} ${a.sched_dep}`);

// ---- Converting a Trips row from the Google Sheet ----

// "1/21/2027" -> "2027-01-21"
function isoDate(value) {
  const m = String(value ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
}

// "6:01 PM" -> "18:01"
function time24(value) {
  const m = String(value ?? "")
    .trim()
    .match(/^(\d{1,2}):(\d{2})\s*([AP]M)?$/i);
  if (!m) return null;
  let h = Number(m[1]) % (m[3] ? 12 : 24);
  if (m[3]?.toUpperCase() === "PM") h += 12;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

// "$1,234.56" -> 1234.56; blank -> 0
function number(value) {
  const n = parseFloat(String(value ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

const blank = (value) => String(value ?? "").trim() === "";
const text = (value) => (blank(value) ? null : String(value).trim());
const lower = (value) =>
  text(value)?.toLowerCase().replace(/\s+/g, "_") ?? null;

/**
 * Convert one row of the sheet's Trips tab (as the sheets API returns it,
 * keyed by header) to a Flight. Returns { flight, problems }, where problems
 * lists anything that didn't convert cleanly.
 */
export function fromSheetTrip(trip) {
  const problems = [];
  const flight = {
    date: isoDate(trip["Date"]),
    sched_dep: time24(trip["Sched. Dep."]),
    airline: text(trip["Airline"])?.toUpperCase() ?? null,
    from: text(trip["From"])?.toUpperCase() ?? null,
    to: text(trip["To"])?.toUpperCase() ?? null,
    status: text(trip["Flown"])?.toUpperCase() === "Y" ? "flown" : "booked",
    travel_type: lower(trip["Travel type"]),
    class_purchased: lower(trip["Class Purchased"] ?? trip["Class purchased"]),
    class_flown: lower(trip["Class Flown"]),
    comp_upgrade: !blank(trip["Comp. Upgrade"]),
    upgrade_cert: text(trip["Cert."]),
    usd_cents: Math.round(number(trip["USD"]) * 100),
    points: Math.round(number(trip["Points"])),
    accruals: Math.round(number(trip["Accruals"])),
    purchased_on: isoDate(trip["Purchase date"]),
    credit_expires_on: isoDate(trip["Credit Expiry"]),
  };
  // Same cabin as purchased is stored as null.
  if (flight.class_flown === flight.class_purchased) flight.class_flown = null;

  const check = (ok, message) => ok || problems.push(message);
  check(flight.date, `Date "${trip["Date"]}" isn't M/D/YYYY`);
  check(flight.sched_dep, `Sched. Dep. "${trip["Sched. Dep."]}" isn't a time`);
  check(
    /^[A-Z0-9]{2}$/.test(flight.airline ?? ""),
    `Airline "${trip["Airline"]}"`,
  );
  check(/^[A-Z]{3}$/.test(flight.from ?? ""), `From "${trip["From"]}"`);
  check(/^[A-Z]{3}$/.test(flight.to ?? ""), `To "${trip["To"]}"`);
  check(
    !flight.travel_type || TRAVEL_TYPES.includes(flight.travel_type),
    `Travel type "${trip["Travel type"]}"`,
  );
  for (const field of ["class_purchased", "class_flown"]) {
    check(
      !flight[field] || CABINS.includes(flight[field]),
      `${field} "${flight[field]}"`,
    );
  }
  for (const field of ["Purchase date", "Credit Expiry"]) {
    check(
      blank(trip[field]) || isoDate(trip[field]),
      `${field} "${trip[field]}" isn't M/D/YYYY`,
    );
  }

  return { flight: { id: flightId(flight), ...flight }, problems };
}
