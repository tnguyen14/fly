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
  yearStartsOpen,
} from "../lib/cells.js";
import {
  getCredits,
  getTransactions,
  remainingAmounts,
} from "../lib/credits.js";
import { AIRLINES, getFlights } from "../lib/flights.js";

const $status = $("status");
const money = (cents) => esc(usd.format(dollars(cents)));
const sum = (list, get) => list.reduce((total, x) => total + get(x), 0);

// Names of the accounts in docs/flight-credit-proposal.md. Flight expenses
// and airline credits are named in accountName.
const ACCOUNTS = {
  "assets:funding:pnc": "PNC",
  "assets:funding:travel": "Travel account",
  "assets:funding:savings": "Savings account",
  "assets:cash": "Cash",
  "liabilities:card:delta-amex": "Delta Amex",
  "expenses:loss:expired-credit": "Expired credit",
  "expenses:loss:currency": "Currency loss",
  "income:gain:currency": "Currency gain",
  "equity:opening": "Opening balance",
  "equity:adjustment": "Adjustment",
};

function accountName(account) {
  const [kind, group, name, purpose] = account.split(":");
  if (kind === "expenses" && group === "flight")
    return `${travelType(name)} ${esc(travelLabel(name))}`;
  if (kind === "assets" && group === "credit")
    return `${airlinePill(name)} credit ${travelType(purpose)}`;
  return esc(ACCOUNTS[account] ?? account);
}

const creditNumber = (credit) =>
  `<span class="credit-number">${esc(credit.creditNumber ?? "No number")}</span>`;

// A credit that an entry created: its number, its value if only a remainder
// was issued, when it expires, and what is left of it.
function newCredit(credit, entry, remaining) {
  const { originalAmount, expirationDate } = credit;
  const left = remaining.get(credit.id);
  return [
    creditNumber(credit),
    originalAmount !== entry.amount && money(originalAmount),
    expirationDate && `exp. ${esc(formatDate(expirationDate))}`,
    left && `<b class="left">${money(left)} left</b>`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function flightLine(id, flights) {
  const f = flights.get(id);
  return `<div>${f ? `${esc(formatDate(f.date))} ${route(f)}` : esc(id)}</div>`;
}

// Columns of a transaction, shown once beside all of its entries, and those of
// each entry.
const transactionColumns = ({ flights }) => ({
  before: [
    {
      label: "Date",
      key: "date",
      cell: (t) => esc(t.date.slice(5).replace("-", "/")),
    },
    {
      label: "Type",
      key: "type",
      cell: (t) =>
        esc(t.type) +
        (t.entries.length > 1
          ? `<div class="total">${money(sum(t.entries, (e) => e.amount))}</div>`
          : ""),
    },
    {
      label: "Flight",
      key: "flight",
      cell: (t) =>
        (t.flightRefs ?? []).map((id) => flightLine(id, flights)).join(""),
    },
  ],
  after: [
    {
      label: "Ticket number",
      key: "ticket",
      cell: (t) =>
        t.ticketNumber
          ? `<span class="credit-number">${esc(t.ticketNumber)}</span>`
          : "",
    },
    {
      label: "Notes",
      key: "notes",
      cell: (t) => esc(t.notes ?? ""),
    },
  ],
});
const entryColumns = ({ credits, createdBy, remaining }) => [
  { label: "Amount", key: "amount", cell: (e) => money(e.amount) },
  {
    label: "From → to",
    key: "accounts",
    cell: (e) =>
      `${accountName(e.credit)} <span class="route-arrow" aria-label="to">→</span> ${accountName(e.debit)}`,
  },
  {
    label: "Used credit",
    key: "used",
    cell: (e) => {
      if (!e.usedCreditId) return "";
      const credit = credits.get(e.usedCreditId);
      return credit ? creditNumber(credit) : esc(e.usedCreditId);
    },
  },
  {
    label: "New credit",
    key: "new",
    cell: (e, t) =>
      (createdBy.get(`${t.id}:${e.entryId}`) ?? [])
        .map((c) => `<div>${newCredit(c, e, remaining)}</div>`)
        .join(""),
  },
];

// The class of a cell is its column's key; style.css uses it to stack the cells
// on phones. One row per entry. The transaction's own cells span all of its rows.
function transactionRows(t, { before, after }, entryCells) {
  const cells = (columns) =>
    columns
      .map(
        (c) =>
          `<td class="${c.key}" rowspan="${t.entries.length}">${c.cell(t)}</td>`,
      )
      .join("");
  return t.entries
    .map((e, i) => {
      const own = entryCells
        .map((c) => `<td class="${c.key}">${c.cell(e, t)}</td>`)
        .join("");
      const more = i < t.entries.length - 1 ? ' class="more"' : "";
      return `<tr${more}>${i ? own : cells(before) + own + cells(after)}</tr>`;
    })
    .join("");
}

function transactionsTable(transactions, data) {
  const columns = transactionColumns(data);
  const entryCells = entryColumns(data);
  const all = [...columns.before, ...entryCells, ...columns.after];
  const head = all.map((c) => `<th class="${c.key}">${c.label}</th>`).join("");
  // Newest first; ids count up, so they order those of one day.
  const number = (t) => Number(t.id.replace("tr-", ""));
  const sorted = [...transactions].sort(
    (a, b) => b.date.localeCompare(a.date) || number(b) - number(a),
  );
  const body = [...Map.groupBy(sorted, (t) => t.date.slice(0, 4))]
    .map(([year, list]) => {
      const open = yearStartsOpen(year);
      return `
        <tbody${open ? "" : ' class="collapsed"'}>
          <tr class="group"><th colspan="${all.length}"><button class="row-toggle" type="button" aria-expanded="${open}">${esc(year)} <span class="count">${list.length}</span></button></th></tr>
          ${list.map((t) => transactionRows(t, columns, entryCells)).join("")}
        </tbody>`;
    })
    .join("");
  return `<div class="table-scroll trips"><table><thead><tr>${head}</tr></thead>${body}</table></div>`;
}

// What is left in each pool (airline and purpose), largest first.
function pools(credits, remaining) {
  const left = (list) => sum(list, (c) => remaining.get(c.id));
  const tiles = [
    ...Map.groupBy(credits, (c) => `${c.airline}:${c.purpose}`).values(),
  ]
    .filter(left)
    .sort((a, b) => left(b) - left(a))
    .map(
      (list) => `
        <div class="pool">
          <div class="pool-name">${esc(AIRLINES[list[0].airline] ?? list[0].airline)} credits · ${esc(travelLabel(list[0].purpose))}</div>
          <div class="pool-total">${money(left(list))}</div>
        </div>`,
    );
  return tiles.length
    ? `<div class="pools">${tiles.join("")}</div>`
    : `<p class="sub">No credits available.</p>`;
}

function render(credits, transactions, flights) {
  const createdBy = Map.groupBy(credits, (c) => c.createdFrom);
  const remaining = remainingAmounts(credits, transactions, createdBy);
  $("credits").innerHTML = transactions.length
    ? pools(credits, remaining) +
      transactionsTable(transactions, {
        flights: new Map(flights.map((f) => [f.id, f])),
        credits: new Map(credits.map((c) => [c.id, c])),
        createdBy,
        remaining,
      })
    : `<p class="sub">No transactions yet.</p>`;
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
    render(credits, transactions, flights);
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
