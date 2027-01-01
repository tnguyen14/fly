import { esc } from "../lib/common.js";
import { dollars, formatDate, usd } from "../lib/cells.js";
import {
  byOldest,
  createCredit,
  createTransaction,
  creditBalances,
  deleteCredit,
  getCredits,
  getTransactions,
  updateCredit,
  updateTransaction,
} from "../lib/credits.js";
import { formatWhole, input, parseWhole, today } from "../lib/editor.js";
import {
  TRAVEL_ICONS,
  byNewest,
  cancellation,
  updateFlight,
} from "../lib/flights.js";
import { canonical } from "../lib/canonical.js";
import { ONE_COLUMN } from "../lib/layouts.js";
import { createEntryForm } from "./entry-form.js";
import {
  buildEdit,
  buildTransaction,
  createdCredits,
  editBalances,
  isRefundType,
  nextId,
  readEntries,
} from "./transaction-data.js";

// The form to add or edit a transaction (see docs/flight-credit-proposal.md): the
// Purchase of a flight that is already in the list, the refund of a Cancel or an
// Exchange, or a Transfer, which has no flight. An Exchange is for a new ticket
// on the same flight; a change to another one is a Cancel and a Purchase.
// Its entries are added in a form of their own (entry-form.js). It opens in the
// same panel as the flight form. Saving a Cancel also cancels a booked flight,
// and the points of an Exchange become the flight's; otherwise the flight stays
// as it is.

// When editing, the type and flight stay, and so do entries that the entry form
// can't show, such as those of a WriteOff.

// The types that can be added.
const TYPES = ["Purchase", "Cancel", "Exchange", "Transfer"];

// The title when editing one of each type, and the label of its date.
const EDIT_TITLES = {
  Purchase: "Edit purchase",
  Cancel: "Edit cancellation",
  Exchange: "Edit exchange",
  Transfer: "Edit transfer",
  WriteOff: "Edit write-off",
};
const DATES = {
  Purchase: "Purchased on",
  Cancel: "Cancelled on",
  Exchange: "Exchanged on",
};

const money = (cents) => usd.format(dollars(cents));

const FORM = `
  <form>
    <fieldset class="editor-all">
      <header class="editor-head">
        <button class="editor-close" type="button" data-action="close" aria-label="Close"><span class="wide-only" aria-hidden="true">✕</span><span class="narrow-only">Close</span></button>
        <h2 id="transactionTitle"></h2>
        <button class="btn primary narrow-only" type="submit">Save</button>
      </header>
      <fieldset data-part="body"><div class="editor-body">
        <div class="segments" role="radiogroup" aria-label="Type" data-part="types">${TYPES.map(
          (type) =>
            `<label><input type="radio" name="type" value="${type}" /><span>${type}</span></label>`,
        ).join("")}</div>
        <div class="field" data-part="find">
          ${input("Look up flight", "find", 'type="search" spellcheck="false" autocapitalize="characters"')}
          <p class="sub" role="status"></p>
        </div>
        <label class="field" data-part="flight"><span class="field-label">Flight</span><select name="flight" required></select></label>
        <div class="pair-row">
          ${input("", "date", 'type="date" required')}
          ${input("Ticket number", "ticketNumber", 'inputmode="numeric" spellcheck="false"')}
        </div>
        <div class="pair-row" data-part="points">
          ${input("Points", "points", 'inputmode="numeric" placeholder="0"')}
        </div>
        <div class="field-set" role="group" aria-labelledby="entriesLabel">
          <span class="field-label" id="entriesLabel">Entries</span>
          <div class="entries"></div>
          <button class="btn" type="button" data-action="add">+ Add entry</button>
        </div>
        ${input("Notes", "notes")}
      </div></fieldset>
      <footer class="editor-foot">
        <p class="editor-error" role="alert" hidden></p>
        <div class="editor-actions" data-part="actions">
          <button class="btn primary" type="submit" data-part="save">Save</button>
        </div>
        <div class="editor-confirm" data-part="confirm" role="group" aria-labelledby="transactionConfirm" hidden>
          <p id="transactionConfirm"></p>
          <div class="editor-actions">
            <button class="btn" type="button" data-action="keep">Go back</button>
            <button class="btn danger" type="button" data-action="discard">Discard</button>
          </div>
        </div>
      </footer>
    </fieldset>
  </form>`;

