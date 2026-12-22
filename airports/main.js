import {
  $,
  airportHue,
  airports,
  bindQuery,
  esc,
  formatDate,
  pulledAt,
  searchAirports,
  source,
} from "../lib/common.js";

const EXAMPLES = ["BOS", "JFK", "LHR", "SGN"];
const MAX_RESULTS = 60;

const $q = $("q");
const $list = $("list");
const $count = $("count");

$("src").innerHTML =
  `Data pulled <b>${formatDate(pulledAt)}</b> from ` +
  `<a href="https://ourairports.com/data/">OurAirports</a> · ` +
  `<a href="${esc(source)}">airports.csv</a>`;
$("foot").textContent =
  `${airports.length.toLocaleString()} airports with an IATA code and ` +
  `scheduled airline service, heliports excluded. OurAirports is ` +
  `community-maintained, so a few entries may be out of date.`;

function search(q) {
  if (!q) return airports.filter((a) => EXAMPLES.includes(a[0]));
  return searchAirports(q);
}

function row(a) {
  const [iata, icao, name, city, country, type, lat, lon] = a;
  const place = [city, country].filter(Boolean).join(", ");
  const map = `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
  return `<li>
    <div class="code airport-pill" style="--hue: ${airportHue(iata)}">${esc(iata)}</div>
    <div class="info">
      <div class="name">${esc(name)}</div>
      <div class="place">${esc(place)}</div>
      <div class="meta">
        <span>ICAO <b>${esc(icao || "—")}</b></span>
        <span class="tag">${esc(type)}</span>
        <a href="${map}" target="_blank" rel="noopener">${lat.toFixed(3)}, ${lon.toFixed(3)}</a>
      </div>
    </div>
  </li>`;
}

function render() {
  const q = $q.value.trim();
  const results = search(q);
  if (!q) $count.textContent = "Examples";
  else if (!results.length) $count.textContent = "";
  else
    $count.textContent =
      `${results.length.toLocaleString()} match${results.length > 1 ? "es" : ""}` +
      (results.length > MAX_RESULTS ? ` · showing first ${MAX_RESULTS}` : "");
  $list.innerHTML = results.length
    ? results.slice(0, MAX_RESULTS).map(row).join("")
    : `<li class="empty">No airport matches “${esc(q)}”. Check the code, or try part of the city name.</li>`;
}

bindQuery($q, render);

const $chips = $("chips");
$chips.innerHTML = ["BOS", "KLAX", "EGLL", "Tokyo", "Hanoi"]
  .map((c) => `<button class="chip" type="button">${c}</button>`)
  .join("");
$chips.addEventListener("click", (e) => {
  if (!e.target.matches(".chip")) return;
  $q.value = e.target.textContent;
  $q.dispatchEvent(new Event("input"));
});

render();
