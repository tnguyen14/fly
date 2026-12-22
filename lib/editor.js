import { byIata, esc } from "./common.js";
import {
  AIRLINES,
  CABINS,
  CABIN_PILLS,
  STATUSES,
  TRAVEL_ICONS,
  TRAVEL_TYPES,
  UPGRADES,
  createFlight,
  flightId,
  updateFlight,
} from "./flights.js";

// The form to add or edit a reservation (fields in docs/flights-data.md). It's
// a panel over the right side of the page on wide screens, and covers the
// whole page on narrow ones. Matches the media query for .editor in style.css.
const PANEL_QUERY = "(min-width: 60em)";
// On touch screens, focusing a field brings up the keyboard and can zoom the
// page, so the form opens without doing that.
const TOUCH_QUERY = "(pointer: coarse)";

// Cancelling has its own button, so it isn't one of the choices.
const STATUS_CHOICES = ["watching", "booked", "flown"];

const today = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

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

const upgradeChoices = [
  ["none", "None", "--hue: 212; --sat: 0.2"],
  ...Object.entries(UPGRADES).map(([value, { label, name, color }]) => [
    value,
    `<span title="${esc(name)}">${esc(label)}</span>`,
    `--hue: ${color[0]}; --sat: ${color[1]}`,
  ]),
];

const group = (label, content) =>
  `<div class="field" role="radiogroup" aria-label="${label}"><span class="field-label">${label}</span>${content}</div>`;

const input = (label, name, attrs = "") =>
  `<label class="field"><span class="field-label">${label}</span><input name="${name}" autocomplete="off" ${attrs} /></label>`;

const airportAttrs =
  'class="upper" required placeholder="BOS" spellcheck="false" autocapitalize="characters"';

