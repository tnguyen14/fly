import { $, airportHue, esc } from "./lib/common.js";
import { handleAuthRedirect, initAuth, isAuthRedirect } from "./lib/auth.js";
import {
  FLIGHTS_LIST,
  LISTS_API,
  byNewest,
  dayOf,
  yearOf,
} from "./lib/flights.js";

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
      "This token isn't a JWT, so the lists API won't accept it.";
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

// Flights from the lists API (list flights/tri). Each item is a Flight (see
// lib/flights.js): booked ones show as Upcoming, flown ones by year.
async function getFlights(token) {
  const path = `/${FLIGHTS_LIST}/items`;
  const res = await fetch(`${LISTS_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return res.json();
}

const pad = (n) => String(n).padStart(2, "0");

// YYYY-MM-DD -> MM/DD/YY, e.g. 2027-01-01 -> 01/01/27.
function formatDate(iso) {
  const m = String(iso ?? "").match(/^\d{2}(\d{2})-(\d{2})-(\d{2})$/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : "";
}

// YYYY-MM-DD -> MM/DD. The year is left out because the table is already
// grouped by year. Other dates (Purchase date, Credit Expiry) keep their year.
const formatFlightDate = (iso) =>
  String(iso ?? "")
    .slice(5)
    .replace("-", "/");

// HH:MM (24h) -> 6:01 PM
function formatTime12(hhmm) {
  const m = String(hhmm ?? "").match(/^(\d{2}):(\d{2})$/);
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

// From and To are shown together as one Route column: an airport pill for
// each code, with an arrow between, e.g. [BOS] → [LGA].
function route(f) {
  return [f.from, f.to]
    .filter(Boolean)
    .map(
      (code) =>
        `<span class="airport-pill" style="--hue: ${airportHue(code)}">${esc(code)}</span>`,
    )
    .join(`<span class="route-arrow" aria-label="to">→</span>`);
}

// Day shows as colored text, a different color for each day (in style.css).
function day(f) {
  const value = dayOf(f);
  return value
    ? `<span class="day ${value.toLowerCase()}">${esc(value)}</span>`
    : "";
}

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

function airlineColor(code) {
  if (code in AIRLINE_COLORS) return AIRLINE_COLORS[code];
  let h = 0;
  for (const c of code) h = (h * 31 + c.charCodeAt(0)) % 360;
  return [h, 1];
}

function airlinePill(code) {
  if (!code) return "";
  const [hue, sat] = airlineColor(code);
  return `<span class="pill" style="--hue: ${hue}; --sat: ${sat}">${esc(code)}</span>`;
}

// Travel type shows as an emoji, with the word on hover and for screen
// readers. Other values show as text.
const TRAVEL_TYPES = {
  commute: ["Commute", "🏢"],
  travel: ["Travel", "🧳"],
};
const travelName = (type) => TRAVEL_TYPES[type]?.[0] ?? type ?? "";

function travelType(type) {
  const [name, icon] = TRAVEL_TYPES[type] ?? [type ?? ""];
  return icon
    ? `<span class="icon" title="${esc(name)}" role="img" aria-label="${esc(name)}">${icon}</span>`
    : esc(name);
}

// Cabin class (purchased, flown) shows as a short pill, with the full name on
// hover: [label, name, hue, saturation], muted so the airline pills stand out
// more. Other values show as a gray pill with their own text.
const CABINS = {
  economy: ["Econ", "Economy", 212, 0.8], // blue
  premium_economy: ["P. Econ", "Premium Economy", 140, 0.35], // soft green
  business: ["Biz", "Business", 45, 0.6], // gold
  first: ["First", "First", 280, 0.35], // muted purple
};

function cabinClass(value) {
  if (!value) return "";
  const [label, name, hue, sat] = CABINS[value] ?? [value, value, 0, 0];
  return `<span class="pill class-pill" title="${esc(name)}" style="--hue: ${hue}; --sat: ${sat}">${esc(label)}</span>`;
}

// Columns of the flights table, in order. `html` returns the cell's
// contents. Columns with noHeader leave the header blank, so the column is
// only as wide as its values (AA, DL, 🏢, 🧳 are clear on their own).
// Advance days is left out to save room.
const COLUMNS = [
  { label: "Day", html: day },
  { label: "Date", html: (f) => esc(formatFlightDate(f.date)) },
  { label: "Airline", noHeader: true, html: (f) => airlinePill(f.airline) },
  { label: "Route", html: route },
  { label: "Sched. Dep.", html: (f) => esc(formatTime12(f.sched_dep)) },
  {
    label: "USD",
    html: (f) => (f.usd_cents ? esc(usd.format(f.usd_cents / 100)) : ""),
  },
  {
    label: "Points",
    html: (f) => (f.points ? esc(whole.format(f.points)) : ""),
  },
  { label: "Credit Expiry", html: (f) => esc(formatDate(f.credit_expires_on)) },
  {
    label: "Travel type",
    noHeader: true,
    html: (f) => travelType(f.travel_type),
  },
  { label: "Class Purchased", html: (f) => cabinClass(f.class_purchased) },
  { label: "Class Flown", html: (f) => cabinClass(f.class_flown) },
  { label: "Comp. Upgrade", html: (f) => (f.comp_upgrade ? "✓" : "") },
  { label: "Cert.", html: (f) => esc(f.upgrade_cert ?? "") },
  { label: "Purchase date", html: (f) => esc(formatDate(f.purchased_on)) },
  {
    label: "Accruals",
    html: (f) => (f.accruals ? esc(whole.format(f.accruals)) : ""),
  },
];

// Monday of the flight's week (weeks run Monday to Sunday) as YYYY-MM-DD, so
// every flight in the same week gets the same key. E.g. 2027-01-13 (Wed) and
// 2027-01-17 (Sun) both give "2027-01-11".
function weekKey(f) {
  const m = String(f.date ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(m[1], m[2] - 1, m[3]));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function flightsTable(groups) {
  const head = COLUMNS.map(({ label, noHeader }) =>
    noHeader
      ? `<th class="no-header" aria-label="${esc(label)}"></th>`
      : `<th>${esc(label)}</th>`,
  ).join("");
  const body = groups
    .map(([title, flights]) => {
      const open = yearStartsOpen(title);
      const label = `<tr class="group"><th colspan="${COLUMNS.length}">${toggle(`${esc(title)} <span class="count">${flights.length}</span>`, open)}</th></tr>`;
      // Alternate the background each time the week changes.
      let week;
      let shaded = true;
      const rows = flights.map((f) => {
        const key = weekKey(f);
        if (key !== week) shaded = !shaded;
        week = key;
        const cls = shaded ? ' class="alt-week"' : "";
        return `<tr${cls}>${COLUMNS.map((c) => `<td>${c.html(f)}</td>`).join("")}</tr>`;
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

// Summary of flights, like the pivot tables in the old Flights sheet: each
// year (newest first), then each travel type, then each airline, with the
// sum of USD, Points and Accruals. Year and travel type rows show the
// totals for the rows under them.
const SUMS = [
  { label: "USD", value: (f) => (f.usd_cents ?? 0) / 100, format: usd },
  { label: "Points", value: (f) => f.points ?? 0, format: whole },
  { label: "Accruals", value: (f) => f.accruals ?? 0, format: whole },
];

// Matches the media query in style.css that puts the summary in a sidebar.
const SIDEBAR_QUERY = "(min-width: 80em)";
// Matches the media query in style.css that puts the two summary tables
// side by side.
const SIDE_BY_SIDE_QUERY = "(min-width: 50em)";

// Group flights by a key, sorted by that key (blanks last).
function groupBy(flights, key) {
  const groups = new Map();
  for (const f of flights) {
    const k = String(key(f) ?? "").trim();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  return [...groups].sort(([a], [b]) =>
    !a ? 1 : !b ? -1 : a.localeCompare(b),
  );
}

// A row's cells: the number of flights, then each sum.
function sumCells(flights) {
  const count = `<td class="num">${flights.length}</td>`;
  return (
    count +
    SUMS.map(({ value, format }) => {
      const total = flights.reduce((sum, f) => sum + value(f), 0);
      return `<td class="num${total ? "" : " zero"}">${esc(format.format(total))}</td>`;
    }).join("")
  );
}

// Group flights by year, as { "2027": [...] }.
const byYear = (flights) => Object.fromEntries(groupBy(flights, yearOf));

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

// One summary table: each year (newest first), then travel type, then
// airline. `label` heads the first column (Upcoming, Flown). With
// collapseOld, older years start collapsed (see yearStartsOpen).
function summaryTable(label, flightsByYear, { collapseOld = false } = {}) {
  const years = Object.keys(flightsByYear).sort((a, b) => b - a);
  if (!years.length) return "";
  const body = years
    .map((year) => {
      const flights = flightsByYear[year];
      const open = !collapseOld || yearStartsOpen(year);
      const rows = [
        `<tr class="group"><th scope="rowgroup">${toggle(esc(year), open)}</th>${sumCells(flights)}</tr>`,
      ];
      groupBy(flights, (f) => f.travel_type).forEach(
        ([type, typeFlights], i) => {
          const icon = TRAVEL_TYPES[type]
            ? `<span aria-hidden="true">${TRAVEL_TYPES[type][1]}</span> `
            : "";
          rows.push(
            `<tr class="type" data-type="${i}"><th scope="row">${toggle(`${icon}<span class="type-name">${esc(travelName(type) || "Other")}</span>`)}</th>${sumCells(typeFlights)}</tr>`,
          );
          for (const [airline, airlineFlights] of groupBy(
            typeFlights,
            (f) => f.airline,
          )) {
            rows.push(
              `<tr class="airline" data-type="${i}"><th scope="row">${airlinePill(airline) || "?"}</th>${sumCells(airlineFlights)}</tr>`,
            );
          }
        },
      );
      return `<tbody${open ? "" : ' class="collapsed"'}>${rows.join("")}</tbody>`;
    })
    .join("");
  return `
    <div class="table-scroll trips">
      <table>
        <thead><tr><th>${esc(label)}</th><th class="num">Flights</th>${SUMS.map(({ label }) => `<th class="num">${esc(label)}</th>`).join("")}</tr></thead>
        ${body}
      </table>
    </div>`;
}

// Upcoming (booked) and flown flights, side by side (stacked on narrow
// screens).
function summaries(booked, flownByYear) {
  // Beside the flights table on wide screens (open), above it on narrow
  // ones (closed), so the flights list stays the main view.
  const open = matchMedia(SIDEBAR_QUERY).matches ? " open" : "";
  // On phones (tables stacked) the Flown table can be collapsed on its own,
  // since it's long. When the tables are side by side it's always shown
  // (its toggle is hidden).
  const flownOpen = matchMedia(SIDE_BY_SIDE_QUERY).matches ? " open" : "";
  const flown = summaryTable("Flown", flownByYear, { collapseOld: true });
  const tables =
    summaryTable("Upcoming", byYear(booked)) +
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

function renderFlights(flights) {
  const sorted = [...flights].sort(byNewest);
  const booked = sorted.filter((f) => f.status !== "flown");
  const flownByYear = byYear(sorted.filter((f) => f.status === "flown"));
  const groups = [];
  if (booked.length) groups.push(["Upcoming", booked]);
  Object.keys(flownByYear)
    .sort((a, b) => b - a)
    .forEach((year) => groups.push([year, flownByYear[year]]));
  $("flights").innerHTML = groups.length
    ? summaries(booked, flownByYear) + flightsTable(groups)
    : `<p class="sub">No flights yet.</p>`;
  $("rawJson").textContent = JSON.stringify(flights, null, 2);
  $("rawData").hidden = false;
}

async function loadFlights(auth) {
  const $flights = $("flights");
  $flights.textContent = "Loading flights…";
  $flights.addEventListener("click", onGroupToggle);
  try {
    renderFlights(await getFlights(await auth.getToken()));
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
