// Turns what the transaction form has into the transactions and credits to
// store, and back (see docs/flight-credit-proposal.md). Entries in the form are
// as entry-form.js gives them. Those of a stored transaction also have it as
// `stored`: `{ entry, credit }`, with the credit it created, if any.
import { creditBalances } from "../lib/credits.js";
import { CARD, CASH, FUNDING } from "./entry-form.js";

/** Whether its entries take money back from a flight, instead of paying it. */
export const isRefundType = (type) => type === "Cancel" || type === "Exchange";

export const nextId = (prefix, items) =>
  Math.max(0, ...items.map((i) => Number(i.id.slice(prefix.length)) || 0)) + 1;

// Text that is the same for the same content, whatever order its keys are in.
// A field that is null was cleared, so it is the same as one that isn't there.
export const canonical = (value) =>
  JSON.stringify(value ?? null, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([, field]) => field != null)
            .sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );

function toStoredEntry(entryId, entry, type, purpose) {
  const { account, to, credit, amount } = entry;
  const expense = `expenses:flight:${purpose}`;
  return {
    entryId,
    ...(isRefundType(type)
      ? { credit: expense, debit: account }
      : { credit: account, debit: to ?? expense }),
    amount,
    ...(credit && { usedCreditId: credit.id }),
  };
}

const toStoredCredit = (id, issued, date, createdFrom) => ({
  id,
  creditId: id,
  airline: issued.airline,
  purpose: issued.purpose,
  ...(issued.creditNumber && { creditNumber: issued.creditNumber }),
  issuedDate: date,
  ...(issued.expirationDate && { expirationDate: issued.expirationDate }),
  originalAmount: issued.amount,
  createdFrom,
});

/** A new transaction, and the credits it issues. A Transfer has no `flight`. */
export function buildTransaction(values, { transactions, credits }) {
  const { type, flight, date, ticketNumber, points, notes } = values;
  const id = `tr-${nextId("tr-", transactions)}`;
  const purpose = flight?.travel_type;
  let number = nextId("cr-", credits);
  const transaction = {
    id,
    transactionId: id,
    date,
    type,
    entries: values.entries.map((e, i) =>
      toStoredEntry(i + 1, e, type, purpose),
    ),
    ...(flight && { purpose, flightRefs: [flight.id] }),
    ...(points && { points }),
    ...(ticketNumber && { ticketNumber }),
    ...(notes && { notes }),
  };
  return {
    transaction,
    credits: values.entries.flatMap(({ issued }, i) =>
      issued
        ? [toStoredCredit(`cr-${number++}`, issued, date, `${id}:${i + 1}`)]
        : [],
    ),
  };
}

/** The credits that a transaction created. */
export const createdCredits = ({ id }, credits) =>
  credits.filter((c) => c.createdFrom?.startsWith(`${id}:`));

/**
 * What there is to use when editing a transaction:
 * - `remaining`: what each credit would have left without it, by id
 * - `used`: how much of each credit it created was used since, by id
 */
export function editBalances(transaction, { transactions, credits }) {
  const balances = (list, all) =>
    creditBalances(
      list,
      all,
      Map.groupBy(list, (c) => c.createdFrom),
    ).remaining;
  const created = createdCredits(transaction, credits);
  const all = balances(credits, transactions);
  return {
    remaining: balances(
      credits.filter((c) => !created.includes(c)),
      transactions.filter((t) => t.id !== transaction.id),
    ),
    used: new Map(created.map((c) => [c.id, c.originalAmount - all.get(c.id)])),
  };
}

// Whether the entry form can show an entry. If not, it stays as it is.
function canEdit({ type, purpose }, entry, created, used, left) {
  const { credit, debit, usedCreditId, foreignAmount } = entry;
  const expense = `expenses:flight:${purpose}`;
  if (foreignAmount || created.length > 1) return false;
  const [issued] = created;
  if (type === "Purchase")
    return (
      debit === expense &&
      (used
        ? !issued || left === 0
        : !usedCreditId && !issued && [CARD, CASH].includes(credit))
    );
  if (isRefundType(type))
    return (
      credit === expense &&
      !usedCreditId &&
      (issued ? issued.originalAmount === entry.amount : debit === CARD)
    );
  return (
    type === "Transfer" &&
    !issued &&
    FUNDING.includes(credit) &&
    [CARD, CASH, ...FUNDING].includes(debit)
  );
}