const FORM = `
  <form>
    <fieldset class="editor-all">
      <header class="editor-head">
        <button class="editor-close" type="button" data-action="close" aria-label="Close"><span class="wide-only" aria-hidden="true">✕</span><span class="narrow-only">Close</span></button>
        <h2 id="editorTitle"></h2>
        <button class="btn primary narrow-only" type="submit">Save</button>
      </header>
      <div class="editor-body">
        <p class="editor-id" hidden><span class="id-label"></span> <code></code></p>
        <p class="editor-note" role="status" hidden></p>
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
        <div class="pair-row">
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
        <div class="pair-row">
          ${input("From", "from", airportAttrs)}
          ${input("To", "to", airportAttrs)}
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
        ${group("Cabin purchased", radios("class_purchased", cabinChoices, "choices tinted"))}
        <div class="field-set">
          ${group("Cabin flown", radios("class_flown", cabinChoices, "choices tinted"))}
          <div data-part="upgrade">
            ${group("Upgrade", radios("upgrade", upgradeChoices, "choices tinted"))}
          </div>
        </div>
        <div class="pair-row">
          ${input("Points", "points", 'inputmode="numeric" placeholder="0"')}
          ${input("Accruals", "accruals", 'inputmode="numeric" placeholder="0"')}
        </div>
        <div class="pair-row">
          ${input("Purchased on", "purchased_on", 'type="date"')}
          ${input("Credit expires", "credit_expires_on", 'type="date"')}
        </div>
      </div>
      <footer class="editor-foot">
        <p class="editor-error" role="alert" hidden></p>
        <button class="btn" type="button" data-action="open-existing" hidden>Open the existing flight</button>
        <div class="editor-actions" data-part="actions">
          <button class="btn danger" type="button" data-action="cancel-flight">Cancel reservation</button>
          <button class="btn" type="submit" value="return">Save and add return</button>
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
 * The add/edit form, in the page's <dialog>.
 * - getToken(): an access token for the lists API
 * - findFlight(id): the stored reservation with this id, if any
 * - onSaved(flight): called with the reservation as stored after each save
 * - onToggle(id): called when the form opens (with the id being edited, or
 *   null for a new one) and closes (undefined)
 */
export function createEditor($dialog, options) {
  const { getToken, findFlight, onSaved, onToggle } = options;
  $dialog.innerHTML = FORM;
  const $form = $dialog.querySelector("form");
  const $all = $dialog.querySelector(".editor-all");
  const fields = $form.elements;
  const $ = (selector) => $dialog.querySelector(selector);
  const part = (name) => $(`[data-part="${name}"]`);
  const panel = matchMedia(PANEL_QUERY);
  const touch = matchMedia(TOUCH_QUERY);

  let original = null; // The reservation being edited, or null for a new one.
  let clean = ""; // The form's values when it opened, to spot unsaved edits.
  let purchased = ""; // Cabin purchased before the last change.
  let existingId = null; // The reservation a new one clashes with.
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
    const upgrade = part("upgrade").hidden ? "none" : get("upgrade");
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
      upgrade: upgrade === "none" ? null : upgrade,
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
    check(
      "from",
      isAirport(v.from) ? "" : "Enter an airport code, such as BOS.",
    );
    check(
      "to",
      !isAirport(v.to)
        ? "Enter an airport code, such as BOS."
        : v.to && v.to === v.from
          ? "To is the same as From."
          : "",
    );
  }

  // Update what depends on the values: hidden parts, the new id, checks.
  function refresh() {
    part("intended").hidden = fields.status.value !== "booked";
    part("upgrade").hidden =
      fields.class_flown.value === fields.class_purchased.value &&
      !original?.upgrade;
    const v = values();
    validate(v);
    const ready =
      v.date &&
      v.sched_dep &&
      v.airline &&
      byIata.has(v.from) &&
      byIata.has(v.to);
    $(".editor-id").hidden = !original && !ready;
    $(".id-label").textContent = original ? "" : "Will be saved as";
    $(".editor-id code").textContent =
      original?.id ?? (ready ? flightId(v) : "");
  }

  // ---- Messages in the footer ----

  function showError(message, clashId = null) {
    existingId = clashId;
    $(".editor-error").textContent = message;
    $(".editor-error").hidden = !message;
    $('[data-action="open-existing"]').hidden = !clashId;
  }

  function showNote(message) {
    $(".editor-note").textContent = message;
    $(".editor-note").hidden = !message;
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

  // Another certificate than those listed gets a choice of its own, so that
  // saving the flight keeps it.
  function setUpgrade(upgrade) {
    $(".other-upgrade")?.remove();
    if (upgrade && !(upgrade in UPGRADES)) {
      const label = document.createElement("label");
      label.className = "other-upgrade";
      label.style = "--hue: 212; --sat: 0.2";
      label.innerHTML = `<input type="radio" name="upgrade" value="${esc(upgrade)}" required /><span>${esc(upgrade)}</span>`;
      part("upgrade").querySelector(".choices").append(label);
    }
    fields.upgrade.value = upgrade || "none";
  }

  function open(flight, start = {}, note = "") {
    original = flight;
    const f = flight ?? start;
    $form.reset();
    endAsk();
    showError("");
    showNote(note);
    for (const name of [
      "pnr",
      "date",
      "sched_dep",
      "airline",
      "flight_number",
      "from",
      "to",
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
    setUpgrade(f.upgrade);
    purchased = fields.class_purchased.value;
    refresh();
    $("#editorTitle").textContent = flight ? "Edit flight" : "Add flight";
    $('[data-action="cancel-flight"]').hidden =
      !flight || !["watching", "booked"].includes(flight.status);
    $('[value="return"]').hidden = Boolean(flight);
    clean = snapshot();
    if (!isOpen) {
      isOpen = true;
      show();
    }
    onToggle(flight?.id ?? null);
    $dialog.scrollTop = 0;
    (flight || touch.matches ? $("[data-action=close]") : fields.pnr).focus();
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
    showNote("");
    try {
      await action(await getToken());
      return true;
    } catch (e) {
      console.error("Couldn't save the flight", e);
      if (e.status === 409 && e.id)
        showError("There's already a flight with this id.", e.id);
      else showError(`Couldn't save: ${e.message || e}`);
      return false;
    } finally {
      $all.disabled = false;
      // Disabling the form took the focus away.
      if (isOpen) part("save").focus();
    }
  }

  async function save(addReturn) {
    const v = values();
    if (original) {
      const changes = Object.fromEntries(
        Object.entries(v).filter(
          ([name, value]) => value !== (original[name] ?? null),
        ),
      );
      const { id } = original;
      const saved = { ...original, ...changes };
      if (Object.keys(changes).length) {
        if (!(await send((token) => updateFlight(token, id, changes)))) return;
        close();
        onSaved(saved);
      } else close();
      return;
    }
    const flight = {
      id: flightId(v),
      ...Object.fromEntries(
        Object.entries(v).filter(([, value]) => value !== null),
      ),
    };
    const saved = await send((token) =>
      createFlight(token, flight).catch((e) => {
        e.id = flight.id;
        throw e;
      }),
    );
    if (!saved) return;
    if (!addReturn) close();
    onSaved(flight);
    if (addReturn) {
      const keep = [
        "status",
        "intended",
        "pnr",
        "airline",
        "travel_type",
        "class_purchased",
        "purchased_on",
      ];
      open(
        null,
        {
          ...Object.fromEntries(keep.map((name) => [name, flight[name]])),
          from: flight.to,
          to: flight.from,
        },
        `Saved ${flight.from} → ${flight.to}. Now add the return.`,
      );
      if (!touch.matches) fields.date.focus();
    }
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
    save(e.submitter?.value === "return");
  });
  $form.addEventListener("input", refresh);
  $form.addEventListener("change", (e) => {
    // Cabin flown follows Cabin purchased until another cabin is picked.
    if (e.target.name === "class_purchased") {
      if ([purchased, ""].includes(fields.class_flown.value))
        fields.class_flown.value = e.target.value;
      purchased = e.target.value;
    }
    // A new flight that's only being watched has no purchase date yet.
    if (e.target.name === "status" && !original) {
      const { purchased_on: date } = fields;
      if (e.target.value === "watching") {
        if (date.value === today()) date.value = "";
      } else if (!date.value) date.value = today();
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
    } else if (action === "open-existing") openExisting();
  });

  async function openExisting() {
    let flight;
    const id = existingId;
    const found = await send(async () => {
      flight = await findFlight(id);
      if (!flight) throw new Error("this flight isn't in the list.");
    });
    if (!found) return;
    open(
      flight,
      {},
      flight.status === "cancelled"
        ? "This reservation is cancelled. Pick a status to bring it back."
        : "",
    );
  }

  return {
    add: () =>
      leave(() =>
        open(null, {
          status: "booked",
          class_purchased: "economy",
          purchased_on: today(),
        }),
      ),
    edit: (flight) => {
      if (isOpen && original?.id === flight.id) return;
      leave(() => open(flight));
    },
  };
}
