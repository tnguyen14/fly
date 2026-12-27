import { $, esc } from "../lib/common.js";
import { initAuth } from "../lib/auth.js";
import {
  airlinePill,
  dollars,
  formatDate,
  route,
  travelLabel,
  travelType,
  usd,
} from "../lib/cells.js";
import { getCredits, getTransactions, withBalances } from "../lib/credits.js";
import { AIRLINES, getFlights } from "../lib/flights.js";

const $status = $("status");
const money = (cents) => esc(usd.format(dollars(cents)));
const sum = (credits) => credits.reduce((n, c) => n + c.remaining, 0);

// Today in the browser's time zone, as YYYY-MM-DD.
function today() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
const daysUntil = (iso) =>
  Math.round((new Date(iso) - new Date(today())) / 864e5);

// Credits that expire within this many days are highlighted.
const SOON_DAYS = 60;

function expiry({ expirationDate, status }) {
  if (!expirationDate) return "";
  const date = esc(formatDate(expirationDate));
  const days = daysUntil(expirationDate);
  if (status !== "available" || days > SOON_DAYS) return date;
  const left = days === 0 ? "today" : days === 1 ? "1 day" : `${days} days`;
  return `<span class="soon">${date} · ${left}</span>`;
}

// What is left, with the original amount if part of it was used.
function amount(c) {
  if (c.status === "used") return money(c.originalAmount);
  const part =
    c.remaining === c.originalAmount
      ? ""
      : ` <span class="muted">of ${money(c.originalAmount)}</span>`;
  return `<b>${money(c.remaining)}</b>${part}`;
}

// The flights of a transaction, one per line: date and route.
function flightLines(transaction, flights) {
  if (!transaction) return "";
  if (transaction.type === "WriteOff") return `<div>Written off</div>`;
  return (transaction.flightRefs ?? [])
    .map((id) => {
      const f = flights.get(id);
      return `<div>${f ? `${esc(formatDate(f.date))} ${route(f)}` : esc(id)}</div>`;
    })
    .join("");
}

// Columns: header, cell HTML, and whether the header is left blank. A column
// with no values in a table is left out.
const columns = (flights) => [
  { label: "Airline", noHeader: true, cell: (c) => airlinePill(c.airline) },
  { label: "Amount", cell: amount },
  { label: "Expires", cell: expiry },
  { label: "Purpose", noHeader: true, cell: (c) => travelType(c.purpose) },
  {
    label: "Credit number",
    cell: (c) =>
      `<span class="credit-number">${esc(c.creditNumber ?? "")}</span>`,
  },
  { label: "Issued", cell: (c) => esc(formatDate(c.issuedDate)) },
  { label: "From flight", cell: (c) => flightLines(c.from, flights) },
  {
    label: "Used for",
    cell: (c) => c.usedIn.map((t) => flightLines(t, flights)).join(""),
  },
];

function creditsTable(groups, flights) {
  const credits = groups.flatMap((g) => g.credits);
  const shown = columns(flights).filter((col) => credits.some(col.cell));
  const head = shown
    .map((c) =>
      c.noHeader
        ? `<th class="no-header" aria-label="${c.label}"></th>`
        : `<th>${c.label}</th>`,
    )
    .join("");
  const body = groups
    .map(({ title, credits, open }) => {
      const total = sum(credits);
      const label = `${esc(title)} <span class="count">${credits.length}</span>${total ? ` <span class="group-total">${money(total)}</span>` : ""}`;
      const rows = credits.map(
        (c) =>
          `<tr>${shown.map((col) => `<td>${col.cell(c)}</td>`).join("")}</tr>`,
      );
      return `
        <tbody${open ? "" : ' class="collapsed"'}>
          <tr class="group"><th colspan="${shown.length}"><button class="row-toggle" type="button" aria-expanded="${open}">${label}</button></th></tr>
          ${rows.join("")}
        </tbody>`;
    })
    .join("");
  return `<div class="table-scroll trips"><table><thead><tr>${head}</tr></thead>${body}</table></div>`;
}

// What is available in each pool (airline and purpose), largest first.
function pools(available) {
  const groups = Map.groupBy(available, (c) => `${c.airline}:${c.purpose}`);
  const tiles = [...groups.values()]
    .sort((a, b) => sum(b) - sum(a))
    .map(
      (credits) => `
        <div class="pool">
          <div class="pool-name">${esc(AIRLINES[credits[0].airline] ?? credits[0].airline)} · ${esc(travelLabel(credits[0].purpose))}</div>
          <div class="pool-total">${money(sum(credits))}</div>
        </div>`,
    );
  return tiles.length
    ? `<div class="pools">${tiles.join("")}</div>`
    : `<p class="sub">No credits available.</p>`;
}

function render(credits, flights) {
  const withStatus = (status) => credits.filter((c) => c.status === status);
  // Soonest to expire first, those without a date last.
  const byExpiry = (a, b) =>
    (a.expirationDate ?? "9999").localeCompare(b.expirationDate ?? "9999");
  const byNewest = (a, b) => b.issuedDate.localeCompare(a.issuedDate);
  const available = withStatus("available").sort(byExpiry);
  const groups = [
    { title: "Overspent", credits: withStatus("overspent"), open: true },
    { title: "Available", credits: available, open: true },
    {
      title: "Expired",
      credits: withStatus("expired").sort(byExpiry),
      open: true,
    },
    ...[
      ...Map.groupBy(withStatus("used").sort(byNewest), (c) =>
        c.issuedDate.slice(0, 4),
      ),
    ].map(([year, list]) => ({
      title: `Used, issued ${year}`,
      credits: list,
      open: false,
    })),
  ].filter((g) => g.credits.length);
  $("credits").innerHTML = groups.length
    ? pools(available) + creditsTable(groups, flights)
    : `<p class="sub">No credits yet.</p>`;
}

function onToggle(e) {
  const row = e.target.closest("tr.group");
  if (!row) return;
  const collapsed = row.closest("tbody").classList.toggle("collapsed");
  row
    .querySelector(".row-toggle")
    .setAttribute("aria-expanded", String(!collapsed));
}

async function loadCredits(auth) {
  const $credits = $("credits");
  $credits.textContent = "Loading credits…";
  $credits.addEventListener("click", onToggle);
  try {
    const token = await auth.getToken();
    const [credits, transactions, flights] = await Promise.all([
      getCredits(token),
      getTransactions(token),
      getFlights(token),
    ]);
    render(
      withBalances(credits, transactions, today()),
      new Map(flights.map((f) => [f.id, f])),
    );
  } catch (e) {
    console.error("Couldn't load credits", e);
    $credits.textContent = `Couldn't load credits: ${e.message || e}`;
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
  document.addEventListener("click", (e) => {
    if (!$menu.contains(e.target)) $menu.open = false;
  });
  $("signedIn").hidden = false;
  loadCredits(auth);
}

start();