/**
 * What the transactions say about each flight, by its id: whether it was
 * purchased, or moved to by an Exchange, and not cancelled since (`isBought`),
 * its last `ticketNumber`, and the cents `paid` for it less what exchanges gave
 * back. That is NaN if it isn't known, such as for a round trip, whose
 * transactions don't say how much is for each flight.
 */
function flightHistory(transactions) {
  const history = new Map();
  for (const t of [...transactions].sort(byOldest)) {
    const total = t.entries.reduce((n, e) => n + e.amount, 0);
    for (const id of t.flightRefs ?? []) {
      const { isBought, ticketNumber, paid = 0 } = history.get(id) ?? {};
      const change = t.type === "Purchase" ? total : -total;
      history.set(id, {
        isBought:
          ["Purchase", "Exchange"].includes(t.type) ||
          (isBought && t.type !== "Cancel"),
        ticketNumber: t.ticketNumber ?? ticketNumber,
        paid:
          t.type === "Cancel"
            ? 0
            : t.flightRefs.length > 1
              ? NaN
              : paid + change,
      });
    }
  }
  return history;
}

// Whether a stored item has everything in `item`: it was saved before, by a
// request whose answer was lost.
const isSaved = (item, stored) =>
  Boolean(stored) &&
  Object.entries(item).every(([k, v]) => canonical(v) === canonical(stored[k]));

/**
 * The form, in the page's <dialog>.
 * - getToken(): an access token for the lists API
 * - getData(): the `{ transactions, credits, flights }` on the page
 * - onChange(changes): called with the new `transactions`, `credits` and `flights`, and
 *   the `saved` transaction once all of it is stored
 * - onToggle(id): called with the id of the transaction that is open for
 *   editing, or null once none is
 * - accountName(account): what an account shows as in text
 * - accountTag(account): what it shows as in HTML
 */
