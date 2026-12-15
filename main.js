import { $, airportHue, esc } from "./lib/common.js";
import {
  SHEETS_API,
  handleAuthRedirect,
  initAuth,
  isAuthRedirect,
} from "./lib/auth.js";

// Shown only to signed-in users. This hides the section in the browser; any
// data it shows later must come from an API that checks the sign-in token,
// since this page's code is public.
const $status = $("status");

// Read the token's payload (the middle part of the JWT) to show what it is
// for and when it expires. This doesn't verify it; the API does that.
function decode(token) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = new TextDecoder().decode(
      Uint8Array.from(atob(part), (c) => c.charCodeAt(0)),
    );
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
}

const formatTime = (seconds) =>
  new Date(seconds * 1000).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

function showToken(token) {
  const $text = $("tokenText");
  $text.value = token;
  $("copyToken").disabled = false;
  const payload = decode(token);
  if (!payload) {
    $("tokenInfo").textContent =
      "This token isn't a JWT, so the sheets API won't accept it.";
    return;
  }
  const aud = [].concat(payload.aud ?? []);
  $("tokenInfo").innerHTML =
    `For <code>${esc(aud[0] ?? "unknown")}</code> · ` +
    `expires <b>${esc(formatTime(payload.exp))}</b>`;
}

async function loadToken(auth, fresh = false) {
  const $info = $("tokenInfo");
  $info.textContent = "Getting token…";
  $("copyToken").disabled = true;
  try {
    showToken(await auth.getToken({ fresh }));
  } catch (e) {
    console.error("Couldn't get a token", e);
    $("tokenText").value = "";
    $info.textContent =
      /login_required|consent_required|missing_refresh_token|invalid_grant/.test(
        `${e.error} ${e.message}`,
      )
        ? "Your sign-in expired. Sign out and sign in again to get a token."
        : `Couldn't get a token: ${e.message || e}`;
  }
}

async function copyToken() {
  const $text = $("tokenText");
  const $btn = $("copyToken");
  try {
    await navigator.clipboard.writeText($text.value);
    $btn.textContent = "Copied";
  } catch (e) {
    $text.select();
    $btn.textContent = "Press ⌘C / Ctrl+C";
  }
  setTimeout(() => ($btn.textContent = "Copy"), 2000);
}

