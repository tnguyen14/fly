// One-time move of the Credits tab of the Flights sheet into the lists API, in
// the model of docs/flight-credit-proposal.md: transactions to
// `fly/transactions`, credits to `fly/credits`, and the flights they reference
// that `fly/trips` doesn't have (mostly cancelled ones) to `fly/trips`.
//
//   node --use-env-proxy scripts/migrate-flight-credits.js [--write | --undo]
//
// Needs Node 24.5+, SHEETS_TOKEN and LISTS_TOKEN (--undo needs only the last).
// Without an option it prints a report and writes nothing.
//
// --write stops before writing if a row is rejected, a balance is off, or the
// lists hold anything unexpected. It saves what it is about to create in
// flight-credits-migration.json (private; keep it), writes, and reads it back.
// After a failure, run it again: it continues with the saved items.
//
// --undo deletes the items in that file, and nothing else.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { AIRLINES, LISTS_API, flightId, getFlights } from "../lib/flights.js";

const SHEET =
  "https://sheets.cloud.tridnguyen.com/spreadsheets/1VvW86ZhMbxi4ns8wL9egvNWYllZ6q4g5wE8va7ge6qI";
const file = new URL("../flight-credits-migration.json", import.meta.url);

const CARD = "liabilities:card:delta-amex";
const ADJUST = "equity:adjustment";
const CASH = "assets:cash";
const LOSS = "expenses:loss:currency";
const GAIN = "income:gain:currency";
// The funding column gives the purpose, and a Transfer from an account pays
// for that purpose.
const PURPOSES = { PNC: "commute", Travel: "travel", Savings: "travel" };
const CREDIT_AIRLINES = { Delta: "DL", United: "UA", American: "AA" };
const TYPES = {
  Purchase: "Purchase",
  Cancel: "Cancel",
  Refund: "Cancel",
  Exchange: "Exchange",
  Transfer: "Transfer",
  "Currency Loss": "WriteOff",
  Wash: "WriteOff",
};

