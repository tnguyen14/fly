import { $, airlineColor, bindQuery, esc } from "../lib/common.js";
import { initAuth } from "../lib/auth.js";
import { createLists } from "../lib/cache.js";
import {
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
  byOldest,
  cardOwed,
  creditBalances,
  creditTotals,
} from "../lib/credits.js";
import { getFlights } from "../lib/flights.js";
import { offerSplitFlights } from "./split-flights.js";
import { createTransactionForm } from "./transaction-form.js";

const $status = $("status");
const money = (cents) => esc(usd.format(dollars(cents)));
const whole = new Intl.NumberFormat("en-US");

// Accounts in docs/flight-credit-proposal.md: name, and the hue and saturation
// of the tag they show as. Flight expenses and airline credits are in
// accountTag.
const FUNDING = [150, 0.7]; // green
const CARD = [35, 0.9]; // amber
const OTHER = [0, 0]; // gray
const ACCOUNTS = {
  "assets:funding:pnc": ["🏦 PNC", FUNDING],
  "assets:funding:travel": ["🏦 Travel", FUNDING],
  "assets:funding:savings": ["🏦 Savings", FUNDING],
  "assets:cash": ["💵 Cash", FUNDING],
  "liabilities:card:delta-amex": ["💳 Delta Amex", CARD],
  "expenses:loss:expired-credit": ["Expired credit", OTHER],
  "expenses:loss:currency": ["Currency loss", OTHER],
  "income:gain:currency": ["Currency gain", OTHER],
  "equity:opening": ["Opening balance", OTHER],
  "equity:adjustment": ["Adjustment", OTHER],
};
const EXPENSE = [255, 0.6]; // violet

// An account as a tag, colored by its kind, or by airline for its credits.
// The full account name shows on hover.
function accountTag(account) {
  const [kind, group, name, purpose] = account.split(":");
  let [label, color] = ACCOUNTS[account] ?? [account, OTHER];
  label = esc(label);
  if (kind === "expenses" && group === "flight") {
    label = `✈️ ${esc(travelLabel(name))} ${travelType(name)}`;
    color = EXPENSE;
  } else if (kind === "assets" && group === "credit") {
    label = `🎫 ${esc(name)} ${esc(travelLabel(purpose))} ${travelType(purpose)}`;
    color = airlineColor(name);
  }
  const [hue, sat] = color;
  return `<span class="account-tag" title="${esc(account)}" style="--hue: ${hue}; --sat: ${sat}">${label}</span>`;
}

// Transaction types show as pills: [label, hue, saturation].
const TYPES = {
  Purchase: ["Purchase", 212, 0.8], // blue
  Cancel: ["Cancel", 18, 0.9], // orange
  Exchange: ["Exchange", 285, 0.6], // purple
  Transfer: ["Transfer", 175, 0.7], // teal
  WriteOff: ["Write-off", 0, 0], // gray
};

function typePill(type) {
  const [label, hue, sat] = TYPES[type] ?? [type, 0, 0];
  return `<span class="pill" style="--hue: ${hue}; --sat: ${sat}">${esc(label)}</span>`;
}

// Today in the browser's time zone, as YYYY-MM-DD.
const today = () => new Date().toLocaleDateString("en-CA");

const STATES = {
  open: "Open",
  closed: "Closed",
  expired: "Expired with money left",
};

function creditState({ id, expirationDate }, remaining) {
  if (!remaining.get(id)) return "closed";
  return expirationDate && expirationDate < today() ? "expired" : "open";
}

// A credit as the sheet labels it: when it was issued, an amount and when it
// expires. With `isCurrent`, the amount is what the credit has now: that shows
// as a green tag if it is open, or orange if it expired with money left.
// Everything else is gray text, so an open credit has one tag. Its state,
// number and original amount show on hover.
function creditDetails(credit, amount, { remaining, isCurrent }) {
  const { creditNumber, issuedDate, originalAmount, expirationDate } = credit;
  const state = creditState(credit, remaining);
  const title = [
    STATES[state],
    creditNumber ?? "No number",
    `${usd.format(dollars(originalAmount))} originally`,
    expirationDate && `expires ${formatDate(expirationDate)}`,
  ];
  const details = [
    esc(formatDate(issuedDate)),
    money(amount),
    expirationDate && esc(formatDate(expirationDate)),
  ];
  return `<div><span class="credit${isCurrent ? ` ${state}` : ""}" title="${esc(title.filter(Boolean).join(", "))}">${details.filter(Boolean).join(" · ")}</span></div>`;
}

// The credits an entry leaves: those it created, and the one it used, if that
// still has money under the same number (as United's do).
function newCredits(entry, ref, { credits, createdBy, balances }) {
  const { uses, latest, remaining } = balances;
  const details = (credit, amount) =>
    creditDetails(credit, amount, {
      remaining,
      isCurrent: latest.get(credit.id) === ref,
    });
  const created = (createdBy.get(ref) ?? []).map((c) =>
    details(c, c.originalAmount),
  );
  const after = uses.get(ref)?.after;
  return [
    ...created,
    after ? details(credits.get(entry.usedCreditId), after) : "",
  ].join("");
}

