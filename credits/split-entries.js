// Temporary: gives each flight of a purchase entries of its own, with the
// flight's id as `flightRef`, so that what a flight cost is the sum of its
// entries. Also links an exchange to the flight it was for. Once it has run,
// remove this file, #splitEntries and what uses them in main.js.
import { $, esc } from "../lib/common.js";
import { canonical } from "../lib/canonical.js";
import { dollars, usd } from "../lib/cells.js";
import { getTransactions, updateTransaction } from "../lib/credits.js";

const BOS_HNL = "2024-12-07-DL-BOS-HNL-1015";
const HNL_BOS = "2024-12-13-DL-HNL-BOS-1720";
const BOS_PHX = "2024-12-27-DL-BOS-PHX-1725";
const PHX_BOS = "2024-12-31-DL-PHX-BOS-1359";
const BOS_BOG = "2024-11-07-AV-BOS-BOG-0755";
const BOG_BOS = "2024-11-12-AV-BOG-BOS-0005";
const BOS_BWI = "2025-03-27-DL-BOS-BWI-1715";
const BWI_BOS = "2025-03-31-DL-BWI-BOS-1936";
const BOS_LAX = "2025-09-11-DL-BOS-LAX-1630";
const LAX_BOS = "2025-09-20-DL-LAX-BOS-1100";
const MEL_LAX = "2026-09-11-DL-MEL-LAX-1000";
const LAX_BOS_2026 = "2026-09-11-DL-LAX-BOS-1050";
const LGA_YYZ = "2024-08-14-AC-LGA-YYZ-1940";
const YYC_LGA = "2024-08-18-AC-YYC-LGA-1145";

// The purchases: the amounts of their entries now, by id, and the parts to
// split those into, as [flight, cents]. The first part keeps the entry's id,
// since a credit can refer to it.
const PURCHASES = [
  // Recorded for the first flight only: half each.
  {
    id: "tr-110",
    refs: [BOS_HNL],
    to: [BOS_HNL, HNL_BOS],
    entries: {
      1: [
        [BOS_HNL, 42921],
        [HNL_BOS, 42920],
      ],
    },
  },
  {
    id: "tr-402",
    refs: [BOS_PHX],
    to: [BOS_PHX, PHX_BOS],
    entries: {
      1: [
        [BOS_PHX, 34348],
        [PHX_BOS, 34348],
      ],
    },
  },
  {
    id: "tr-401",
    refs: [BOS_BOG],
    to: [BOS_BOG, BOG_BOS],
    entries: {
      1: [
        [BOS_BOG, 45715],
        [BOG_BOS, 45715],
      ],
    },
  },
  // Recorded for both flights: as the Flights page has their prices.
  {
    id: "tr-710",
    refs: [BOS_BWI, BWI_BOS],
    to: [BOS_BWI, BWI_BOS],
    entries: {
      1: [
        [BWI_BOS, 9848],
        [BOS_BWI, 4800],
      ],
      2: [[BOS_BWI, 5149]],
    },
  },
  {
    id: "tr-813",
    refs: [BOS_LAX, LAX_BOS],
    to: [BOS_LAX, LAX_BOS],
    entries: { 1: [[BOS_LAX, 26349]], 2: [[LAX_BOS, 18348]] },
  },
  {
    id: "tr-1147",
    refs: [MEL_LAX, LAX_BOS_2026],
    to: [MEL_LAX, LAX_BOS_2026],
    entries: {
      1: [
        [MEL_LAX, 10002],
        [LAX_BOS_2026, 560],
      ],
    },
  },
];

// The LGA-YYZ ticket was exchanged for the YYC-LGA one. It was recorded as a
// cancellation, with the refund of its taxes.
const EXCHANGE = "tr-355";

const sum = (parts) => parts.reduce((n, [, cents]) => n + cents, 0);