// Rows that need more than the general rules, by row number on Dec 26, 2026,
// when the last row was 2102. New rows go at the top of the sheet, so numbers
// are counted from the bottom. Each entry has the row's amount, to check that
// it is still the same row, and the fields to replace. More than one set of
// fields makes that many rows.
const LAST_ROW = 2102;
const FIXES = {
  // The flight ref is wrong, missing, or names only part of a trip.
  648: [10562, { refs: ["091126-DL-MEL-LAX-1000", "091126-DL-LAX-BOS-1050"] }],
  783: [8450, { refs: ["012726-DL-BOS-JFK-0600"] }],
  795: [112953, { refs: ["060126-KE-DAD-BOS-2255"] }],
  1060: [47610, { refs: ["081425-DL-BOS-OSL-1650"] }], // exchanged for $0
  1435: [838, { refs: ["010925-DL-LGA-BOS-1800"] }],
  1436: [11810, { refs: ["010925-DL-LGA-BOS-1800"] }],
  1526: [8848, { refs: ["120224-DL-BOS-JFK-0600"] }],
  1780: [9848, { refs: ["062024-DL-BOS-LGA-1700"] }],
  1226: [5149, { refs: ["032725-DL-BOS-BWI-1715", "033125-DL-BWI-BOS-1936"] }],
  1227: [14648, { refs: ["032725-DL-BOS-BWI-1715", "033125-DL-BWI-BOS-1936"] }],
  // Round trip cancelled, then booked again with an earlier return.
  1142: [46979, { refs: ["102425-B6-BOS-PUJ-0700", "102725-B6-PUJ-BOS-1725"] }],
  1141: [38479, { refs: ["102425-B6-BOS-PUJ-0700", "102725-B6-PUJ-BOS-1225"] }],
  // Matched to their purchase by reservation (665), credit number (1880) and
  // ticket (1847, 1953).
  665: [3999, { refs: ["062226-AA-BOS-JFK-0610"] }],
  1880: [15910, { refs: ["061824-UA-BOS-EWR-0600"] }],
  1847: [21810, { refs: ["051924-DL-BOS-LGA-1500"] }],
  1953: [35831, { refs: ["060924-DL-YHZ-BOS-1500"] }],

  // Exchanges to another flight: the original, then the new one.
  719: [556, { refs: ["030426-AA-JFK-BOS-1827", "012926-AA-JFK-BOS-1816"] }],
  850: [3000, { refs: ["010726-DL-LGA-BOS-1900", "010726-DL-LGA-BOS-1800"] }],
  // An exchange that cost $9.10: cancel the old flight for a credit of what was
  // left of its fare ($278.30 less rows 918, 852 and 819), then buy the new one
  // with that credit and the card.
  773: [
    910,
    {
      type: "Cancel",
      credit: "PNC",
      amount: 17430,
      debit: "Delta Credits - PNC",
      refs: ["012226-DL-LGA-BOS-1900"],
      ticket: "0062388150490",
      created: "010726-174.30",
      createdNo: "0062388150490",
    },
    {
      type: "Purchase",
      credit: "Delta Credits - PNC",
      amount: 17430,
      used: "010726-174.30",
      usedNo: "0062388150490",
    },
    { type: "Purchase" },
  ],
  // JetBlue: the other traveler's half of a credit, counted as cash.
  813: [8500, { credit: "Cash" }],
  // A one-time card credit, spent the same day: counted as cash.
  1934: [10000, { skip: true }],
  1933: [
    10000,
    { credit: "Cash", usedNo: null, notes: "Credit Card one time credit" },
  ],
  // A $77 train payment, and the Transfer that repaid it with other charges.
  979: [7700, { skip: true }],
  971: [26091, { amount: 18391 }],
  // One payment from PNC, partly to the card and partly to Travel.
  1642: [29544, { amount: 6692, group: "split" }],
  1643: [22852, { credit: "PNC", debit: "Travel", group: "split" }],
  // Left as is: it only makes travel's cost $279.47 too low.
  1527: [27947, { notes: "The purchase record is missing" }],

  // Wash rows without a funding column: the purpose of the refunds they offset.
  1830: [7000, { purpose: "commute" }],
  1831: [7200, { purpose: "travel" }],
  // Currency losses: the credit they finish, or the purchase and refund.
  1950: [523, { usedNo: "0062200014751" }],
  1952: [651, { usedNo: "0062200776109" }],
  280: [12, { related: [396, 281] }],
  318: [60, { related: [349, 319] }],
};

const cents = (n) => Math.round(n * 100);
const usd = (n) => (n < 0 ? "-" : "") + "$" + (Math.abs(n) / 100).toFixed(2);
const text = (v) => (v == null ? null : String(v).trim() || null);
const sum = (list, get) => list.reduce((total, x) => total + get(x), 0);
const isoDate = (serial) =>
  new Date(Date.UTC(1899, 11, 30) + serial * 864e5).toISOString().slice(0, 10);

// MMDDYY as YYYY-MM-DD, or null when there is no such date.
function shortDate(s) {
  const iso = `20${s.slice(4)}-${s.slice(0, 2)}-${s.slice(2, 4)}`;
  const d = new Date(iso);
  return +d && d.toISOString().startsWith(iso) ? iso : null;
}

// 010627-DL-JFK-FCO-2025 as the fields of a flight item.
function parseRef(ref) {
  const [, day, airline, from, to, h, m] =
    ref.match(
      /^(\d{6})-([A-Z\d]{2})-([A-Z]{3})-([A-Z]{3})-([01]\d|2[0-3])([0-5]\d)$/,
    ) ?? [];
  const date = day && shortDate(day);
  if (!date || !AIRLINES[airline]) return null;
  const flight = { date, sched_dep: `${h}:${m}`, airline, from, to };
  return { id: flightId(flight), ...flight };
}

// MMDDYY-amount[-MMDDYY][-n], where n tells apart equal labels, or an amount.
function parseLabel(label) {
  const [, amount, expires] =
    label?.match(/^(?:\d{6,7}-)?(\d+(?:\.\d+)?)(?:-(\d{6}))?(?:-\d)?$/) ?? [];
  return amount && { amount: cents(+amount), expires };
}

