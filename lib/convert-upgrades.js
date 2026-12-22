import { UPGRADES, updateFlight } from "./flights.js";

// One-time change of the stored flights to the single `upgrade` field in
// docs/flights-data.md, from `comp_upgrade` (true) and `upgrade_cert` (the
// certificate). Remove this file once it has been run.
const isOld = (f) => Boolean(f.comp_upgrade || f.upgrade_cert);

function upgradeFrom(f) {
  if (f.upgrade) return f.upgrade;
  const cert = String(f.upgrade_cert ?? "").trim();
  if (!cert) return "comp";
  return cert.toUpperCase() in UPGRADES ? cert.toUpperCase() : cert;
}

const count = (n) => `${n} flight${n === 1 ? "" : "s"}`;

/**
 * Show a button above $flights that converts the flights that still have an
 * old upgrade field, if there are any. Other fields and flights aren't
 * touched. If it stops partway, the flights already converted stay
 * converted, and the button does the rest.
 */
export function offerConversion($flights, flights, getToken) {
  let left = flights.filter(isOld);
  if (!left.length) return;
  const total = left.length;
  const kinds = {};
  for (const f of left) {
    const upgrade = upgradeFrom(f);
    kinds[upgrade] = (kinds[upgrade] ?? 0) + 1;
  }
  const summary = Object.entries(kinds)
    .map(([kind, n]) => `${n} ${UPGRADES[kind]?.label ?? kind}`)
    .join(", ");

  const $box = document.createElement("div");
  $box.className = "gate";
  $box.innerHTML = `<p role="status"></p><button class="btn primary" type="button"></button>`;
  const $message = $box.querySelector("p");
  const $button = $box.querySelector("button");
  $message.textContent = `The upgrades of ${count(total)} won't show until they're converted to the new field: ${summary}`;
  $button.textContent = `Convert ${count(total)}`;
  $button.onclick = async () => {
    $button.disabled = true;
    try {
      while (left.length) {
        $message.textContent = `Converting ${total - left.length + 1} of ${total}…`;
        const [f] = left;
        await updateFlight(await getToken(), f.id, {
          upgrade: upgradeFrom(f),
          comp_upgrade: null,
          upgrade_cert: null,
        });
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