function splitPurchase(t, { refs, to, entries }) {
  const isExpected =
    t.type === "Purchase" &&
    canonical(t.flightRefs) === canonical(refs) &&
    t.entries.length === Object.keys(entries).length &&
    t.entries.every((e) => e.amount === sum(entries[e.entryId] ?? []));
  if (!isExpected) return null;
  let nextId = Math.max(...t.entries.map((e) => e.entryId)) + 1;
  return {
    flightRefs: to,
    entries: t.entries.flatMap((e) =>
      entries[e.entryId].map(([flightRef, amount], i) => ({
        ...e,
        entryId: i ? nextId++ : e.entryId,
        amount,
        flightRef,
      })),
    ),
  };
}

function linkExchange(t) {
  const isExpected =
    t.type === "Cancel" &&
    canonical(t.flightRefs) === canonical([LGA_YYZ]) &&
    t.entries.length === 1 &&
    t.entries[0].amount === 3209;
  // An exchange has the number of the new ticket.
  return isExpected
    ? {
        type: "Exchange",
        flightRefs: [LGA_YYZ, YYC_LGA],
        ticketNumber: "0142101381282",
      }
    : null;
}

/**
 * What is left to change, as `{ id, changes }`, and the ids of the transactions
 * that aren't as expected, which stay as they are.
 */
export function planSplits(transactions) {
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const plan = { updates: [], unexpected: [] };
  const add = (id, isDone, getChanges) => {
    const t = byId.get(id);
    if (t && isDone(t)) return;
    const changes = t && getChanges(t);
    if (changes) plan.updates.push({ id, changes });
    else plan.unexpected.push(id);
  };
  for (const purchase of PURCHASES)
    add(
      purchase.id,
      (t) => t.entries.every((e) => e.flightRef),
      (t) => splitPurchase(t, purchase),
    );
  add(
    EXCHANGE,
    (t) => t.type === "Exchange" && t.flightRefs?.includes(YYC_LGA),
    linkExchange,
  );
  return plan;
}

// BOS-HNL, from the id of a flight.
const routeOf = (id) => id.split("-").slice(4, 6).join("-");

function describe({ id, changes: { flightRefs, entries } }) {
  if (!entries)
    return `${id}: the cancellation of ${routeOf(flightRefs[0])} becomes an exchange for ${routeOf(flightRefs[1])}`;
  const parts = flightRefs.map((ref) => {
    const own = entries.filter((e) => e.flightRef === ref);
    const cents = own.reduce((n, e) => n + e.amount, 0);
    return `${routeOf(ref)} ${usd.format(dollars(cents))}`;
  });
  return `${id}: ${parts.join(", ")}`;
}

/**
 * Shows what will change, and a button to save it, if anything is left.
 * - getToken(): an access token for the lists API
 * - transactions: those on the page
 * - onChange(transactions): called with the latest ones, as they are saved
 */
export function offerSplitEntries({ getToken, transactions, onChange }) {
  const $box = $("splitEntries");

  function show(message = "") {
    const { updates, unexpected } = planSplits(transactions);
    $box.hidden = !updates.length && !message;
    $box.innerHTML = `
      ${updates.length ? `<p>Give each flight its own entries:</p>${updates.map((u) => `<div>${esc(describe(u))}</div>`).join("")}` : ""}
      ${unexpected.length ? `<p>Changed since, so left as they are: ${esc(unexpected.join(", "))}</p>` : ""}
      <p role="status">${esc(message)}</p>
      ${updates.length ? `<button class="btn" type="button">Save ${updates.length} changes</button>` : ""}`;
    const $button = $box.querySelector("button");
    if ($button) $button.onclick = () => save($button);
  }

  async function save($button) {
    $button.disabled = true;
    const offered = canonical(planSplits(transactions).updates);
    let message;
    try {
      // The page may show an older version of the list.
      transactions = await getTransactions(await getToken());
      onChange(transactions);
      const { updates } = planSplits(transactions);
      if (canonical(updates) !== offered) {
        show("The transactions changed in the meantime. Check the list again.");
        return;
      }
      for (const { id, changes } of updates) {
        await updateTransaction(await getToken(), id, changes);
        transactions = transactions.map((t) =>
          t.id === id ? { ...t, ...changes } : t,
        );
        onChange(transactions);
      }
      message = "Done.";
    } catch (e) {
      console.error("Couldn't split the entries", e);
      message = `Stopped: ${e.message || e}`;
    }
    show(message);
  }

  show();
}
