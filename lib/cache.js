// Keeps the lists loaded from the lists API while switching between pages, so
// each page doesn't load them again. They are kept for the browser tab only,
// and loaded again after a few minutes or when the page is reloaded, to pick up
// changes made elsewhere.

const PREFIX = "fly-list-";
const MAX_AGE = 5 * 60 * 1000;

function read(name) {
  try {
    return JSON.parse(sessionStorage.getItem(PREFIX + name));
  } catch (e) {
    return null;
  }
}

function write(name, entry) {
  try {
    sessionStorage.setItem(PREFIX + name, JSON.stringify(entry));
  } catch (e) {
    // Without room for the new version, don't leave an old one.
    forget(name);
  }
}

function forget(name) {
  try {
    sessionStorage.removeItem(PREFIX + name);
  } catch (e) {}
}

const isReload = () =>
  performance.getEntriesByType("navigation")[0]?.type === "reload";

/** The kept list, or the one from load() if there is none or it's too old. */
export async function loadList(name, load) {
  const kept = read(name);
  if (kept && !isReload() && Date.now() - kept.loadedAt < MAX_AGE)
    return kept.items;
  const loadedAt = Date.now();
  const items = await load();
  write(name, { loadedAt, items });
  return items;
}

/** Keep a list changed on this page. It is still as old as when it loaded. */
export function updateList(name, items) {
  const kept = read(name);
  if (kept) write(name, { ...kept, items });
}

/** Forget every list, when signing out. */
export const forgetLists = () =>
  ["flights", "credits", "transactions"].forEach(forget);
