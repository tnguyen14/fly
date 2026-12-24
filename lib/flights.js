// Flights in the lists API: list type `fly`, name `trips`. Each item is one
// reservation; see docs/flights-data.md for the fields. The lists API stores
// items as given, so the enums and their display labels live here.

export const LISTS_API = "https://lists.cloud.tridnguyen.com";
const FLIGHTS_ITEMS = "/fly/trips/items";
const OLD_FLIGHTS_ITEMS = "/flights/tri/items";

export const STATUSES = {
  watching: "Watching",
  booked: "Booked",
  flown: "Flown",
  cancelled: "Cancelled",
};
export const TRAVEL_TYPES = { commute: "Commute", travel: "Travel" };
export const TRAVEL_ICONS = { commute: "🏢", travel: "🧳" };
export const CABINS = {
  economy: "Economy",
  premium_economy: "Premium Economy",
  business: "Business",
  first: "First",
};
export const AIRLINES = {
  AA: "American",
  AC: "Air Canada",
  AK: "AirAsia",
  AS: "Alaska",
  AV: "Avianca",
  B6: "JetBlue",
  BA: "British Airways",
  CI: "China Airlines",
  DL: "Delta",
  HA: "Hawaiian",
  KE: "Korean Air",
  LH: "Lufthansa",
  MH: "Malaysia Airlines",
  NH: "ANA",
  OZ: "Asiana",
  SQ: "Singapore",
  UA: "United",
};

// Cabins show as short pills: [label, hue, saturation], muted so the airline
// pills stand out more.
export const CABIN_PILLS = {
  economy: ["Econ", 212, 0.8], // blue
  premium_economy: ["P. Econ", 140, 0.35], // soft green
  business: ["Biz", 45, 0.6], // gold
  first: ["First", 280, 0.35], // muted purple
};

// How a flight was upgraded, at most one per flight. The hue and saturation
// are for the choices in the edit form.
export const UPGRADES = {
  comp: { letter: "C", label: "Comp.", name: "Complimentary", color: [132, 1] },
  GUC: {
    letter: "G",
    label: "GUC",
    name: "Global Upgrade Certificate (GUC)",
    color: [271, 1],
  },
  RUC: {
    letter: "R",
    label: "RUC",
    name: "Regional Upgrade Certificate (RUC)",
    color: [212, 1],
  },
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

/** Newest first, by date then departure time, as the Trips sheet was. */
export const byNewest = (a, b) =>
  `${b.date} ${b.sched_dep}`.localeCompare(`${a.date} ${a.sched_dep}`);

/** Ticketed, not flown yet, and picked for travel. */
export const isIntended = (flight) =>
  flight.status === "booked" && flight.intended === true;

/** The id a new reservation gets, e.g. 2027-01-19-DL-BOS-JFK-0605. */
export const flightId = (f) =>
  [f.date, f.airline, f.from, f.to, f.sched_dep.replace(":", "")].join("-");

// ---- Lists API ----

async function request(token, path, { method = "GET", body } = {}) {
  const res = await fetch(LISTS_API + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) {
    const { message } = await res.json().catch(() => ({}));
    const error = new Error(message || `The lists API returned ${res.status}`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

async function getItems(token, path) {
  const items = await request(token, path);
  if (!Array.isArray(items)) throw new Error("Expected a list of flights");
  return items;
}

/** Every reservation, including cancelled ones. */
export const getFlights = (token) => getItems(token, FLIGHTS_ITEMS);

/** Every reservation in the old list, for copying (see copy-flights.js). */
export const getOldFlights = (token) => getItems(token, OLD_FLIGHTS_ITEMS);

/** Add many reservations at once, replacing any that have the same id. */
export const addFlights = (token, flights) =>
  request(token, `${FLIGHTS_ITEMS}/bulk`, { method: "POST", body: flights });

/** Add a reservation. Fails with status 409 if its id is already used. */
export const createFlight = (token, flight) =>
  request(token, FLIGHTS_ITEMS, { method: "POST", body: flight });

/**
 * Change some fields of a reservation. The API merges them into the stored
 * item, so a field is cleared by setting it to null, not by leaving it out.
 */
export const updateFlight = (token, id, changes) =>
  request(token, `${FLIGHTS_ITEMS}/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: changes,
  });
