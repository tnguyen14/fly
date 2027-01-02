import { $, bindQuery, esc } from "./lib/common.js";
import { handleAuthRedirect, initAuth, isAuthRedirect } from "./lib/auth.js";
import { createLists } from "./lib/cache.js";
import {
  airlinePill,
  dollars,
  formatDate,
  route,
  travelLabel,
  travelType,
  usd,
  yearStartsOpen,
} from "./lib/cells.js";
import { flightPrices, getTransactions } from "./lib/credits.js";
import { createEditor } from "./lib/editor.js";
import {
  CABINS,
  CABIN_PILLS,
  STATUSES,
  TRAVEL_ICONS,
  UPGRADES,
  byNewest,
  dayOf,
  getFlights,
  isIntended,
  weekOf,
  yearOf,
} from "./lib/flights.js";
import { ONE_COLUMN, SIDEBAR } from "./lib/layouts.js";
import { matchesSearch } from "./lib/search.js";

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

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
// The flight's day and date, e.g. Fri 01/01, as colored text, a different
// color for each day (in style.css). Cancelled flights aren't grouped by year,
// so theirs has the year.
function dayAndDate(f) {
  const day = dayOf(f);
  const date = isCancelled(f) ? formatDate(f.date) : formatFlightDate(f.date);
  return `<span class="day ${day.toLowerCase()}">${day} ${text(date)}</span>`;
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
function cost(f) {
  const { points } = f;
  const cents = priceOf(f);
  const cash = cents == null ? "" : esc(usd.format(dollars(cents)));
  if (!points) return cash;
  const fees = cents ? `<span class="cost-fees">${cash} ·</span> ` : "";
  return `${fees}<span title="${number(points)} points">${esc(shortPoints(points))}</span>`;
}

// The flight number with its airline, e.g. DL 5711.
const flightNumber = (f) =>
  f.flight_number ? esc(`${f.airline} ${f.flight_number}`) : "";

// Columns of the flights table, in order: header, cell HTML, HTML shown under
// it when the row is expanded (if any), and whether the header is left blank,
// so the column is only as wide as its values (AA, DL, 🏢, 🧳 make the column
// clear on their own). Flown is implied by the group a flight is in, and
// Advance days is left out to save room.
const COLUMNS = [
  { label: "Date", cell: dayAndDate },
  { label: "Airline", noHeader: true, cell: (f) => airlinePill(f.airline) },
  { label: "Route", cell: route, detail: flightNumber },
  {
    label: "Sched. Dep.",
    cell: (f) => text(formatTime12(f.sched_dep)),
    detail: (f) => text(f.pnr),
  },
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

const hasDetails = (f) => COLUMNS.some((c) => c.detail?.(f));

function toggleDetails(row) {
  const details = row.nextElementSibling;
  details.hidden = !details.hidden;
  row.classList.toggle("open", !details.hidden);
}

const editButton = (f) =>
  `<button class="edit-btn" type="button" aria-label="${esc(`Edit ${formatFlightDate(f.date)} ${f.from} to ${f.to}`)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z" /></svg></button>`;

// Upcoming reservations that aren't simply booked have a look of their own
// (in style.css), with the word on hover. An expanded row has the class
// `open`, so an open reservation is `unbooked`.
const MARKS = {
  intended: "Intended",
  unbooked: STATUSES.open,
  cancelled: STATUSES.cancelled,
};
const isCancelled = (f) => f.status === "cancelled";
const markOf = (f) =>
  isIntended(f)
    ? "intended"
    : f.status === "open"
      ? "unbooked"
      : isCancelled(f)
        ? "cancelled"
        : "";

// `isSearch` opens every group, so that no result is hidden.
function flightsTable(groups, isSearch) {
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
      const open = isSearch || yearStartsOpen(title);
      const label = `<tr class="group"><th colspan="${columns.length + 1}">${toggle(`${esc(title)} <span class="count">${list.length}</span>`, open)}</th></tr>`;
      // Alternate the background each time the week changes.
      let week;
      let shaded = true;
      const rows = list.map((f) => {
        const key = weekOf(f);
        if (key !== week) shaded = !shaded;
        week = key;
        const mark = markOf(f);
        const cls = [shaded && "alt-week", mark].filter(Boolean).join(" ");
        const title = mark ? ` title="${MARKS[mark]}"` : "";
        const values = cellsOf.get(f).map((html) => `<td>${html}</td>`);
        const details = columns.map((c) => `<td>${c.detail?.(f) ?? ""}</td>`);
        const detailsRow = `<tr class="details ${cls}" hidden>${details.join("")}<td></td></tr>`;
        return `
          <tr class="${cls}${hasDetails(f) ? " expandable" : ""}${f.id === editing ? " editing" : ""}" data-id="${esc(f.id)}"${title}>${values.join("")}<td class="edit-cell">${isCancelled(f) ? "" : editButton(f)}</td></tr>
          ${hasDetails(f) ? detailsRow : ""}`;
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
// totals for the rows under them, except for Points and Accruals: miles of
// different airlines don't add up.
const SUMS = [
  { label: "USD", value: (f) => dollars(priceOf(f)), format: usd.format },
  {
    label: "Points",
    value: (f) => f.points ?? 0,
    format: whole.format,
    byAirline: true,
  },
  {
    label: "Accruals",
    value: (f) => f.accruals ?? 0,
    format: whole.format,
    byAirline: true,
  },
];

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

// A row's cells: the number of flights, then each sum. Sums marked
// `byAirline` are left blank unless the row is for one airline.
function sumCells(flights, { isAirline = false } = {}) {
  const count = `<td class="num">${flights.length}</td>`;
  return (
    count +
    SUMS.map(({ value, format, byAirline }) => {
      if (byAirline && !isAirline) return "<td></td>";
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
            `<tr class="airline" data-type="${i}"><th scope="row">${airlinePill(airline) || "?"}</th>${sumCells(airlineFlights, { isAirline: true })}</tr>`,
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
// those booked), and flown ones: side by side in the two-column layout,
// stacked in the others.
function summaries(upcoming, flown) {
  const intended = upcoming.filter(isIntended);
  // Open in the sidebar, and closed in the other layouts, where it's above
  // the flights table, so the flights list stays the main view.
  const open = matchMedia(SIDEBAR).matches ? " open" : "";
  // In the one-column layout the Flown table can be collapsed on its own,
  // since it's long. In the others it's always shown (its toggle is hidden).
  const flownOpen = matchMedia(ONE_COLUMN).matches ? "" : " open";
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
const UPCOMING = new Set(["open", "booked"]);

// Reservations from the lists API, and the id of the one open in the editor.
let flights = [];
let editing;

// What each flight cost, from its transactions. One that has none yet has the
// price entered in its form.
let prices = new Map();
const priceOf = (f) => prices.get(f.id) ?? f.usd_cents;

// The summary, which is of all the flights, and the table of those that match
// the search.
function renderFlights() {
  const upcoming = flights.filter((f) => UPCOMING.has(f.status));
  const flown = flights.filter((f) => f.status === "flown");
  $("q").hidden = !flights.length;
  $("flights").innerHTML =
    summaries(upcoming, flown) + `<div id="flightsList"></div>`;
  renderList();
}

// Wait for a pause in typing, since drawing all the years takes a moment.
let searchTimer;
function onSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderList, 150);
}

// Those not flown yet show as Upcoming, flown ones by year. Cancelled ones
// (kept for transactions to refer to) show only in a search, after the others.
function renderList() {
  clearTimeout(searchTimer);
  const $list = $("flightsList");
  if (!$list) return; // Not loaded yet.
  const query = $("q").value.trim();
  const sorted = flights
    .filter((f) => (query ? matchesSearch(query, [f]) : !isCancelled(f)))
    .sort(byNewest);
  const upcoming = sorted.filter((f) => UPCOMING.has(f.status));
  const cancelled = sorted.filter(isCancelled);
  const groups = [];
  if (upcoming.length) groups.push(["Upcoming", upcoming]);
  const years = byYear(sorted.filter((f) => f.status === "flown"));
  Object.keys(years)
    .sort((a, b) => b - a)
    .forEach((year) => groups.push([year, years[year]]));
  if (cancelled.length) groups.push([STATUSES.cancelled, cancelled]);
  $list.innerHTML = groups.length
    ? flightsTable(groups, Boolean(query))
    : `<p class="sub" role="status">${query ? "No flights found." : "No flights yet."}</p>`;
}

const flightRow = (id) =>
  id && $("flights").querySelector(`tr[data-id="${CSS.escape(id)}"]`);

function setUpEditor(auth, updateFlights) {
  const $add = $("addFlight");
  let opener = $add;
  const editor = createEditor($("editor"), {
    getToken: () => auth.getToken(),
    getFlights: () => flights,
    getPrice: (id) => prices.get(id),
    reload: async () => {
      updateFlights(await getFlights(await auth.getToken()));
      return flights;
    },
    onSaved: (flight) => {
      updateFlights([...flights.filter((f) => f.id !== flight.id), flight]);
      // Show it even if the search leaves it out.
      if (!flightRow(flight.id) && !isCancelled(flight)) {
        $("q").value = "";
        $("q").dispatchEvent(new Event("input"));
        renderList();
      }
      const row = flightRow(flight.id);
      // Cancelled, so it's no longer listed, or has no button in a search.
      if (!row || isCancelled(flight)) return $add.focus();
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
    const pencil = e.target.closest(".edit-btn");
    if (pencil) {
      opener = pencil;
      editor.edit(flights.find((f) => f.id === row.dataset.id));
    } else if (
      row.classList.contains("expandable") &&
      !String(getSelection())
    ) {
      // Selecting text in a row doesn't show its details.
      toggleDetails(row);
    }
  });
  $add.hidden = false;
}

async function loadFlights(auth) {
  const $flights = $("flights");
  $flights.textContent = "Loading flights…";
  $flights.addEventListener("click", onGroupToggle);
  bindQuery($("q"), onSearch);
  try {
    const lists = createLists({
      getters: { flights: getFlights, transactions: getTransactions },
      getToken: () => auth.getToken(),
      $form: $("editor"),
      onChange: (latest) => {
        ({ flights } = latest);
        prices = flightPrices(latest.transactions);
        renderFlights();
      },
      onError: (e) => {
        console.error("Couldn't load the latest flights", e);
        $status.textContent = `Couldn't load the latest flights, so these may be out of date: ${e.message || e}`;
        $status.hidden = false;
      },
    });
    await lists.load();
    setUpEditor(auth, (changed) => {
      flights = changed;
      lists.update({ flights });
      renderFlights();
    });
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
