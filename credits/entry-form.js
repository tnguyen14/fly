import { esc } from "../lib/common.js";
import { dollars, formatDate, travelLabel, usd } from "../lib/cells.js";
import { CARD, CASH, FUNDING } from "../lib/credits.js";
import { formatCents, input, parseCents } from "../lib/editor.js";
import { TRAVEL_ICONS } from "../lib/flights.js";

// The form to add or edit one entry of a transaction, a layer over the lower
// half of the transaction form. An entry of a Purchase says what paid for it,
// and what happens to money left on a credit that is used. An entry of a Cancel
// says where the refund goes. An entry of a Transfer moves money between two
// accounts.

// The choice of a refund that becomes a new credit, followed by its airline.
const NEW_CREDIT = "new:";

// Airlines that keep the rest of a used credit under its number. The others
// issue a new credit for it.
const KEEPS_NUMBER = new Set(["UA"]);

const money = (cents) => usd.format(dollars(cents));

const FORM = `
  <form>
    <h2 id="entryTitle"></h2>
    <label class="field"><span class="field-label" id="entryMethod"></span><select name="method" required></select></label>
    <label class="field"><span class="field-label">To</span><select name="to" required></select></label>
    ${input("Amount", "amount", 'inputmode="decimal" placeholder="0.00" required')}
    <div class="entry-left" hidden>
      <label class="field" data-part="left"><span class="field-label" id="entryLeft"></span><select name="left"><option value="new">Moves to a new credit</option><option value="same">Stays on this credit</option></select></label>
      <div class="pair-row">
        ${input("New credit number", "creditNumber", 'inputmode="numeric" spellcheck="false"')}
        ${input("Expires", "expirationDate", 'type="date"')}
      </div>
    </div>
    <div class="entry-actions">
      <button class="btn danger" type="button" data-action="remove">Remove</button>
      <button class="btn" type="button" data-action="close">Cancel</button>
      <button class="btn primary" type="submit"></button>
    </div>
  </form>`;

const options = (list) =>
  list
    .map(
      ([value, text]) => `<option value="${esc(value)}">${esc(text)}</option>`,
    )
    .join("");
const group = (label, list) =>
  list.length ? `<optgroup label="${label}">${options(list)}</optgroup>` : "";

/**
 * The form, in a <dialog>. `open` takes
 * - entry: the entry to edit, or null for a new one
 * - isTransfer: whether it is of a Transfer
 * - refund: null unless it is of a Cancel or an Exchange. Then, what is refunded:
 *   `{ flight, ticketNumber, amount }`, with the cents to start a new entry
 *   with, if that is above zero
 * - credits: those that can be used, as `{ own, other }`: of the flight's
 *   airline, and of others
 * - remaining: what is left of each credit, by id
 * - canBeZero: whether the amount of a refund to the card can be 0
 * - onSave(entry), onRemove()
 *
 * An entry is `{ account, amount }`, and if it uses a credit also
 * `credit`, and `issued` if the rest of it moves to a new one:
 * `{ airline, purpose, amount, creditNumber, expirationDate }`. A refund to a
 * new credit has `issued` for all of its amount, and no `credit`. That of a
 * Transfer is `{ account, to, amount }`.
 */
