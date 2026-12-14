import { $, airportHue, byIata, esc } from "../lib/common.js";
import pairs from "./miles.json";
import { drawMap } from "./map.js";

const $list = $("list");
const $count = $("count");
const $problems = $("problems");

// Check each entry in miles.json as the page loads. Entries with a problem
// are left out of the list and shown at the top so they can be fixed.
const FIELDS = new Set(["from", "to", "miles"]);
const problems = [];
const seen = new Map();
const valid = [];

(Array.isArray(pairs) ? pairs : []).forEach((p, i) => {
  const label = `#${i + 1} ${p?.from ?? "?"}–${p?.to ?? "?"}`;
  const issues = [];
  for (const key of Object.keys(p ?? {})) {
    if (!FIELDS.has(key)) issues.push(`unknown field "${key}"`);
  }
  for (const side of ["from", "to"]) {
    if (!byIata.has(p?.[side])) {
      issues.push(`${side} "${p?.[side] ?? ""}" is not a known airport code`);
    }
  }
  if (p?.from && p.from === p.to) issues.push("from and to are the same");
  if (!Number.isInteger(p?.miles) || p.miles <= 0) {
    issues.push("miles must be a positive whole number");
  }
  const key = [p?.from, p?.to].sort().join("-");
  if (seen.has(key)) issues.push(`same pair as #${seen.get(key)}`);
  else seen.set(key, i + 1);

  if (issues.length) problems.push({ label, issues });
  else valid.push(p);
});
if (!Array.isArray(pairs)) {
  problems.push({ label: "miles.json", issues: ["must be a list of pairs"] });
}

if (problems.length) {
  $problems.hidden = false;
  $problems.innerHTML =
    (problems.length > 1
      ? `<b>${problems.length} entries in miles/miles.json need fixing</b> and are not shown below:`
      : `<b>1 entry in miles/miles.json needs fixing</b> and is not shown below:`) +
    `<ul>${problems
      .map(
        (p) =>
          `<li><code>${esc(p.label)}</code>: ${esc(p.issues.join("; "))}</li>`,
      )
      .join("")}</ul>`;
}

const rows = valid.sort(
  (x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to),
);

function code(iata) {
  const a = byIata.get(iata);
  return `<a class="airport-pill" style="--hue: ${airportHue(iata)}" href="../airports/?q=${esc(iata)}" title="${esc(a[2])}">${esc(iata)}</a>`;
}

function place(iata) {
  const a = byIata.get(iata);
  const text = [a[3], a[4]].filter(Boolean).join(", ");
  return `<span title="${esc(a[2])}">${esc(text)}</span>`;
}

// Every row uses the same fixed columns (code, arrow, code, cities, miles) so
// codes and miles line up down the list.
function row(r) {
  return `<li class="pair">
    ${code(r.from)}
    <span class="arrow" aria-label="to">⇄</span>
    ${code(r.to)}
    <div class="places">${place(r.from)}${place(r.to)}</div>
    <div class="miles"><b>${r.miles.toLocaleString()}</b> mi</div>
  </li>`;
}

// The map shows every valid pair.
const $map = $("map");
if (rows.length) drawMap($map, rows, byIata);
$map.closest(".map").hidden = !rows.length;

if (rows.length) {
  $count.textContent = `${rows.length.toLocaleString()} pair${rows.length > 1 ? "s" : ""}`;
  $list.innerHTML = rows.map(row).join("");
} else if (!problems.length) {
  $list.innerHTML = `<li class="empty">No airport pairs yet. Add them to
    <code>miles/miles.json</code> as
    <code>{ "from": "BOS", "to": "SGN", "miles": 8700 }</code>.</li>`;
}
