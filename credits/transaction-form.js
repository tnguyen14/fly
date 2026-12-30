import { esc } from "../lib/common.js";
import { dollars, formatDate, travelLabel, usd } from "../lib/cells.js";
import {
  createCredit,
  createTransaction,
  creditBalances,
  getCredits,
  getTransactions,
} from "../lib/credits.js";
import {
  PANEL_QUERY,
  formatCents,
  formatWhole,
  input,
  parseCents,
  parseWhole,
  today,
} from "../lib/editor.js";
import { TRAVEL_ICONS, byNewest } from "../lib/flights.js";

// The form to record a transaction. Only a Purchase for now, of a flight that is already in the list (see
// docs/flight-credit-proposal.md). Each payment method becomes an entry. It
// opens in the same panel as the flight form, and doesn't change the flight.

const CARD = "liabilities:card:delta-amex";
const ACCOUNTS = [CARD, "assets:cash"];

// Each type, and whether the form can record it yet.
const TYPES = {
  Purchase: true,
  Cancel: false,
  Exchange: false,
  Transfer: false,
};

// Airlines that keep the rest of a used credit under its number. The others
// issue a new credit for it.
const KEEPS_NUMBER = new Set(["UA"]);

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
          ${input("Total price", "total", 'inputmode="decimal" placeholder="0.00" required')}
          ${input("Points", "points", 'inputmode="numeric" placeholder="0"')}
        </div>
        <p class="editor-note" data-part="differs" role="status" hidden></p>
        <div class="field-set" role="group" aria-labelledby="payLabel">
          <span class="field-label" id="payLabel">Payment methods</span>
          <div class="payments"></div>
          <button class="btn" type="button" data-action="add">+ Add payment method</button>
          <p class="payment-sum" role="status"></p>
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

const PAYMENT = `
  <div class="payment">
    <div class="payment-row">
      <select data-field="method" aria-label="Payment method" required></select>
      <label class="field"><input data-field="amount" aria-label="Amount" inputmode="decimal" autocomplete="off" placeholder="0.00" required /></label>
      <button class="payment-remove" type="button" data-action="remove" aria-label="Remove payment method">✕</button>
    </div>
    <div class="payment-left" hidden>
      <label class="field"><span class="field-label"></span><select data-field="left"><option value="new">Moves to a new credit</option><option value="same">Stays on this credit</option></select></label>
      <div class="pair-row">
        <label class="field"><span class="field-label">New credit number</span><input data-field="number" inputmode="numeric" autocomplete="off" spellcheck="false" /></label>
        <label class="field"><span class="field-label">Expires</span><input data-field="expires" type="date" /></label>
      </div>
    </div>
  </div>`;

/**
 * Fill in the amounts that weren't typed: credits pay first, as much as they
 * have, and the card or cash pays the rest. Each payment is
 * `{ available, typed }`, where `available` is what is left of a credit.
 */
export function allocate(total, payments) {
  let rest = total - payments.reduce((n, p) => n + (p.typed ?? 0), 0);
  const amounts = payments.map((p) => p.typed);
  for (const isCredit of [true, false])
    payments.forEach((p, i) => {
      if (p.typed != null || (p.available != null) !== isCredit) return;
      amounts[i] = Math.max(0, isCredit ? Math.min(p.available, rest) : rest);
      rest -= amounts[i];
    });
  return amounts;
}

const nextId = (prefix, items) =>
  Math.max(0, ...items.map((i) => Number(i.id.slice(prefix.length)) || 0)) + 1;

/**
 * The transaction for a purchase, and the credits issued for what is left of
 * those it used. Each payment is `{ account, amount }`, and for a credit also
 * `credit` and, if the rest moves to a new one, `issued`.
 */
