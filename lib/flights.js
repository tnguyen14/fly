// Flights in the lists API: list type `flights`, name `tri`. Each item is one
// reservation; see docs/flights-data.md for the fields. The lists API stores
// items as given, so the enums and their display labels live here.

export const LISTS_API = "https://lists.cloud.tridnguyen.com";
export const FLIGHTS_ITEMS = "/flights/tri/items";

export const STATUSES = {
  open: "Open",
  booked: "Booked",
  intended: "Intended",
  flown: "Flown",
  cancelled: "Cancelled",
};
export const TRAVEL_TYPES = { commute: "Commute", travel: "Travel" };
export const CABINS = {
  economy: "Economy",
  premium_economy: "Premium Economy",
  business: "Business",
  first: "First",
};

// ---- Derived values (never stored) ----

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// YYYY-MM-DD as a UTC date, so the weekday doesn't shift with the time zone.
function utcDate(iso) {
  const m = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Date.UTC(m[1], m[2] - 1, m[3])) : null;
}

/** "Mon", "Tue", … for the reservation's date. */
export function dayOf(flight) {
  const d = utcDate(flight.date);
  return d ? DAY_NAMES[d.getUTCDay()] : "";
}

/** "2027" for the reservation's date. */
export const yearOf = (flight) => String(flight.date ?? "").slice(0, 4);

/** Monday of the reservation's week (Monday to Sunday), as YYYY-MM-DD. */
export function weekOf(flight) {
  const d = utcDate(flight.date);
  if (!d) return null;
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Cabin flown: class_flown, else class_purchased. */
export const cabinFlown = (flight) =>
  flight.class_flown ?? flight.class_purchased;

/** Newest first, by date then departure time, as the Trips sheet was. */
export const byNewest = (a, b) =>
  `${b.date} ${b.sched_dep}`.localeCompare(`${a.date} ${a.sched_dep}`);