export function createEntryForm($dialog, { accountName }) {
  $dialog.innerHTML = FORM;
  const $ = (selector) => $dialog.querySelector(selector);
  const $form = $("form");
  const fields = $form.elements;
  let current;

  const credit = () => {
    if (current.refund || current.isTransfer) return undefined;
    const { own, other } = current.credits;
    return [...own, ...other].find((c) => c.id === fields.method.value);
  };

  // The airline of the new credit, if the entry is a refund to one.
  const refundAirline = () =>
    current.refund && fields.method.value.startsWith(NEW_CREDIT)
      ? fields.method.value.slice(NEW_CREDIT.length)
      : null;

  const poolLabel = (airline, purpose) =>
    `🎫 ${airline} ${travelLabel(purpose)} ${TRAVEL_ICONS[purpose] ?? ""}`;
  const creditLabel = (c) =>
    [
      poolLabel(c.airline, c.purpose),
      money(current.remaining.get(c.id)),
      c.expirationDate && formatDate(c.expirationDate),
    ]
      .filter(Boolean)
      .join(" · ");

  function refresh() {
    const amount = parseCents(fields.amount.value);
    const c = credit();
    const available = c && current.remaining.get(c.id);
    const left = c ? available - amount : 0;
    fields.amount.setCustomValidity(
      left < 0
        ? `This credit has ${money(available)} left.`
        : amount === null ||
            amount > 0 ||
            (amount === 0 && current.canBeZero && !refundAirline())
          ? ""
          : "Enter an amount above zero.",
    );
    fields.to.setCustomValidity(
      current.isTransfer && fields.to.value === fields.method.value
        ? "Choose another account."
        : "",
    );
    const hasLeft = amount > 0 && left > 0;
    const movesRest = hasLeft && fields.left.value === "new";
    const isNewCredit = Boolean(refundAirline());
    $(".entry-left").hidden = !hasLeft && !isNewCredit;
    $('[data-part="left"]').hidden = !hasLeft;
    $(".entry-left .pair-row").hidden = !movesRest && !isNewCredit;
    if (hasLeft)
      $("#entryLeft").textContent = `${money(left)} is left on this credit`;
    return { amount, credit: c, left, movesRest };
  }

  function setUpCredit() {
    const c = credit();
    fields.left.value = KEEPS_NUMBER.has(c?.airline) ? "same" : "new";
    // Delta's credit for a cancelled ticket has the number of the ticket.
    fields.creditNumber.value =
      refundAirline() === "DL" ? current.refund.ticketNumber : "";
    fields.expirationDate.value = c?.expirationDate ?? "";
  }

  const names = (accounts) => accounts.map((a) => [a, accountName(a)]);

  // Where a refund can go: a credit of the flight's airline, or the card. When
  // editing an entry that created a credit of another airline (United's for an
  // Air Canada flight), that airline is a choice too, so that it isn't lost.
  function refundMethods({ airline, travel_type }, entry) {
    const airlines = new Set([entry?.issued?.airline, airline]);
    return options([
      ...[...airlines]
        .filter(Boolean)
        .map((a) => [NEW_CREDIT + a, `Credit · ${poolLabel(a, travel_type)}`]),
      [CARD, `Refund · ${accountName(CARD)}`],
    ]);
  }

  function purchaseMethods(credits) {
    const list = (all) => all.map((c) => [c.id, creditLabel(c)]);
    return (
      options([["", "Choose…"]]) +
      group("Credits", list(credits.own)) +
      group("Card or cash", names([CARD, CASH])) +
      group("Credits of other airlines", list(credits.other))
    );
  }

  function open(options_) {
    current = options_;
    const { entry, credits, refund, isTransfer } = current;
    $form.reset();
    $("#entryMethod").textContent = refund
      ? "Refund or credit"
      : isTransfer
        ? "From"
        : "Paid with";
    fields.creditNumber
      .closest(".field")
      .querySelector(".field-label").textContent = refund
      ? "Credit number"
      : "New credit number";
    fields.to.closest(".field").hidden = !isTransfer;
    fields.to.disabled = !isTransfer;
    if (isTransfer) {
      fields.method.innerHTML = options([["", "Choose…"], ...names(FUNDING)]);
      fields.to.innerHTML = options(names([CARD, ...FUNDING, CASH]));
      fields.method.value = entry?.account ?? "";
      fields.to.value = entry?.to ?? CARD;
    } else if (refund) {
      fields.method.innerHTML = refundMethods(refund.flight, entry);
      if (entry)
        fields.method.value = entry.issued
          ? NEW_CREDIT + entry.issued.airline
          : entry.account;
    } else {
      fields.method.innerHTML = purchaseMethods(credits);
      fields.method.value = entry ? (entry.credit?.id ?? entry.account) : "";
    }
    // The credit may have expired or been used since.
    if (fields.method.selectedIndex < 0) fields.method.value = "";
    setUpCredit();
    if (entry) {
      fields.amount.value = formatCents(entry.amount);
      if (entry.keepsRest) fields.left.value = "same";
      if (entry.issued) {
        fields.left.value = "new";
        fields.creditNumber.value = entry.issued.creditNumber;
        fields.expirationDate.value = entry.issued.expirationDate;
      }
    }
    if (!entry && refund?.amount > 0)
      fields.amount.value = formatCents(refund.amount);
    $("#entryTitle").textContent = entry ? "Edit entry" : "Add entry";
    $('[type="submit"]').textContent = entry ? "Done" : "Add";
    $('[data-action="remove"]').hidden = !entry;
    refresh();
    $dialog.showModal();
    (refund ? fields.amount : fields.method).focus();
    // So that typing replaces the amount it starts with.
    if (!entry && refund) fields.amount.select();
  }

  $form.addEventListener("submit", (e) => {
    e.preventDefault();
    const { amount, credit: c, left, movesRest } = refresh();
    $dialog.close();
    if (current.isTransfer) {
      const account = fields.method.value;
      current.onSave({ account, to: fields.to.value, amount });
      return;
    }
    const airline = refundAirline();
    // The credit that the entry uses, or the pool of the one it creates.
    const pool =
      c ?? (airline && { airline, purpose: current.refund.flight.travel_type });
    current.onSave({
      account: pool
        ? `assets:credit:${pool.airline}:${pool.purpose}`
        : fields.method.value,
      amount,
      ...(c && { credit: c, keepsRest: left > 0 && !movesRest }),
      ...((movesRest || airline) && {
        issued: {
          airline: pool.airline,
          purpose: pool.purpose,
          amount: airline ? amount : left,
          creditNumber: fields.creditNumber.value.replace(/\s/g, ""),
          expirationDate: fields.expirationDate.value,
        },
      }),
    });
  });
  $form.addEventListener("input", refresh);
  $form.addEventListener("change", (e) => {
    if (e.target.name === "method") setUpCredit();
    refresh();
  });
  $dialog.addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (!action) return;
    $dialog.close();
    if (action === "remove") current.onRemove();
  });

  return { open, close: () => $dialog.open && $dialog.close() };
}
