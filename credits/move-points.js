// Temporary: moves the points that the sheet kept in the notes of transactions
// to their `points` field. Remove it, #movePoints and updateTransaction once
// it has run.
import { $, esc } from "../lib/common.js";
import { updateTransaction } from "../lib/credits.js";

// A note that is only a number, "12,000" or "12000", or starts with one in
// miles, "12000 Miles + 500 JPY". Other notes stay.
function pointsInNote({ points, notes }) {
  if (points != null) return null;
  const [, number, rest] =
    notes?.match(/^(\d{1,3}(?:,\d{3})+|\d{4,})(?: Miles \+ (.+))?$/) ?? [];
  return number && { points: +number.replaceAll(",", ""), notes: rest ?? null };
}

/** Shows a button to move the points, if any transaction has them in its notes. */
export function offerMovePoints(transactions, getToken, onDone) {
  const moves = transactions
    .map((t) => [t.id, pointsInNote(t)])
    .filter(([, changes]) => changes);
  const $box = $("movePoints");
  $box.hidden = !moves.length;
  if (!moves.length) return;
  const noun = moves.length === 1 ? "transaction" : "transactions";
  $box.innerHTML = `
    <span role="status">${moves.length} ${noun} still have points in the notes.</span>
    <button class="btn" type="button">Move to Points</button>`;
  const $text = $box.querySelector("span");
  const $button = $box.querySelector("button");
  $button.onclick = async () => {
    $button.disabled = true;
    try {
      for (const [i, [id, changes]] of moves.entries()) {
        $text.textContent = `Moving ${i + 1} of ${moves.length}…`;
        await updateTransaction(await getToken(), id, changes);
      }
    } catch (e) {
      console.error("Couldn't move points", e);
      $text.innerHTML = `Stopped: ${esc(e.message || e)}. Reload the page to continue.`;
      return;
    }
    onDone();
  };
}
