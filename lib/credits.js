// Airline credits and the transactions that create and use them, from the
// lists API; see docs/flight-credit-proposal.md for the fields.
import { request } from "./flights.js";

export const getCredits = (token) => request(token, "/fly/credits/items");
export const getTransactions = (token) =>
  request(token, "/fly/transactions/items");

/**
 * Each credit with its derived values: `remaining`, the transaction it came
 * `from`, the distinct transactions it is `usedIn` (oldest first), and its
 * `status`: available, used, expired, or overspent (an inconsistency).
 * `today` is YYYY-MM-DD.
 */
export function withBalances(credits, transactions, today) {
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const uses = new Map(); // credit id -> [{ transaction, entry }]
  for (const transaction of transactions)
    for (const entry of transaction.entries) {
      const id = entry.usedCreditId;
      if (!id) continue;
      if (!uses.has(id)) uses.set(id, []);
      uses.get(id).push({ transaction, entry });
    }
  // What was issued as new credits, by the entry that issued them.
  const issued = new Map();
  for (const c of credits)
    issued.set(
      c.createdFrom,
      (issued.get(c.createdFrom) ?? 0) + c.originalAmount,
    );

  return credits.map((credit) => {
    const used = uses.get(credit.id) ?? [];
    let remaining = credit.originalAmount;
    for (const { transaction, entry } of used)
      remaining -=
        entry.amount + (issued.get(`${transaction.id}:${entry.entryId}`) ?? 0);
    const expired = credit.expirationDate && credit.expirationDate < today;
    return {
      ...credit,
      remaining,
      from: byId.get(String(credit.createdFrom ?? "").split(":")[0]),
      usedIn: [...new Set(used.map((u) => u.transaction))].sort((a, b) =>
        a.date.localeCompare(b.date),
      ),
      status:
        remaining < 0
          ? "overspent"
          : remaining === 0
            ? "used"
            : expired
              ? "expired"
              : "available",
    };
  });
}
