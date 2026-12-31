// Temporary: gives each reservation a flight item of its own, and fills in PNRs
// from the Credits tab of the Flights sheet. A flight that was cancelled and
// booked again was one item, with the transactions of all its reservations.
// Once it has run, remove it, #splitFlights and getTokenWithPopup in lib/auth.js.
import { $, esc } from "../lib/common.js";
import {
  byOldest,
  getTransactions,
  updateTransaction,
} from "../lib/credits.js";
import {
  createFlight,
  getFlights,
  nextFlightId,
  updateFlight,
} from "../lib/flights.js";
import { canonical } from "./transaction-data.js";

const SHEETS_API = "https://sheets.cloud.tridnguyen.com";
const SHEET =
  SHEETS_API + "/spreadsheets/1VvW86ZhMbxi4ns8wL9egvNWYllZ6q4g5wE8va7ge6qI";

const text = (v) => (v == null ? "" : String(v).trim());

// The PNR of each ticket, from the cells of the Credits tab.
function ticketPnrs(cells) {
  const names = cells.find((c) => c[0] === "Date" && c[1] === "Type");
  const pnr = names?.indexOf("Reservation");
  const ticket = names?.indexOf("eTicket Number");
  if (!(pnr >= 0 && ticket >= 0))
    throw Error("The columns of the Credits tab have changed");
  return new Map(
    cells
      .map((c) => [text(c[ticket]).replace(/[\s-]/g, ""), text(c[pnr])])
      .filter(([number, code]) => number && /^[A-Z\d]{6}$/.test(code)),
  );
}

// The transactions of a flight, oldest first, as its reservations: `{
// transactions, pnr, isCancelled }`. A Purchase starts one, unless it has the
// PNR of the one before. The others belong to the one with their ticket, or
// else to the last one that isn't cancelled.
function reservationsOf(id, transactions, pnrs) {
  const reservations = [];
  for (const t of transactions) {
    const pnr = pnrs.get(t.ticketNumber);
    const own =
      reservations.find((r) =>
        r.transactions.some(
          (o) => t.ticketNumber && o.ticketNumber === t.ticketNumber,
        ),
      ) ?? reservations.find((r) => pnr && r.pnr === pnr);
    let r =
      own ??
      (t.type !== "Purchase" &&
        (reservations.findLast((r) => !r.isCancelled) ?? reservations.at(-1)));
    if (!r) reservations.push((r = { transactions: [] }));
    r.transactions.push(t);
    r.pnr = pnr ?? r.pnr;
    // An Exchange for another flight ends the reservation of the first one.
    const isMoved =
      t.type === "Exchange" &&
      t.flightRefs.length > 1 &&
      t.flightRefs[0] === id;
    if (t.type !== "WriteOff") r.isCancelled = t.type === "Cancel" || isMoved;
  }
  return reservations;
}

// The item of an earlier reservation of the flight.
function earlierFlight(id, flight, { transactions, pnr }) {
  const { date, sched_dep, airline, from, to, travel_type } = flight;
  const purchases = transactions.filter((t) => t.type === "Purchase");
  const last = purchases.at(-1);
  return {
    id,
    date,
    sched_dep,
    airline,
    from,
    to,
    status: "cancelled",
    travel_type: transactions[0].purpose ?? travel_type,
    class_purchased: "economy", // the Credits tab has no cabins
    ...(pnr && { pnr }),
    // A round trip's cost can't be split between its flights.
    ...(last?.flightRefs.length === 1 && {
      usd_cents: last.entries.reduce((n, e) => n + e.amount, 0),
    }),
    ...(last?.points && { points: last.points }),
    ...(last && { purchased_on: last.date }),
  };
}

/**
 * What to change, from the cells of the Credits tab and the lists:
 * - `added`: flights to add
 * - `moved`: transactions to change, as { id, from, to } with their flightRefs
 * - `pnrs`: flights to give a PNR, as { id, pnr }
 */
export function planSplit(cells, { transactions, flights }) {
  const pnrs = ticketPnrs(cells);
  const byFlight = new Map();
  for (const t of [...transactions].sort(byOldest))
    for (const id of t.flightRefs ?? [])
      byFlight.set(id, [...(byFlight.get(id) ?? []), t]);
  const plan = { added: [], moved: [], pnrs: [] };
  const refs = new Map(); // transaction id -> its new flightRefs
  for (const flight of flights) {
    const list = byFlight.get(flight.id);
    if (!list) continue;
    const reservations = reservationsOf(flight.id, list, pnrs);
    // The item stays with the reservation that wasn't cancelled, or the last.
    const current =
      (flight.status !== "cancelled" &&
        reservations.findLast((r) => !r.isCancelled)) ||
      reservations.at(-1);
    if (!flight.pnr && current.pnr)
      plan.pnrs.push({ id: flight.id, pnr: current.pnr });
    for (const r of reservations) {
      if (r === current) continue;
      const { id } = nextFlightId(flight.id, [...flights, ...plan.added]);
      plan.added.push(earlierFlight(id, flight, r));
      for (const t of r.transactions)
        refs.set(
          t.id,
          (refs.get(t.id) ?? t.flightRefs).map((ref) =>
            ref === flight.id ? id : ref,
          ),
        );
    }
  }
  for (const t of transactions)
    if (refs.has(t.id))
      plan.moved.push({ id: t.id, from: t.flightRefs, to: refs.get(t.id) });
  return plan;
}

