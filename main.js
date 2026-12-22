import { $, airportHue, esc } from "./lib/common.js";
import { handleAuthRedirect, initAuth, isAuthRedirect } from "./lib/auth.js";
import { createEditor } from "./lib/editor.js";
import {
  AIRLINES,
  CABINS,
  CABIN_PILLS,
  STATUSES,
  TRAVEL_ICONS,
  TRAVEL_TYPES,
  UPGRADES,
  advanceDays,
  byNewest,
  dayOf,
  getFlights,
  isIntended,
  weekOf,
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

// YYYY-MM-DD -> MM/DD/YY, e.g. 2027-01-01 -> 01/01/27.
function formatDate(iso) {
  const m = String(iso ?? "").match(/^\d{2}(\d{2})-(\d{2})-(\d{2})$/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : String(iso ?? "");
}

// The flight's date as MM/DD, e.g. 2027-01-01 -> 01/01. The year is left
// out because the table is already grouped by year. Other dates (Purchase
// date, Credit Expiry) keep their year.
function formatFlightDate(iso) {
  const m = String(iso ?? "").match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${m[1]}/${m[2]}` : String(iso ?? "");
}

// HH:MM (24-hour) -> 6:05 AM, as the sheet showed it.
function formatTime12(hhmm) {
  const m = String(hhmm ?? "").match(/^(\d{2}):(\d{2})$/);
  if (!m) return String(hhmm ?? "");
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const dollars = (cents) => (cents ?? 0) / 100;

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

function dayText(value) {
  return DAYS.has(value)
    ? `<span class="day ${value.toLowerCase()}">${esc(value)}</span>`
    : esc(value);
}

// Travel type shows as an emoji, with the word on hover and for screen
// readers. Other values show as text.
const travelLabel = (value) => TRAVEL_TYPES[value] ?? String(value ?? "");

function travelType(value) {
  const icon = TRAVEL_ICONS[value];
  const label = esc(travelLabel(value));
  return icon
    ? `<span class="icon" title="${label}" role="img" aria-label="${label}">${icon}</span>`
    : label;
}

// Cabin class shows as a short pill, with the full name on hover, after what
// it is (such as "Purchased") if given. Other values show as a gray pill with
// their own text.
function cabinClass(value, what = "") {
  if (!value) return "";
  const [label, hue, sat] = CABIN_PILLS[value] ?? [value, 0, 0];
  const title = (what && `${what}: `) + (CABINS[value] ?? value);
  return `<span class="pill class-pill" title="${esc(title)}" style="--hue: ${hue}; --sat: ${sat}">${esc(label)}</span>`;
}

// How a flight was upgraded, as a small round badge: C for a complimentary
// upgrade, or the certificate's first letter, each with a color (in
// style.css). Other certificates show their own text in gray.
function upgradeBadge(f) {
  const { upgrade } = f;
  if (!upgrade) return "";
  const known = UPGRADES[upgrade];
  const title = `Upgrade: ${known?.name ?? upgrade}`;
  return `<span class="upgrade-badge ${known ? upgrade.toLowerCase() : "other"}" title="${esc(title)}" role="img" aria-label="${esc(title)}">${esc(known?.letter ?? upgrade)}</span>`;
}

// The cabin purchased or, if the one flown is different, both in one split
// pill: [Econ|Biz]. How it was upgraded comes after, and shows as soon as
// it's recorded, even before the new cabin is known.
function cabins(f) {
  const { class_purchased: purchased, class_flown: flown } = f;
  const pill =
    flown && flown !== purchased
      ? `<span class="split-pill">${cabinClass(purchased, "Purchased")}${cabinClass(flown, f.status === "flown" ? "Flown" : "Changed to")}</span>`
      : cabinClass(purchased);
  return pill + upgradeBadge(f);
}

const text = (value) => esc(value ?? "");
const number = (value) => (value == null ? "" : esc(whole.format(value)));

// Points in thousands, to one decimal: 44,200 -> 44.2k.
const thousands = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const shortPoints = (points) =>
  points < 1000 ? whole.format(points) : `${thousands.format(points / 1000)}k`;

// What was paid, in cash, points or both: $147.40, 44.2k, or $5.60 · 44.2k,
// with the exact points on hover. Cash paid along with points (usually fees)
// is gray, and left out if zero.
function cost({ usd_cents: cents, points }) {
  const cash = cents == null ? "" : esc(usd.format(dollars(cents)));
  if (!points) return cash;
  const fees = cents ? `<span class="cost-fees">${cash} ·</span> ` : "";
  return `${fees}<span title="${number(points)} points">${esc(shortPoints(points))}</span>`;
}

// Columns of the flights table, in order: header, cell HTML, and whether
// the header is left blank, so the column is only as wide as its values
// (AA, DL, 🏢, 🧳 make the column clear on their own). Flown is implied by
// the group a flight is in. What isn't here is in the row's details. Day is
// the button that shows them, for the keyboard; a press anywhere on the row
// does the same.
const COLUMNS = [
  {
    label: "Day",
    cell: (f) =>
      `<button class="details-btn" type="button" aria-expanded="false">${dayText(dayOf(f))}</button>`,
  },
  { label: "Date", cell: (f) => text(formatFlightDate(f.date)) },
  { label: "Airline", noHeader: true, cell: (f) => airlinePill(f.airline) },
  { label: "Route", cell: route },
  { label: "Sched. Dep.", cell: (f) => text(formatTime12(f.sched_dep)) },
  { label: "Cost", cell: cost },
  {
    label: "Credit Expiry",
    cell: (f) => text(f.credit_expires_on && formatDate(f.credit_expires_on)),
  },
  {
    label: "Travel type",
    noHeader: true,
    cell: (f) => (f.travel_type ? travelType(f.travel_type) : ""),
  },
  { label: "Class", cell: cabins },
  {
    label: "Purchase date",
    cell: (f) => text(f.purchased_on && formatDate(f.purchased_on)),
  },
  { label: "Accruals", cell: (f) => number(f.accruals) },
];

// Shown under a flight's row when it's pressed: label, value HTML.
const DETAILS = [
  { label: "PNR", value: (f) => f.pnr && `<code>${esc(f.pnr)}</code>` },
  {
    label: "Flight",
    value: (f) =>
      esc(
        [AIRLINES[f.airline] ?? f.airline, f.flight_number]
          .filter(Boolean)
          .join(" "),
      ),
  },
  {
    label: "Purchased",
    value: (f) => {
      const days = advanceDays(f);
      return days == null ? "" : `${days} ${days === 1 ? "day" : "days"} ahead`;
    },
  },
];

function toggleDetails(row, f) {
  const open = row.classList.toggle("open");
  row.querySelector(".details-btn").setAttribute("aria-expanded", String(open));
  if (!open) return row.nextElementSibling.remove();
  const items = DETAILS.map(
    ({ label, value }) =>
      `<div><dt>${esc(label)}</dt><dd>${value(f) || "–"}</dd></div>`,
  ).join("");
  // Shaded and marked like the flight's own row.
  const cls = ["alt-week", "intended", "watching"].filter((c) =>
    row.classList.contains(c),
  );
  row.insertAdjacentHTML(
    "afterend",
    `<tr class="${["details", ...cls].join(" ")}"><td colspan="${row.cells.length}"><dl>${items}</dl></td></tr>`,
  );
}

const editButton = (f) =>
  `<button class="edit-btn" type="button" aria-label="${esc(`Edit ${formatFlightDate(f.date)} ${f.from} to ${f.to}`)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z" /></svg></button>`;

// Upcoming reservations that aren't simply booked have a look of their own
// (in style.css), with the word on hover.
const MARKS = { intended: "Intended", watching: STATUSES.watching };
const markOf = (f) =>
  isIntended(f) ? "intended" : f.status === "watching" ? "watching" : "";

function flightsTable(groups) {
  // Leave out optional columns that no flight has a value for (e.g. Credit
  // Expiry before any are filled in).
  const flights = groups.flatMap(([, list]) => list);
  const cells = flights.map((f) => COLUMNS.map((c) => c.cell(f)));
  const shown = COLUMNS.map((_, i) => cells.some((row) => row[i]));
  const columns = COLUMNS.filter((_, i) => shown[i]);
  const cellsOf = new Map(
    flights.map((f, n) => [f, cells[n].filter((_, i) => shown[i])]),
  );
  const head = columns
    .map((c) =>
      c.noHeader
        ? `<th class="no-header" aria-label="${esc(c.label)}"></th>`
        : `<th>${esc(c.label)}</th>`,
    )
    .join("");
  const body = groups
    .map(([title, list]) => {
      const open = yearStartsOpen(title);
      const label = `<tr class="group"><th colspan="${columns.length + 1}">${toggle(`${esc(title)} <span class="count">${list.length}</span>`, open)}</th></tr>`;
      // Alternate the background each time the week changes.
      let week;
      let shaded = true;
      const rows = list.map((f) => {
        const key = weekOf(f);
        if (key !== week) shaded = !shaded;
        week = key;
        const mark = markOf(f);
        const cls = [
          shaded && "alt-week",
          mark,
          f.id === editing && "editing",
        ].filter(Boolean);
        const title = mark ? ` title="${MARKS[mark]}"` : "";
        return `<tr class="${cls.join(" ")}" data-id="${esc(f.id)}"${title}>${cellsOf
          .get(f)
          .map((html) => `<td>${html}</td>`)
          .join("")}<td class="edit-cell">${editButton(f)}</td></tr>`;
      });
      return `<tbody${open ? "" : ' class="collapsed"'}>${label}${rows.join("")}</tbody>`;
    })
    .join("");
  return `
    <div class="table-scroll trips">
      <table>
        <thead><tr>${head}<th class="no-header edit-cell" aria-label="Edit"></th></tr></thead>
        ${body}
      </table>
    </div>`;
}

// Summary of flown reservations, like the pivot table in the Flights sheet:
// each year (newest first), then each travel type, then each airline, with
// the sum of USD, Points and Accruals. Year and travel type rows show the
// totals for the rows under them.
const SUMS = [
  { label: "USD", value: (f) => dollars(f.usd_cents), format: usd.format },
  { label: "Points", value: (f) => f.points ?? 0, format: whole.format },
  { label: "Accruals", value: (f) => f.accruals ?? 0, format: whole.format },
];

// Matches the media query in style.css that puts the summary in a sidebar.
const SIDEBAR_QUERY = "(min-width: 80em)";
// Matches the media query in style.css from which the Flown table is always
// shown (side by side with Intended, or stacked in the sidebar).
const SIDE_BY_SIDE_QUERY = "(min-width: 50em)";

// Group flights by a field's value, sorted by that value (blanks last).
function groupBy(flights, field) {
  const groups = new Map();
  for (const f of flights) {
    const key = String(f[field] ?? "").trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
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
      return `<td class="num${total ? "" : " zero"}">${esc(format(total))}</td>`;
    }).join("")
  );
}

// Group flights by the year of their date.
function byYear(flights) {
  const years = {};
  for (const f of flights) {
    const year = yearOf(f);
    if (year) (years[year] ??= []).push(f);
  }
  return years;
}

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
  if (row) toggleRow(row);
}

function toggleRow(row) {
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
// airline. `label` heads the first column (Flown). With collapseOld, older
// years start collapsed (see yearStartsOpen).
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
      groupBy(flights, "travel_type").forEach(([type, typeFlights], i) => {
        const icon = TRAVEL_ICONS[type]
          ? `<span aria-hidden="true">${TRAVEL_ICONS[type]}</span> `
          : "";
        rows.push(
          `<tr class="type" data-type="${i}"><th scope="row">${toggle(`${icon}<span class="type-name">${esc(travelLabel(type) || "Other")}</span>`)}</th>${sumCells(typeFlights)}</tr>`,
        );
        for (const [airline, airlineFlights] of groupBy(
          typeFlights,
          "airline",
        )) {
          rows.push(
            `<tr class="airline" data-type="${i}"><th scope="row">${airlinePill(airline) || "?"}</th>${sumCells(airlineFlights)}</tr>`,
          );
        }
      });
      return `<tbody${open ? "" : ' class="collapsed"'}>${rows.join("")}</tbody>`;
    })
    .join("");
  return `
    <div class="table-scroll trips">
      <table>
        <thead><tr><th>${esc(label)}</th><th class="num" title="Number of flights">No.</th>${SUMS.map((s) => `<th class="num">${esc(s.label)}</th>`).join("")}</tr></thead>
        ${body}
      </table>
    </div>`;
}

// Upcoming reservations marked intended (the trips picked for travel among
// those booked), and flown ones: side by side on medium screens, stacked on
// phones and in the sidebar.
function summaries(upcoming, flown) {
  const intended = upcoming.filter(isIntended);
  // Beside the flights table on wide screens (open), above it on narrow
  // ones (closed), so the flights list stays the main view.
  const open = matchMedia(SIDEBAR_QUERY).matches ? " open" : "";
  // On phones (tables stacked) the Flown table can be collapsed on its own,
  // since it's long. From 50em it's always shown (its toggle is hidden).
  const flownOpen = matchMedia(SIDE_BY_SIDE_QUERY).matches ? " open" : "";
  const flownTable = summaryTable("Flown", byYear(flown), {
    collapseOld: true,
  });
  const tables =
    summaryTable("Intended", byYear(intended)) +
    (flownTable
      ? `<details class="flown"${flownOpen}><summary>Flown</summary>${flownTable}</details>`
      : "");
  if (!tables) return "";
  return `
    <details class="summary"${open}>
      <summary>Summary</summary>
      <div class="summary-tables">${tables}</div>
    </details>`;
}

// Not flown yet.
const UPCOMING = new Set(["watching", "booked"]);

// Reservations from the lists API, and the id of the one open in the editor.
let flights = [];
let editing;

// Those not flown yet show as Upcoming, flown ones by year. Cancelled ones
// (kept for transactions to refer to) aren't shown.
function renderFlights() {
  const $flights = $("flights");
  const sorted = [...flights].sort(byNewest);
  const upcoming = sorted.filter((f) => UPCOMING.has(f.status));
  const flown = sorted.filter((f) => f.status === "flown");
  const groups = [];
  if (upcoming.length) groups.push(["Upcoming", upcoming]);
  const years = byYear(flown);
  Object.keys(years)
    .sort((a, b) => b - a)
    .forEach((year) => groups.push([year, years[year]]));
  $flights.innerHTML = groups.length
    ? summaries(upcoming, flown) + flightsTable(groups)
    : `<p class="sub">No flights yet.</p>`;
}

const flightRow = (id) =>
  id && $("flights").querySelector(`tr[data-id="${CSS.escape(id)}"]`);

function setUpEditor(auth) {
  const $add = $("addFlight");
  let opener = $add;
  const editor = createEditor($("editor"), {
    getToken: () => auth.getToken(),
    findFlight: async (id) => {
      const find = () => flights.find((f) => f.id === id);
      if (!find()) {
        flights = await getFlights(await auth.getToken());
        renderFlights();
      }
      return find();
    },
    onSaved: (flight) => {
      flights = [...flights.filter((f) => f.id !== flight.id), flight];
      renderFlights();
      const row = flightRow(flight.id);
      if (!row) return $add.focus(); // Cancelled, so it's no longer listed.
      if (row.closest("tbody.collapsed"))
        toggleRow(row.closest("tbody").querySelector("tr.group"));
      row.scrollIntoView({ block: "nearest" });
      // The row was drawn again, so its button lost the focus.
      row.querySelector(".edit-btn").focus();
    },
    onToggle: (id) => {
      flightRow(editing)?.classList.remove("editing");
      editing = id;
      flightRow(id)?.classList.add("editing");
      if (id === undefined) opener.focus();
    },
  });
  $add.onclick = () => {
    opener = $add;
    editor.add();
  };
  $("flights").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-id]");
    if (!row) return;
    const flight = flights.find((f) => f.id === row.dataset.id);
    const pencil = e.target.closest(".edit-btn");
    if (pencil) {
      opener = pencil;
      editor.edit(flight);
    } else if (!String(getSelection())) {
      // Selecting text in a row doesn't show its details.
      toggleDetails(row, flight);
    }
  });
  $add.hidden = false;
}

async function loadFlights(auth) {
  const $flights = $("flights");
  $flights.textContent = "Loading flights…";
  $flights.addEventListener("click", onGroupToggle);
  try {
    flights = await getFlights(await auth.getToken());
    renderFlights();
    setUpEditor(auth);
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
