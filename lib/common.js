import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";
import "../style.css";
import data from "../airports.json";

// Each airport is [iata, icao, name, city, country, type, lat, lon].
export const airports = data.airports;
export const byIata = new Map(airports.map((a) => [a[0], a]));
export const pulledAt = data.pulledAt;
export const source = data.source;

export const $ = (id) => document.getElementById(id);

// Airport codes show as soft pills (class "airport-pill" in style.css), one
// hue per airport on every page: set ones for the most frequent airports,
// and one picked from the letters for the rest.
const AIRPORT_HUES = {
  BOS: 20, // terracotta
  LAX: 42, // amber
  ATL: 65, // gold
  AMS: 88, // olive
  DTW: 110, // lime
  EWR: 132, // green
  SEA: 155, // sea green
  SIN: 178, // jade
  LGA: 200, // teal blue
  DAD: 222, // sky
  LHR: 245, // blue
  JFK: 268, // indigo
  HND: 290, // violet
  MSP: 312, // purple
  YYZ: 335, // magenta
  SGN: 358, // rose
};

export function airportHue(code) {
  if (code in AIRPORT_HUES) return AIRPORT_HUES[code];
  let h = 0;
  for (const c of code) h = (h * 37 + c.charCodeAt(0)) % 360;
  return h;
}

// Lowercase and strip accents, so "sao paulo" matches "São Paulo".
export const norm = (s) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const airportText = airports.map((a) => norm(`${a[2]} ${a[3]} ${a[4]}`));

/**
 * Airports matching a code, or part of a name, city or country. Exact code
 * matches first, then code prefixes, then the rest.
 */
export function searchAirports(raw) {
  const q = raw.trim();
  if (!q) return [];
  const upper = q.toUpperCase();
  const n = norm(q);
  const hits = [];
  airports.forEach((a, i) => {
    let rank = -1;
    if (a[0] === upper || a[1] === upper) rank = 0;
    else if (a[0].startsWith(upper) || a[1].startsWith(upper)) rank = 1;
    else if (n.length >= 2 && airportText[i].includes(n)) rank = 2;
    if (rank >= 0) hits.push([rank, a]);
  });
  hits.sort((x, y) => x[0] - y[0] || x[1][0].localeCompare(y[1][0]));
  return hits.map((h) => h[1]);
}

export const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

export const formatDate = (iso) =>
  new Date(iso).toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

// Search text lives in the query string (?q=BOS) so views can be linked.
export function bindQuery(input, onChange) {
  input.value = new URLSearchParams(location.search).get("q") ?? "";
  input.addEventListener("input", () => {
    const url = new URL(location.href);
    const q = input.value.trim();
    if (q) url.searchParams.set("q", q);
    else url.searchParams.delete("q");
    history.replaceState(null, "", url);
    onChange();
  });
}
