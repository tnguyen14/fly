// One-off import of flights from the Google Sheet (via the sheets API) into
// the lists API (list `flights/tri`).
//
//   SHEETS_TOKEN=… node scripts/import-flights.js            # dry run
//   SHEETS_TOKEN=… LISTS_TOKEN=… node scripts/import-flights.js --write
//
// SHEETS_TOKEN: an access token for https://sheets.cloud.tridnguyen.com.
// LISTS_TOKEN: an access token for https://lists.cloud.tridnguyen.com (the
// Flights page shows one under "API token" once it reads from lists).
//
// A dry run prints what would be written and any rows that didn't convert
// cleanly, and saves the flights to flights-import.json. --write sends them
// with the lists bulk endpoint, which overwrites items with the same id, so
// it's safe to run again. Flights removed from the sheet are not deleted.
import { writeFile } from "node:fs/promises";
import { FLIGHTS_LIST, LISTS_API, fromSheetTrip } from "../lib/flights.js";

const SHEETS_API = "https://sheets.cloud.tridnguyen.com";
const write = process.argv.includes("--write");
const { SHEETS_TOKEN, LISTS_TOKEN } = process.env;

if (!SHEETS_TOKEN || (write && !LISTS_TOKEN)) {
  console.error(
    "Set SHEETS_TOKEN" +
      (write ? " and LISTS_TOKEN" : "") +
      ". See the top of this file.",
  );
  process.exit(1);
}

async function request(url, token, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (!res.ok)
    throw new Error(`${url} returned ${res.status}: ${await res.text()}`);
  return res.json();
}

const [pending, completed] = await Promise.all([
  request(`${SHEETS_API}/flights/pending`, SHEETS_TOKEN),
  request(`${SHEETS_API}/flights/completed`, SHEETS_TOKEN),
]);
const trips = [...pending, ...Object.values(completed).flat()];

const flights = new Map();
let problemCount = 0;
for (const trip of trips) {
  const { flight, problems } = fromSheetTrip(trip);
  if (flights.has(flight.id))
    problems.push(`duplicate flight ref ${flight.id}`);
  if (problems.length) {
    problemCount++;
    console.warn(
      `Skipped ${trip.Date} ${trip.Airline} ${trip.From}-${trip.To}: ${problems.join("; ")}`,
    );
    continue;
  }
  flights.set(flight.id, flight);
}

const items = [...flights.values()];
const count = (status) => items.filter((f) => f.status === status).length;
console.log(
  `${trips.length} sheet rows -> ${items.length} flights ` +
    `(${count("booked")} booked, ${count("flown")} flown), ${problemCount} skipped.`,
);

if (!write) {
  await writeFile("flights-import.json", JSON.stringify(items, null, 2) + "\n");
  console.log(
    "Dry run: saved flights-import.json. Run with --write to import.",
  );
} else {
  await request(`${LISTS_API}/${FLIGHTS_LIST}/items/bulk`, LISTS_TOKEN, {
    method: "POST",
    body: JSON.stringify(items),
  });
  console.log(`Wrote ${items.length} flights to ${LISTS_API}/${FLIGHTS_LIST}.`);
}
