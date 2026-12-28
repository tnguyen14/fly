// Temporary: moves the points that the sheet kept in the notes of transactions
// to the `points` field of their entry, and adds two exchanges that the
// migration left out because they moved no money. Also corrects an expiration
// date that was mistyped in the sheet. Once it has run, remove it, #movePoints,
// and createTransaction, updateTransaction and updateCredit if unused.
import { $, esc } from "../lib/common.js";
import {
  createTransaction,
  updateCredit,
  updateTransaction,
} from "../lib/credits.js";

// A note that is only a number, "12,000" or "12000", or starts with one in
// miles, "12000 Miles + 500 JPY". Other notes stay. A transaction with several
// entries is skipped, since the note doesn't say which one the points go with.
// The API replaces `entries` as a whole, so the entry is sent in full.
function pointsInNote({ entries, notes }) {
  if (entries.length !== 1 || entries[0].points != null) return null;
  const [, number, rest] =
    notes?.match(/^(\d{1,3}(?:,\d{3})+|\d{4,})(?: Miles \+ (.+))?$/) ?? [];
  if (!number) return null;
  const points = +number.replaceAll(",", "");
  return { entries: [{ ...entries[0], points }], notes: rest ?? null };
}

const EXCHANGES = [
  { date: "2026-01-18", flight: "2026-03-07-DL-SJU-BOS-1424", points: 23800 },
  { date: "2026-06-13", flight: "2026-08-10-DL-AMS-BOS-1125", points: 34000 },
];

// The exchanges that aren't there yet, with the next free ids.
function missingExchanges(transactions) {
  const last = Math.max(...transactions.map((t) => +t.id.replace("tr-", "")));
  const isThere = ({ flight, points }) =>
    transactions.some(
      (t) =>
        t.type === "Exchange" &&
        t.flightRefs?.includes(flight) &&
        t.entries.some((e) => e.points === points),
    );
  return EXCHANGES.filter((x) => !isThere(x)).map((x, i) => {
    const id = `tr-${last + 1 + i}`;
    const entry = {
      entryId: 1,
      credit: "expenses:flight:travel",
      debit: "liabilities:card:delta-amex",
      amount: 0,
      points: x.points,
    };
    return {
      id,
      transactionId: id,
      date: x.date,
      type: "Exchange",
      entries: [entry],
      purpose: "travel",
      flightRefs: [x.flight],
    };
  });
}

const EXPIRATION = { id: "cr-646", from: "2027-01-18", to: "2027-11-18" };

/** Shows a button to do all of it, if anything is left to do. */
export function offerMovePoints(credits, transactions, getToken, onDone) {
  const moves = transactions
    .map((t) => [t.id, pointsInNote(t)])
    .filter(([, changes]) => changes);
  const exchanges = transactions.length ? missingExchanges(transactions) : [];
  const { id, from, to } = EXPIRATION;
  const isWrong = credits.some((c) => c.id === id && c.expirationDate === from);
  const steps = [
    ...moves.map((move) => (token) => updateTransaction(token, ...move)),
    ...exchanges.map((t) => (token) => createTransaction(token, t)),
    ...(isWrong
      ? [(token) => updateCredit(token, id, { expirationDate: to })]
      : []),
  ];
  const $box = $("movePoints");
  $box.hidden = !steps.length;
  if (!steps.length) return;
  const left = [
    moves.length && `Points still in the notes: ${moves.length}.`,
    exchanges.length && `Points exchanges to add: ${exchanges.length}.`,
    isWrong && "Expiration dates to correct: 1.",
  ];
  $box.innerHTML = `
    <span role="status">${left.filter(Boolean).join(" ")}</span>
    <button class="btn" type="button">Update credits</button>`;
  const $text = $box.querySelector("span");
  const $button = $box.querySelector("button");
  $button.onclick = async () => {
    $button.disabled = true;
    try {
      for (const [i, step] of steps.entries()) {
        $text.textContent = `Saving ${i + 1} of ${steps.length}…`;
        await step(await getToken());
      }
    } catch (e) {
      console.error("Couldn't update credits", e);
      $text.innerHTML = `Stopped: ${esc(e.message || e)}. Reload the page to continue.`;
      return;
    }
    onDone();
  };
}