function readRows(cells) {
  const at = cells.findIndex((c) => c[0] === "Date" && c[1] === "Type");
  const names =
    "Date,Type,Credit,Amount,Debit,Reservation,Flight Ref,eTicket Number,Used Credit,Used Credit #,Created Credit,Created Credit #,Notes";
  if (at < 0 || cells[at].slice(0, 13).join() !== names)
    throw Error("The columns of the Credits tab have changed");
  const last = cells.findLastIndex((c) => c[1]);
  const rows = [];
  for (let i = at + 1; i <= last; i++) {
    const c = cells[i];
    if (!c.slice(0, 13).some((v) => v != null && v !== "")) continue;
    const n = i + 1 + LAST_ROW - (last + 1);
    const ref = text(c[6])?.toUpperCase();
    const row = {
      n,
      sheetRow: i + 1,
      date: typeof c[0] === "number" ? isoDate(c[0]) : null,
      type: text(c[1]),
      credit: text(c[2]),
      amount: typeof c[3] === "number" ? cents(c[3]) : null,
      debit: text(c[4]),
      pnr: text(c[5]),
      refs: ref ? [ref] : [],
      ticket: text(c[7])?.replace(/[\s-]/g, "") || null,
      used: text(c[8]),
      usedNo: text(c[9]),
      created: text(c[10]),
      createdNo: text(c[11]),
      notes: text(c[12]),
    };
    const [amount, ...fixes] = FIXES[n] ?? [row.amount, {}];
    if (row.amount !== amount)
      throw Error(`Row ${i + 1} isn't the row expected by FIXES[${n}]`);
    rows.push(...fixes.map((fields) => ({ ...row, ...fields })));
  }
  for (const n of Object.keys(FIXES))
    if (!rows.some((row) => row.n === +n)) throw Error(`Row ${n} is missing`);
  return rows;
}

