import { $, airportHue, byIata, esc } from "../lib/common.js";
import { SHEETS_API, initAuth, showAccount } from "../lib/auth.js";
import { drawMap } from "./map.js";

const $list = $("list");
const $count = $("count");
const $problems = $("problems");

// Check each pair from the Miles tab. Pairs with a problem are left out of the
// list and shown at the top so they can be fixed in the sheet. Rows are
// numbered as in the sheet, where row 1 is the header.
function check(pairs) {
  const problems = [];
  const seen = new Map();
  const valid = [];
  pairs.forEach((p, i) => {
    const label = `Row ${i + 2} ${p.from}–${p.to}`;
    const issues = [];
    for (const side of ["from", "to"]) {
      if (!byIata.has(p[side])) {
        issues.push(`"${p[side]}" is not a known airport code`);
      }
    }
    if (p.from === p.to) issues.push("origin and destination are the same");
    if (!Number.isInteger(p.miles) || p.miles <= 0) {
      issues.push("miles must be a positive whole number");
    }
    const key = [p.from, p.to].sort().join("-");
    if (seen.has(key)) issues.push(`same pair as row ${seen.get(key)}`);
    else seen.set(key, i + 2);

    if (issues.length) problems.push({ label, issues });
    else valid.push(p);
  });
  return { problems, valid };
}

function showProblems(problems) {
  $problems.hidden = !problems.length;
  if (!problems.length) return;
  $problems.innerHTML =
    (problems.length > 1
      ? `<b>${problems.length} rows in the Miles sheet need fixing</b> and are not shown below:`
      : `<b>1 row in the Miles sheet needs fixing</b> and is not shown below:`) +
    `<ul>${problems
      .map(
        (p) =>
          `<li><code>${esc(p.label)}</code>: ${esc(p.issues.join("; "))}</li>`,
      )
      .join("")}</ul>`;
}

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

function render(pairs) {
  const { problems, valid } = check(pairs);
  showProblems(problems);
  const rows = valid.sort(
    (x, y) => x.from.localeCompare(y.from) || x.to.localeCompare(y.to),
  );
  const $map = $("map");
  $map.closest(".map").hidden = !rows.length;
  if (rows.length) drawMap($map, rows, byIata);
  $count.textContent = rows.length
    ? `${rows.length.toLocaleString()} pair${rows.length > 1 ? "s" : ""}`
    : "";
  $list.innerHTML =
    rows.length || problems.length
      ? rows.map(row).join("")
      : `<li class="empty">No airport pairs yet. Add rows to the Miles tab of
      the Flights sheet, with Origin, Destination and Miles columns.</li>`;
}

async function loadMiles(auth) {
  $count.textContent = "Loading route miles…";
  try {
    const token = await auth.getToken();
    const res = await fetch(`${SHEETS_API}/flights/miles`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`/flights/miles returned ${res.status}`);
    render(await res.json());
  } catch (e) {
    console.error("Couldn't load route miles", e);
    $count.textContent = `Couldn't load route miles: ${e.message || e}`;
  }
}

async function start() {
  let auth;
  try {
    auth = await initAuth();
  } catch (e) {
    console.error("Sign-in check failed", e);
    $("status").textContent =
      "Couldn't check sign-in. Reload the page to try again.";
    return;
  }
  $("status").hidden = true;
  if (showAccount(auth)) loadMiles(auth);
}

start();