function flightLine(id, flights) {
  const f = flights.get(id);
  return `<div>${f ? `${esc(formatDate(f.date))} ${route(f)}` : esc(id)}</div>`;
}

// Columns of a transaction, shown once beside all of its entries, and those of
// each entry.
const editButton = (t) =>
  `<button class="edit-btn" type="button" aria-label="${esc(`Edit ${(TYPES[t.type]?.[0] ?? t.type).toLowerCase()} of ${formatDate(t.date)}`)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3L6 13H3v-3z" /></svg></button>`;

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
      cell: (t) => typePill(t.type),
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
      label: "Notes",
      key: "notes",
      cell: (t) => esc(t.notes ?? ""),
    },
  ],
});
const entryColumns = (data) => [
  {
    label: "Amount",
    key: "amount",
    // The points of the transaction go below its last amount.
    cell: (e, t) => {
      const points = e === t.entries.at(-1) && t.points;
      return (
        money(e.amount) +
        (points
          ? `<div class="points" title="Points">${esc(whole.format(points))}</div>`
          : "")
      );
    },
  },
  {
    label: "Credit → Debit",
    key: "accounts",
    cell: (e) =>
      `<span class="from">${accountTag(e.credit)}</span> <span class="route-arrow" aria-label="to">→</span> ${accountTag(e.debit)}`,
  },
  {
    label: "Used credit",
    key: "used",
    cell: (e, t) => {
      if (!e.usedCreditId) return "";
      const { credits, balances } = data;
      const credit = credits.get(e.usedCreditId);
      if (!credit) return esc(e.usedCreditId);
      const { before } = balances.uses.get(`${t.id}:${e.entryId}`);
      return creditDetails(credit, before, balances);
    },
  },
  {
    label: "New credit",
    key: "new",
    cell: (e, t) => newCredits(e, `${t.id}:${e.entryId}`, data),
  },
];

// The class of a cell is its column's key; style.css uses it to stack the cells
// in the one-column layout. One row per entry. The transaction's own cells span all of its rows.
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
      const cls = [
        i < t.entries.length - 1 && "more",
        t.id === editing && "editing",
      ];
      const edit = `<td class="edit-cell" rowspan="${t.entries.length}">${editButton(t)}</td>`;
      return `<tr data-transaction="${esc(t.id)}" class="${cls.filter(Boolean).join(" ")}">${i ? own : cells(before) + own + cells(after) + edit}</tr>`;
    })
    .join("");
}

// `isSearch` opens every year, so that no result is hidden.
function transactionsTable(transactions, data, isSearch) {
  const columns = transactionColumns(data);
  const entryCells = entryColumns(data);
  const all = [...columns.before, ...entryCells, ...columns.after];
  const head = all.map((c) => `<th class="${c.key}">${c.label}</th>`).join("");
  const sorted = [...transactions].sort((a, b) => byOldest(b, a));
  const body = [...Map.groupBy(sorted, (t) => t.date.slice(0, 4))]
    .map(([year, list]) => {
      const open = isSearch || yearStartsOpen(year);
      return `
        <tbody${open ? "" : ' class="collapsed"'}>
          <tr class="group"><th colspan="${all.length + 1}"><button class="row-toggle" type="button" aria-expanded="${open}">${esc(year)} <span class="count">${list.length}</span></button></th></tr>
          ${list.map((t) => transactionRows(t, columns, entryCells)).join("")}
        </tbody>`;
    })
    .join("");
  return `<div class="table-scroll trips"><table><thead><tr>${head}<th class="no-header edit-cell" aria-label="Edit"></th></tr></thead>${body}</table></div>`;
}

// A block above the transactions: a heading, then a row per account with its
// amount.
const balanceBlock = (heading, amounts) => `
  <div class="balance">
    <div class="heading">${heading}</div>
    ${amounts
      .map(
        ([account, cents]) =>
          `<div>${account ? accountTag(account) : "None"}</div><div class="cents">${money(cents)}</div>`,
      )
      .join("")}
  </div>`;

// What PNC and Travel owe on the card. PNC pays for commute flights.
function cardOwedBlock(transactions) {
  const { commute, travel } = cardOwed(transactions);
  return balanceBlock(
    `Owed on ${accountTag("liabilities:card:delta-amex")} from`,
    [
      ["assets:funding:pnc", commute],
      ["assets:funding:travel", travel],
    ],
  );
}

// What is left on open credits, by airline and purpose. Expired credits can't
// be used, so they don't count.
function openCreditsBlock(credits, { remaining }) {
  const open = credits.filter((c) => creditState(c, remaining) === "open");
  const totals = creditTotals(open, remaining);
  return balanceBlock(
    "Outstanding credits",
    totals.length ? totals : [[null, 0]],
  );
}

// What the lists API has, as shown on the page.
let data = { credits: [], transactions: [], flights: [] };

