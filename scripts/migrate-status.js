// One-time change of the stored flights to the statuses in
// docs/flights-data.md: `intended` becomes `booked` with `intended: true`,
// and `open` becomes `watching`. Other fields and flights aren't touched, and
// running it again changes nothing.
//
// LISTS_TOKEN=… node scripts/migrate-status.js [--write]
import { getFlights, updateFlight } from "../lib/flights.js";

const CHANGES = {
  intended: { status: "booked", intended: true },
  open: { status: "watching" },
};
const outdated = (flights) => flights.filter((f) => f.status in CHANGES);

async function main(args) {
  if (args.length && (args.length !== 1 || args[0] !== "--write"))
    throw Error("Expected no arguments or --write");
  const token = process.env.LISTS_TOKEN;
  if (!token) throw Error("Missing LISTS_TOKEN");
  const flights = outdated(await getFlights(token));
  for (const f of flights)
    console.log(f.id, f.status, "→", JSON.stringify(CHANGES[f.status]));
  if (!args.length) {
    console.log(`Dry run: ${flights.length} to change. Run with --write.`);
    return;
  }
  for (const f of flights) await updateFlight(token, f.id, CHANGES[f.status]);
  const left = outdated(await getFlights(token)).length;
  if (left) throw Error(`${left} flights still have an old status`);
  console.log(`Changed ${flights.length} flights.`);
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
