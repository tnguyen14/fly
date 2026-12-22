import { airportField, airportPicker } from "./airport-picker.js";
import { byIata, esc } from "./common.js";
import {
  AIRLINES,
  CABINS,
  CABIN_PILLS,
  STATUSES,
  TRAVEL_ICONS,
  TRAVEL_TYPES,
  updateFlight,
} from "./flights.js";

// The form to edit a reservation (fields in docs/flights-data.md). It's
// a panel beside the flights table on wide screens, and covers the page on
// narrow ones. Matches the media query for .editor in style.css.
const PANEL_QUERY = "(min-width: 60em)";

// Cancelling has its own button, so it isn't one of the choices.
const STATUS_CHOICES = ["watching", "booked", "flown"];

// ---- Text to stored values. Blank is null, and invalid text is NaN. ----

const plain = (text) => text.replace(/[$,\s]/g, "");

function parseCents(text) {
  const s = plain(text);
  if (!s) return null;
  return /^-?(\d+\.?\d{0,2}|\.\d{1,2})$/.test(s)
    ? Math.round(Number(s) * 100)
    : NaN;
}

function parseWhole(text) {
  const s = plain(text);
  if (!s) return null;
  return /^-?\d+$/.test(s) ? Number(s) : NaN;
}

const formatCents = (cents) =>
  cents == null
    ? ""
    : (cents / 100).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
const formatWhole = (n) => (n == null ? "" : n.toLocaleString("en-US"));

// ---- Markup ----

const radios = (name, choices, cls) =>
  `<div class="${cls}">${choices
    .map(
      ([value, label, style = ""]) =>
        `<label style="${style}"><input type="radio" name="${name}" value="${value}" required /><span>${label}</span></label>`,
    )
    .join("")}</div>`;

const cabinChoices = Object.keys(CABINS).map((value) => {
  const [label, hue, sat] = CABIN_PILLS[value];
  return [
    value,
    `<span title="${esc(CABINS[value])}">${esc(label)}</span>`,
    `--hue: ${hue}; --sat: ${sat}`,
  ];
});

const group = (label, content) =>
  `<div class="field" role="radiogroup" aria-label="${label}"><span class="field-label">${label}</span>${content}</div>`;

const input = (label, name, attrs = "") =>
  `<label class="field"><span class="field-label">${label}</span><input name="${name}" autocomplete="off" ${attrs} /></label>`;

const FORM = `
  <form>
    <fieldset class="editor-all">
      <header class="editor-head">
        <button class="editor-close" type="button" data-action="close" aria-label="Close"><span class="wide-only" aria-hidden="true">✕</span><span class="narrow-only">Close</span></button>
        <h2 id="editorTitle">Edit flight</h2>
        <button class="btn primary narrow-only" type="submit">Save</button>
      </header>
      <div class="editor-body">
        <p class="editor-id"><code></code></p>
        <div class="field-set">
          ${group(
            "Status",
            radios(
              "status",
              STATUS_CHOICES.map((s) => [s, STATUSES[s]]),
              "segments",
            ),
          )}
          <label class="check" data-part="intended"><input type="checkbox" name="intended" /> Intended (picked for travel)</label>
        </div>
        <div class="pair-row">
          ${input("PNR", "pnr", 'class="upper" spellcheck="false" autocapitalize="characters"')}
          ${input("USD", "usd_cents", 'inputmode="decimal" placeholder="0.00"')}
        </div>
        <div class="pair-row">
          ${input("Date", "date", 'type="date" required')}
          ${input("Departs (local)", "sched_dep", 'type="time" required')}
        </div>
        <div class="pair-row airline-row">
          <label class="field"><span class="field-label">Airline</span><select name="airline" required><option value="">Choose…</option>${Object.entries(
            AIRLINES,
          )
            .map(
              ([code, name]) =>
                `<option value="${code}">${code} · ${esc(name)}</option>`,
            )
            .join("")}</select></label>
          ${input("Flight no.", "flight_number", 'class="upper" spellcheck="false"')}
        </div>
        <div class="pair-row airport-row">
          ${airportField("From", "from")}
          ${airportField("To", "to")}
        </div>
        ${group(
          "Travel type",
          radios(
            "travel_type",
            Object.entries(TRAVEL_TYPES).map(([value, label]) => [
              value,
              `${TRAVEL_ICONS[value]} ${label}`,
            ]),
            "choices",
          ),
        )}
        ${group("Cabin purchased", radios("class_purchased", cabinChoices, "choices cabins"))}
        <div class="field-set">
          ${group("Cabin flown", radios("class_flown", cabinChoices, "choices cabins"))}
          <div class="pair-row upgrade" data-part="upgrade">
            <label class="check"><input type="checkbox" name="comp_upgrade" /> Comp. upgrade</label>
            ${input("Certificate", "upgrade_cert", 'placeholder="GUC"')}
          </div>
        </div>
        <div class="pair-row">
          ${input("Points", "points", 'inputmode="numeric" placeholder="0"')}
          ${input("Accruals", "accruals", 'inputmode="numeric" placeholder="0"')}
        </div>
        <div class="pair-row">${input("Purchased on", "purchased_on", 'type="date"')}</div>
        <div class="pair-row">${input("Credit expires", "credit_expires_on", 'type="date"')}</div>
      </div>
      <footer class="editor-foot">
        <p class="editor-error" role="alert" hidden></p>
        <div class="editor-actions" data-part="actions">
          <button class="link danger" type="button" data-action="cancel-flight">Cancel reservation…</button>
          <button class="btn primary" type="submit" data-part="save">Save</button>
        </div>
        <div class="editor-confirm" data-part="confirm" role="group" aria-labelledby="editorConfirm" hidden>
          <p id="editorConfirm"></p>
          <div class="editor-actions">
            <button class="btn" type="button" data-action="confirm-no">Go back</button>
            <button class="btn danger" type="button" data-action="confirm-yes"></button>
          </div>
        </div>
      </footer>
    </fieldset>
  </form>`;

