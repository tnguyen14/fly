import { getFlights, getOldFlights, addFlights } from "./flights.js";

// One-time copy of the flights in the old list, `flights/tri`, to
// `fly/trips`. The old list isn't changed. Remove this file, and what it uses
// in flights.js, once it has been run.

const count = (n) => `${n} flight${n === 1 ? "" : "s"}`;

// An item's fields in a fixed order, to compare items by.
const fields = (item) => JSON.stringify(Object.entries(item).sort());

/** The flights in the old list whose id isn't in the new one. */
async function findMissing(token) {
  const [old, current] = await Promise.all([
    getOldFlights(token),
    getFlights(token),
  ]);
  const ids = new Set(current.map((f) => f.id));
  return old.filter((f) => !ids.has(f.id));
}

/**
 * Show a button above $flights that copies the flights missing from the new
 * list, if there are any. Flights already in the new list are never
 * overwritten, so it can be pressed again if it fails.
 */
export async function offerCopy($flights, getToken) {
  const $box = document.createElement("div");
  $box.className = "gate";
  $box.innerHTML = `
    <p role="status"></p>
    <button class="btn primary" type="button">Copy flights</button>`;
  const $message = $box.querySelector("p");
  const $button = $box.querySelector("button");

  try {
    const missing = await findMissing(await getToken());
    if (!missing.length) return;
    const cancelled = missing.filter((f) => f.status === "cancelled").length;
    $message.textContent = `${count(missing.length)} in the old list (flights/tri) aren't in fly/trips yet${cancelled ? `, including ${cancelled} cancelled` : ""}.`;
    $button.textContent = `Copy ${count(missing.length)}`;
  } catch (e) {
    console.error("Couldn't check the old list", e);
    $message.textContent = `Couldn't check the old list (flights/tri) for flights to copy: ${e.message || e}`;
    $button.hidden = true;
  }

  $button.onclick = async () => {
    $button.disabled = true;
    $message.textContent = "Copying…";
    try {
      const token = await getToken();
      // Look again, in case either list changed since the page loaded.
      const missing = await findMissing(token);
      if (missing.length) await addFlights(token, missing);
      const saved = new Map(
        (await getFlights(token)).map((f) => [f.id, fields(f)]),
      );
      const wrong = missing.filter((f) => saved.get(f.id) !== fields(f));
      if (wrong.length)
        throw new Error(
          `${count(wrong.length)} didn't match after copying: ${wrong.map((f) => f.id).join(", ")}`,
        );
      location.reload();
    } catch (e) {
      console.error("Couldn't copy flights", e);
      $message.textContent = `The copy didn't finish: ${e.message || e}`;
      $button.textContent = "Try again";
      $button.disabled = false;
    }
  };
  $flights.before($box);
}
