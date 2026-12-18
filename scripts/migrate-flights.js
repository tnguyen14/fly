// node --use-env-proxy scripts/migrate-flights.js [--write]
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const file = new URL("../flights-migration.json", import.meta.url);
const airports = new Set(
  JSON.parse(
    readFileSync(new URL("../airports.json", import.meta.url)),
  ).airports.map(([code]) => code),
);
const airlines = new Set(
  "AA AC AK AS AV B6 BA CI DL HA KE LH MH NH OZ SQ UA".split(" "),
);
const cabins = new Set(["economy", "premium_economy", "business", "first"]);
const pad = (n) => String(n).padStart(2, "0");

function date(s) {
  const [, m, d, y] = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) ?? [];
  const iso = y + "-" + pad(m) + "-" + pad(d);
  const parsed = new Date(iso);
  if (
    !y ||
    !Number.isFinite(+parsed) ||
    parsed.toISOString().slice(0, 10) !== iso
  )
    throw Error("invalid date");
  return iso;
}
function time(s) {
  const [, h, m, period] =
    s.match(/^(0?[1-9]|1[012]):([0-5]\d) (AM|PM)$/) ?? [];
  if (!h) throw Error("invalid time");
  return pad((h % 12) + (period === "PM" ? 12 : 0)) + ":" + m;
}
function amount(s, cash = false) {
  const value = cash ? s.replace(/^(-?)\$/, "$1") : s;
  if (
    !/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value) ||
    (!cash && value.includes("."))
  )
    throw Error("invalid number");
  const [whole, fraction = ""] = value.replaceAll(",", "").split(".");
  const n = Number(whole + (cash ? fraction.padEnd(2, "0") : ""));
  if (!Number.isSafeInteger(n)) throw Error("outside safe integer range");
  return n;
}
function choice(set) {
  return (value) => {
    if (!set.has(value)) throw Error("unknown value");
    return value;
  };
}
function cabin(value) {
  return choice(cabins)(value.toLowerCase().replaceAll(" ", "_"));
}

