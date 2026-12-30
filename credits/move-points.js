// Temporary: moves the points saved on entries to their transaction. Once it
// has run, remove it, #movePoints, updateTransaction if unused, and the entry
// points in transactionPoints.
import { $, esc } from "../lib/common.js";
import { transactionPoints, updateTransaction } from "../lib/credits.js";

const hasEntryPoints = (t) => t.entries.some((e) => e.points != null);

// The API replaces `entries` as a whole, so they are sent in full. Points and
// entries go in one request, so a transaction is never left half moved.
const movePoints = (t) => ({
  points: transactionPoints(t),
  entries: t.entries.map(({ points, ...entry }) => entry),
});

/**
 * Shows a button to move them, if there are any.
 * - getTransactions(): those on the page
 * - onChange(transactions): called with the new ones when it is done or stops
 */
export function offerMovePoints({ getTransactions, getToken, onChange }) {
  const $box = $("movePoints");
  const count = getTransactions().filter(hasEntryPoints).length;
  $box.hidden = !count;
  if (!count) return;
  $box.innerHTML = `
    <span role="status">Transactions with points on an entry: ${count}.</span>
    <button class="btn" type="button">Move points</button>`;
  const $text = $box.querySelector("span");
  const $button = $box.querySelector("button");
  $button.onclick = async () => {
    $button.disabled = true;
    const moved = new Map();
    const apply = () =>
      onChange(
        getTransactions().map((t) =>
          moved.has(t.id) ? { ...t, ...moved.get(t.id) } : t,
        ),
      );
    // Read again: the form may have added some since the button was shown.
    const list = getTransactions().filter(hasEntryPoints);
    try {
      for (const [i, t] of list.entries()) {
        $text.textContent = `Saving ${i + 1} of ${list.length}…`;
        const changes = movePoints(t);
        await updateTransaction(await getToken(), t.id, changes);
        moved.set(t.id, changes);
      }
    } catch (e) {
      console.error("Couldn't move points", e);
      apply();
      $text.innerHTML = `Stopped after ${moved.size} of ${list.length}: ${esc(e.message || e)}. Press the button to continue.`;
      $button.disabled = false;
      return;
    }
    apply();
    $text.textContent = `Moved the points of ${list.length} transactions.`;
    $button.remove();
  };
}
