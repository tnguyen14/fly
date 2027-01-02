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
import { getFlights, request, updateFlight } from "../lib/flights.js";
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
 * What is left to do, as `{ label }` with an `edit`, a `purchase`, a
 * `flightEdit` or a `flightDelete`, and the ids of the transactions that aren't
 * as expected, which stay as they are.
 */
export function planFixes({ transactions, flights }) {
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
  // The flight of the typo was never booked. Its confirmation code is that of
  // the real one.
  const real = flights.find((f) => f.id === LGA_BOS);
  if (real && !real.pnr)
    fixes.push({
      label: "LGA-BOS on 01/21/27: confirmation code JDVBFG",
      flightEdit: { id: LGA_BOS, changes: { pnr: "JDVBFG" } },
    });
  if (flights.some((f) => f.id === TYPO && f.status === "cancelled"))
    fixes.push({
      label: "Delete the cancelled LGA-BOS on 11/21/27",
      flightDelete: TYPO,
    });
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

/** Saves one fix, and returns the lists with it. */
async function saveFix(fix, { transactions, flights }, token) {
  const { edit, purchase, flightEdit, flightDelete } = fix;
  const merge = (items, { id, changes }) =>
    items.map((item) => (item.id === id ? { ...item, ...changes } : item));
  if (edit) {
    await updateTransaction(token, edit.id, edit.changes);
    transactions = merge(transactions, edit);
  } else if (purchase) {
    const id = `tr-${nextId("tr-", transactions)}`;
    const transaction = { id, transactionId: id, ...purchase };
    await createTransaction(token, transaction);
    transactions = [...transactions, transaction];
  } else if (flightEdit) {
    await updateFlight(token, flightEdit.id, flightEdit.changes);
    flights = merge(flights, flightEdit);
  } else {
    if (transactions.some((t) => t.flightRefs?.includes(flightDelete)))
      throw Error(`${flightDelete} still has transactions`);
    await request(token, `/fly/trips/items/${flightDelete}`, {
      method: "DELETE",
    });
    flights = flights.filter((f) => f.id !== flightDelete);
  }
  return { transactions, flights };
}

/**
 * Shows what will change, and a button to save it, if anything is left.
 * - getToken(): an access token for the lists API
 * - data: the `{ transactions, flights }` on the page
 * - onChange(data): called with the latest ones, as they are saved
 */
export function offerFixes({ getToken, data, onChange }) {
  const $box = $("fixEntries");

  function show(message = "") {
    const { fixes, unexpected } = planFixes(data);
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
    const offered = canonical(planFixes(data).fixes);
    let message;
    try {
      // The page may show an older version of the list.
      const token = await getToken();
      const [transactions, flights] = await Promise.all([
        getTransactions(token),
        getFlights(token),
      ]);
      data = { transactions, flights };
      onChange(data);
      const { fixes } = planFixes(data);
      if (canonical(fixes) !== offered) {
        show("The lists changed in the meantime. Check the list again.");
        return;
      }
      for (const fix of fixes) {
        data = await saveFix(fix, data, await getToken());
        onChange(data);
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
