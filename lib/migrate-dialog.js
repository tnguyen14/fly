import { $, esc } from "./common.js";
import {
  SHEETS_API,
  check,
  progress,
  storedItems,
  undo,
  write,
} from "./credits-migration.js";

/**
 * The Migrate credits button and its dialog. The button checks the sheet and
 * shows the result; nothing is written before a second press. `onChange` is
 * called when flights were added or deleted.
 */
export function setUpMigration(auth, onChange) {
  const $dialog = $("migration");
  const { getToken } = auth;
  let busy = false;

  // `actions` are [label, function] pairs, the main one last.
  function show(html, actions = []) {
    busy = false;
    $dialog.innerHTML = `
      <h2 id="migrationTitle">Migrate credits</h2>
      <div role="status">${html}</div>
      <div class="title-actions"></div>`;
    actions = [["Close", () => $dialog.close()], ...actions];
    actions.forEach(([label, action], i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = i && i === actions.length - 1 ? "btn primary" : "btn";
      button.textContent = label;
      button.onclick = action;
      $dialog.querySelector(".title-actions").append(button);
    });
    if (!$dialog.open) $dialog.showModal();
  }

  function showBusy(message) {
    show(`<p>${esc(message)}</p>`);
    busy = true;
    $dialog.querySelector("button").disabled = true;
  }

  // Run one step. If it fails, offer to look at where things stand.
  async function run(message, step) {
    showBusy(message);
    try {
      await step();
    } catch (e) {
      console.error("Migration step failed", e);
      show(`<p>Stopped: ${esc(e.message || e)}</p>`, [["Try again", open]]);
    }
  }

  // Not async before the popup opens: it has to come straight from a click.
  function checkSheet() {
    const sheetsToken = auth.getTokenWithPopup(SHEETS_API);
    run("Checking the sheet…", async () => {
      const { items, report, ok } = await check(await sheetsToken, getToken);
      const { transactions, credits, cancelledFlights, flownFlights } =
        report.counts;
      const problems = [
        ...(report.rejected ?? []),
        ...(report["balances that don't match"] ?? []),
      ];
      const list = (lines) =>
        `<ul>${lines.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>`;
      if (!ok)
        return show(
          `<p>Nothing was written. Fix these in the sheet first:</p>` +
            list(problems),
        );
      show(
        `<p>Ready to add ${transactions} transactions, ${credits} credits, and
          ${cancelledFlights} cancelled and ${flownFlights} flown flights.
          Nothing has been written yet.</p>
        <p>Every balance matches the sheet:</p>` + list(report.balances),
        [["Migrate", () => migrate(items)]],
      );
    });
  }

  const migrate = (items) =>
    run("Writing…", async () => {
      await write(items, getToken, showBusy);
      await onChange();
      showDone(items);
    });

  const undoAll = (items) =>
    run("Undoing…", async () => {
      await undo(items, getToken, showBusy);
      await onChange();
      show("<p>Undone. Everything the migration added is deleted.</p>");
    });

  const askUndo = (items) =>
    show(
      "<p>Delete everything the migration added? Your other flights stay.</p>",
      [["Delete", () => undoAll(items)]],
    );

  const showDone = (items) =>
    show("<p>Done. Everything is saved, and reading it back matches.</p>", [
      ["Undo", () => askUndo(items)],
    ]);

  // Continue from an earlier run in this browser, if it wrote anything.
  function open() {
    const items = storedItems();
    if (!items) return checkSheet();
    run("Checking the earlier run…", async () => {
      const { saved, total } = await progress(items, getToken);
      if (saved === total) return showDone(items);
      if (!saved)
        return show("<p>The earlier run didn't write anything.</p>", [
          ["Check the sheet", checkSheet],
        ]);
      show(`<p>The earlier run stopped after ${saved} of ${total} items.</p>`, [
        ["Undo", () => askUndo(items)],
        ["Continue", () => migrate(items)],
      ]);
    });
  }

  $dialog.addEventListener("cancel", (e) => {
    if (busy) e.preventDefault();
  });
  $("migrate").onclick = open;
  $("migrate").hidden = false;
}