export function createTransactionForm($dialog, options) {
  const { getToken, getData, onChange, onToggle, accountName, accountTag } =
    options;
  $dialog.innerHTML = FORM;
  const $ = (selector) => $dialog.querySelector(selector);
  const part = (name) => $(`[data-part="${name}"]`);
  const $form = $("form");
  const $all = $(".editor-all");
  const $body = part("body");
  const $entries = $(".entries");
  const $entry = document.createElement("dialog");
  $entry.className = "editor entry-form";
  $entry.setAttribute("aria-labelledby", "entryTitle");
  $dialog.after($entry);
  const entryForm = createEntryForm($entry, { accountName });
  const fields = $form.elements;
  const oneColumn = matchMedia(ONE_COLUMN);

  let isOpen = false;
  let opener = null;
  let isDirty = false;
  let editing = null; // The stored transaction that is being edited.
  let type = "Purchase";
  let entries = []; // As entry-form.js gives them.
  let drafts = {}; // The entries and flight id of the types not shown, by type.
  let refundOf = ""; // The flight id that the entries of a Cancel are for.
  let history = new Map(); // See flightHistory.
  let remaining = new Map(); // What is left of each credit, by id.
  let used = new Map(); // See editBalances.
  let pending = null; // What is being saved, to finish if part of it failed.

  const flight = () =>
    getData().flights.find((f) => f.id === fields.flight.value);
  // The airline and travel type that its entries are for.
  const trip = () =>
    editing
      ? editing.flightRefs?.length
        ? {
            airline:
              flight()?.airline ??
              createdCredits(editing, getData().credits)[0]?.airline,
            travel_type: editing.purpose,
          }
        : undefined
      : flight();

  // ---- Type ----

  // Show what the type needs, with the entries and flight it had. At first it
  // gets the flight of the type before, if it can have it.
  function setType(value) {
    const { value: id } = fields.flight;
    drafts[type] = { entries, id };
    type = value;
    const draft = drafts[type] ?? { entries: [], id };
    ({ entries } = draft);
    fields.type.value = type;
    showError("");
    fields.find.value = "";
    part("find").querySelector("p").textContent = "";
    fields.flight.innerHTML = type === "Transfer" ? "" : flightOptions();
    fields.flight.value = draft.id || id;
    if (fields.flight.selectedIndex < 0) fields.flight.value = "";
    onFlight();
  }

  // Show the fields that the type has.
  function showFields() {
    const hasFlight = editing
      ? editing.flightRefs?.length > 0
      : type !== "Transfer";
    // An exchange has points only if the flight was booked with them.
    const hasPoints =
      type === "Purchase" ||
      (type === "Exchange" && (editing !== null || flight()?.points > 0));
    $("#transactionTitle").textContent = editing
      ? (EDIT_TITLES[type] ?? "Edit transaction")
      : "Add transaction";
    $("#transactionConfirm").textContent = editing
      ? "Discard your changes?"
      : "Discard this transaction?";
    part("types").hidden = editing !== null;
    $('[data-action="add"]').hidden = type === "WriteOff";
    fields.date.closest(".field").querySelector(".field-label").textContent =
      DATES[type] ?? "Date";
    // Hidden fields are disabled, so that the browser doesn't check them.
    const setHidden = ($field, $box, isHidden) => {
      $box.hidden = isHidden;
      $field.disabled = isHidden;
    };
    setHidden(fields.points, part("points"), !hasPoints);
    setHidden(
      fields.find,
      part("find"),
      !isRefundType(type) || editing !== null,
    );
    setHidden(fields.flight, part("flight"), !hasFlight);
    if (editing) fields.flight.disabled = true;
    const setLabel = ($field, text) => {
      $field.closest(".field").querySelector(".field-label").textContent = text;
    };
    setLabel(
      fields.ticketNumber,
      type === "Exchange" ? "New ticket number" : "Ticket number",
    );
    setLabel(
      fields.points,
      type === "Exchange" ? "New points total" : "Points",
    );
    setHidden(
      fields.ticketNumber,
      fields.ticketNumber.closest(".field"),
      !hasFlight,
    );
  }

  // Fill in the transaction that is being edited.
  function fillStored() {
    const { date, ticketNumber, points, notes, flightRefs = [] } = editing;
    const { flights } = getData();
    const names = flightRefs.map((id) => {
      const f = flights.find((f) => f.id === id);
      return f ? flightName(f) : id;
    });
    fields.flight.innerHTML = `<option value="${esc(flightRefs[0] ?? "")}">${esc(names.join(" + "))}</option>`;
    fields.date.value = date;
    fields.ticketNumber.value = ticketNumber ?? "";
    fields.points.value = formatWhole(points);
    fields.notes.value = notes ?? "";
    entries = readEntries(editing, getData(), remaining);
    drawEntries();
  }

  // List only the flights that match the search, and pick the one if there is
  // only one.
  function findFlight() {
    const { value: id } = fields.flight;
    fields.flight.innerHTML = flightOptions();
    const ids = [...fields.flight.options].map((o) => o.value).filter(Boolean);
    const isSearch = Boolean(searchText());
    fields.flight.value =
      isSearch && ids.length === 1 ? ids[0] : ids.includes(id) ? id : "";
    part("find").querySelector("p").textContent = !isSearch
      ? ""
      : !ids.length
        ? "No flight found."
        : ids.length > 1
          ? `${ids.length} flights match.`
          : "";
    if (fields.flight.value !== id) onFlight();
  }

  // Fill in what is known about the flight.
  function onFlight() {
    const f = flight();
    const isPurchase = type === "Purchase";
    fields.date.value = (isPurchase && f?.purchased_on) || today();
    // An exchange issues a new ticket, for a new total of points.
    fields.points.value = isPurchase ? formatWhole(f?.points) : "";
    fields.ticketNumber.value =
      type === "Cancel" ? (history.get(f?.id)?.ticketNumber ?? "") : "";
    showFields();
    // A refund's entries are for one flight: its airline and travel type.
    if (isRefundType(type)) {
      if (refundOf !== fields.flight.value) entries = [];
      refundOf = fields.flight.value;
    }
    drawEntries();
  }

  // ---- Choices ----

  const flightName = (f) =>
    `${formatDate(f.date)} ${f.airline} ${f.from} → ${f.to} ${f.sched_dep ?? ""} ${TRAVEL_ICONS[f.travel_type] ?? ""}`;

  const searchText = () =>
    fields.find.value.replace(/[\s-]/g, "").toUpperCase();

  // Flights that can be purchased, or those with a purchase to cancel that
  // match the search.
  function flightOptions() {
    const isBought = (f) => history.get(f.id)?.isBought;
    const [label, statuses, isListed] =
      type === "Purchase"
        ? [
            "Flights without purchase transaction",
            ["booked", "flown"],
            (f) => !isBought(f),
          ]
        : [
            "Flights with purchase transaction",
            ["booked", "flown", "cancelled"],
            (f) =>
              isBought(f) &&
              [history.get(f.id).ticketNumber, f.pnr].some((text) =>
                (text ?? "").toUpperCase().includes(searchText()),
              ),
          ];
    const options = getData()
      .flights.filter((f) => statuses.includes(f.status) && isListed(f))
      .sort(byNewest)
      .map(
        (f) => `<option value="${esc(f.id)}">${esc(flightName(f))}</option>`,
      );
    return (
      `<option value="">Choose…</option>` +
      (options.length
        ? `<optgroup label="${label}">${options.join("")}</optgroup>`
        : "")
    );
  }

  // The credits with money left that hadn't expired when the flight was
  // purchased, soonest to expire first. Those of other airlines come last:
  // some can pay for a partner's flight.
  function openCredits(entry) {
    const date = fields.date.value || today();
    const airline = trip()?.airline;
    const taken = new Set(
      entries.filter((e) => e !== entry).map((e) => e.credit?.id),
    );
    const open = getData()
      .credits.filter(
        (c) =>
          remaining.get(c.id) > 0 &&
          !taken.has(c.id) &&
          (!c.expirationDate || c.expirationDate >= date),
      )
      .sort((a, b) =>
        (a.expirationDate ?? "9").localeCompare(b.expirationDate ?? "9"),
      );
    return {
      own: open.filter((c) => !airline || c.airline === airline),
      other: open.filter((c) => airline && c.airline !== airline),
    };
  }

  // ---- Entries ----

  // Why an entry can't be saved as it is: its credit may have been used since,
  // or the date changed to after it expired.
  function problem(entry) {
    const { credit, amount, issued, keepsRest, stored, isChanged } = entry;
    if (stored && !isChanged && fields.date.value === editing.date) return "";
    const usedSince = used.get(stored?.credit?.id) ?? 0;
    if (
      usedSince > 0 &&
      (issued?.airline !== stored.credit.airline || issued.amount < usedSince)
    )
      return `${money(usedSince)} of its new credit was already used.`;
    if (!credit) return "";
    const available = remaining.get(credit.id) ?? 0;
    const { expirationDate } = credit;
    if (expirationDate && expirationDate < fields.date.value)
      return `This credit expired on ${formatDate(expirationDate)}.`;
    const expected = amount + (issued?.amount ?? 0);
    return available < expected || (!keepsRest && available !== expected)
      ? `This credit has ${money(available)} left.`
      : "";
  }

  function entryRow(entry, i) {
    const { account, to, amount, credit, issued, keepsRest, isLocked } = entry;
    const f = trip();
    const line = (isCreated, ...details) =>
      `<div class="entry-detail${isCreated ? " created" : ""}">${esc(details.filter(Boolean).join(" · "))}</div>`;
    const expires = (date) => date && formatDate(date);
    const left =
      credit && remaining.get(credit.id) - amount - (issued?.amount ?? 0);
    const error = problem(entry);
    const tags = [
      accountTag(account),
      ...(to ? [accountTag(to)] : []),
      ...(f && !to ? [accountTag(`expenses:flight:${f.travel_type}`)] : []),
    ];
    if (isRefundType(type) && !isLocked) tags.reverse();
    return `
      <button class="entry" type="button" data-action="edit" data-index="${i}"${isLocked ? " disabled" : ""}>
        <span class="entry-amount">${money(amount)}</span>
        <span>
          ${tags.join(' <span class="route-arrow" aria-label="to">→</span> ')}
          ${credit ? line(false, formatDate(credit.issuedDate), money(remaining.get(credit.id)), expires(credit.expirationDate)) : ""}
          ${issued ? line(true, money(issued.amount), expires(issued.expirationDate)) : ""}
          ${keepsRest ? line(true, money(left)) : ""}
          ${error ? `<div class="editor-error">${esc(error)}</div>` : ""}
        </span>
        <span class="entry-edit" aria-hidden="true">${isLocked ? "" : "✎"}</span>
      </button>`;
  }

  function drawEntries() {
    const total = entries.reduce((n, e) => n + e.amount, 0);
    $entries.innerHTML =
      entries.map(entryRow).join("") +
      (entries.length
        ? `<p class="entries-total"><span class="entry-amount">${money(total)}</span> <span>Total</span></p>`
        : "");
  }

  function editEntry(entry) {
    const isRefund = isRefundType(type);
    if (isRefund && !editing && !fields.flight.reportValidity()) return;
    const change = (list, focus) => {
      entries = list;
      isDirty = true;
      pending = null;
      showError("");
      drawEntries();
      (focus ?? $('[data-action="add"]')).focus();
    };
    entryForm.open({
      entry,
      isTransfer: type === "Transfer",
      refund: isRefund
        ? {
            flight: trip(),
            // The credit of an exchange has a number of its own.
            ticketNumber:
              type === "Cancel"
                ? fields.ticketNumber.value.replace(/\s/g, "")
                : "",
            // What was paid and isn't refunded by the other entries.
            amount:
              type === "Cancel"
                ? entries.reduce(
                    (n, e) => n - e.amount,
                    history.get(fields.flight.value)?.paid,
                  )
                : NaN,
          }
        : null,
      canBeZero: type === "Exchange",
      credits: openCredits(entry),
      remaining,
      onSave: (saved) =>
        change(
          entry
            ? entries.map((e) =>
                e === entry
                  ? { ...saved, stored: entry.stored, isChanged: true }
                  : e,
              )
            : [...entries, saved],
        ),
      onRemove: () => {
        const usedSince = used.get(entry.stored?.credit?.id);
        if (usedSince > 0)
          showError(
            `This entry can't be removed: ${money(usedSince)} of its new credit was already used.`,
          );
        else change(entries.filter((e) => e !== entry));
      },
    });
  }

  function showError(message) {
    $(".editor-foot .editor-error").textContent = message;
    $(".editor-foot .editor-error").hidden = !message;
  }

  // ---- Opening and closing ----

  function show() {
    if (!oneColumn.matches) $dialog.show();
    else $dialog.showModal();
  }

  function confirmDiscard(ask) {
    part("confirm").hidden = !ask;
    part("actions").hidden = ask;
    if (ask) $('[data-action="keep"]').focus();
  }

  function loadBalances() {
    const { credits, transactions } = getData();
    if (editing) {
      ({ remaining, used } = editBalances(editing, getData()));
      history = flightHistory(
        transactions.filter((t) => byOldest(t, editing) < 0),
      );
      return;
    }
    const createdBy = Map.groupBy(credits, (c) => c.createdFrom);
    ({ remaining } = creditBalances(credits, transactions, createdBy));
    used = new Map();
    history = flightHistory(transactions);
  }

  // Open it for a new transaction, or to edit a stored one.
  function open($opener, transaction = null) {
    if (isOpen) {
      if (isDirty || $all.disabled) {
        leave();
        return;
      }
      close();
    }
    opener = $opener;
    editing = transaction;
    pending = null;
    isDirty = false;
    loadBalances();
    $form.reset();
    $body.disabled = false;
    entries = [];
    drafts = {};
    refundOf = "";
    fields.flight.innerHTML = "";
    if (editing) {
      ({ type } = editing);
      showFields();
      fillStored();
      onToggle(editing.id);
    } else {
      type = "Purchase";
      setType(type);
      drafts = {};
    }
    showError("");
    confirmDiscard(false);
    isOpen = true;
    show();
    $dialog.scrollTop = 0;
    (editing ? fields.date : fields.flight).focus();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    entryForm.close();
    if ($dialog.open) $dialog.close();
    if (editing) onToggle(null);
    opener?.focus();
  }

  function leave() {
    if ($all.disabled) return;
    if (isDirty) confirmDiscard(true);
    else close();
  }

  oneColumn.addEventListener("change", () => {
    if (!isOpen) return;
    entryForm.close();
    $dialog.close();
    show();
  });
  // The browser can close a full-screen dialog by itself (Escape twice).
  $dialog.addEventListener("close", () => {
    if (!$dialog.open) close();
  });
  $dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    leave();
  });
  $dialog.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || oneColumn.matches) return;
    e.preventDefault();
    leave();
  });

  // ---- Saving ----

  // Add an item. If its id is taken, it may be this same item, from a request
  // whose answer was lost. Otherwise the list changed since the page loaded.
  async function add(create, getAll, item) {
    try {
      await create(await getToken(), item);
    } catch (e) {
      if (e.status !== 409) throw e;
      const all = await getAll(await getToken());
      if (
        !isSaved(
          item,
          all.find((i) => i.id === item.id),
        )
      ) {
        e.isStale = true;
        throw e;
      }
    }
  }

  // The page's data is out of date: load it again and draw the form with it.
  async function reload() {
    const token = await getToken();
    const [transactions, credits] = await Promise.all([
      getTransactions(token),
      getCredits(token),
    ]);
    onChange({ transactions, credits });
    loadBalances();
  }

  // What to store for an edit, or null if it can't be. The lists are loaded
  // again first, since an edit replaces what is there.
  async function prepareEdit() {
    const before = editing;
    const createdBefore = createdCredits(before, getData().credits);
    await reload();
    const { transactions, credits } = getData();
    const latest = transactions.find((t) => t.id === before.id);
    if (!latest) {
      showError("This transaction is no longer in the list.");
      return null;
    }
    const byId = (list) =>
      canonical([...list].sort((a, b) => a.id.localeCompare(b.id)));
    if (
      canonical(latest) !== canonical(before) ||
      byId(createdCredits(latest, credits)) !== byId(createdBefore)
    ) {
      editing = latest;
      loadBalances();
      fillStored();
      showError(
        "This transaction was changed since you opened this page. The form now has the latest version, so make your changes again.",
      );
      return null;
    }
    drawEntries();
    if (!checkEntries()) return null;
    return buildEdit(before, readForm(), getData());
  }

  function checkEntries() {
    if (!entries.length) showError("Add an entry.");
    else if (entries.some(problem))
      showError("Fix or remove the entries that can't be used.");
    else return true;
    return false;
  }

  const readForm = () => ({
    date: fields.date.value,
    ticketNumber: fields.ticketNumber.value.replace(/\s/g, ""),
    points: parseWhole(fields.points.value),
    notes: fields.notes.value.trim(),
    entries,
  });

  async function save() {
    if (!pending && !checkEntries()) return;
    if (!pending && !editing) {
      pending = buildTransaction(
        { type, flight: flight(), ...readForm() },
        getData(),
      );
      // One that was flown was booked again since, so it stays.
      if (type === "Cancel" && flight().status === "booked")
        pending.flightChanges = cancellation(flight());
      // The points of an exchange are the flight's new total.
      const { points } = pending.transaction;
      if (type === "Exchange" && points && points !== flight().points)
        pending.flightChanges = { points };
    }
    $all.disabled = true;
    showError("");
    try {
      pending ??= await prepareEdit();
      if (!pending) return;
      // The transaction goes first. A new credit refers to its entry, so
      // without it the credit would come from nowhere.
      if (!pending.isTransactionSaved) {
        const { transaction, changes } = pending;
        const { transactions } = getData();
        if (!editing)
          await add(createTransaction, getTransactions, transaction);
        else if (Object.keys(changes).length)
          await updateTransaction(await getToken(), transaction.id, changes);
        pending.isTransactionSaved = true;
        $body.disabled = true;
        onChange({
          transactions: editing
            ? transactions.map((t) =>
                t.id === transaction.id ? transaction : t,
              )
            : [...transactions, transaction],
        });
      }
      while (pending.updates?.length) {
        const [[id, changes], ...rest] = pending.updates;
        await updateCredit(await getToken(), id, changes);
        pending.updates = rest;
        onChange({
          credits: getData().credits.map((c) =>
            c.id === id ? { ...c, ...changes } : c,
          ),
        });
      }
      while (pending.credits.length) {
        const [credit, ...rest] = pending.credits;
        await add(createCredit, getCredits, credit);
        pending.credits = rest;
        onChange({ credits: [...getData().credits, credit] });
      }
      while (pending.removed?.length) {
        const [id, ...rest] = pending.removed;
        try {
          await deleteCredit(await getToken(), id);
        } catch (e) {
          // It is gone already, from a request whose answer was lost.
          if (e.status !== 404) throw e;
        }
        pending.removed = rest;
        onChange({ credits: getData().credits.filter((c) => c.id !== id) });
      }
      if (pending.flightChanges) {
        const { flightChanges: changes, transaction } = pending;
        const [id] = transaction.flightRefs;
        await updateFlight(await getToken(), id, changes);
        onChange({
          flights: getData().flights.map((f) =>
            f.id === id ? { ...f, ...changes } : f,
          ),
        });
      }
    } catch (e) {
      console.error("Couldn't save the transaction", e);
      await explain(e);
      return;
    } finally {
      $all.disabled = false;
      part("save").focus();
    }
    const saved = pending.transaction;
    close();
    onChange({ saved });
  }

  async function explain(e) {
    const isPartial = pending?.isTransactionSaved;
    if (e.isStale) {
      try {
        await reload();
        if (isPartial) {
          // Only the ids of the new credits were taken.
          let number = nextId("cr-", getData().credits);
          for (const credit of pending.credits)
            credit.id = credit.creditId = `cr-${number++}`;
        } else {
          pending = null;
          drawEntries();
          showError(
            "Something else was recorded since you opened this page. Check the entries, then save again.",
          );
          return;
        }
      } catch (error) {
        console.error("Couldn't load the lists again", error);
        if (!isPartial) pending = null;
      }
    }
    if (isPartial)
      showError(
        editing
          ? "The transaction was saved, but not all changes to its credits. Save again to finish."
          : pending.credits.length
            ? "The transaction was saved, but not its new credit. Save again to add it."
            : `The transaction was saved, but the flight wasn't ${type === "Cancel" ? "cancelled" : "changed"}. Save again to finish.`,
      );
    else showError(`Couldn't save: ${e.message || e}`);
  }

  // ---- Events ----

  $form.addEventListener("submit", (e) => {
    e.preventDefault();
    save();
  });
  // Enter would save the form.
  fields.find.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
  });
  $form.addEventListener("input", (e) => {
    if (e.target === fields.find) findFlight();
    const points = parseWhole(fields.points.value);
    fields.points.setCustomValidity(
      points === null || points >= 0 ? "" : "Enter a whole number.",
    );
    isDirty = true;
    if (!pending?.isTransactionSaved) pending = null;
  });
  $form.addEventListener("change", (e) => {
    if (e.target.name === "type") setType(e.target.value);
    else if (e.target.name === "flight") onFlight();
    // Not for the others: drawing the entries again when one loses the focus
    // would lose the press on an entry that caused it.
    else if (e.target === fields.date) drawEntries();
  });
  $dialog.addEventListener("click", (e) => {
    const $button = e.target.closest("[data-action]");
    const action = $button?.dataset.action;
    if (action === "close") leave();
    else if (action === "discard") close();
    else if (action === "keep") {
      confirmDiscard(false);
      part("save").focus();
    } else if (action === "add") editEntry(null);
    else if (action === "edit") editEntry(entries[$button.dataset.index]);
  });

  return { open };
}
