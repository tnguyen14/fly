// Temporary: fixes transactions so that what a flight cost is the sum of its
// entries. Once it has run, remove this file, #fixEntries and what uses them in
// main.js.
import { $, esc } from "../lib/common.js";
import { canonical } from "../lib/canonical.js";
import { dollars, formatDate, usd } from "../lib/cells.js";
import {
  CASH,
  createTransaction,
  getTransactions,
  updateTransaction,
} from "../lib/credits.js";
import { nextId } from "./transaction-data.js";

const BOS_PUJ = "2025-10-24-B6-BOS-PUJ-0700";
const PUJ_BOS = "2025-10-27-B6-PUJ-BOS-1225";
const TYPO = "2027-11-21-DL-LGA-BOS-1800";
const LGA_BOS = "2027-01-21-DL-LGA-BOS-1800";

// Each replaces the fields in `from` with those in `to`.
const PUJ_ENTRY = {
  entryId: 1,
  credit: "assets:credit:B6:travel",
  debit: "expenses:flight:travel",
  amount: 38479,
  usedCreditId: "cr-285",
};
const EDITS = [
  {
    id: "tr-775",
    label: "BOS-PUJ $192.40, PUJ-BOS $192.39",
    from: { entries: [PUJ_ENTRY] },
    to: {
      entries: [
        { ...PUJ_ENTRY, amount: 19240, flightRef: BOS_PUJ },
        { ...PUJ_ENTRY, entryId: 2, amount: 19239, flightRef: PUJ_BOS },
      ],
    },
  },
  ...["tr-1593", "tr-1598"].map((id) => ({
    id,
    label: "for LGA-BOS on 01/21/27, not 11/21/27",
    from: { flightRefs: [TYPO] },
    to: { flightRefs: [LGA_BOS] },
  })),
];

// Flights with no transaction, as [flight, date bought, cents].
const PURCHASES = [
  ["2024-03-27-KE-JFK-DAD-0050", "2023-10-09", 182930],
  ["2024-04-08-KE-SGN-JFK-1930", "2023-10-09", 257010],
  ["2024-02-29-DL-JFK-SDQ-1935", "2024-01-01", 16883],
  ["2024-03-03-DL-SDQ-JFK-1947", "2024-01-01", 30893],
  ["2024-04-04-AK-DAD-KUL-1120", "2024-01-13", 30817],
  ["2024-04-06-MH-KUL-SGN-1430", "2024-01-14", 16972],
  ["2024-06-09-AA-ORD-BOS-1517", "2024-05-31", 39848],
  ["2024-12-09-HA-HNL-OGG-1325", "2024-09-08", 9210],
  ["2024-12-13-HA-OGG-HNL-1300", "2024-09-08", 9210],
  ["2025-06-13-OZ-DAD-ICN-2305", "2025-02-09", 65936],
];

const has = (transaction, fields) =>
  Object.entries(fields).every(
    ([k, v]) => canonical(transaction[k]) === canonical(v),
  );

// BOS-PUJ, from the id of a flight.
const routeOf = (id) => id.split("-").slice(4, 6).join("-");

/**
 * What is left to do, as `{ label, edit }` or `{ label, purchase }`, and the
 * ids of the transactions that aren't as expected, which stay as they are.
 */
export function planFixes(transactions) {
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const fixes = [];
  const unexpected = [];
  for (const { id, label, from, to } of EDITS) {
    const t = byId.get(id);
    if (t && has(t, to)) continue;
    if (t && has(t, from))
      fixes.push({ label: `${id}: ${label}`, edit: { id, changes: to } });
    else unexpected.push(id);
  }
  const recorded = new Set(transactions.flatMap((t) => t.flightRefs ?? []));
  for (const [flight, date, amount] of PURCHASES)
    if (!recorded.has(flight))
      fixes.push({
        label: `New purchase on ${formatDate(date)}: ${routeOf(flight)} ${usd.format(dollars(amount))} from Cash`,
        purchase: {
          date,
          type: "Purchase",
          purpose: "travel",
          flightRefs: [flight],
          entries: [
            {
              entryId: 1,
              credit: CASH,
              debit: "expenses:flight:travel",
              amount,
            },
          ],
        },
      });
  return { fixes, unexpected };
}

/** Saves one fix, and returns the transactions with it. */
async function saveFix({ edit, purchase }, transactions, token) {
  if (edit) {
    await updateTransaction(token, edit.id, edit.changes);
    return transactions.map((t) =>
      t.id === edit.id ? { ...t, ...edit.changes } : t,
    );
  }
  const id = `tr-${nextId("tr-", transactions)}`;
  const transaction = { id, transactionId: id, ...purchase };
  await createTransaction(token, transaction);
  return [...transactions, transaction];
}

/**
 * Shows what will change, and a button to save it, if anything is left.
 * - getToken(): an access token for the lists API
 * - transactions: those on the page
 * - onChange(transactions): called with the latest ones, as they are saved
 */
export function offerFixes({ getToken, transactions, onChange }) {
  const $box = $("fixEntries");

  function show(message = "") {
    const { fixes, unexpected } = planFixes(transactions);
    $box.hidden = !fixes.length && !message;
    $box.innerHTML = `
      ${fixes.length ? `<p>Fix what flights cost:</p>${fixes.map((f) => `<div>${esc(f.label)}</div>`).join("")}` : ""}
      ${unexpected.length ? `<p>Changed since, so left as they are: ${esc(unexpected.join(", "))}</p>` : ""}
      <p role="status">${esc(message)}</p>
      ${fixes.length ? `<button class="btn" type="button">Save ${fixes.length} changes</button>` : ""}`;
    const $button = $box.querySelector("button");
    if ($button) $button.onclick = () => save($button);
  }

  async function save($button) {
    $button.disabled = true;
    const offered = canonical(planFixes(transactions).fixes);
    let message;
    try {
      // The page may show an older version of the list.
      transactions = await getTransactions(await getToken());
      onChange(transactions);
      const { fixes } = planFixes(transactions);
      if (canonical(fixes) !== offered) {
        show("The transactions changed in the meantime. Check the list again.");
        return;
      }
      for (const fix of fixes) {
        transactions = await saveFix(fix, transactions, await getToken());
        onChange(transactions);
      }
      message = "Done.";
    } catch (e) {
      console.error("Couldn't fix the entries", e);
      message = `Stopped: ${e.message || e}`;
    }
    show(message);
  }

  show();
}
