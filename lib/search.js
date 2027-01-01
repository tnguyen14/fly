// The search of flights and of their transactions, by number, airport or flight
// date.
import { byIata } from "./common.js";
import { formatDate } from "./cells.js";

const plain = (s) => (s ?? "").replace(/[\s-]/g, "").toUpperCase();

/**
 * Whether the query matches one of the flights, or a number beside them.
 * Airport codes in it, as in "BOS", "BOS JFK" or "BOS 12/2", are where the
 * flight is from or to, in any order. The rest is part of a PNR or of another
 * number, or the start of the flight's date: 12/02/26, 12/2 or 12/02/2026.
 */
export function matchesSearch(query, flights, numbers = []) {
  const words = query.toUpperCase().split(/[\s→-]+/);
  const airports = words.filter((w) => byIata.has(w));
  const rest = words.filter((w) => !byIata.has(w)).join("");
  const found = flights.filter((f) =>
    airports.every((code) => code === f.from || code === f.to),
  );
  if (airports.length && (!found.length || !rest)) return found.length > 0;
  if (rest.includes("/")) {
    const date = rest.replace(/\/20(\d\d)$/, "/$1");
    return found.some((f) => {
      const padded = formatDate(f.date);
      return [padded, padded.replace(/\b0/g, "")].some((d) =>
        d.startsWith(date),
      );
    });
  }
  return [...numbers, ...found.map((f) => f.pnr)].some((number) =>
    plain(number).includes(rest),
  );
}