// Trips from the Flights spreadsheet's Trips tab. The sheets API splits them
// into pending (not yet flown, a list) and completed (flown, grouped by year).
async function getJson(token, path) {
  const res = await fetch(`${SHEETS_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.json();
}

// Fields not shown in the tables. Flown is implied by the group a trip is in.
// Advance days is left out to save room.
const HIDDEN_FIELDS = new Set(["Flown", "Advance days"]);

// Show sheet dates (M/D/YYYY) as MM/DD/YY, e.g. 1/1/2027 -> 01/01/27.
function formatCell(value) {
  const s = String(value ?? "");
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/\d{2}(\d{2})$/);
  return m ? `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${m[3]}` : s;
}

// The trip's Date as MM/DD, e.g. 1/1/2027 -> 01/01. The year is left out
// because the table is already grouped by year. Other dates (Purchase date,
// Credit Expiry) keep their year.
function formatTripDate(value) {
  const m = String(value ?? "").match(/^(\d{1,2})\/(\d{1,2})\/\d{4}$/);
  return m
    ? `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}`
    : formatCell(value);
}

// From and To are shown together as one Route column: an airport pill for
// each code, with an arrow between, e.g. [BOS] → [LGA].
function route(t) {
  return [t.From, t.To]
    .filter(Boolean)
    .map(
      (code) =>
        `<span class="airport-pill" style="--hue: ${airportHue(code)}">${esc(code)}</span>`,
    )
    .join(`<span class="route-arrow" aria-label="to">→</span>`);
}

// Day shows as colored text, a different color for each day (in style.css).
const DAYS = new Set(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);

// Airline shows as a colored pill, in a color inspired by the airline's
// brand: [hue, saturation], where saturation 1 is full color and lower is
// grayer. Codes not listed get a hue picked from their letters, so they stay
// the same everywhere.
const AIRLINE_COLORS = {
  AA: [210, 0.15], // American: silver
  DL: [355, 1], // Delta: red
  UA: [228, 1], // United: navy blue
  B6: [205, 1], // JetBlue: sky blue
  AS: [170, 1], // Alaska: teal
  AC: [10, 0.45], // Air Canada: muted red
  CI: [330, 1], // China Airlines: plum blossom pink
  KE: [190, 1], // Korean Air: light cyan
  LH: [50, 1], // Lufthansa: yellow
  NH: [245, 1], // ANA: indigo blue
  SQ: [38, 1], // Singapore: gold
  BA: [265, 0.6], // British Airways: muted blue-violet
  HA: [290, 1], // Hawaiian: purple
  OZ: [25, 1], // Asiana: orange
};
const PILL_FIELDS = new Set(["Day", "Airline"]);

function airlineColor(code) {
  if (code in AIRLINE_COLORS) return AIRLINE_COLORS[code];
  let h = 0;
  for (const c of code) h = (h * 31 + c.charCodeAt(0)) % 360;
  return [h, 1];
}

function pill(field, value) {
  if (!value) return "";
  if (field === "Day") {
    return DAYS.has(value)
      ? `<span class="day ${value.toLowerCase()}">${esc(value)}</span>`
      : esc(value);
  }
  const [hue, sat] = airlineColor(value);
  return `<span class="pill" style="--hue: ${hue}; --sat: ${sat}">${esc(value)}</span>`;
}

// Travel type shows as an emoji, with the word on hover and for screen
// readers. Other values show as text.
const TRAVEL_ICONS = { Commute: "🏢", Travel: "🧳" };

function travelType(value) {
  const icon = TRAVEL_ICONS[value];
  return icon
    ? `<span class="icon" title="${esc(value)}" role="img" aria-label="${esc(value)}">${icon}</span>`
    : esc(value);
}

// Columns whose header is left blank, so the column is only as wide as its
// values. The values (AA, DL, 🏢, 🧳) make the column clear on their own.
const NO_HEADER = new Set(["Airline", "Travel type"]);

// Cabin class (Class purchased, Class Flown) shows as a short pill, with the
// full name on hover: [label, hue, saturation], muted so the airline pills
// stand out more. Other values show as a gray pill with their own text.
const CLASSES = {
  Economy: ["Econ", 212, 0.8], // blue
  "Premium Economy": ["P. Econ", 140, 0.35], // soft green
  Business: ["Biz", 45, 0.6], // gold
  First: ["First", 280, 0.35], // muted purple
};

function cabinClass(value) {
  if (!value) return "";
  const [label, hue, sat] = CLASSES[value] ?? [value, 0, 0];
  return `<span class="pill class-pill" title="${esc(value)}" style="--hue: ${hue}; --sat: ${sat}">${esc(label)}</span>`;
}

function cellHtml(trip, field) {
  if (field === "Route") return route(trip);
  if (field.startsWith("Class")) return cabinClass(String(trip[field] ?? ""));
  if (PILL_FIELDS.has(field)) return pill(field, String(trip[field] ?? ""));
  if (field === "Travel type") return travelType(String(trip[field] ?? ""));
  return esc(cellValue(trip, field));
}

function cellValue(trip, field) {
  if (field === "Date") return formatTripDate(trip.Date);
  return formatCell(trip[field]);
}

// Monday of the trip's week (weeks run Monday to Sunday) as YYYY-MM-DD, so
// every trip in the same week gets the same key. E.g. 1/13/2027 (Wed) and
// 1/17/2027 (Sun) both give "2027-01-11". Null if Date isn't M/D/YYYY.
function weekKey(trip) {
  const m = String(trip.Date ?? "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const day = new Date(Date.UTC(m[3], m[1] - 1, m[2]));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function tripsTable(groups) {
  const fields = [
    ...new Set(groups.flatMap(([, trips]) => trips.flatMap(Object.keys))),
  ]
    .filter((f) => !HIDDEN_FIELDS.has(f) && f !== "To")
    .map((f) => (f === "From" ? "Route" : f));
  // Day goes before Date, e.g. "Fri 12/18".
  if (fields.includes("Day") && fields.includes("Date")) {
    fields.splice(fields.indexOf("Day"), 1);
    fields.splice(fields.indexOf("Date"), 0, "Day");
  }
  const head = fields
    .map((f) =>
      NO_HEADER.has(f)
        ? `<th class="no-header" aria-label="${esc(f)}"></th>`
        : `<th>${esc(f)}</th>`,
    )
    .join("");
  const body = groups
    .map(([title, trips]) => {
      const open = yearStartsOpen(title);
      const label = `<tr class="group"><th colspan="${fields.length}">${toggle(`${esc(title)} <span class="count">${trips.length}</span>`, open)}</th></tr>`;
      // Alternate the background each time the week changes.
      let week;
      let shaded = true;
      const rows = trips.map((t) => {
        const key = weekKey(t);
        if (key !== week) shaded = !shaded;
        week = key;
        const cls = shaded ? ' class="alt-week"' : "";
        return `<tr${cls}>${fields.map((f) => `<td>${cellHtml(t, f)}</td>`).join("")}</tr>`;
      });
      return `<tbody${open ? "" : ' class="collapsed"'}>${label}${rows.join("")}</tbody>`;
    })
    .join("");
  return `
    <div class="table-scroll trips">
      <table>
        <thead><tr>${head}</tr></thead>
        ${body}
      </table>
    </div>`;
}

// Summary of flown trips, like the pivot table in the Flights sheet: each
// year (newest first), then each travel type, then each airline, with the
// sum of USD, Points and Accruals. Year and travel type rows show the
// totals for the rows under them.
const SUM_FIELDS = ["USD", "Points", "Accruals"];

// Matches the media query in style.css that puts the summary in a sidebar.
const SIDEBAR_QUERY = "(min-width: 80em)";
// Matches the media query in style.css from which the Flown table is always
// shown (side by side with Upcoming, or stacked in the sidebar).
const SIDE_BY_SIDE_QUERY = "(min-width: 50em)";

// The API returns cells as shown in the sheet, e.g. "$1,234.56" or "12,500".
// Blank or non-numeric cells count as 0.
function toNumber(value) {
  const n = parseFloat(String(value ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const formatSum = (field, n) =>
  field === "USD" ? usd.format(n) : whole.format(n);

function sums(trips) {
  const total = Object.fromEntries(SUM_FIELDS.map((f) => [f, 0]));
  for (const t of trips) for (const f of SUM_FIELDS) total[f] += toNumber(t[f]);
  return total;
}

// Group trips by a field's value, sorted by that value (blanks last).
function groupBy(trips, field) {
  const groups = new Map();
  for (const t of trips) {
    const key = String(t[field] ?? "").trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups].sort(([a], [b]) =>
    !a ? 1 : !b ? -1 : a.localeCompare(b),
  );
}

// A row's cells: the number of flights, then each sum.
function sumCells(trips) {
  const total = sums(trips);
  const count = `<td class="num">${trips.length}</td>`;
  return (
    count +
    SUM_FIELDS.map(
      (f) =>
        `<td class="num${total[f] ? "" : " zero"}">${esc(formatSum(f, total[f]))}</td>`,
    ).join("")
  );
}

// Group trips by the year of their Date (M/D/YYYY), like /flights/completed.
function byYear(trips) {
  const years = {};
  for (const t of trips) {
    const year = String(t.Date ?? "").match(/\b\d{4}\b/)?.[0];
    if (year) (years[year] ??= []).push(t);
  }
  return years;
}

// One summary table: each year (newest first), then travel type, then
// airline. `label` heads the first column (Upcoming, Flown).
// Older years start collapsed, in the flights table and the Flown summary.
// The previous year stays open through February, while the new year has
// only a few flights. Groups that aren't years (Upcoming) start open.
function yearStartsOpen(title) {
  const year = Number(title);
  if (!Number.isInteger(year)) return true;
  const now = new Date();
  return year >= now.getFullYear() - (now.getMonth() < 2 ? 1 : 0);
}

// Year rows (flights table and summaries) and travel type rows (summaries)
// collapse the rows under them; the row itself keeps its label and totals.
function toggle(label, open = true) {
  return `<button class="row-toggle" type="button" aria-expanded="${open}">${label}</button>`;
}

function onGroupToggle(e) {
  const row = e.target.closest(".trips tr.group, .summary tr.type");
  if (!row) return;
  const button = row.querySelector(".row-toggle");
  const open = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(open));
  const tbody = row.closest("tbody");
  if (row.classList.contains("group")) {
    tbody.classList.toggle("collapsed", !open);
  } else {
    for (const r of tbody.querySelectorAll(
      `tr.airline[data-type="${row.dataset.type}"]`,
    )) {
      r.hidden = !open;
    }
  }
}

// With collapseOld, older years start collapsed (see yearStartsOpen).
function summaryTable(label, tripsByYear, { collapseOld = false } = {}) {
  const years = Object.keys(tripsByYear).sort((a, b) => b - a);
  if (!years.length) return "";
  const body = years
    .map((year) => {
      const trips = tripsByYear[year];
      const open = !collapseOld || yearStartsOpen(year);
      const rows = [
        `<tr class="group"><th scope="rowgroup">${toggle(esc(year), open)}</th>${sumCells(trips)}</tr>`,
      ];
      groupBy(trips, "Travel type").forEach(([type, typeTrips], i) => {
        const icon = TRAVEL_ICONS[type]
          ? `<span aria-hidden="true">${TRAVEL_ICONS[type]}</span> `
          : "";
        rows.push(
          `<tr class="type" data-type="${i}"><th scope="row">${toggle(`${icon}<span class="type-name">${esc(type || "Other")}</span>`)}</th>${sumCells(typeTrips)}</tr>`,
        );
        for (const [airline, airlineTrips] of groupBy(typeTrips, "Airline")) {
          rows.push(
            `<tr class="airline" data-type="${i}"><th scope="row">${pill("Airline", airline) || "?"}</th>${sumCells(airlineTrips)}</tr>`,
          );
        }
      });
      return `<tbody${open ? "" : ' class="collapsed"'}>${rows.join("")}</tbody>`;
    })
    .join("");
  return `
    <div class="table-scroll trips">
      <table>
        <thead><tr><th>${esc(label)}</th><th class="num" title="Number of flights">No.</th>${SUM_FIELDS.map((f) => `<th class="num">${esc(f)}</th>`).join("")}</tr></thead>
        ${body}
      </table>
    </div>`;
}

// Upcoming trips flagged "I" in the sheet's Flag column, and flown trips:
// side by side on medium screens, stacked on phones and in the sidebar.
function summaries(pending, completed) {
  const flagged = pending.filter((t) => String(t.Flag ?? "").trim() === "I");
  // Beside the flights table on wide screens (open), above it on narrow
  // ones (closed), so the flights list stays the main view.
  const open = matchMedia(SIDEBAR_QUERY).matches ? " open" : "";
  // On phones (tables stacked) the Flown table can be collapsed on its own,
  // since it's long. From 50em it's always shown (its toggle is hidden).
  const flownOpen = matchMedia(SIDE_BY_SIDE_QUERY).matches ? " open" : "";
  const flown = summaryTable("Flown", completed, { collapseOld: true });
  const tables =
    summaryTable("Upcoming (I)", byYear(flagged)) +
    (flown
      ? `<details class="flown"${flownOpen}><summary>Flown</summary>${flown}</details>`
      : "");
  if (!tables) return "";
  return `
    <details class="summary"${open}>
      <summary>Summary</summary>
      <div class="summary-tables">${tables}</div>
    </details>`;
}

function renderFlights(pending, completed) {
  const groups = [];
  if (pending.length) groups.push(["Upcoming", pending]);
  Object.keys(completed)
    .sort((a, b) => b - a)
    .forEach((year) => groups.push([year, completed[year]]));
  $("flights").innerHTML = groups.length
    ? summaries(pending, completed) + tripsTable(groups)
    : `<p class="sub">No flights yet.</p>`;
  $("rawJson").textContent = JSON.stringify({ pending, completed }, null, 2);
  $("rawData").hidden = false;
}

async function loadFlights(auth) {
  const $flights = $("flights");
  $flights.textContent = "Loading flights…";
  $flights.addEventListener("click", onGroupToggle);
  try {
    const token = await auth.getToken();
    const [pending, completed] = await Promise.all([
      getJson(token, "/flights/pending"),
      getJson(token, "/flights/completed"),
    ]);
    renderFlights(pending, completed);
  } catch (e) {
    console.error("Couldn't load flights", e);
    $flights.textContent = `Couldn't load flights: ${e.message || e}`;
  }
}