/** The Credits tab's cells and the fly/trips items, as items to write. */
export function convert(cells, trips, today) {
  const report = {};
  const list = (name, value) => (report[name] ??= []).push(value);
  const reject = (row, reason) =>
    list("rejected", `row ${row.sheetRow} ${row.date} ${row.type}: ${reason}`);

  let rows = readRows(cells).filter((row) => {
    if (row.skip || row.amount === 0) {
      list("left out", `row ${row.sheetRow} ${row.type} ${usd(row.amount)}`);
      return false;
    }
    return true;
  });
  // Wash rows are undated: use the nearest dated row's, the one below on a tie.
  rows.forEach((row, i) => {
    if (row.date || row.type !== "Wash") return;
    for (let d = 1; !row.date && d < rows.length; d++)
      row.date = rows[i + d]?.date ?? rows[i - d]?.date ?? null;
    row.notes = [row.notes, "Estimated date"].filter(Boolean).join("; ");
  });
  rows = rows.filter((row) => {
    const problem =
      (!TYPES[row.type] && "unknown type") ||
      (!row.date && "no date") ||
      (!(row.amount > 0) && "no amount");
    if (problem) reject(row, problem);
    return !problem;
  });
  // Oldest first. Rows of one day are entered from the bottom up.
  rows.sort((a, b) => a.date.localeCompare(b.date) || b.n - a.n);

  // ---- Flights ----

  const tripIds = new Map(trips.map((t) => [t.id, t]));
  const tripTimes = new Map(
    trips.map((t) => [flightId(t), t]), // the time may have been edited
  );
  const rowsOf = Map.groupBy(
    rows.flatMap((row) => row.refs.map((ref) => ({ ref, row }))),
    (x) => x.ref,
  );
  const poolOf = (name) => {
    const [, airline, funding] = name?.match(/^(\w+) Credits - (\w+)$/) ?? [];
    return (
      CREDIT_AIRLINES[airline] &&
      PURPOSES[funding] && {
        airline: CREDIT_AIRLINES[airline],
        purpose: PURPOSES[funding],
      }
    );
  };
  const fundingPurpose = (row) =>
    PURPOSES[TYPES[row.type] === "Purchase" ? row.debit : row.credit];
  const poolPurpose = (row) =>
    (poolOf(row.credit) ?? poolOf(row.debit))?.purpose;

  const flights = new Map(); // ref -> flight item
  const newFlights = [];
  for (const [ref, uses] of rowsOf) {
    const parsed = parseRef(ref);
    if (!parsed) {
      for (const { row } of uses) reject(row, "bad flight ref " + ref);
      continue;
    }
    const known = tripIds.get(parsed.id) ?? tripTimes.get(parsed.id);
    if (known) {
      flights.set(ref, known);
      continue;
    }
    const refRows = uses.map((x) => x.row);
    const cancelled = refRows.some((r) =>
      ["Cancel", "Exchange"].includes(TYPES[r.type]),
    );
    const otherTimes = trips.filter(
      (t) =>
        t.status !== "cancelled" &&
        ["date", "airline", "from", "to"].every((k) => t[k] === parsed[k]),
    );
    if (!cancelled && otherTimes.length === 1) {
      flights.set(ref, otherTimes[0]);
      list("linked to a flight at another time", `${ref}: ${otherTimes[0].id}`);
      continue;
    }
    // Trips starts in January 2024, so earlier flights are created as flown.
    if (!cancelled && parsed.date >= "2024") {
      for (const row of refRows) reject(row, "no flight for " + ref);
      continue;
    }
    // A flight can be bought again after a cancellation: use the last ticket.
    const purchases = refRows.filter((r) => TYPES[r.type] === "Purchase");
    const lastBuy = purchases.at(-1);
    const paid = purchases.filter(
      (r) => r.date === lastBuy.date && r.ticket === lastBuy.ticket,
    );
    const pnr = (lastBuy ?? refRows.find((r) => r.pnr))?.pnr;
    const flight = {
      ...parsed,
      status: cancelled ? "cancelled" : "flown",
      travel_type:
        purchases.map(fundingPurpose).find(Boolean) ??
        refRows.map(fundingPurpose).find(Boolean) ??
        refRows.map(poolPurpose).find(Boolean),
      class_purchased: "economy", // the Credits tab has no cabins
      ...(pnr && { pnr }),
      // A round trip's cost can't be split between its flights.
      ...(paid.length &&
        paid.every((r) => r.refs.length === 1) && {
          usd_cents: sum(paid, (r) => r.amount),
        }),
      ...(lastBuy && { purchased_on: lastBuy.date }),
    };
    if (!flight.travel_type) reject(refRows[0], "no purpose for " + ref);
    flights.set(ref, flight);
    newFlights.push(flight);
  }

  // ---- Transactions ----

  // Rows of one ticket, date and type are one transaction, one entry each.
  // Without a ticket they are grouped by flight, or stand alone.
  const groups = Map.groupBy(rows, (row) =>
    [
      row.date,
      row.type,
      row.group ?? row.ticket ?? row.refs[0] ?? row.n,
    ].join(),
  );
  const transactions = [];
  const credits = [];
  const transactionOf = new Map(); // row number -> transaction

  function addCredit(row, transaction, entry, pool, amount, label) {
    const expires = label?.expires && shortDate(label.expires);
    if (label?.expires && !expires)
      list("expiration dates left out", `row ${row.sheetRow} ${row.created}`);
    const cancelledTrip =
      transaction.type !== "Purchase" && flights.get(row.refs[0]);
    const expirationDate = expires || cancelledTrip?.credit_expires_on;
    const id = `cr-${credits.length + 1}`;
    credits.push({
      row,
      left: amount,
      names: [[row.created, row.createdNo]],
      item: {
        id,
        creditId: id,
        ...pool,
        ...(row.createdNo && { creditNumber: row.createdNo }),
        issuedDate: row.date,
        ...(expirationDate && { expirationDate }),
        originalAmount: amount,
        createdFrom: `${transaction.id}:${entry.entryId}`,
      },
    });
  }

  // The credit a row uses, by label and number, else by number alone. The same
  // pair can come back when a ticket bought with a credit is cancelled.
  function findCredit(row, needed) {
    const pick = (match) => {
      const found = credits.filter((c) => c.names.some(match));
      return found.find((c) => c.left >= needed) ?? found[0];
    };
    const exact = pick(
      ([label, no]) => label === row.used && no === row.usedNo && label,
    );
    if (exact) return exact;
    const byNumber = row.usedNo && pick(([, no]) => no === row.usedNo);
    if (byNumber && row.used)
      list(
        "credits matched by number only",
        `row ${row.sheetRow} ${row.used}, created as ${byNumber.names[0][0]}`,
      );
    return byNumber;
  }

  function convertRow(row, transaction, purpose) {
    const add = (credit, debit, amount, extra) => {
      const entries = transaction.entries;
      const entryId = entries.length + 1;
      entries.push({ entryId, credit, debit, amount, ...extra });
      return entries.at(-1);
    };
    const spend = (debit, credit, amount) => {
      credit.left -= amount;
      const { airline, purpose } = credit.item;
      return add(`assets:credit:${airline}:${purpose}`, debit, amount, {
        usedCreditId: credit.item.id,
      });
    };
    const expense = `expenses:flight:${purpose}`;
    const funding = (name) =>
      PURPOSES[name] && `assets:funding:${name.toLowerCase()}`;
    const plain = { "Delta Amex": CARD, Cash: CASH };
    // JetBlue has no column in the sheet, so its credits leave it blank.
    const jetblue = flights.get(row.refs[0])?.airline === "B6";
    const label = parseLabel(row.created);
    if (row.created && !label) return "bad credit label " + row.created;

    if (row.type === "Wash") {
      // Entered to make balances match, with no payment behind them.
      if (row.debit === "Delta Amex") add(ADJUST, CARD, row.amount);
      else if (row.credit === "Delta Amex") add(CARD, ADJUST, row.amount);
      else return "unknown accounts";
      return;
    }
    if (row.type === "Currency Loss") {
      if (row.usedNo) {
        const credit = findCredit(row, row.amount);
        if (!credit) return "no credit " + row.usedNo;
        spend(LOSS, credit, row.amount);
      } else if (row.credit === "Delta Amex") {
        add(GAIN, expense, row.amount);
        add(CARD, ADJUST, row.amount);
      } else {
        add(expense, LOSS, row.amount);
        if (row.debit === "Delta Amex") add(ADJUST, CARD, row.amount);
      }
      return;
    }
    if (transaction.type === "Transfer") {
      const credit = funding(row.credit);
      const debit = plain[row.debit] ?? funding(row.debit);
      if (!credit || !debit) return "unknown accounts";
      add(credit, debit, row.amount);
      return;
    }
    if (transaction.type !== "Purchase") {
      if (row.credit && !PURPOSES[row.credit]) return "unknown accounts";
      if (row.debit === "Delta Amex") {
        add(expense, CARD, row.amount);
        return;
      }
      const pool = poolOf(row.debit) ?? (jetblue && { airline: "B6", purpose });
      if (!pool || (row.debit && !poolOf(row.debit))) return "unknown accounts";
      // JetBlue labels hold the running balance, not the refund.
      if (!jetblue && label?.amount !== row.amount)
        return "the credit's label has another amount";
      const { airline, purpose: owner } = pool;
      const debit = `assets:credit:${airline}:${owner}`;
      const entry = add(expense, debit, row.amount);
      addCredit(row, transaction, entry, pool, row.amount, label);
      return;
    }

    if (row.debit && !PURPOSES[row.debit]) return "unknown accounts";
    if (plain[row.credit]) {
      add(plain[row.credit], expense, row.amount);
      return;
    }
    if (!row.credit && jetblue) {
      // One running balance: use the oldest credit first.
      let due = row.amount;
      for (const c of credits) {
        if (c.item.airline !== "B6" || !c.left || !due) continue;
        const part = Math.min(due, c.left);
        spend(expense, c, part);
        due -= part;
      }
      return due ? "not enough JetBlue credit" : undefined;
    }
    const pool = poolOf(row.credit);
    if (!pool) return "unknown accounts";
    const remainder = row.created && row.createdNo !== row.usedNo;
    const credit = findCredit(row, row.amount + (remainder ? label.amount : 0));
    if (!credit) return `no credit ${row.used} ${row.usedNo}`;
    if (
      credit.item.airline !== pool.airline ||
      credit.item.purpose !== pool.purpose
    )
      return "the credit is in another pool";
    const entry = spend(expense, credit, row.amount);
    if (remainder) {
      credit.left -= label.amount;
      addCredit(row, transaction, entry, pool, label.amount, label);
    } else if (row.created) {
      // Partial use: the same credit goes on under a new label.
      credit.names.push([row.created, row.createdNo]);
      if (credit.left !== label.amount)
        return `${usd(credit.left)} left, not ${row.created}`;
    }
  }

  for (const group of groups.values()) {
    const [first] = group;
    const type = TYPES[first.type];
    const refs = [...new Set(group.flatMap((r) => r.refs))];
    const booked = ["Purchase", "Cancel", "Exchange"].includes(type);
    if (booked && !refs.length) {
      reject(first, "no flight ref");
      continue;
    }
    if (refs.some((ref) => !flights.has(ref))) continue; // already rejected
    const own = new Set(
      group.map((r) => r.purpose ?? fundingPurpose(r)).filter(Boolean),
    );
    if (booked && own.size > 1) {
      reject(first, "more than one purpose");
      continue;
    }
    const flightPurpose = flights.get(refs[0])?.travel_type;
    const purpose =
      first.type === "Currency Loss"
        ? "travel"
        : ([...own][0] ?? flightPurpose);
    if (booked && purpose !== flightPurpose)
      list(
        "purpose differs from the flight's",
        `row ${first.sheetRow} ${type} ${purpose}, ${refs[0]}`,
      );
    const id = `tr-${transactions.length + 1}`;
    const transaction = { id, transactionId: id, date: first.date, type };
    transaction.entries = [];
    for (const row of group) {
      const problem = convertRow(row, transaction, purpose);
      if (problem) reject(row, problem);
      transactionOf.set(row.n, transaction);
    }
    const correctsCard = transaction.entries.some(
      (e) => e.credit === ADJUST || e.debit === ADJUST,
    );
    if (booked || correctsCard) transaction.purpose = purpose;
    if (booked)
      transaction.flightRefs = [
        ...new Set(refs.map((ref) => flights.get(ref).id)),
      ];
    if (first.ticket) transaction.ticketNumber = first.ticket;
    const notes = [...new Set(group.map((r) => r.notes).filter(Boolean))];
    if (notes.length) transaction.notes = notes.join("; ");
    transactions.push(transaction);
  }
  for (const row of rows)
    if (row.related)
      transactionOf.get(row.n).relatedTransactions = row.related.map(
        (n) => transactionOf.get(n).id,
      );

  // ---- Checks ----

  for (const c of credits) {
    if (c.left < 0)
      reject(c.row, `${c.item.id} is overspent by ${usd(-c.left)}`);
    if (c.left > 0 && c.item.expirationDate < today)
      list("expired with money left", `${c.item.id} ${usd(c.left)}`);
  }
  // What each flight cost, against the cost stored on it.
  const cost = new Map();
  for (const t of transactions) {
    if (!t.flightRefs) continue;
    const key = t.flightRefs.join(" + ");
    const sign = t.type === "Purchase" ? 1 : -1;
    cost.set(
      key,
      (cost.get(key) ?? 0) + sign * sum(t.entries, (e) => e.amount),
    );
  }
  const byId = new Map([...trips, ...newFlights].map((f) => [f.id, f]));
  for (const [key, net] of cost) {
    const items = key.split(" + ").map((id) => byId.get(id));
    if (!net || items.some((f) => f.status === "cancelled")) continue;
    const stored = sum(items, (f) => f.usd_cents ?? 0);
    if (net !== stored)
      list(
        "cost differs from the flight's",
        `${key}: ${usd(net)}, ${usd(stored)}`,
      );
  }

  // Balances, against the summary cells above the table: a name, then its value.
  const summary = {};
  for (const c of cells.slice(0, 4))
    for (let i = 2; i < 10; i += 2) if (c[i]) summary[c[i]] = cents(c[i + 1]);
  const balance = (account) =>
    sum(transactions, (t) =>
      sum(
        t.entries,
        (e) =>
          (e.debit === account ? e.amount : 0) -
          (e.credit === account ? e.amount : 0),
      ),
    );
  // Owed for a purpose: what its card entries add up to, less its Transfers to
  // the card. The split payment from PNC to Travel counts too; other Transfers
  // between them settle credits used across purposes, which the cells leave out.
  const owed = (purpose) =>
    sum(transactions, (t) =>
      sum(t.entries, (e) => {
        const sign = (e.credit === CARD) - (e.debit === CARD);
        if (t.type !== "Transfer")
          return t.purpose === purpose ? sign * e.amount : 0;
        const paysFor =
          e.credit === "assets:funding:pnc" ? "commute" : "travel";
        if (e.debit === CARD) return paysFor === purpose ? -e.amount : 0;
        if (t !== transactionOf.get(1643)) return 0;
        return purpose === "commute" ? -e.amount : e.amount;
      }),
    );
  const pool = (name, funding) =>
    balance(`assets:credit:${CREDIT_AIRLINES[name]}:${PURPOSES[funding]}`);
  const balances = [
    ["Delta Amex receivable", -balance(CARD)],
    ["PNC payable", owed("commute")],
    ["Travel payable", owed("travel"), "Savings payable"],
  ];
  for (const name of Object.keys(CREDIT_AIRLINES)) {
    balances.push([`${name} Credits - PNC`, pool(name, "PNC")]);
    const savings = `${name} Credits - Savings`;
    balances.push([`${name} Credits - Travel`, pool(name, "Travel"), savings]);
  }
  balances.push([
    "JetBlue credits (no cell)",
    balance("assets:credit:B6:commute"),
  ]);
  balances.push([
    "JetBlue travel credits (no cell)",
    balance("assets:credit:B6:travel"),
  ]);
  report.balances = balances.map(([name, value, other]) => {
    const cell = (summary[name] ?? 0) + (summary[other] ?? 0);
    const ok = value === cell;
    if (!ok) list("balances that don't match", name);
    return `${ok ? "ok " : "BAD"} ${name}: ${usd(value)}, sheet ${usd(cell)}`;
  });
  const left = sum(credits, (c) => c.left);
  const pools = sum(balances.slice(3), ([, value]) => value);
  if (left !== pools)
    list(
      "balances that don't match",
      `credits ${usd(left)}, pools ${usd(pools)}`,
    );

  report.counts = {
    rows: rows.length,
    transactions: transactions.length,
    credits: credits.length,
    creditsWithoutNumber: credits.filter((c) => !c.item.creditNumber).length,
    cancelledFlights: newFlights.filter((f) => f.status === "cancelled").length,
    flownFlights: newFlights.filter((f) => f.status === "flown").length,
  };
  return {
    items: {
      transactions,
      credits: credits.map((c) => c.item),
      trips: newFlights,
    },
    report,
    ok: !report.rejected && !report["balances that don't match"],
  };
}

