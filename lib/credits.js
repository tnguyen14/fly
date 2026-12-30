// Airline credits and the transactions that create and use them, from the
// lists API; see docs/flight-credit-proposal.md for the fields.
import { request } from "./flights.js";

export const getCredits = (token) => request(token, "/fly/credits/items");
export const getTransactions = (token) =>
  request(token, "/fly/transactions/items");

/** Add a transaction. Fails with status 409 if its id is already used. */
export const createTransaction = (token, transaction) =>
  request(token, "/fly/transactions/items", {
    method: "POST",
    body: transaction,
  });

/** Change some fields of a transaction. `entries` are replaced as a whole. */
export const updateTransaction = (token, id, changes) =>
  request(token, `/fly/transactions/items/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: changes,
  });

/** Its points. They were on an entry before credits/move-points.js runs. */
export const transactionPoints = ({ points, entries }) =>
  points ?? entries.reduce((n, e) => n + (e.points ?? 0), 0);

/** Add a credit. Fails with status 409 if its id is already used. */
export const createCredit = (token, credit) =>
  request(token, "/fly/credits/items", { method: "POST", body: credit });

/** Oldest first. Ids count up, so they order the transactions of one day. */
export const byOldest = (a, b) =>
  a.date.localeCompare(b.date) || idNumber(a) - idNumber(b);
const idNumber = (t) => Number(t.id.replace("tr-", ""));

/**
 * The balances of each credit over time. An entry that uses a credit takes its
 * amount and what it issues as new credits. `createdBy` has the credits by the
 * entry that created them, `tr-1:1`. Returns
 * - `uses`: what the used credit had `before` and `after` each entry, by entry
 * - `latest`: the last entry that created or used each credit, by credit id
 * - `remaining`: what is left of each credit now, by credit id
 */
export function creditBalances(credits, transactions, createdBy) {
  const remaining = new Map(credits.map((c) => [c.id, c.originalAmount]));
  const latest = new Map(credits.map((c) => [c.id, c.createdFrom]));
  const uses = new Map();
  for (const t of [...transactions].sort(byOldest))
    for (const { entryId, usedCreditId, amount } of t.entries) {
      if (!remaining.has(usedCreditId)) continue;
      const ref = `${t.id}:${entryId}`;
      const issued = createdBy.get(ref) ?? [];
      const before = remaining.get(usedCreditId);
      const after = issued.reduce(
        (n, c) => n - c.originalAmount,
        before - amount,
      );
      uses.set(ref, { before, after });
      latest.set(usedCreditId, ref);
      remaining.set(usedCreditId, after);
    }
  return { uses, latest, remaining };
}
