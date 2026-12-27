// Airline credits and the transactions that create and use them, from the
// lists API; see docs/flight-credit-proposal.md for the fields.
import { request } from "./flights.js";

export const getCredits = (token) => request(token, "/fly/credits/items");
export const getTransactions = (token) =>
  request(token, "/fly/transactions/items");

/**
 * What is left of each credit, by its id: its original amount, less what
 * entries used of it and what was issued as new credits from those entries.
 * `createdBy` has the credits by the entry that created them, `tr-1:1`.
 */
export function remainingAmounts(credits, transactions, createdBy) {
  const remaining = new Map(credits.map((c) => [c.id, c.originalAmount]));
  for (const t of transactions)
    for (const { entryId, usedCreditId, amount } of t.entries) {
      if (!remaining.has(usedCreditId)) continue;
      const issued = createdBy.get(`${t.id}:${entryId}`) ?? [];
      const used = issued.reduce((n, c) => n + c.originalAmount, amount);
      remaining.set(usedCreditId, remaining.get(usedCreditId) - used);
    }
  return remaining;
}
