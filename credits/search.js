// Search of the transactions on the Credits page, by the text their rows show
// and what they leave out: ticket, PNR, flight and credit numbers, and names of
// airlines and cities.
import { byIata, norm } from "../lib/common.js";
import { dollars, formatDate, travelLabel } from "../lib/cells.js";
import { AIRLINES } from "../lib/flights.js";

const amount = (cents) => dollars(cents).toFixed(2);
// A date as the page shows it, and as YYYY-MM-DD.
const date = (iso) => (iso ? [formatDate(iso), iso] : []);

const flightText = (f) => [
  ...date(f.date),
  f.from,
  f.to,
  `${f.from}-${f.to}`,
  ...[f.from, f.to].map((code) => byIata.get(code)?.[3]),
  f.airline,
  AIRLINES[f.airline],
  f.flight_number,
  `${f.airline}${f.flight_number ?? ""}`,
];

const creditText = (c) => [
  c.airline,
  AIRLINES[c.airline],
  amount(c.originalAmount),
  ...date(c.issuedDate),
  ...date(c.expirationDate),
];

/**
 * What can be found of each transaction, by its id: `words`, and the `numbers`
 * of tickets, credits and reservations. `flights` and `credits` are by id,
 * `typeLabel` and `accountLabel` give the names that the page shows.
 */
export function searchIndex(
  transactions,
  { flights, credits, createdBy, balances, typeLabel, accountLabel },
) {
  const indexed = (t) => {
    const booked = (t.flightRefs ?? []).map((id) => flights.get(id) ?? { id });
    const moved = t.entries.flatMap((e) => {
      const ref = `${t.id}:${e.entryId}`;
      const { before, after } = balances.uses.get(ref) ?? {};
      return {
        text: [
          amount(e.amount),
          accountLabel(e.credit),
          accountLabel(e.debit),
          before && amount(before),
          after && amount(after),
        ],
        credits: [
          credits.get(e.usedCreditId),
          ...(createdBy.get(ref) ?? []),
        ].filter(Boolean),
      };
    });
    const all = moved.flatMap((m) => m.credits);
    const notes = t.notes ?? "";
    const text = [
      ...date(t.date),
      typeLabel(t.type),
      travelLabel(t.purpose),
      t.points,
      notes,
      // Also the words that punctuation joins, such as "refund/credit".
      notes.replace(/[^\p{L}\p{N}]+/gu, " "),
      ...booked.flatMap((f) => (f.date ? flightText(f) : f.id)),
      ...moved.flatMap((m) => m.text),
      ...all.flatMap(creditText),
    ];
    return {
      words: norm(text.filter(Boolean).join(" ")).split(/\s+/),
      numbers: [
        t.ticketNumber,
        ...booked.map((f) => f.pnr),
        ...all.map((c) => c.creditNumber),
      ]
        .filter(Boolean)
        .map((n) => norm(String(n)).replace(/[\s-]/g, "")),
    };
  };
  return new Map(transactions.map((t) => [t.id, indexed(t)]));
}

/**
 * Whether every word of the query starts a word of an indexed transaction. A
 * number is also found by its last 4 or more characters.
 */
export function matches({ words, numbers }, query) {
  return norm(query)
    .split(/\s+/)
    .map((q) => q.replace(/[$,]/g, "").replace(/→/g, "-"))
    .filter((q) => /[\p{L}\p{N}]/u.test(q))
    .every((q) => {
      const number = q.replace(/-/g, "");
      return (
        words.some((w) => w.startsWith(q)) ||
        (number &&
          numbers.some(
            (n) =>
              n.startsWith(number) ||
              (number.length >= 4 && n.endsWith(number)),
          ))
      );
    });
}