/**
 * The entries of a stored transaction, for the form. One that it can't edit is
 * `isLocked` and has both of its accounts, as `account` and `to`.
 */
export function readEntries(transaction, { credits }, remaining) {
  const isRefund = isRefundType(transaction.type);
  return transaction.entries.map((entry) => {
    const created = credits.filter(
      (c) => c.createdFrom === `${transaction.id}:${entry.entryId}`,
    );
    const [credit] = created;
    const used = credits.find((c) => c.id === entry.usedCreditId);
    const left = used
      ? remaining.get(used.id) - entry.amount - (credit?.originalAmount ?? 0)
      : 0;
    const common = {
      stored: { entry, credit },
      amount: entry.amount,
      ...(used && { credit: used, keepsRest: left > 0 }),
      ...(credit && {
        issued: {
          airline: credit.airline,
          purpose: credit.purpose,
          amount: credit.originalAmount,
          creditNumber: credit.creditNumber ?? "",
          expirationDate: credit.expirationDate ?? "",
        },
      }),
    };
    if (!canEdit(transaction, entry, created, used, left))
      return {
        ...common,
        account: entry.credit,
        to: entry.debit,
        isLocked: true,
      };
    return {
      ...common,
      account: isRefund ? entry.debit : entry.credit,
      ...(transaction.type === "Transfer" && { to: entry.debit }),
    };
  });
}

// The fields of `after` that differ, with null for those to clear.
const difference = (before, after) =>
  Object.fromEntries(
    Object.entries(after)
      .filter(([k, v]) => canonical(v) !== canonical(before[k]))
      .map(([k, v]) => [k, v ?? null]),
  );

/**
 * What an edit changes:
 * - `changes`: the fields of the transaction, and `transaction` with them
 * - `credits`: those to add
 * - `updates`: `[id, changes]` of those it created before
 * - `removed`: the ids of those it no longer creates
 */
export function buildEdit(before, values, { credits }) {
  const { date, ticketNumber, points, notes } = values;
  const { id, type, purpose } = before;
  let entryId = Math.max(0, ...before.entries.map((e) => e.entryId)) + 1;
  let number = nextId("cr-", credits);
  const added = [];
  const updates = [];
  const kept = new Set();
  // A credit has the date of the transaction that issued it.
  const newDate = (c) => (c.issuedDate === before.date ? date : c.issuedDate);
  const update = (credit, fields) => {
    kept.add(credit.id);
    const changes = difference(credit, fields);
    if (Object.keys(changes).length) updates.push([credit.id, changes]);
  };
  const entries = values.entries.map((entry) => {
    const { stored, issued } = entry;
    if (entry.isLocked) {
      for (const c of credits)
        if (c.createdFrom === `${id}:${stored.entry.entryId}`)
          update(c, { issuedDate: newDate(c) });
      return stored.entry;
    }
    const result = toStoredEntry(
      stored?.entry.entryId ?? entryId++,
      entry,
      type,
      purpose,
    );
    if (issued && stored?.credit)
      update(stored.credit, {
        airline: issued.airline,
        purpose: issued.purpose,
        creditNumber: issued.creditNumber || null,
        issuedDate: newDate(stored.credit),
        expirationDate: issued.expirationDate || null,
        originalAmount: issued.amount,
      });
    else if (issued)
      added.push(
        toStoredCredit(
          `cr-${number++}`,
          issued,
          date,
          `${id}:${result.entryId}`,
        ),
      );
    return result;
  });
  const changes = difference(before, {
    date,
    entries,
    ticketNumber: ticketNumber || null,
    points: points || null,
    notes: notes || null,
  });
  return {
    transaction: { ...before, ...changes },
    changes,
    credits: added,
    updates,
    removed: credits
      .filter(
        (c) =>
          !kept.has(c.id) &&
          before.entries.some((e) => c.createdFrom === `${id}:${e.entryId}`),
      )
      .map((c) => c.id),
  };
}
