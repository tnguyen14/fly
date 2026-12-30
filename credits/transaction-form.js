import { esc } from "../lib/common.js";
import { dollars, formatDate, usd } from "../lib/cells.js";
import {
  createCredit,
  createTransaction,
  creditBalances,
  getCredits,
  getTransactions,
} from "../lib/credits.js";
import { formatWhole, input, parseWhole, today } from "../lib/editor.js";
import { TRAVEL_ICONS, byNewest } from "../lib/flights.js";
import { ONE_COLUMN } from "../lib/layouts.js";
import { createEntryForm } from "./entry-form.js";

// The form to record a transaction (see docs/flight-credit-proposal.md). Only a
// Purchase for now, of a flight that is already in the list. Its entries are
// added in a form of their own (entry-form.js). It opens in the same panel as
// the flight form, and doesn't change the flight.

// Each type, and whether the form can record it yet.
const TYPES = {
  Purchase: true,
  Cancel: false,
  Exchange: false,
  Transfer: false,
};

const money = (cents) => usd.format(dollars(cents));

const FORM = `
  <form>
    <fieldset class="editor-all">
      <header class="editor-head">
        <button class="editor-close" type="button" data-action="close" aria-label="Close"><span class="wide-only" aria-hidden="true">✕</span><span class="narrow-only">Close</span></button>
        <h2 id="transactionTitle">Add transaction</h2>
        <button class="btn primary narrow-only" type="submit">Save</button>
      </header>
      <fieldset data-part="body"><div class="editor-body">
        <div class="segments" role="radiogroup" aria-label="Type">${Object.entries(
          TYPES,
        )
          .map(
            ([type, isReady]) =>
              `<label${isReady ? "" : ' title="Not available yet"'}><input type="radio" name="type" value="${type}" ${isReady ? "checked" : "disabled"} /><span>${type}</span></label>`,
          )
          .join("")}</div>
        <label class="field"><span class="field-label">Flight</span><select name="flight" required></select></label>
        <div class="pair-row">
          ${input("Purchased on", "date", 'type="date" required')}
          ${input("Ticket number", "ticketNumber", 'inputmode="numeric" spellcheck="false"')}
        </div>
        <div class="pair-row">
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
        <div class="editor-confirm" data-part="confirm" role="group" aria-labelledby="purchaseConfirm" hidden>
          <p id="purchaseConfirm">Discard this purchase?</p>
          <div class="editor-actions">
            <button class="btn" type="button" data-action="keep">Go back</button>
            <button class="btn danger" type="button" data-action="discard">Discard</button>
          </div>
        </div>
      </footer>
    </fieldset>
  </form>`;

const nextId = (prefix, items) =>
  Math.max(0, ...items.map((i) => Number(i.id.slice(prefix.length)) || 0)) + 1;

/**
 * The transaction for a purchase, and the credits issued for what is left of
 * those it used. `entries` are as entry-form.js gives them.
 */
export function buildPurchase(purchase, { transactions, credits }) {
  const { flight, date, ticketNumber, points, notes } = purchase;
  const id = `tr-${nextId("tr-", transactions)}`;
  const purpose = flight.travel_type;
  // Points go with what was paid along with them, usually fees on a card.
  const withPoints = Math.max(
    0,
    purchase.entries.findIndex((e) => !e.credit),
  );
  const entries = purchase.entries.map(({ account, credit, amount }, i) => ({
    entryId: i + 1,
    credit: account,
    debit: `expenses:flight:${purpose}`,
    amount,
    ...(points && i === withPoints && { points }),
    ...(credit && { usedCreditId: credit.id }),
  }));
  let number = nextId("cr-", credits);
  const issued = purchase.entries.flatMap(({ credit, issued }, i) => {
    if (!issued) return [];
    const creditId = `cr-${number++}`;
    return {
      id: creditId,
      creditId,
      airline: credit.airline,
      purpose: credit.purpose,
      ...(issued.creditNumber && { creditNumber: issued.creditNumber }),
      issuedDate: date,
      ...(issued.expirationDate && { expirationDate: issued.expirationDate }),
      originalAmount: issued.amount,
      createdFrom: `${id}:${i + 1}`,
    };
  });
  const transaction = {
    id,
    transactionId: id,
    date,
    type: "Purchase",
    entries,
    purpose,
    flightRefs: [flight.id],
    ...(ticketNumber && { ticketNumber }),
    ...(notes && { notes }),
  };
  return { transaction, credits: issued };
}

// Text that is the same for the same content, whatever order its keys are in.
const canonical = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );

// Whether a stored item has everything in `item`: it was saved before, by a
// request whose answer was lost.
const isSaved = (item, stored) =>
  Boolean(stored) &&
  Object.entries(item).every(([k, v]) => canonical(v) === canonical(stored[k]));

/**
 * The form, in the page's <dialog>.
 * - getToken(): an access token for the lists API
 * - getData(): the `{ transactions, credits, flights }` on the page
 * - onChange(changes): called with the new `transactions` and `credits`, and
 *   the `saved` transaction once all of the purchase is stored
 * - accountName(account): what an account shows as in text
 * - accountTag(account): what it shows as in HTML
 */
