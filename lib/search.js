// The search of flights and of their transactions, by number or flight date.
import { formatDate } from "./cells.js";

const plain = (s) => (s ?? "").replace(/[\s-]/g, "").toUpperCase();

/**
 * Whether part of the PNR of one of the flights, or of another number, is the
 * query, or the date of a flight starts with it: 12/02/26, 12/2 or 12/02/2026.
 */
export function matchesSearch(query, flights, numbers = []) {
  if (query.includes("/")) {
    const date = query.replace(/\/20(\d\d)$/, "/$1");
    return flights.some((f) => {
      const padded = formatDate(f.date);
      return [padded, padded.replace(/\b0/g, "")].some((d) =>
        d.startsWith(date),
      );
    });
  }
  return [...numbers, ...flights.map((f) => f.pnr)].some((number) =>
    plain(number).includes(plain(query)),
  );
}
