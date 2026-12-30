import { esc } from "../lib/common.js";
import { dollars, formatDate, travelLabel, usd } from "../lib/cells.js";
import {
  formatCents,
  formatWhole,
  input,
  parseCents,
  parseWhole,
} from "../lib/editor.js";
import { TRAVEL_ICONS } from "../lib/flights.js";

// The small form to add or edit one entry of a Purchase, over the transaction
// form. It also asks what happens to money left on the credit that is used.

const ACCOUNTS = ["liabilities:card:delta-amex", "assets:cash"];

// Airlines that keep the rest of a used credit under its number. The others
// issue a new credit for it.
const KEEPS_NUMBER = new Set(["UA"]);

const money = (cents) => usd.format(dollars(cents));

const FORM = `
  <form>
    <h2 id="entryTitle"></h2>
    <label class="field"><span class="field-label">Paid with</span><select name="method" required></select></label>
    <div class="pair-row">
      ${input("Amount", "amount", 'inputmode="decimal" placeholder="0.00" required')}
      ${input("Points", "points", 'inputmode="numeric" placeholder="Optional"')}
    </div>
    <div class="entry-left" hidden>
      <label class="field"><span class="field-label" id="entryLeft"></span><select name="left"><option value="new">Moves to a new credit</option><option value="same">Stays on this credit</option></select></label>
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
 * - credits: those that can be used, as `{ own, other }`: of the flight's
 *   airline, and of others
 * - remaining: what is left of each credit, by id
 * - onSave(entry), onRemove()
 *
 * An entry is `{ account, amount, points }`, and if it uses a credit also
 * `credit`, and `issued` if the rest of it moves to a new one:
 * `{ amount, creditNumber, expirationDate }`.
 */
export function createEntryForm($dialog, { accountName }) {
  $dialog.innerHTML = FORM;
  const $ = (selector) => $dialog.querySelector(selector);
  const $form = $("form");
  const fields = $form.elements;
  let current;

  const credit = () => {
    const { own, other } = current.credits;
    return [...own, ...other].find((c) => c.id === fields.method.value);
  };

  const creditLabel = (c) =>
    [
      `🎫 ${c.airline} ${travelLabel(c.purpose)} ${TRAVEL_ICONS[c.purpose] ?? ""}`,
      money(current.remaining.get(c.id)),
      c.expirationDate && formatDate(c.expirationDate),
    ]
      .filter(Boolean)
      .join(" · ");

  function refresh() {
    const amount = parseCents(fields.amount.value);
    const points = parseWhole(fields.points.value);
    const c = credit();
    const available = c && current.remaining.get(c.id);
    const left = c ? available - amount : 0;
    fields.amount.setCustomValidity(
      left < 0
        ? `This credit has ${money(available)} left.`
        : amount === null || amount > 0
          ? ""
          : "Enter an amount above zero.",
    );
    fields.points.setCustomValidity(
      points === null || points >= 0 ? "" : "Enter a whole number.",
    );
    const hasLeft = amount > 0 && left > 0;
    const movesRest = hasLeft && fields.left.value === "new";
    $(".entry-left").hidden = !hasLeft;
    $(".entry-left .pair-row").hidden = !movesRest;
    if (hasLeft)
      $("#entryLeft").textContent = `${money(left)} is left on this credit`;
    return { amount, points, credit: c, left, movesRest };
  }

  function setUpCredit() {
    const c = credit();
    fields.left.value = KEEPS_NUMBER.has(c?.airline) ? "same" : "new";
    fields.creditNumber.value = "";
    fields.expirationDate.value = c?.expirationDate ?? "";
  }

  function open(options_) {
    current = options_;
    const { entry, credits } = current;
    const list = (all) => all.map((c) => [c.id, creditLabel(c)]);
    $form.reset();
    fields.method.innerHTML =
      options([["", "Choose…"]]) +
      group("Credits", list(credits.own)) +
      group(
        "Card or cash",
        ACCOUNTS.map((a) => [a, accountName(a)]),
      ) +
      group("Credits of other airlines", list(credits.other));
    fields.method.value = entry ? (entry.credit?.id ?? entry.account) : "";
    // The credit may have expired or been used since.
    if (fields.method.selectedIndex < 0) fields.method.value = "";
    setUpCredit();
    if (entry) {
      fields.amount.value = formatCents(entry.amount);
      fields.points.value = formatWhole(entry.points);
      if (entry.keepsRest) fields.left.value = "same";
      if (entry.issued) {
        fields.left.value = "new";
        fields.creditNumber.value = entry.issued.creditNumber;
        fields.expirationDate.value = entry.issued.expirationDate;
      }
    }
    $("#entryTitle").textContent = entry ? "Edit entry" : "Add entry";
    $('[type="submit"]').textContent = entry ? "Done" : "Add";
    $('[data-action="remove"]').hidden = !entry;
    refresh();
    $dialog.showModal();
    fields.method.focus();
  }

  $form.addEventListener("submit", (e) => {
    e.preventDefault();
    const { amount, points, credit: c, left, movesRest } = refresh();
    $dialog.close();
    current.onSave({
      account: c
        ? `assets:credit:${c.airline}:${c.purpose}`
        : fields.method.value,
      amount,
      points,
      ...(c && { credit: c, keepsRest: left > 0 && !movesRest }),
      ...(movesRest && {
        issued: {
          amount: left,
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
