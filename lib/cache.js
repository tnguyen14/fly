// Keeps the lists loaded from the lists API in localStorage, so a page shows
// them at once, and every tab shows a change saved in one of them.
import { canonical } from "./canonical.js";

const PREFIX = "fly-list-";
// Lists older than this are loaded again when a page opens.
const MAX_AGE = 5 * 60 * 1000;

// Stored as { loadedAt, items }. Storage can be blocked or full; the page then
// works without it.
function readText(name) {
  try {
    return localStorage.getItem(PREFIX + name);
  } catch (e) {
    return null;
  }
}

const read = (name) => JSON.parse(readText(name));

function write(name, list) {
  try {
    localStorage.setItem(PREFIX + name, JSON.stringify(list));
  } catch (e) {
    // Without room for the new version, don't leave an old one.
    forget(name);
  }
}

function forget(name) {
  try {
    localStorage.removeItem(PREFIX + name);
  } catch (e) {}
}

/** Forget every list, when signed out. */
export const forgetLists = () =>
  ["flights", "credits", "transactions"].forEach(forget);

const isReload = () =>
  performance.getEntriesByType("navigation")[0]?.type === "reload";

const byId = (items) => new Map(items.map((i) => [i.id, i]));
const isSame = (a, b) => {
  const sorted = (items) => [...items].sort((x, y) => x.id.localeCompare(y.id));
  return canonical(sorted(a)) === canonical(sorted(b));
};

/**
 * Make the changes between two versions of a list, `before` and `after`, to
 * `items`. Only the fields that differ are changed, so what another tab saved
 * in the meantime stays.
 */
function applyChanges(items, before, after) {
  const old = byId(before);
  const result = byId(items);
  for (const item of after) {
    const previous = old.get(item.id) ?? {};
    const changes = Object.keys({ ...previous, ...item })
      .filter((k) => canonical(item[k]) !== canonical(previous[k]))
      .map((k) => [k, item[k] ?? null]);
    if (changes.length)
      result.set(item.id, {
        ...(result.get(item.id) ?? item),
        ...Object.fromEntries(changes),
      });
    old.delete(item.id);
  }
  for (const id of old.keys()) result.delete(id);
  return [...result.values()];
}

/**
 * The lists a page shows.
 * - getters: for each list by name, the function that gets it with a token
 * - getToken(): an access token for the lists API
 * - $form: the page's <dialog>. The lists don't change under an open form, only
 *   once it closes.
 * - onChange(lists): called with all the lists, first when they are loaded and
 *   then when they change elsewhere, in another tab or in the API
 * - onError(error): called if the lists shown couldn't be loaded again
 */
export function createLists(options) {
  const { getters, getToken, $form, onChange, onError } = options;
  const names = Object.keys(getters);
  let shown = null;
  let loaded = {}; // From the API, not shown yet.

  async function loadFromApi(due) {
    const token = await getToken();
    await Promise.all(
      due.map(async (name) => {
        const text = readText(name);
        const loadedAt = Date.now();
        const items = await getters[name](token);
        loaded[name] = items;
        // If the stored list changed in the meantime, it may be newer. It may
        // also be gone, after signing out in another tab.
        if (readText(name) === text) write(name, { loadedAt, items });
      }),
    );
  }

  // Show the latest lists, if they differ from what is shown.
  function sync() {
    if (!shown || $form.open) return;
    const changed = names
      .map((name) => [name, read(name)?.items ?? loaded[name]])
      .filter(([name, items]) => items && !isSame(items, shown[name]));
    loaded = {};
    if (!changed.length) return;
    shown = { ...shown, ...Object.fromEntries(changed) };
    onChange(shown);
  }

  addEventListener("storage", sync);
  // A page from the back/forward cache missed those events.
  addEventListener("pageshow", (e) => e.persisted && sync());
  $form.addEventListener("close", sync);

  return {
    /** Show the stored lists, if any, and load those that are too old. */
    async load() {
      const stored = names.map((name) => [name, read(name)]);
      const due = stored
        .filter(
          ([, list]) =>
            !list || isReload() || Date.now() - list.loadedAt > MAX_AGE,
        )
        .map(([name]) => name);
      if (stored.every(([, list]) => list)) {
        shown = Object.fromEntries(stored.map(([n, list]) => [n, list.items]));
        onChange(shown);
        if (due.length) loadFromApi(due).then(sync).catch(onError);
        return;
      }
      await loadFromApi(due);
      shown = Object.fromEntries(
        stored.map(([name, list]) => [
          name,
          read(name)?.items ?? loaded[name] ?? list.items,
        ]),
      );
      loaded = {};
      onChange(shown);
    },
    /** Store changes saved on this page, given the new version of the lists. */
    update(changes) {
      for (const [name, items] of Object.entries(changes)) {
        const list = read(name);
        if (list)
          write(name, {
            ...list,
            items: applyChanges(list.items, shown[name], items),
          });
        delete loaded[name];
      }
      shown = { ...shown, ...changes };
    },
  };
}