/**
 * The form to edit a flight, in the page's <dialog>.
 * - getToken(): an access token for the lists API
 * - onSaved(flight): called with the reservation as stored after each save
 * - onToggle(id): called when the form opens (with the id being edited) and
 *   closes (undefined)
 */
export function createEditor($dialog, options) {
  const { getToken, onSaved, onToggle } = options;
  $dialog.innerHTML = FORM;
  const $form = $dialog.querySelector("form");
  const $all = $dialog.querySelector(".editor-all");
  const fields = $form.elements;
  const $ = (selector) => $dialog.querySelector(selector);
  const part = (name) => $(`[data-part="${name}"]`);
  const panel = matchMedia(PANEL_QUERY);
  const syncAirports = [...$dialog.querySelectorAll(".airport-field")].map(
    airportPicker,
  );

  let original = null; // The reservation being edited.
  let clean = ""; // The form's values when it opened, to spot unsaved edits.
  let purchased = ""; // Cabin purchased before the last change.
  let onConfirm = null;
  let isOpen = false;

  const snapshot = () => new URLSearchParams(new FormData($form)).toString();
  const isDirty = () => snapshot() !== clean;

  // ---- Form to stored fields ----

  function values() {
    const get = (name) => fields[name].value.trim();
    const upper = (name) => get(name).toUpperCase().replace(/\s/g, "") || null;
    const airline = get("airline");
    let number = upper("flight_number");
    // "DL2105" is flight 2105: the airline has its own field.
    if (number && airline && number.startsWith(airline))
      number = number.slice(airline.length) || null;
    const status = get("status");
    const cabin = get("class_purchased");
    const flown = get("class_flown");
    const upgrade = !part("upgrade").hidden;
    return {
      status: status || null,
      intended: (status === "booked" && fields.intended.checked) || null,
      pnr: upper("pnr"),
      usd_cents: parseCents(get("usd_cents")),
      date: get("date") || null,
      sched_dep: get("sched_dep").slice(0, 5) || null,
      airline: airline || null,
      flight_number: number,
      from: upper("from"),
      to: upper("to"),
      travel_type: get("travel_type") || null,
      class_purchased: cabin || null,
      class_flown: flown && flown !== cabin ? flown : null,
      comp_upgrade: (upgrade && fields.comp_upgrade.checked) || null,
      upgrade_cert: (upgrade && get("upgrade_cert")) || null,
      points: parseWhole(get("points")),
      accruals: parseWhole(get("accruals")),
      purchased_on: get("purchased_on") || null,
      credit_expires_on: get("credit_expires_on") || null,
    };
  }

  // Everything the browser's own checks (required, dates) don't cover.
  function validate(v) {
    const check = (name, message) => fields[name].setCustomValidity(message);
    const isAirport = (code) => !code || byIata.has(code);
    check("usd_cents", Number.isNaN(v.usd_cents) ? "Enter an amount." : "");
    for (const name of ["points", "accruals"])
      check(name, Number.isNaN(v[name]) ? "Enter a whole number." : "");
    check(
      "flight_number",
      v.flight_number && !/^\d{1,4}[A-Z]?$/.test(v.flight_number)
        ? "Enter just the number, such as 2105."
        : "",
    );
    check("from", isAirport(v.from) ? "" : "Pick an airport from the list.");
    check(
      "to",
      !isAirport(v.to)
        ? "Pick an airport from the list."
        : v.to && v.to === v.from
          ? "To is the same as From."
          : "",
    );
  }

  // Update what depends on the values: hidden parts and checks.
  function refresh() {
    part("intended").hidden = fields.status.value !== "booked";
    part("upgrade").hidden =
      fields.class_flown.value === fields.class_purchased.value &&
      !original.comp_upgrade &&
      !original.upgrade_cert;
    validate(values());
  }

  // ---- Messages in the footer ----

  function showError(message) {
    $(".editor-error").textContent = message;
    $(".editor-error").hidden = !message;
  }

  function ask(question, yes, action) {
    onConfirm = action;
    $("#editorConfirm").textContent = question;
    $('[data-action="confirm-yes"]').textContent = yes;
    part("actions").hidden = true;
    part("confirm").hidden = false;
    part("confirm").scrollIntoView({ block: "nearest" });
    $('[data-action="confirm-no"]').focus();
  }

  function endAsk() {
    onConfirm = null;
    part("confirm").hidden = true;
    part("actions").hidden = false;
  }

  // Run an action now, or after a confirmation if it would lose edits.
  function leave(action) {
    if ($all.disabled) return;
    if (isOpen && isDirty())
      ask("Discard your unsaved changes?", "Discard", action);
    else action();
  }

  // ---- Opening and closing ----

  function show() {
    if (panel.matches) $dialog.show();
    else $dialog.showModal();
  }

  function open(f) {
    original = f;
    $form.reset();
    endAsk();
    showError("");
    for (const name of [
      "pnr",
      "date",
      "sched_dep",
      "airline",
      "flight_number",
      "from",
      "to",
      "upgrade_cert",
      "purchased_on",
      "credit_expires_on",
      "travel_type",
      "class_purchased",
    ])
      fields[name].value = f[name] ?? "";
    fields.status.value = f.status ?? "";
    fields.class_flown.value = f.class_flown ?? f.class_purchased ?? "";
    fields.usd_cents.value = formatCents(f.usd_cents);
    fields.points.value = formatWhole(f.points);
    fields.accruals.value = formatWhole(f.accruals);
    fields.intended.checked = f.intended === true;
    fields.comp_upgrade.checked = f.comp_upgrade === true;
    purchased = fields.class_purchased.value;
    syncAirports.forEach((sync) => sync());
    refresh();
    $(".editor-id code").textContent = f.id;
    $('[data-action="cancel-flight"]').hidden = ![
      "watching",
      "booked",
    ].includes(f.status);
    clean = snapshot();
    if (!isOpen) {
      isOpen = true;
      show();
    }
    onToggle(f.id);
    $(".editor-body").scrollTop = 0;
    $form.scrollTop = 0;
    $("[data-action=close]").focus();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    if ($dialog.open) $dialog.close();
    onToggle(undefined);
  }

  // Panel and full screen open differently, so reopen when the window
  // crosses from one to the other.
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
    leave(close);
  });
  $dialog.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !panel.matches) return;
    e.preventDefault();
    leave(close);
  });

  // ---- Saving ----

  // Send a change with the form disabled. Returns whether it was saved.
  async function send(action) {
    $all.disabled = true;
    showError("");
    try {
      await action(await getToken());
      return true;
    } catch (e) {
      console.error("Couldn't save the flight", e);
      showError(`Couldn't save: ${e.message || e}`);
      return false;
    } finally {
      $all.disabled = false;
      // Disabling the form took the focus away.
      if (isOpen) part("save").focus();
    }
  }

  async function save() {
    const changes = Object.fromEntries(
      Object.entries(values()).filter(
        ([name, value]) => value !== (original[name] ?? null),
      ),
    );
    if (!Object.keys(changes).length) return close();
    const { id } = original;
    const saved = { ...original, ...changes };
    if (!(await send((token) => updateFlight(token, id, changes)))) return;
    close();
    onSaved(saved);
  }

  async function cancelFlight() {
    const { id } = original;
    const changes = {
      status: "cancelled",
      ...(original.intended != null && { intended: null }),
    };
    const saved = { ...original, ...changes };
    if (!(await send((token) => updateFlight(token, id, changes)))) return;
    close();
    onSaved(saved);
  }

  $form.addEventListener("submit", (e) => {
    e.preventDefault();
    save();
  });
  $form.addEventListener("input", refresh);
  $form.addEventListener("change", (e) => {
    // Cabin flown follows Cabin purchased until another cabin is picked.
    if (e.target.name === "class_purchased") {
      if ([purchased, ""].includes(fields.class_flown.value))
        fields.class_flown.value = e.target.value;
      purchased = e.target.value;
    }
    refresh();
  });
  $dialog.addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action === "close") leave(close);
    else if (action === "cancel-flight")
      ask(
        "Cancel this reservation? It will no longer show in the list." +
          (isDirty() ? " Your unsaved changes won't be kept." : ""),
        "Cancel reservation",
        cancelFlight,
      );
    else if (action === "confirm-no") {
      endAsk();
      part("save").focus();
    } else if (action === "confirm-yes") {
      const confirmed = onConfirm;
      endAsk();
      confirmed();
    }
  });

  return {
    edit: (flight) => {
      if (isOpen && original.id === flight.id) return;
      leave(() => open(flight));
    },
  };
}
