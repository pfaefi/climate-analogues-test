// Texts of the app in one file per language (lang/<language>.json; app_plan.md §10, §27).
// t("key") returns the text; {name} placeholders are filled from the second argument:
//   t("play_title", { round: 2, rounds: 5 })  ->  "Runde 2 von 5"

let texts = {};

// Where a language chosen in the dropdown of the start screen is remembered (this browser only).
const LANGUAGE_KEY = "hitzesommer_language";

// Number and date formats per language (Swiss formats; Italian as in Italy, with a decimal
// comma like MeteoSvizzera, because it-CH writes a decimal point; English as in Britain).
const LOCALES = { de: "de-CH", fr: "fr-CH", it: "it-IT", en: "en-GB" };

// The language of this visit (app_plan.md §27), the first that applies:
// 1. ?lang=xx in the address (the dropdown reloads the page with it; also for shared links),
// 2. the language chosen earlier in this browser,
// 3. the browser's language, if the app has it,
// 4. German.
// Only languages listed in settings.js (languages) count.
export function chooseLanguage() {
  const offered = window.APP_SETTINGS.languages;
  const fromAddress = new URLSearchParams(window.location.search).get("lang");
  if (offered.includes(fromAddress)) return fromAddress;

  let remembered = null;
  try {
    remembered = window.localStorage.getItem(LANGUAGE_KEY);
  } catch (error) {
    // no local storage (e.g. blocked): just not remembered
  }
  if (offered.includes(remembered)) return remembered;

  const browserLanguages = navigator.languages || [navigator.language || ""];
  for (const browserLanguage of browserLanguages) {
    const code = browserLanguage.slice(0, 2).toLowerCase();     // "fr-CH" -> "fr"
    if (offered.includes(code)) return code;
  }
  return "de";
}

// The dropdown: remember the choice and reload the page in that language.
export function switchLanguage(language) {
  try {
    window.localStorage.setItem(LANGUAGE_KEY, language);
  } catch (error) {
    // not remembered; the address below still sets the language for this visit
  }
  const address = new URL(window.location.href);
  address.searchParams.set("lang", language);
  window.location.href = address.toString();
}

// Load the texts once, at start. German is always loaded first; the file of another language
// replaces its texts. A text that is missing in that file (or a missing file) stays German,
// so the app works while a translation is incomplete.
export async function loadTexts(language) {
  const german = await fetch("lang/de.json");
  texts = await german.json();
  if (language === "de") return;
  try {
    const response = await fetch("lang/" + language + ".json");
    if (response.ok) Object.assign(texts, await response.json());
  } catch (error) {
    console.error(error);
  }
}

// Locale for numbers and dates in the language of the app, e.g. "de-CH".
export function locale() {
  return LOCALES[window.APP_SETTINGS.language] || "de-CH";
}

// A text page (info.html, methods.html, about.html, study.html) in the language of the app:
// the translated copy is named with the language before ".html" (info.fr.html). Without a
// translated copy the German page is used.
export async function fetchPage(file) {
  const language = window.APP_SETTINGS.language;
  if (language !== "de") {
    try {
      const translated = await fetch(file.replace(/\.html$/, "." + language + ".html"));
      if (translated.ok) return translated;
    } catch (error) {
      // fall back to German below
    }
  }
  return fetch(file);
}

export function t(key, values = {}) {
  let text = texts[key];
  if (text === undefined) return "[" + key + "]";     // shows missing texts clearly
  for (const name in values) text = text.replaceAll("{" + name + "}", values[name]);
  return text;
}

// A place name with the mean elevation of its 1 km cell (the climate data belong to the cell,
// not to the exact point), used on the start card and the results:
// "Zürich (ZH)" -> "Zürich (ZH; 415 m ü. M.)"; a name without brackets gets its own:
// "Gewählter Punkt" -> "Gewählter Punkt (1520 m ü. M.)".
export function withElevation(name, elevation) {
  const height = t("elevation_short", { elevation: Math.round(elevation) });
  if (name.endsWith(")")) return name.slice(0, -1) + "; " + height + ")";
  return name + " (" + height + ")";
}

// Fill every element with a data-text attribute with its text (static parts of the page).
export function fillTexts(root = document) {
  for (const element of root.querySelectorAll("[data-text]")) {
    element.textContent = t(element.dataset.text);
  }
  for (const element of root.querySelectorAll("[data-placeholder]")) {
    element.placeholder = t(element.dataset.placeholder);
  }
}
