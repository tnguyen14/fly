import { forgetLists } from "./cache.js";
import { LISTS_API } from "./flights.js";

// Sign-in with Auth0 (tridnguyen.auth0.com).
// The Auth0 SDK is loaded only when a page asks for it, so pages without
// sign-in (airports, miles) don't download it.

// Client ID of the "Auth" SPA application in the tridnguyen.auth0.com tenant.
const clientId = "IxcfVZqCVF9b5FS2NVVnElOeBnoNG02Z";

// Every section uses one callback and logout URL: the site root
// (https://tridnguyen.com/fly/). The root page finishes the redirect and sends
// the user back to the page they came from, so new sections need no Auth0
// changes.
const BASE = import.meta.env.BASE_URL;
const AUTH_HOME = new URL(BASE, location.origin).href;
const LOGOUT_RETURN_KEY = "fly-auth-logout-return";

let clientPromise;
function getClient() {
  clientPromise ||= import("@tridnguyen/auth/spa").then(
    ({ default: createAuth }) =>
      createAuth({
        clientId,
        authorizationParams: {
          redirect_uri: AUTH_HOME,
          // Tokens are for the lists API, where flights are stored.
          audience: LISTS_API,
          scope: "openid profile email",
        },
      }),
  );
  return clientPromise;
}

const currentPath = () => location.pathname + location.search + location.hash;

// Only send users back to pages on this site, under the base path.
function safeReturnPath(path) {
  if (!path) return null;
  try {
    const url = new URL(path, location.origin);
    if (url.origin === location.origin && url.pathname.startsWith(BASE)) {
      return url.pathname + url.search + url.hash;
    }
  } catch (e) {}
  return null;
}

/**
 * For pages that need sign-in. Resolves to { user, login, logout, getToken };
 * `user` is null when signed out. login() and logout() return to the current
 * page. getToken({ fresh }) returns an access token for the lists API;
 * `fresh` skips the cached token.
 */
export async function initAuth() {
  const client = await getClient();
  const user = (await client.isAuthenticated())
    ? (await client.getUser()) || {}
    : null;
  if (!user) forgetLists();
  return {
    user,
    getToken: ({ fresh = false } = {}) =>
      client.getTokenSilently(fresh ? { cacheMode: "off" } : {}),
    // Temporary, for credits/split-flights.js: a token for the sheets API. Call
    // it straight from a click, or browsers block the popup. Asking silently
    // could end the session where cookies are blocked.
    getTokenWithPopup: (audience) =>
      client.getTokenWithPopup({ authorizationParams: { audience } }),
    login: () =>
      client.loginWithRedirect({ appState: { returnTo: currentPath() } }),
    logout: () => {
      forgetLists();
      try {
        sessionStorage.setItem(LOGOUT_RETURN_KEY, currentPath());
      } catch (e) {}
      return client.logout({ logoutParams: { returnTo: AUTH_HOME } });
    },
  };
}

/** True if this page load is coming back from Auth0 (login or logout). */
export function isAuthRedirect() {
  const q = new URLSearchParams(location.search);
  if (q.has("state") && (q.has("code") || q.has("error"))) return true;
  try {
    return !!sessionStorage.getItem(LOGOUT_RETURN_KEY);
  } catch (e) {
    return false;
  }
}

/**
 * For the root page. Finishes a login or logout redirect and sends the user
 * back to where they started. Returns true if it is navigating away.
 */
export async function handleAuthRedirect() {
  const q = new URLSearchParams(location.search);
  if (q.has("state") && (q.has("code") || q.has("error"))) {
    let to = null;
    try {
      const { appState } = await (await getClient()).handleRedirectCallback();
      to = safeReturnPath(appState?.returnTo);
    } catch (e) {
      console.error("Auth callback failed", e);
    }
    // Either way, drop ?code&state from the URL.
    location.replace(to || BASE);
    return true;
  }
  let pending = null;
  try {
    pending = sessionStorage.getItem(LOGOUT_RETURN_KEY);
    sessionStorage.removeItem(LOGOUT_RETURN_KEY);
  } catch (e) {}
  const to = safeReturnPath(pending);
  if (to) {
    location.replace(to);
    return true;
  }
  return false;
}
