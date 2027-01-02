// Keeps the lists loaded from the lists API in the browser, so a page shows
// them at once, and every tab shows a change saved in one of them.
import { clearCache, createCache } from "@tridnguyen/client-cache";

const PREFIX = "fly-list-";

/** Forget every list, when signed out. */
export const forgetLists = () => clearCache(PREFIX);

/**
 * The lists a page shows, as a cache from @tridnguyen/client-cache.
 * - getters: for each list by name, the function that gets it with a token
 * - getToken(): an access token for the lists API
 * - $form: the page's <dialog>. The lists don't change under an open form, only
 *   once it closes.
 * - onChange(lists), onError(error): as in createCache
 */
export function createLists({ getters, getToken, $form, onChange, onError }) {
  const cache = createCache({
    prefix: PREFIX,
    sources: Object.fromEntries(
      Object.entries(getters).map(([name, get]) => [
        name,
        async () => get(await getToken()),
      ]),
    ),
    onChange,
    onError,
    isBusy: () => $form.open,
  });
  $form.addEventListener("close", cache.sync);
  return cache;
}
