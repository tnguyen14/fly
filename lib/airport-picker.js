import { airportHue, byIata, esc, searchAirports } from "./common.js";

// A form field for an airport in airports.json: type a code or city, then
// pick from the matches. The field's value is the airport's code.
const MAX_AIRPORTS = 8;

/** The field's HTML, for airportPicker() to set up. */
export const airportField = (label, name) => `
  <div class="field airport-field">
    <label class="field-label" for="editor-${name}">${label}</label>
    <div class="airport-box">
      <input id="editor-${name}" name="${name}" required autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Code or city" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="editor-${name}-list" />
      <span class="airport-value" aria-hidden="true" hidden></span>
    </div>
    <ul class="airport-options" id="editor-${name}-list" role="listbox" aria-label="${label}" hidden></ul>
  </div>`;

/**
 * Set up a field made by airportField(). Returns a function to call after
 * setting the input's value, to show the airport it names.
 */
export function airportPicker(field) {
  const $input = field.querySelector("input");
  const $value = field.querySelector(".airport-value");
  const $list = field.querySelector("ul");
  let matches = [];
  let active = 0;

  const close = () => {
    $list.hidden = true;
    $input.setAttribute("aria-expanded", "false");
    $input.removeAttribute("aria-activedescendant");
  };

  // While the field isn't being typed in, it shows the airport's pill and
  // city over the code.
  const sync = () => {
    const code = $input.value.trim().toUpperCase();
    const airport = byIata.get(code);
    if (airport) $input.value = code;
    $value.hidden = !airport;
    $value.innerHTML = airport
      ? `<span class="airport-pill" style="--hue: ${airportHue(code)}">${esc(code)}</span> <span class="city">${esc(airport[3] || airport[2])}</span>`
      : "";
  };

  const highlight = (i) => {
    active = i;
    [...$list.children].forEach((li, n) => {
      li.setAttribute("aria-selected", String(n === i));
      if (n === i) {
        $input.setAttribute("aria-activedescendant", li.id);
        li.scrollIntoView({ block: "nearest" });
      }
    });
  };

  const pick = (airport) => {
    $input.value = airport[0];
    close();
    sync();
    $input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  $input.addEventListener("focus", () => $input.select());
  $input.addEventListener("input", () => {
    matches = searchAirports($input.value).slice(0, MAX_AIRPORTS);
    $list.innerHTML = matches
      .map(
        ([code, , name, city], i) =>
          `<li id="${$list.id}-${i}" role="option"><span class="airport-pill" style="--hue: ${airportHue(code)}">${esc(code)}</span><span>${esc(city || name)}<small>${esc(name)}</small></span></li>`,
      )
      .join("");
    if (!matches.length) return close();
    $list.hidden = false;
    $input.setAttribute("aria-expanded", "true");
    highlight(0);
  });
  $input.addEventListener("keydown", (e) => {
    if ($list.hidden) return;
    if (e.key === "ArrowDown") highlight((active + 1) % matches.length);
    else if (e.key === "ArrowUp")
      highlight((active + matches.length - 1) % matches.length);
    else if (e.key === "Enter") pick(matches[active]);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  $input.addEventListener("blur", () => {
    close();
    sync();
  });
  // Keep the focus in the input, so blur doesn't close the list first.
  $list.addEventListener("mousedown", (e) => e.preventDefault());
  $list.addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (li) pick(matches[[...$list.children].indexOf(li)]);
  });
  return sync;
}
