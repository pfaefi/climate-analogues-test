// The app: three screens (start, play, results; app_plan.md §10) and the detail screen of the
// results (js/detail.js). Only one is visible at a time.

import { loadTexts, fillTexts, t, chooseLanguage, switchLanguage } from "./i18n.js";
import { initStart, refreshStartMap } from "./start.js";
import { startPlay } from "./play.js";
import { showResultsScreen } from "./results.js";
import { showDetailScreen } from "./detail.js";
import { showSurveyBox } from "./survey.js";
import { sendEvent } from "./events.js";
import { offerLogDownload, countGame } from "./memory.js";
import { initPages } from "./pages.js";
import { drawBanner } from "./banner.js";
import { loadDemoGame } from "./demo.js";

let currentPlace = null;      // the place of the last game or results (for «Nochmals spielen»)
let currentGame = null;       // the last game (null if skipped), for the detail screen
let currentScreen = "start";  // the visible screen (a text page returns to it)

function showScreen(name) {
  currentScreen = name;
  document.body.dataset.screen = name;     // CSS: the language dropdown only on the start screen
  for (const screen of document.querySelectorAll(".screen")) {
    screen.hidden = screen.id !== "screen-" + name;
  }
  // The play screen fills the whole window; the page itself must not scroll then.
  document.body.classList.toggle("playing", name === "play");
  window.scrollTo(0, 0);
  if (name === "start") refreshStartMap();
}

// «Anderen Ort wählen» and «Abbrechen»: back to the start screen, but scrolled down to the
// search field and the map, past the introduction that the player has already read
// (user, 2026-10-30).
function backToSearch() {
  showScreen("start");
  const search = document.querySelector("#screen-start .search");
  const band = document.getElementById("stripes-band").offsetHeight;   // stays on top of the window
  window.scrollTo(0, search.getBoundingClientRect().top + window.scrollY - band - 12);
}

// «Spielen»: the five rounds, then the results. The finished game is counted on this device
// (for the question box, app_plan.md §24b).
async function startGame(place) {
  currentPlace = place;
  sendEvent("game_started", { bundle: place.cell.bundle });
  showScreen("play");
  startPlay(place, game => {
    game.gamesOnDevice = countGame();
    showResults(place, game);
  });
}

// «Resultate im Detail» and back to the results, scrolled to the button that opened it.
// The game remembers that the detail screen was opened (sent with the question box answers).
function showDetail() {
  sendEvent("detail_shown", { bundle: currentPlace.cell.bundle, after_game: currentGame !== null });
  if (currentGame !== null) currentGame.detailShown = true;
  showScreen("detail");
  showDetailScreen(currentPlace, currentGame);
}

function backToResults(event) {
  if (event) event.preventDefault();
  showScreen("results");
  document.getElementById("detail-button").scrollIntoView({ block: "center" });
}

// Results screen; game is null when the game was skipped. The question box below the world
// map appears only after a played game (and if switched on in settings.js).
function showResults(place, game = null) {
  currentPlace = place;
  currentGame = game;
  sendEvent("results_shown", { bundle: place.cell.bundle, after_game: game !== null });
  showScreen("results");
  showResultsScreen(place, game);
  showSurveyBox(place, game);
}

// The language dropdown at the top right of the start screen (app_plan.md §27): one option per
// language of settings.js, shown as «DE», «FR», ...; a change reloads the app in that language.
// Hidden while only one language is offered.
function initLanguageChoice() {
  const select = document.getElementById("language-select");
  const languages = window.APP_SETTINGS.languages;
  if (languages.length < 2) return;
  for (const language of languages) {
    const option = document.createElement("option");
    option.value = language;
    option.textContent = language.toUpperCase();
    select.append(option);
  }
  select.value = window.APP_SETTINGS.language;
  select.setAttribute("aria-label", t("language_choice"));
  select.addEventListener("change", () => switchLanguage(select.value));
  select.hidden = false;
}

async function main() {
  // Demo for reviewers: hide the start screen at once, before the texts are loaded.
  if (window.APP_SETTINGS.demo) showScreen("demo");
  // The language first: the other modules read it (texts, region names, Google, search).
  window.APP_SETTINGS.language = chooseLanguage();
  document.documentElement.lang = window.APP_SETTINGS.language;
  await loadTexts(window.APP_SETTINGS.language);
  document.title = t("page_title");
  fillTexts();
  initLanguageChoice();
  drawBanner();
  initStart(startGame, place => showResults(place));
  for (const button of document.querySelectorAll(".back-to-start")) {
    button.addEventListener("click", backToSearch);
  }
  // The play screen's exit button shows only «✕» on phones: its name for screen readers.
  const exit = document.querySelector(".play-exit");
  exit.setAttribute("aria-label", t("play_exit"));
  exit.title = t("play_exit");
  document.getElementById("play-again").addEventListener("click", () => startGame(currentPlace));
  document.getElementById("detail-button").addEventListener("click", showDetail);
  document.getElementById("detail-back").addEventListener("click", backToResults);
  document.getElementById("detail-back-button").addEventListener("click", backToResults);
  initPages(showScreen, () => currentScreen);
  offerLogDownload();
  // index.html?demo: the results of the example game for Zürich (js/demo.js), with a short
  // note instead of the start screen while it loads; if its data cannot be loaded, the start
  // screen follows.
  if (window.APP_SETTINGS.demo) {
    const demo = await loadDemoGame();
    if (demo !== null) {
      showResults(demo.place, demo.game);
      return;
    }
  }
  showScreen("start");
}

main();
