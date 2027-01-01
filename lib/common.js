import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/400.css";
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

// Airlines show in a color inspired by their brand: [hue, saturation], where
// saturation 1 is full color and lower is grayer. Codes not listed get a hue picked from their letters, so they stay
// the same everywhere.
const AIRLINE_COLORS = {
  AA: [210, 0.15], // American: silver
  DL: [355, 1], // Delta: red
  UA: [228, 1], // United: navy blue
  B6: [205, 1], // JetBlue: sky blue
  AS: [170, 1], // Alaska: teal
  AC: [10, 0.45], // Air Canada: muted red
  CI: [330, 1], // China Airlines: plum blossom pink
  KE: [190, 1], // Korean Air: light cyan
  LH: [50, 1], // Lufthansa: yellow
  NH: [245, 1], // ANA: indigo blue
  SQ: [38, 1], // Singapore: gold
  BA: [265, 0.6], // British Airways: muted blue-violet
  HA: [290, 1], // Hawaiian: purple
  OZ: [25, 1], // Asiana: orange
  VN: [150, 1], // Vietnam Airlines: jade green
  AF: [220, 0.7], // Air France: navy
  AM: [215, 0.45], // Aeromexico: gray blue
};

export function airlineColor(code) {
  if (code in AIRLINE_COLORS) return AIRLINE_COLORS[code];
  let h = 0;
  for (const c of code) h = (h * 31 + c.charCodeAt(0)) % 360;
  return [h, 1];
}

// Lowercase and strip accents, so "sao paulo" matches "São Paulo".
export const norm = (s) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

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
  // The button that clears it, on pages that have one.
  const $clear = input.parentElement.querySelector(".search-clear");
  $clear?.addEventListener("click", () => {
    input.value = "";
    input.dispatchEvent(new Event("input"));
    input.focus();
  });
}
