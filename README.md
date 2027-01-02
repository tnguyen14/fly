# fly

Flight tools, published with GitHub Pages at
[tridnguyen.com/fly](https://tridnguyen.com/fly/):

- [Flights](https://tridnguyen.com/fly/) (the root page): for signed-in users
  only. Lists flight reservations from the lists API (`fly/trips`, fields in
  `docs/flights-data.md`) with a summary of flown ones. The search finds
  flights by PNR, airport or flight date, including cancelled ones. **Add
  flight** adds a reservation, and clicking a row edits or cancels it (`lib/editor.js`).
- [Credits](https://tridnguyen.com/fly/credits/) (`credits/`): for signed-in
  users only. Lists the transactions (`fly/transactions`) with their entries
  and the credits (`fly/credits`) they use and create, and what is left of the
  credits. The search finds transactions by ticket number, PNR, airport or
  flight date. Fields are in `docs/flight-credit-proposal.md`. **Add transaction**
  records the purchase of a listed flight, its refund, which also cancels the
  flight, or a transfer between accounts (`credits/transaction-form.js`).
- [Airport codes](https://tridnguyen.com/fly/airports/) (`airports/`): search
  by IATA code (`BOS`), ICAO code (`KBOS`), or part of an airport or city name.
- [Route miles](https://tridnguyen.com/fly/miles/) (`miles/`): miles between
  airport pairs.

Flights, credits and transactions are kept in the browser until you sign out
(`lib/cache.js`, using
[`@tridnguyen/client-cache`](https://github.com/tnguyen14/client-cache)), so
pages show them at once and open tabs stay in sync. Lists older than 5 minutes
are loaded again in the background when a page opens, and so are all of them
when it's reloaded.

Searches are kept in the query string, so a view can be linked:
`https://tridnguyen.com/fly/airports/?q=BOS`. Shared code (fonts, styles,
airport data) is in `lib/common.js`.

## Data

Airports come from [OurAirports](https://ourairports.com/data/) open data
(public domain, community-maintained) and are stored in `airports.json`, which
is bundled into the page. `scripts/pull-data.js` keeps airports that have an
IATA code and scheduled airline service, and drops closed airports and
heliports. Each pull stamps `pulledAt`, shown on the page as "Data pulled".

To refresh the data, run the **Pull airport data** workflow (Actions tab → Run
workflow). It commits `airports.json` and deploys. Or run it locally:

```sh
npm run pull
```

## Route miles

Pairs are hand-written in `miles/miles.json`:

```json
[{ "from": "BOS", "to": "SGN", "miles": 8700 }]
```

`from` and `to` are IATA codes, and a pair counts once in either direction.
The page draws every pair on a world map (`miles/map.js`: `d3-geo` with
country outlines from `world-atlas`, bundled with the site, so no map service)
as great-circle routes.
The page checks each entry when it loads: an entry with a code that isn't in
`airports.json`, `miles` that isn't a positive whole number, a misspelled
field, or a pair listed twice is left out of the list and shown at the top of
the page with what to fix.

## Auth setup

Sign-in uses the "Auth" SPA application in Auth0 (`tridnguyen.auth0.com`),
with its client ID in `lib/auth.js`. It requests access tokens for the lists
API (audience `https://lists.cloud.tridnguyen.com`), where the Flights page
reads and saves flights in the `fly/trips` list. The account menu on the Flights page shows
the current token, for trying out API calls. Its settings need:

- Allowed Callback URLs and Allowed Logout URLs: `https://tridnguyen.com/fly/`
- Allowed Web Origins: `https://tridnguyen.com`

The site root is the callback and logout page for every section: it finishes
the redirect and sends you back to the page you came from, so new sections
need no Auth0 changes. For local sign-in, also add `http://localhost:4006/`
(callback and logout) and `http://localhost:4006` (web origin).

Sign-in only hides content in the browser; the page code is public. Private
data must come from an API that checks the sign-in token.

## Development

```sh
npm install
npm run dev     # local dev server on port 4006
npm run build   # static output in dist/
```

Pushes to `main` build and deploy via GitHub Actions
(`.github/workflows/deploy.yml`). GitHub Pages must be set to deploy from
GitHub Actions (Settings → Pages → Source).