// Where the browser keeps the plan while it is being saved, to continue it.
const STORAGE_KEY = "fly-split-flights";

async function loadLists(getToken) {
  const token = await getToken();
  const [transactions, flights] = await Promise.all([
    getTransactions(token),
    getFlights(token),
  ]);
  return { transactions, flights };
}

async function readPlan(sheetsToken, getToken) {
  const res = await fetch(SHEET, {
    headers: { Authorization: "Bearer " + sheetsToken },
  });
  if (!res.ok) throw Error(`The sheets API returned ${res.status}`);
  const { sheets } = await res.json();
  const tab = sheets.find((s) => s.title === "Credits");
  if (!tab?.rows) throw Error("No Credits tab");
  return planSplit(
    tab.rows.map((row) => row.cells),
    await loadLists(getToken),
  );
}

// The writes that are left, as functions. Throws if something in the plan was
// changed by something else.
function writesLeft({ added, moved, pnrs }, { transactions, flights }) {
  const flightOf = new Map(flights.map((f) => [f.id, f]));
  const transactionOf = new Map(transactions.map((t) => [t.id, t]));
  const changed = (id) => Error(`${id} was changed in the meantime`);
  return [
    // The flights first, so that no transaction refers to a missing one.
    added
      .filter((flight) => {
        const saved = flightOf.get(flight.id);
        if (saved && canonical(saved) !== canonical(flight))
          throw changed(flight.id);
        return !saved;
      })
      .map((flight) => (token) => createFlight(token, flight)),
    moved
      .filter(({ id, from, to }) => {
        const refs = canonical(transactionOf.get(id)?.flightRefs);
        if (![from, to].some((r) => canonical(r) === refs)) throw changed(id);
        return refs !== canonical(to);
      })
      .map(
        ({ id, to }) =>
          (token) =>
            updateTransaction(token, id, { flightRefs: to }),
      ),
    pnrs
      .filter(({ id }) => flightOf.has(id) && !flightOf.get(id).pnr)
      .map(
        ({ id, pnr }) =>
          (token) =>
            updateFlight(token, id, { pnr }),
      ),
  ];
}

async function savePlan(plan, getToken, onProgress) {
  const steps = writesLeft(plan, await loadLists(getToken));
  const total = steps.flat().length;
  let done = 0;
  for (const writes of steps)
    for (let i = 0; i < writes.length; i += 10) {
      onProgress(`Saving ${done} of ${total}…`);
      const token = await getToken();
      const part = writes.slice(i, i + 10);
      await Promise.all(part.map((write) => write(token)));
      done += part.length;
    }
  onProgress("Reading everything back…");
  const lists = await loadLists(getToken);
  const left = writesLeft(plan, lists).flat().length;
  if (left) throw Error(`${left} changes weren't saved`);
  return lists;
}

/**
 * Shows a button that reads the sheet and says what will change, then one that
 * saves it.
 * - onChange({ transactions, flights }): called with the lists once it is done
 */
export function offerSplitFlights({ auth, onChange }) {
  const { getToken, getTokenWithPopup } = auth;
  const $box = $("splitFlights");
  $box.innerHTML = `<span role="status"></span> <button class="btn" type="button"></button>`;
  const $text = $box.querySelector("span");
  const $button = $box.querySelector("button");
  let plan = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");

  function show(message, label) {
    $text.innerHTML = message;
    $button.textContent = label;
    $button.disabled = false;
  }

  async function check() {
    $text.textContent = "Reading the sheet…";
    // First, while the click still allows a popup.
    const token = await getTokenWithPopup(SHEETS_API);
    plan = await readPlan(token, getToken);
    const { added, moved, pnrs } = plan;
    if (!added.length && !pnrs.length) {
      $text.textContent = "Nothing to change.";
      $button.remove();
      return;
    }
    show(
      `This adds ${added.length} cancelled flights, moves ${moved.length} transactions to them, and fills in the PNR of ${pnrs.length} existing flights. Nothing is saved yet.`,
      "Save changes",
    );
  }

  async function save() {
    // Throws, before anything is written, if the browser can't keep it.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
    const lists = await savePlan(plan, getToken, (message) => {
      $text.textContent = message;
    });
    localStorage.removeItem(STORAGE_KEY);
    onChange(lists);
    $text.textContent = `Done. Added ${plan.added.length} flights, moved ${plan.moved.length} transactions and filled in ${plan.pnrs.length} PNRs.`;
    $button.remove();
  }

  if (plan) show("Splitting the flights didn't finish.", "Continue");
  else
    show(
      "Give each reservation a flight of its own, and fill in missing PNRs from the sheet.",
      "Check the changes",
    );
  $box.hidden = false;
  $button.onclick = async () => {
    $button.disabled = true;
    try {
      await (plan ? save() : check());
    } catch (e) {
      console.error("Couldn't split the flights", e);
      show(
        `${plan ? "Stopped" : "Couldn't check"}: ${esc(e.message || e)}`,
        plan ? "Continue" : "Try again",
      );
    }
  };
}