let editing = null; // The id of the transaction that is open in the form.

let shown; // `data` by id, with its balances.

function render() {
  const { credits, transactions, flights } = data;
  const createdBy = Map.groupBy(credits, (c) => c.createdFrom);
  const balances = creditBalances(credits, transactions, createdBy);
  shown = {
    flights: new Map(flights.map((f) => [f.id, f])),
    credits: new Map(credits.map((c) => [c.id, c])),
    createdBy,
    balances,
  };
  const hasAny = transactions.length > 0;
  $("balances").innerHTML = hasAny
    ? cardOwedBlock(transactions) + openCreditsBlock(credits, balances)
    : "";
  $("overview").hidden = !hasAny;
  renderTransactions();
}

// Whether part of its ticket number or of a PNR of its flights is the query, or
// the date of a flight starts with it: 12/02/26, 12/2 or 12/02/2026.
function matches(t, query) {
  const flights = (t.flightRefs ?? [])
    .map((id) => shown.flights.get(id))
    .filter(Boolean);
  if (query.includes("/")) {
    const date = query.replace(/\/20(\d\d)$/, "/$1");
    return flights.some((f) => {
      const padded = formatDate(f.date);
      return [padded, padded.replace(/\b0/g, "")].some((d) =>
        d.startsWith(date),
      );
    });
  }
  const plain = (s) => (s ?? "").replace(/[\s-]/g, "").toUpperCase();
  return [t.ticketNumber, ...flights.map((f) => f.pnr)].some((number) =>
    plain(number).includes(plain(query)),
  );
}

// Wait for a pause in typing, since drawing all the years takes a moment.
let searchTimer;
function onSearch() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderTransactions, 150);
}

// The transactions that match the search, or all of them without one.
function renderTransactions() {
  clearTimeout(searchTimer);
  const query = $("q").value.trim();
  const found = query
    ? data.transactions.filter((t) => matches(t, query))
    : data.transactions;
  $("credits").innerHTML = found.length
    ? transactionsTable(found, shown, Boolean(query))
    : `<p class="sub" role="status">${query ? "No transactions found." : "No transactions yet."}</p>`;
}

function onToggle(e) {
  const row = e.target.closest("tr.group");
  if (!row) return;
  const collapsed = row.closest("tbody").classList.toggle("collapsed");
  row
    .querySelector(".row-toggle")
    .setAttribute("aria-expanded", String(!collapsed));
}

function setUpForm(auth, lists) {
  const $add = $("addTransaction");
  const form = createTransactionForm($("transaction"), {
    getToken: () => auth.getToken(),
    getData: () => data,
    accountTag,
    accountName: (account) => ACCOUNTS[account]?.[0] ?? account,
    onToggle: (id) => {
      editing = id;
      for (const row of $("credits").querySelectorAll("tr[data-transaction]"))
        row.classList.toggle("editing", row.dataset.transaction === id);
    },
    onChange: ({ saved, ...changes }) => {
      data = { ...data, ...changes };
      lists.update(changes);
      render();
      if (!saved) return;
      const savedRow = () =>
        $("credits").querySelector(`tr[data-transaction="${saved.id}"]`);
      // Show it even if the search leaves it out.
      if (!savedRow()) {
        $("q").value = "";
        $("q").dispatchEvent(new Event("input"));
        renderTransactions();
      }
      const row = savedRow();
      if (row.closest("tbody.collapsed"))
        row.closest("tbody").querySelector(".row-toggle").click();
      row.scrollIntoView({ block: "center" });
      // After an edit, its button was drawn again and lost the focus.
      if (document.activeElement !== $add)
        row.querySelector(".edit-btn").focus({ preventScroll: true });
    },
  });
  $add.onclick = () => form.open($add);
  $add.hidden = false;
  $("credits").addEventListener("click", (e) => {
    const $button = e.target.closest(".edit-btn");
    if (!$button) return;
    const { transaction: id } = $button.closest("tr").dataset;
    form.open(
      $button,
      data.transactions.find((t) => t.id === id),
    );
  });
}

async function loadCredits(auth) {
  const $credits = $("credits");
  $credits.textContent = "Loading credits…";
  try {
    const lists = createLists({
      getters: {
        credits: getCredits,
        transactions: getTransactions,
        flights: getFlights,
      },
      getToken: () => auth.getToken(),
      $form: $("transaction"),
      onChange: (latest) => {
        data = latest;
        render();
      },
      onError: (e) => {
        console.error("Couldn't load the latest credits", e);
        $status.textContent = `Couldn't load the latest credits, so these may be out of date: ${e.message || e}`;
        $status.hidden = false;
      },
    });
    bindQuery($("q"), onSearch);
    await lists.load();
    setUpForm(auth, lists);
    offerSplitFlights({
      auth,
      onChange: (changes) => {
        data = { ...data, ...changes };
        lists.update(changes);
        render();
      },
    });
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
  $("credits").addEventListener("click", onToggle);
  loadCredits(auth);
}

start();
