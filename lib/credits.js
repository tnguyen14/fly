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

/** Change some fields of a transaction; null clears one. */
export const updateTransaction = (token, id, changes) =>
  request(token, `/fly/transactions/items/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: changes,
  });

/** Add a credit. Fails with status 409 if its id is already used. */
export const createCredit = (token, credit) =>
  request(token, "/fly/credits/items", { method: "POST", body: credit });

/** Change some fields of a credit; null clears one. */
export const updateCredit = (token, id, changes) =>
  request(token, `/fly/credits/items/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: changes,
  });

/** Delete a credit. Fails with status 404 if it isn't there. */
export const deleteCredit = (token, id) =>
  request(token, `/fly/credits/items/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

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

/**
 * What is left of the given credits in each pool, as [account, cents], largest
 * first. `remaining` is from creditBalances.
 */
export function creditTotals(credits, remaining) {
  const totals = new Map();
  for (const { id, airline, purpose } of credits) {
    const account = `assets:credit:${airline}:${purpose}`;
    totals.set(account, (totals.get(account) ?? 0) + remaining.get(id));
  }
  return [...totals].sort(([, a], [, b]) => b - a);
}

/**
 * What each flight cost, in cents, by id: what its transactions put on
 * `expenses:flight:*`, less what they took off. An entry of a transaction for
 * several flights says which one it is for in `flightRef`. An Exchange that
 * moves to another flight takes what the first one cost along. Flights with no
 * transactions aren't included, nor are those with an entry that could be for
 * another flight.
 */
export function flightPrices(transactions) {
  const prices = new Map();
  const unclear = new Set();
  const add = (id, cents) => prices.set(id, (prices.get(id) ?? 0) + cents);
  for (const { type, flightRefs, entries } of [...transactions].sort(
    byOldest,
  )) {
    if (!flightRefs?.length) continue;
    const [first, second] = flightRefs;
    const isMove = type === "Exchange" && flightRefs.length === 2;
    if (isMove) {
      add(second, prices.get(first) ?? 0);
      prices.set(first, 0);
    }
    for (const { credit, debit, amount, flightRef } of entries) {
      const id =
        flightRef ?? (isMove ? second : flightRefs.length === 1 && first);
      if (!id) flightRefs.forEach((ref) => unclear.add(ref));
      else if (debit.startsWith(EXPENSE)) add(id, amount);
      else if (credit.startsWith(EXPENSE)) add(id, -amount);
    }
  }
  for (const id of unclear) prices.delete(id);
  return prices;
}
const EXPENSE = "expenses:flight:";

export const CARD = "liabilities:card:delta-amex";
export const CASH = "assets:cash";
// The purpose that each funding account pays for.
const PAYS_FOR = {
  "assets:funding:pnc": "commute",
  "assets:funding:travel": "travel",
  "assets:funding:savings": "travel",
};
export const FUNDING = Object.keys(PAYS_FOR);

/**
 * What each purpose owes on the Delta Amex, in cents: its charges, less its
 * refunds, card corrections and Transfers to the card. Negative if it paid too
 * much. A Transfer between funding accounts settles credits, not the card, so
 * it only counts when it is part of a payment to the card.
 */
export function cardOwed(transactions) {
  const owed = { commute: 0, travel: 0 };
  for (const { type, purpose, entries } of transactions) {
    if (type !== "Transfer") {
      for (const { credit, debit, amount } of entries) {
        if (credit === CARD) owed[purpose] += amount;
        if (debit === CARD) owed[purpose] -= amount;
      }
    } else if (entries.some((e) => e.debit === CARD)) {
      for (const { credit, debit, amount } of entries) {
        if (debit !== CARD && !PAYS_FOR[debit]) continue;
        owed[PAYS_FOR[credit]] -= amount;
        if (PAYS_FOR[debit]) owed[PAYS_FOR[debit]] += amount;
      }
    }
  }
  return owed;
}