export function buildPurchase(purchase, { transactions, credits }) {
  const { flight, date, ticketNumber, points, notes, payments } = purchase;
  const id = `tr-${nextId("tr-", transactions)}`;
  const purpose = flight.travel_type;
  // Points go with what was paid along with them, usually fees on a card.
  const withPoints = Math.max(
    0,
    payments.findIndex((p) => !p.credit),
  );
  const entries = payments.map(({ account, credit, amount }, i) => ({
    entryId: i + 1,
    credit: account,
    debit: `expenses:flight:${purpose}`,
    amount,
    ...(points && i === withPoints && { points }),
    ...(credit && { usedCreditId: credit.id }),
  }));
  let number = nextId("cr-", credits);
  const issued = payments.flatMap(({ credit, issued }, i) => {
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
 * - accountName(account): what an account shows as
 */
export function createTransactionForm($dialog, options) {
  const { getToken, getData, onChange, accountName } = options;
  $dialog.innerHTML = FORM;
  const $ = (selector) => $dialog.querySelector(selector);
  const part = (name) => $(`[data-part="${name}"]`);
  const $form = $("form");
  const $all = $(".editor-all");
  const $body = part("body");
  const $payments = $(".payments");
  const fields = $form.elements;
  const panel = matchMedia(PANEL_QUERY);

  let isOpen = false;
  let opener = null;
  let isDirty = false;
  let remaining = new Map(); // What is left of each credit, by id.
  let pending = null; // A purchase whose transaction was sent, to finish.

  const flight = () =>
    getData().flights.find((f) => f.id === fields.flight.value);
  const creditOf = (method) => getData().credits.find((c) => c.id === method);
  const rows = () =>
    [...$payments.children].map(($row) => ({
      $row,
      field: (name) => $row.querySelector(`[data-field="${name}"]`),
    }));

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
  function openCredits() {
    const date = fields.date.value || today();
    const airline = flight()?.airline;
    const open = getData()
      .credits.filter(
        (c) =>
          remaining.get(c.id) > 0 &&
          (!c.expirationDate || c.expirationDate >= date),
      )
      .sort((a, b) =>
        (a.expirationDate ?? "9").localeCompare(b.expirationDate ?? "9"),
      );
    return {
      own: open.filter((c) => c.airline === airline),
      other: open.filter((c) => c.airline !== airline),
    };
  }

  const creditLabel = (c) =>
    [
      `🎫 ${c.airline} ${travelLabel(c.purpose)} ${TRAVEL_ICONS[c.purpose] ?? ""}`,
      money(remaining.get(c.id)),
      c.expirationDate && formatDate(c.expirationDate),
    ]
      .filter(Boolean)
      .join(" · ");

  // Draw the choices of every payment method again, keeping what is picked.
  // One that was picked already can't be picked twice.
  function drawMethods() {
    const { own, other } = openCredits();
    const all = rows();
    const picked = new Set(all.map(({ field }) => field("method").value));
    const group = (label, options) =>
      options.length
        ? `<optgroup label="${label}">${options
            .map(
              ([value, text]) =>
                `<option value="${esc(value)}">${esc(text)}</option>`,
            )
            .join("")}</optgroup>`
        : "";
    const credits = (list) => list.map((c) => [c.id, creditLabel(c)]);
    const html =
      `<option value="">Choose…</option>` +
      group("Credits", credits(own)) +
      group(
        "Card or cash",
        ACCOUNTS.map((a) => [a, accountName(a)]),
      ) +
      group("Credits of other airlines", credits(other));
    for (const { field } of all) {
      const $method = field("method");
      const { value } = $method;
      $method.innerHTML = html;
      $method.value = value;
      // It may be gone, when the date changed to after it expired.
      if ($method.selectedIndex < 0) $method.value = "";
      for (const option of $method.options)
        option.disabled =
          option.value !== "" &&
          option.value !== value &&
          picked.has(option.value);
    }
  }

  function addPayment(method = "") {
    $payments.insertAdjacentHTML("beforeend", PAYMENT);
    const $method = $payments.lastElementChild.querySelector(
      '[data-field="method"]',
    );
    // Its real choices are drawn next.
    $method.innerHTML = `<option value="${esc(method)}"></option>`;
    drawMethods();
    return $method;
  }

  // ---- Values ----

  // What each row pays, with the amounts that weren't typed filled in.
  function readPayments() {
    const all = rows().map((row) => {
      const method = row.field("method").value;
      const credit = creditOf(method);
      const $amount = row.field("amount");
      return {
        ...row,
        method,
        credit,
        account: credit
          ? `assets:credit:${credit.airline}:${credit.purpose}`
          : method,
        available: credit ? remaining.get(credit.id) : null,
        typed:
          "typed" in $amount.dataset
            ? parseCents($amount.value)
            : method
              ? null
              : 0,
      };
    });
    const total = parseCents(fields.total.value) || 0;
    const amounts = allocate(
      total,
      all.map(({ available, typed }) => ({
        available,
        typed: Number.isNaN(typed) ? 0 : typed,
      })),
    );
    return all.map((p, i) => ({
      ...p,
      amount: Number.isNaN(p.typed) ? NaN : amounts[i],
    }));
  }

  function refresh() {
    const total = parseCents(fields.total.value);
    fields.total.setCustomValidity(
      total > 0 || !fields.total.value ? "" : "Enter an amount above zero.",
    );
    const points = parseWhole(fields.points.value);
    fields.points.setCustomValidity(
      points === null || points >= 0 ? "" : "Enter a whole number.",
    );
    const payments = readPayments();
    let sum = 0;
    for (const { $row, field, method, credit, available, amount } of payments) {
      const $amount = field("amount");
      if (!("typed" in $amount.dataset))
        $amount.value = method && amount ? formatCents(amount) : "";
      sum += amount || 0;
      const left = credit ? available - amount : 0;
      $amount.setCustomValidity(
        !method
          ? ""
          : left < 0
            ? `This credit has ${money(available)} left.`
            : amount > 0
              ? ""
              : "Enter an amount above zero, or remove this payment method.",
      );
      const $left = $row.querySelector(".payment-left");
      const hasLeft = left > 0 && amount > 0;
      $left.hidden = !hasLeft;
      if (hasLeft)
        $left.querySelector(".field-label").textContent =
          `${money(left)} is left on this credit`;
      $left.querySelector(".pair-row").hidden = field("left").value !== "new";
    }
    const difference = (total || 0) - sum;
    const $sum = $(".payment-sum");
    $sum.hidden = !total;
    $sum.classList.toggle("off", difference !== 0);
    $sum.textContent = !difference
      ? `Adds up to ${money(sum)}`
      : difference > 0
        ? `${money(difference)} left to pay`
        : `${money(-difference)} more than the total`;
    // The flight has its own price, which this form doesn't change.
    const price = flight()?.usd_cents;
    const differs = price != null && total > 0 && total !== price;
    part("differs").hidden = !differs;
    if (differs)
      part("differs").textContent =
        `The flight's price is ${money(price)}. Saving this doesn't change it.`;
    return { total, points, payments, difference };
  }

  function showError(message) {
    $(".editor-error").textContent = message;
    $(".editor-error").hidden = !message;
  }

  // ---- Opening and closing ----

  function show() {
    if (panel.matches) $dialog.show();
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
    $payments.innerHTML = "";
    addPayment(CARD);
    refresh();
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
    if ($dialog.open) $dialog.close();
    opener?.focus();
  }

  function leave() {
    if ($all.disabled) return;
    if (isDirty) confirmDiscard(true);
    else close();
  }

  panel.addEventListener("change", () => {
    if (!isOpen) return;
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
    if (e.key !== "Escape" || !panel.matches) return;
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
    const { points, payments, difference } = refresh();
    if (!pending) {
      if (difference) {
        showError("The payment methods don't add up to the total price.");
        return;
      }
      pending = buildPurchase(
        {
          flight: flight(),
          date: fields.date.value,
          ticketNumber: fields.ticketNumber.value.replace(/\s/g, ""),
          points,
          notes: fields.notes.value.trim(),
          payments: payments.map(
            ({ account, credit, available, amount, field }) => ({
              account,
              credit,
              amount,
              issued: credit &&
                amount < available &&
                field("left").value === "new" && {
                  amount: available - amount,
                  creditNumber: field("number").value.replace(/\s/g, ""),
                  expirationDate: field("expires").value,
                },
            }),
          ),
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
          drawMethods();
          refresh();
          showError(
            "Something else was recorded since you opened this page. Check the payment methods, then save again.",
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
  $form.addEventListener("input", (e) => {
    isDirty = true;
    if (!pending?.isTransactionSaved) pending = null;
    if (e.target.dataset.field === "amount") {
      if (e.target.value.trim()) e.target.dataset.typed = "";
      else delete e.target.dataset.typed;
    }
    refresh();
  });
  $form.addEventListener("change", (e) => {
    const { name, dataset, value } = e.target;
    if (name === "flight") {
      const f = flight();
      fields.date.value = f?.purchased_on ?? today();
      fields.total.value = formatCents(f?.usd_cents);
      fields.points.value = formatWhole(f?.points);
    }
    if (dataset.field === "method") {
      const $row = e.target.closest(".payment");
      const get = (field) => $row.querySelector(`[data-field="${field}"]`);
      const credit = creditOf(value);
      get("amount").value = "";
      delete get("amount").dataset.typed;
      get("left").value = KEEPS_NUMBER.has(credit?.airline) ? "same" : "new";
      get("number").value = "";
      get("expires").value = credit?.expirationDate ?? "";
    }
    if (["flight", "date"].includes(name) || dataset.field === "method")
      drawMethods();
    refresh();
  });
  $dialog.addEventListener("click", (e) => {
    const $button = e.target.closest("[data-action]");
    const action = $button?.dataset.action;
    if (action === "close") leave();
    else if (action === "discard") close();
    else if (action === "keep") {
      confirmDiscard(false);
      part("save").focus();
    } else if (action === "add" || action === "remove") {
      isDirty = true;
      pending = null;
      if (action === "add") addPayment().focus();
      else {
        $button.closest(".payment").remove();
        drawMethods();
        $('[data-action="add"]').focus();
      }
      refresh();
    }
  });

  return { open };
}