export function createTransactionForm($dialog, options) {
  const { getToken, getData, onChange, accountName, accountTag } = options;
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
  let entries = []; // As entry-form.js gives them.
  let remaining = new Map(); // What is left of each credit, by id.
  let pending = null; // A purchase whose transaction was sent, to finish.

  const flight = () =>
    getData().flights.find((f) => f.id === fields.flight.value);

  // ---- Choices ----

  function flightOptions() {
    const { flights, transactions } = getData();
    const purchased = new Set(
      transactions
        .filter((t) => t.type === "Purchase")
        .flatMap((t) => t.flightRefs ?? []),
    );
    const groups = Map.groupBy(
      flights
        .filter((f) => ["booked", "flown"].includes(f.status))
        .sort(byNewest),
      (f) => (purchased.has(f.id) ? "Purchase recorded" : "No purchase yet"),
    );
    const option = (f) =>
      `<option value="${esc(f.id)}">${esc(
        `${formatDate(f.date)} ${f.airline} ${f.from} → ${f.to} ${f.sched_dep ?? ""} ${TRAVEL_ICONS[f.travel_type] ?? ""}`,
      )}</option>`;
    return (
      `<option value="">Choose…</option>` +
      ["No purchase yet", "Purchase recorded"]
        .filter((label) => groups.has(label))
        .map(
          (label) =>
            `<optgroup label="${label}">${groups.get(label).map(option).join("")}</optgroup>`,
        )
        .join("")
    );
  }

  // The credits with money left that hadn't expired when the flight was
  // purchased, soonest to expire first. Those of other airlines come last:
  // some can pay for a partner's flight.
  function openCredits(entry) {
    const date = fields.date.value || today();
    const airline = flight()?.airline;
    const used = new Set(
      entries.filter((e) => e !== entry).map((e) => e.credit?.id),
    );
    const open = getData()
      .credits.filter(
        (c) =>
          remaining.get(c.id) > 0 &&
          !used.has(c.id) &&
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
  function problem({ credit, amount, issued, keepsRest }) {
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
    const { account, amount, credit, issued, keepsRest } = entry;
    const f = flight();
    const line = (label, ...details) =>
      `<div class="entry-detail">${esc([label, details.filter(Boolean).join(" · ")].join(" "))}</div>`;
    const expires = (date) => date && formatDate(date);
    const left = credit && remaining.get(credit.id) - amount;
    const error = problem(entry);
    return `
      <button class="entry" type="button" data-action="edit" data-index="${i}">
        <span class="entry-amount">${money(amount)}</span>
        <span>
          ${accountTag(account)}${f ? ` <span class="route-arrow" aria-label="to">→</span> ${accountTag(`expenses:flight:${f.travel_type}`)}` : ""}
          ${credit ? line("Used", formatDate(credit.issuedDate), money(remaining.get(credit.id)), expires(credit.expirationDate)) : ""}
          ${issued ? line("New", money(issued.amount), expires(issued.expirationDate)) : ""}
          ${keepsRest ? line("Left", money(left)) : ""}
          ${error ? `<div class="editor-error">${esc(error)}</div>` : ""}
        </span>
        <span class="entry-edit" aria-hidden="true">✎</span>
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
      credits: openCredits(entry),
      remaining,
      onSave: (saved) =>
        change(
          entry
            ? entries.map((e) => (e === entry ? saved : e))
            : [...entries, saved],
        ),
      onRemove: () => change(entries.filter((e) => e !== entry)),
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
    const createdBy = Map.groupBy(credits, (c) => c.createdFrom);
    ({ remaining } = creditBalances(credits, transactions, createdBy));
  }

  function open($opener) {
    if (isOpen) return;
    opener = $opener;
    pending = null;
    isDirty = false;
    loadBalances();
    $form.reset();
    $body.disabled = false;
    fields.flight.innerHTML = flightOptions();
    fields.date.value = today();
    entries = [];
    drawEntries();
    showError("");
    confirmDiscard(false);
    isOpen = true;
    show();
    $dialog.scrollTop = 0;
    fields.flight.focus();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    entryForm.close();
    if ($dialog.open) $dialog.close();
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

  async function save() {
    if (!pending) {
      if (!entries.length) {
        showError("Add an entry.");
        return;
      }
      if (entries.some(problem)) {
        showError("Fix or remove the entries that can't be used.");
        return;
      }
      pending = buildPurchase(
        {
          flight: flight(),
          date: fields.date.value,
          ticketNumber: fields.ticketNumber.value.replace(/\s/g, ""),
          points: parseWhole(fields.points.value),
          notes: fields.notes.value.trim(),
          entries,
        },
        getData(),
      );
    }
    $all.disabled = true;
    showError("");
    try {
      // The transaction goes first. A new credit refers to its entry, so
      // without it the credit would come from nowhere.
      if (!pending.isTransactionSaved) {
        await add(createTransaction, getTransactions, pending.transaction);
        pending.isTransactionSaved = true;
        $body.disabled = true;
        onChange({
          transactions: [...getData().transactions, pending.transaction],
        });
      }
      while (pending.credits.length) {
        const [credit, ...rest] = pending.credits;
        await add(createCredit, getCredits, credit);
        pending.credits = rest;
        onChange({ credits: [...getData().credits, credit] });
      }
    } catch (e) {
      console.error("Couldn't save the purchase", e);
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
    const isPartial = pending.isTransactionSaved;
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
        "The purchase was saved, but not the new credit for what is left. Save again to add it.",
      );
    else showError(`Couldn't save: ${e.message || e}`);
  }

  // ---- Events ----

  $form.addEventListener("submit", (e) => {
    e.preventDefault();
    save();
  });
  $form.addEventListener("input", () => {
    const points = parseWhole(fields.points.value);
    fields.points.setCustomValidity(
      points === null || points >= 0 ? "" : "Enter a whole number.",
    );
    isDirty = true;
    if (!pending?.isTransactionSaved) pending = null;
  });
  $form.addEventListener("change", (e) => {
    if (e.target.name === "flight") {
      fields.date.value = flight()?.purchased_on ?? today();
      fields.points.value = formatWhole(flight()?.points);
    }
    drawEntries();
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