export function convert(rows, today) {
  const rejected = [],
    duplicates = [],
    past = [],
    items = [];
  const groups = new Map();
  for (const { source, row } of rows) {
    const info = { source, date: row.Date, from: row.From, to: row.To };
    const errors = [];
    const cells = new Map(
      Object.entries(row).map(([key, value]) => [
        key.trim().toLowerCase(),
        value,
      ]),
    );
    function field(name, parse, optional = false) {
      const key = name.toLowerCase();
      if (!cells.has(key)) {
        errors.push("Missing column " + name);
        return;
      }
      const value = String(cells.get(key) ?? "").trim();
      if (optional && !value) return;
      try {
        return parse(value);
      } catch (error) {
        errors.push(
          name + " " + JSON.stringify(value) + " (" + error.message + ")",
        );
      }
    }
    const item = {
      date: field("Date", date),
      sched_dep: field("Sched. Dep.", time),
      airline: field("Airline", choice(airlines)),
      from: field("From", choice(airports)),
      to: field("To", choice(airports)),
    };
    const pnr = String(cells.get("pnr") ?? "").trim();
    if (pnr) item.pnr = pnr;
    const validKey = !errors.length;
    item.status = field("Flown", (v) =>
      choice(new Set(["Y", ""]))(v) ? "flown" : "booked",
    );
    if (
      item.status === "booked" &&
      String(cells.get("flag") ?? "").trim() === "I"
    )
      item.status = "intended";
    item.travel_type = field("Travel type", (v) =>
      choice(new Set(["commute", "travel"]))(v.toLowerCase()),
    );
    item.class_purchased = field("Class Purchased", cabin);
    const flown = field("Class Flown", cabin, true);
    if (flown && flown !== item.class_purchased) item.class_flown = flown;
    for (const [header, key, parse] of [
      ["Comp. Upgrade", "comp_upgrade", () => true],
      ["Cert.", "upgrade_cert", String],
      ["USD", "usd_cents", (v) => amount(v, true)],
      ["Points", "points", amount],
      ["Accruals", "accruals", amount],
      ["Purchase date", "purchased_on", date],
      ["Credit Expiry", "credit_expires_on", date],
    ]) {
      const value = field(header, parse, true);
      if (value !== undefined) item[key] = value;
    }
    if (!validKey) {
      rejected.push({ ...info, errors });
      continue;
    }
    item.id = [
      item.date,
      item.airline,
      item.from,
      item.to,
      item.sched_dep.replace(":", ""),
    ].join("-");
    if (!groups.has(item.id)) groups.set(item.id, []);
    groups.get(item.id).push({ item, info, errors });
  }
  for (const [id, group] of groups) {
    if (group.length > 1)
      duplicates.push({ id, sources: group.map((x) => x.info.source) });
    for (const { item, info, errors } of group) {
      if (group.length > 1) errors.push("duplicate " + id);
      if (errors.length) rejected.push({ ...info, errors });
      else {
        items.push(item);
        if (item.status !== "flown" && item.date < today)
          past.push({ ...info, id });
      }
    }
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  return { items, rejected, duplicates, past };
}

function totals(items) {
  const result = {};
  for (const item of items) {
    const key = item.date.slice(0, 4) + " " + item.status;
    const total = (result[key] ??= {
      count: 0,
      usd_cents: 0,
      points: 0,
      accruals: 0,
    });
    total.count++;
    for (const field of ["usd_cents", "points", "accruals"])
      total[field] += item[field] ?? 0;
  }
  return result;
}
async function request(url, token, body) {
  const response = await fetch(url, {
    redirect: "error",
    headers: {
      Authorization: "Bearer " + token,
      ...(body && { "Content-Type": "application/json" }),
    },
    method: body ? "POST" : "GET",
    body,
  });
  if (!response.ok) throw Error(url + " returned HTTP " + response.status);
  return response.json();
}
export async function main(args) {
  if (args.length && (args.length !== 1 || args[0] !== "--write"))
    throw Error("Expected no arguments or --write");
  const write = args.length === 1;
  const { SHEETS_TOKEN, LISTS_TOKEN } = process.env;
  if (!SHEETS_TOKEN) throw Error("Missing SHEETS_TOKEN");
  if (write && !LISTS_TOKEN) throw Error("Missing LISTS_TOKEN");
  const sheets = "https://sheets.cloud.tridnguyen.com/flights/";
  const lists = "https://lists.cloud.tridnguyen.com/flights/tri/items";
  const [pending, completed] = await Promise.all(
    ["pending", "completed"].map((path) =>
      request(sheets + path, SHEETS_TOKEN),
    ),
  );
  if (!completed || typeof completed !== "object" || Array.isArray(completed))
    throw Error("Expected completed trips grouped by year");
  const rows = [];
  function add(group, trips) {
    if (!Array.isArray(trips)) throw Error("Expected array for " + group);
    trips.forEach((row, i) =>
      rows.push({ source: group + " #" + (i + 1), row }),
    );
  }
  add("pending", pending);
  for (const [year, trips] of Object.entries(completed))
    add("completed/" + year, trips);
  if (!rows.length) throw Error("No trips returned");
  const today = new Date().toISOString().slice(0, 10);
  const { items, rejected, duplicates, past } = convert(rows, today);
  console.log(
    JSON.stringify(
      {
        todayUTC: today,
        received: rows.length,
        accepted: items.length,
        rejected,
        duplicates,
        past,
        totals: totals(items),
      },
      null,
      2,
    ),
  );
  const json = JSON.stringify(items, null, 2) + "\n";
  if (!write) {
    writeFileSync(file, json, { mode: 0o600 });
    console.log("Dry run saved to flights-migration.json");
    return;
  }
  if (rejected.length || !items.length)
    throw Error("Resolve rejected rows before writing");
  if (readFileSync(file, "utf8") !== json)
    throw Error("Data differs from dry run. Review a fresh dry run first.");
  const result = await request(lists + "/bulk", LISTS_TOKEN, json);
  if (!result.success) throw Error("Bulk write not confirmed");
  const saved = await request(lists, LISTS_TOKEN);
  if (
    !isDeepStrictEqual(
      saved.sort((a, b) => a.id.localeCompare(b.id)),
      items,
    )
  )
    throw Error("Lists readback differs from dry run");
  console.log("Verified all " + items.length + " items and totals.");
}
if (import.meta.main)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
