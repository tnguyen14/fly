// Helpers that turn values into what a table cell shows (dates, dollars,
// airport, airline and travel type), shared by the Flights and Credits pages.
import { airportHue, esc } from "./common.js";
import { TRAVEL_ICONS, TRAVEL_TYPES } from "./flights.js";

// YYYY-MM-DD -> MM/DD/YY, e.g. 2027-01-01 -> 01/01/27.
export function formatDate(iso) {
  const m = String(iso ?? "").match(/^\d{2}(\d{2})-(\d{2})-(\d{2})$/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : String(iso ?? "");
}

export const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
export const dollars = (cents) => (cents ?? 0) / 100;

// From and To are shown together as one Route column: an airport pill for
// each code, with an arrow between, e.g. [BOS] → [LGA].
export function route(f) {
  return [f.from, f.to]
    .filter(Boolean)
    .map(
      (code) =>
        `<span class="airport-pill" style="--hue: ${airportHue(code)}">${esc(code)}</span>`,
    )
    .join(`<span class="route-arrow" aria-label="to">→</span>`);
}

// Airline shows as a colored pill, in a color inspired by the airline's
// brand: [hue, saturation], where saturation 1 is full color and lower is
// grayer. Codes not listed get a hue picked from their letters, so they stay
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

export function airlinePill(code) {
  if (!code) return "";
  const [hue, sat] = airlineColor(code);
  return `<span class="pill" style="--hue: ${hue}; --sat: ${sat}">${esc(code)}</span>`;
}

// Travel type shows as an emoji, with the word on hover and for screen
// readers. Other values show as text.
export const travelLabel = (value) =>
  TRAVEL_TYPES[value] ?? String(value ?? "");

export function travelType(value) {
  const icon = TRAVEL_ICONS[value];
  const label = esc(travelLabel(value));
  return icon
    ? `<span class="icon" title="${label}" role="img" aria-label="${label}">${icon}</span>`
    : label;
}

// Older years start collapsed, in the flights and transactions tables and the Flown
// summary.
// The previous year stays open through February, while the new year has
// only a few flights. Groups that aren't years (Upcoming) start open.
export function yearStartsOpen(title) {
  const year = Number(title);
  if (!Number.isInteger(year)) return true;
  const now = new Date();
  return year >= now.getFullYear() - (now.getMonth() < 2 ? 1 : 0);
}
