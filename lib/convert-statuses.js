import { updateFlight } from "./flights.js";

// One-time change of the stored flights to the statuses in
// docs/flights-data.md: `intended` becomes `booked` with `intended: true`,
// and `open` becomes `watching`. Remove this file once it has been run.
const CHANGES = {
  intended: { status: "booked", intended: true },
  open: { status: "watching" },
};

const count = (n) => `${n} flight${n === 1 ? "" : "s"}`;

/**
 * Show a button above $flights that converts the flights that still have an
 * old status, if there are any. Other fields and flights aren't touched. If
 * it stops partway, the flights already converted stay converted, and the
 * button does the rest.
 */
export function offerConversion($flights, flights, getToken) {
  let left = flights.filter((f) => f.status in CHANGES);
  if (!left.length) return;
  const total = left.length;
  const intended = left.filter((f) => f.status === "intended").length;

  const $box = document.createElement("div");
  $box.className = "gate";
  $box.innerHTML = `
    <p role="status">${count(total)} with an old status can't be listed until converted: ${intended} intended (to booked, marked as intended) and ${total - intended} open (to watching).</p>
    <button class="btn primary" type="button">Convert ${count(total)}</button>`;
  const $message = $box.querySelector("p");
  const $button = $box.querySelector("button");
  $button.onclick = async () => {
    $button.disabled = true;
    try {
      while (left.length) {
        $message.textContent = `Converting ${total - left.length + 1} of ${total}…`;
        const [{ id, status }] = left;
        await updateFlight(await getToken(), id, CHANGES[status]);
        left = left.slice(1);
      }
      location.reload();
    } catch (e) {
      console.error("Couldn't convert flights", e);
      $message.textContent = `Converted ${total - left.length} of ${total}, then stopped: ${e.message || e}`;
      $button.textContent = `Convert the other ${left.length}`;
      $button.disabled = false;
    }
  };
  $flights.before($box);
}