async function start() {
  let auth;
  try {
    auth = await initAuth();
  } catch (e) {
    console.error("Sign-in check failed", e);
    $status.textContent =
      "Couldn't check sign-in. Reload the page to try again.";
    return;
  }
  $status.hidden = true;
  $("signIn").onclick = () => auth.login();
  $("signOut").onclick = () => auth.logout();
  $("account").hidden = false;
  if (!auth.user) {
    $("signIn").hidden = false;
    $("signedOut").hidden = false;
    return;
  }
  $("who").textContent = auth.user.name || auth.user.email || "you";
  const $menu = $("accountMenu");
  $menu.hidden = false;
  // Close the account menu on a click anywhere else.
  document.addEventListener("click", (e) => {
    if (!$menu.contains(e.target)) $menu.open = false;
  });
  $("signedIn").hidden = false;
  $("copyToken").onclick = copyToken;
  $("newToken").onclick = () => loadToken(auth, true);
  loadToken(auth);
  loadFlights(auth);
}

// This page is also the Auth0 callback and logout URL for every section.
// Finish that first, so the sign-in check below sees the new session.
async function main() {
  if (isAuthRedirect()) {
    document.documentElement.classList.add("auth-redirect");
    if (await handleAuthRedirect()) return;
    document.documentElement.classList.remove("auth-redirect");
  }
  start();
}

main();