async function request(url, token, { method = "GET", body } = {}) {
  const res = await fetch(url, {
    redirect: "error",
    headers: {
      Authorization: "Bearer " + token,
      ...(body && { "Content-Type": "application/json" }),
    },
    method,
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw Error(`${method} ${url} returned HTTP ${res.status}`);
  return res.json();
}

const itemsUrl = (name) => `${LISTS_API}/fly/${name}/items`;

// The migration's items that a list already holds. Throws if one was changed,
// or if the list holds others, which only fly/trips may.
async function findSaved(name, token, items) {
  const expected = new Map(items.map((item) => [item.id, item]));
  const saved = await request(itemsUrl(name), token);
  if (!Array.isArray(saved)) throw Error(`fly/${name} isn't a list`);
  return saved.filter((item) => {
    const ours = expected.get(item.id);
    if (!ours && name === "trips") return false;
    if (!ours) throw Error(`fly/${name} has an unknown item ${item.id}`);
    if (!isDeepStrictEqual(item, ours))
      throw Error(`${item.id} in fly/${name} differs from the migration's`);
    return true;
  });
}

async function findAllSaved(items, token) {
  const saved = {};
  for (const name of Object.keys(items))
    saved[name] = await findSaved(name, token, items[name]);
  return saved;
}

const readFile = () =>
  existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;

const isEmpty = (saved) => Object.values(saved).every((x) => !x.length);

async function convertSheet() {
  const { SHEETS_TOKEN, LISTS_TOKEN } = process.env;
  if (!SHEETS_TOKEN) throw Error("Missing SHEETS_TOKEN");
  const [sheet, trips] = await Promise.all([
    request(SHEET, SHEETS_TOKEN),
    getFlights(LISTS_TOKEN),
  ]);
  const tab = sheet.sheets.find((s) => s.title === "Credits");
  if (!tab?.rows) throw Error("No Credits tab");
  const today = new Date().toISOString().slice(0, 10);
  const { items, report, ok } = convert(
    tab.rows.map((row) => row.cells),
    trips,
    today,
  );
  console.log(JSON.stringify(report, null, 2));
  if (!ok)
    throw Error("Nothing written: fix the rejected rows and balances first");
  // As JSON, to compare with what the lists return.
  return JSON.parse(JSON.stringify(items));
}

async function write(token) {
  // The file only counts if an earlier try got as far as writing.
  let items = readFile();
  if (items && !isEmpty(await findAllSaved(items, token))) {
    console.log("Continuing the earlier run");
  } else {
    items = await convertSheet();
    await findAllSaved(items, token);
    writeFileSync(file, JSON.stringify(items, null, 2) + "\n", { mode: 0o600 });
    console.log("Checks passed. Saved the items to " + file.pathname);
  }
  // A post replaces items with the same id, so only post the missing ones.
  // 400 items stay under the API's 1 MB limit.
  for (const [name, all] of Object.entries(items)) {
    const saved = await findSaved(name, token, all);
    const ids = new Set(saved.map((item) => item.id));
    const missing = all.filter((item) => !ids.has(item.id));
    for (let i = 0; i < missing.length; i += 400)
      await request(itemsUrl(name) + "/bulk", token, {
        method: "POST",
        body: missing.slice(i, i + 400),
      });
    console.log(`Wrote ${missing.length} items to fly/${name}`);
  }
  const saved = await findAllSaved(items, token);
  for (const [name, all] of Object.entries(items))
    if (saved[name].length !== all.length)
      throw Error(`fly/${name} is missing items. Run --write again.`);
  console.log("Done. Read everything back, and it matches.");
}

async function undo(token) {
  const items = readFile();
  if (!items) throw Error("No flight-credits-migration.json to undo");
  // Stops before deleting anything if an item was changed or added since.
  const saved = await findAllSaved(items, token);
  for (const name of ["trips", "credits", "transactions"]) {
    const ids = saved[name].map((item) => item.id);
    for (let i = 0; i < ids.length; i += 10)
      await Promise.all(
        ids.slice(i, i + 10).map((id) =>
          request(`${itemsUrl(name)}/${encodeURIComponent(id)}`, token, {
            method: "DELETE",
          }),
        ),
      );
    console.log(`Deleted ${ids.length} items from fly/${name}`);
  }
  if (!isEmpty(await findAllSaved(items, token)))
    throw Error("Some items are left. Run --undo again.");
  console.log("Undone.");
}

export async function main(args) {
  const [option] = args;
  if (args.length > 1 || ![undefined, "--write", "--undo"].includes(option))
    throw Error("Expected --write, --undo or nothing");
  const { LISTS_TOKEN } = process.env;
  if (!LISTS_TOKEN) throw Error("Missing LISTS_TOKEN");
  if (option === "--write") await write(LISTS_TOKEN);
  else if (option === "--undo") await undo(LISTS_TOKEN);
  else await convertSheet();
}

if (import.meta.main)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
