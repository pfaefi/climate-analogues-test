// Play screen (app_plan.md §7, §10): five rounds for the chosen place. Each round shows a
// Street View panorama from the place's analogue regions (where a summer like the place's
// 2026 is a normal summer); the player guesses the location on a world map.
// Points per round: 5,000 x exp(-distance / 2,000 km) (GeoGuessr-like, §7), plus up to 5,000
// climate points for how normal the place's summer 2026 is at the guessed place (§16, climate.js).
// Phone first: Street View fills the screen, the guess map opens as a panel from below;
// on wide screens the guess map stays small in the corner.
// All maps here are Google maps: Google's terms do not allow Street View next to another
// map provider (maps_and_imagery.md §4). Each map object is made once and reused, because
// every new map or panorama object counts as a (billed) load.

import { t, locale } from "./i18n.js";
import { loadGoogleMaps } from "./google.js";
import { loadPool, loadRegions, loadBundle, regionAt } from "./data.js";
import { sendEvent } from "./events.js";
import { shownImages, rememberGame } from "./memory.js";
import { climateOfGuess, climateDirection } from "./climate.js";

export const MAX_POINTS = 5000;
export const SCALE_KM = 2000;

let game = null;           // the running game
let streetView = null;     // Google objects, made once
let guessMap = null;
let guessMarker = null;
let revealMap = null;
let revealObjects = [];    // markers and line of the last reveal (removed before the next)
let onFinished = null;
let buttonsReady = false;

// Start a game for the chosen place. finished(game) is called after the last round.
export async function startPlay(place, finished) {
  onFinished = finished;
  if (!buttonsReady) setUpButtons();
  showLoading(true);

  let google, pool, regions, bundle;
  try {
    [google, pool, regions, bundle] = await Promise.all(
      [loadGoogleMaps(), loadPool(), loadRegions(), loadBundle(place.cell.bundle)]);
  } catch (error) {
    console.error(error);
    document.getElementById("play-loading").textContent = t("play_error");
    return;
  }

  const panoramas = place.panoramas.map(position => pool(position));
  const avoid = shownImages();
  let rounds = choosePanoramas(panoramas, bundle.regions, regions, window.APP_SETTINGS.rounds, avoid);
  // Panoramas that Google no longer has are replaced before the game starts (see
  // replaceMissingPanoramas); a round without any replacement is left out.
  rounds = await replaceMissingPanoramas(rounds, panoramas, bundle.regions, regions, avoid);
  if (rounds.length === 0) {
    document.getElementById("play-loading").textContent = t("play_no_images");
    return;
  }
  game = {
    place: place,
    regions: regions,
    bundle: bundle,
    rounds: rounds,
    roundIndex: 0,
    state: "guessing",      // "guessing" -> "revealed" -> next round; blocks double clicks
    results: []
  };
  // The drawn rounds in the browser console, so that a strange game can be checked later
  // (2026-10-27: a user saw three rounds from South Africa and the same image twice).
  console.info("Rounds drawn for " + place.name + " (bundle " + place.cell.bundle + "):\n" +
    game.rounds.map((p, k) => (k + 1) + ". " + regionName(p.region_id) + ", " + p.pano_id).join("\n"));
  rememberGame(place, game.rounds, regionName);
  showLoading(false);
  makeMaps();
  startRound();
  // For automatic tests in the browser only (settings.js: debug), never in normal use.
  if (window.APP_SETTINGS.debug) {
    window.appDebug = {
      game: () => game,
      streetView: () => streetView,
      guess: (lat, lon) => placeGuess(new google.maps.LatLng(lat, lon)),
      // A new draw of the rounds with the same rule, without playing them.
      draw: () => choosePanoramas(panoramas, bundle.regions, regions, window.APP_SETTINGS.rounds)
    };
  }
}


// ---------------------------------------------------------------------------------
// Choice of the five panoramas
// ---------------------------------------------------------------------------------

// Draw a region with probability proportional to sqrt(analogue area) x sqrt(number of its
// panoramas) (only regions with at least one panorama), then a random panorama in it.
// Weighting by area alone (method_decision.md §9a) made the single image of a large region
// come again and again; weighting by images alone favours the countries with many images
// (script 35, data_and_tests.md §27). This mixed weight halves the repeats. Each region at
// most once per game. Regions not in the bundle file (less than 25 km² of analogue area,
// data_and_tests.md §20) get the weight of 25 km².
// Images from different continents and far apart (user, 2026-11-05; app_plan.md §21): after
// each round, the weight of a region is multiplied by CONTINENT_FACTOR if its continent was
// already shown and by NEAR_FACTOR if it lies within SPREAD_KM of an image already shown;
// inside the chosen region, a panorama at least SPREAD_KM from those shown is taken where
// there is one. These are penalties, not fixed rules, so a bundle with images on one
// continent only still gets five rounds (script 45, data_and_tests.md §36: 3.9 instead of
// 2.6 continents per game; two images closer than 1000 km in 18 % instead of 91 % of the
// games). A region's position is the centre of its analogue cells (bundle file), else the
// median position of its panoramas.
// Images shown in earlier games in this browser (avoid) are left out, so that the same image
// does not come again soon (app_plan.md §14); when fewer regions than rounds are left, the
// memory is ignored for this game.
const CONTINENT_FACTOR = 0.2;
const NEAR_FACTOR = 0.1;
const SPREAD_KM = 1000;

// earlier: rounds already chosen (only when one round is drawn again to replace a missing
// panorama): their regions are left out and they count for the penalties; only the new
// rounds are returned.
function choosePanoramas(panoramas, bundleRegions, regionTable, count, avoid = new Set(), earlier = []) {
  const earlierRegions = new Set(earlier.map(pano => pano.region_id));
  panoramas = panoramas.filter(pano => !earlierRegions.has(pano.region_id));
  const fresh = panoramas.filter(pano => !avoid.has(pano.pano_id));
  if (new Set(fresh.map(pano => pano.region_id)).size >= count) panoramas = fresh;
  const byRegion = new Map();
  for (const pano of panoramas) {
    if (!byRegion.has(pano.region_id)) byRegion.set(pano.region_id, []);
    byRegion.get(pano.region_id).push(pano);
  }
  const fromBundle = new Map(bundleRegions.map(r => [r.region_id, r]));
  let candidates = [...byRegion.keys()].map(id => {
    const inBundle = fromBundle.get(id);
    const panos = byRegion.get(id);
    const region = regionTable.get(id);
    return {
      id: id,
      weight: Math.sqrt(inBundle ? inBundle.area_km2 : 25) * Math.sqrt(panos.length),
      continent: region ? region.continent : "unknown",
      lat: inBundle ? inBundle.lat : median(panos.map(p => p.lat)),
      lon: inBundle ? inBundle.lon : median(panos.map(p => p.lon))
    };
  });

  // chosen holds the earlier rounds first; only the rounds drawn here are returned.
  const chosen = [...earlier];
  const shownContinents = new Set();
  for (const pano of earlier) {
    const region = regionTable.get(pano.region_id);
    shownContinents.add(region ? region.continent : "unknown");
  }
  while (chosen.length < earlier.length + count && candidates.length > 0) {
    // Penalties for continents already shown and for regions near an image already shown.
    const weighted = candidates.map(c => {
      let weight = c.weight;
      if (shownContinents.has(c.continent)) weight *= CONTINENT_FACTOR;
      if (chosen.some(p => distanceKm(p.lat, p.lon, c.lat, c.lon) < SPREAD_KM)) weight *= NEAR_FACTOR;
      return { ...c, weight: weight };
    });
    const region = weightedPick(weighted);

    // A panorama of the region, far from the images shown where possible.
    let options = byRegion.get(region.id);
    const far = options.filter(o => chosen.every(p => distanceKm(p.lat, p.lon, o.lat, o.lon) >= SPREAD_KM));
    if (far.length > 0) options = far;
    chosen.push(options[Math.floor(Math.random() * options.length)]);
    shownContinents.add(region.continent);
    candidates = candidates.filter(c => c.id !== region.id);
  }
  return chosen.slice(earlier.length);
}

// Missing panoramas (user's test 2026-11-18, data_and_tests.md §38): Google sometimes publishes
// new captures again under new ids, so a few panorama ids of the pool no longer exist (above
// all images of 2026). Street View then shows a black image with the arrows of the previous
// round. Before the game starts, each drawn panorama is checked with Google's free metadata
// request (StreetViewService). A missing one is replaced by another panorama of the same
// region (one not yet in this game, preferably one not shown in earlier games); if the region
// has none left, by a panorama of another region, drawn with the same rule as the others. At
// most MAX_REPLACEMENTS tries per round; a round without a replacement is left out (the game
// then has fewer rounds, as for places with images from only a few regions). A failed check
// (no network, other errors) keeps the panorama: only "ZERO_RESULTS" counts as missing.
const MAX_REPLACEMENTS = 5;

async function replaceMissingPanoramas(rounds, panoramas, bundleRegions, regionTable, avoid) {
  const service = new google.maps.StreetViewService();
  const missing = new Set();
  const exists = await Promise.all(rounds.map(pano => panoramaExists(service, pano.pano_id)));
  const result = [...rounds];
  for (let k = 0; k < result.length; k += 1) {
    if (exists[k]) continue;
    const lost = result[k];
    missing.add(lost.pano_id);
    console.warn("Panorama " + lost.pano_id + " no longer exists at Google; drawing another one");
    // Try up to MAX_REPLACEMENTS candidates; the first one that exists replaces the round.
    let replacement = null;
    for (let tries = 0; tries < MAX_REPLACEMENTS; tries += 1) {
      const candidate = replacementPanorama(lost, result, panoramas, bundleRegions, regionTable, avoid, missing);
      if (candidate === null) break;                 // nothing left to draw
      if (await panoramaExists(service, candidate.pano_id)) {
        replacement = candidate;
        break;
      }
      missing.add(candidate.pano_id);
    }
    result[k] = replacement;                         // null: the round is left out
  }
  return result.filter(pano => pano !== null);
}

// Another panorama for a missing one: first from the same region, else from another region.
function replacementPanorama(lost, rounds, panoramas, bundleRegions, regionTable, avoid, missing) {
  const inGame = new Set(rounds.filter(p => p !== null).map(p => p.pano_id));
  const usable = panoramas.filter(p => !missing.has(p.pano_id) && !inGame.has(p.pano_id));
  let sameRegion = usable.filter(p => p.region_id === lost.region_id);
  const fresh = sameRegion.filter(p => !avoid.has(p.pano_id));
  if (fresh.length > 0) sameRegion = fresh;
  if (sameRegion.length > 0) return sameRegion[Math.floor(Math.random() * sameRegion.length)];
  // Another region: drawn like the other rounds, with their regions left out.
  const others = rounds.filter(p => p !== null && p !== lost);
  const drawn = choosePanoramas(usable, bundleRegions, regionTable, 1, avoid, others);
  return drawn.length > 0 ? drawn[0] : null;
}

// Does Google still have this panorama? Only a clear "ZERO_RESULTS" counts as no.
export function panoramaExists(service, panoId) {
  return new Promise(resolve => {
    service.getPanorama({ pano: panoId }, (data, status) => resolve(status !== "ZERO_RESULTS"));
  });
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function weightedPick(items) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}


// ---------------------------------------------------------------------------------
// Maps (made once per visit, reused in every round and game)
// ---------------------------------------------------------------------------------

function makeMaps() {
  if (streetView !== null) return;
  // Street View: no address, no road names (app_plan.md §7). Walking to the neighbouring
  // panoramas only if settings.js allows it (walking, app_plan.md §22); otherwise look around
  // only. No zoom buttons: zooming works with two fingers or the mouse wheel, and on phones
  // the buttons lay under «Wo bist du?» (user's test 2026-10-30).
  const walking = window.APP_SETTINGS.walking === true;
  streetView = new google.maps.StreetViewPanorama(document.getElementById("street-view"), {
    addressControl: false, showRoadLabels: false, linksControl: walking, clickToGo: walking,
    fullscreenControl: false, motionTracking: false, motionTrackingControl: false,
    enableCloseButton: false, panControl: false, zoomControl: false
  });
  guessMap = new google.maps.Map(document.getElementById("guess-map"), {
    center: { lat: 30, lng: 10 }, zoom: 1, minZoom: 1, streetViewControl: false,
    mapTypeControl: false, fullscreenControl: false, clickableIcons: false,
    draggableCursor: "crosshair", gestureHandling: "greedy"   // one finger moves the map on phones
  });
  guessMap.addListener("click", event => placeGuess(event.latLng));
  // Check that Street View really shows the drawn panorama; if Google shows another one
  // (or keeps the previous one), set it again, at most twice per round. Once the drawn
  // panorama was shown, a change comes from the player: allowed if walking is on; without
  // walking (e.g. arrow keys) the drawn panorama is set again.
  streetView.addListener("pano_changed", () => {
    if (game === null || game.state !== "guessing") return;
    const expected = game.rounds[game.roundIndex].pano_id;
    const shown = streetView.getPano();
    if (shown === expected) {
      game.panoShown = true;
      return;
    }
    if (game.panoShown) {
      if (!walking) streetView.setPano(expected);
      return;
    }
    if (game.panoRetries < 2) {
      console.warn("Street View shows " + shown + " instead of " + expected + "; set again");
      game.panoRetries += 1;
      streetView.setPano(expected);
    }
  });
  document.getElementById("walk-back").hidden = !walking;
  // A start view: a map created without centre and zoom in a hidden box sometimes loaded no
  // tiles when it was first shown, until the user zoomed (user's test 2026-11-02).
  revealMap = new google.maps.Map(document.getElementById("reveal-map"), {
    center: { lat: 30, lng: 10 }, zoom: 1,
    streetViewControl: false, mapTypeControl: false, fullscreenControl: false,
    clickableIcons: false, gestureHandling: "greedy"
  });
}


// ---------------------------------------------------------------------------------
// One round: Street View + guess map
// ---------------------------------------------------------------------------------

function startRound() {
  const pano = game.rounds[game.roundIndex];
  document.getElementById("play-round").textContent =
    t("play_round", { round: game.roundIndex + 1, rounds: game.rounds.length });
  document.getElementById("play-score").textContent = pointsText(totalPoints());
  document.getElementById("reveal-panel").hidden = true;

  game.panoRetries = 0;
  game.panoShown = false;
  // The panorama keeps the size of its box from when it was last visible. If the window
  // changed size in between (e.g. the results map in full screen, app_test_notes 29.10 point 6),
  // Street View drew only a small image in a corner; "resize" makes it measure its box again.
  google.maps.event.trigger(streetView, "resize");
  game.startPov = { heading: Math.random() * 360, pitch: 0 };
  streetView.setPano(pano.pano_id);
  streetView.setPov(game.startPov);
  streetView.setZoom(0);

  guessMap.setCenter({ lat: 30, lng: 10 });
  guessMap.setZoom(1);
  if (guessMarker !== null) guessMarker.setMap(null);
  guessMarker = null;
  const button = document.getElementById("guess-button");
  button.disabled = true;
  button.textContent = t("guess_choose");
  openGuessPanel(false);
}

function placeGuess(latLng) {
  if (guessMarker === null) {
    guessMarker = new google.maps.Marker({ position: latLng, map: guessMap });
  } else {
    guessMarker.setPosition(latLng);
  }
  const button = document.getElementById("guess-button");
  button.disabled = false;
  button.textContent = t("guess_confirm");
}

async function confirmGuess() {
  if (guessMarker === null || game.state !== "guessing") return;   // e.g. a double tap
  game.state = "revealed";
  const pano = game.rounds[game.roundIndex];
  const guess = guessMarker.getPosition();
  const distance = distanceKm(guess.lat(), guess.lng(), pano.lat, pano.lon);
  const points = Math.round(MAX_POINTS * Math.exp(-distance / SCALE_KM));
  // Climate points: how normal the place's summer 2026 is at the guessed place (§16).
  let climate;
  try {
    climate = await climateOfGuess(game.bundle, guess.lng(), guess.lat());
  } catch (error) {
    console.error(error);
    climate = { points: 0, failed: true };
  }
  // The region of the guess, named in the climate sentence (user, 2026-11-03).
  let guessRegionId = null;
  try {
    guessRegionId = await regionAt(guess.lng(), guess.lat());
  } catch (error) {
    console.error(error);
  }
  const result = { pano: pano, guess: { lat: guess.lat(), lon: guess.lng() }, distance: distance,
                   points: points, climate: climate, guessRegionId: guessRegionId };
  game.results.push(result);
  // For a possible analysis of what people think the analogues are (§10 point 5): the
  // guess rounded to 0.1 degree, the panorama and the distance; nothing about the person.
  sendEvent("guess_made", {
    bundle: game.place.cell.bundle, round: game.roundIndex + 1, pano_id: pano.pano_id, region_id: pano.region_id,
    guess_lat: Math.round(guess.lat() * 10) / 10, guess_lon: Math.round(guess.lng() * 10) / 10,
    distance_km: Math.round(distance), points: points, climate_points: climate.points
  });
  openGuessPanel(false);
  showReveal(result);
}

// Great-circle distance in km (haversine formula, as great_circle_km() in R/analogues.R).
export function distanceKm(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, a)));
}


// ---------------------------------------------------------------------------------
// Result of a round
// ---------------------------------------------------------------------------------

// Zoom the result map to the guess and the image location. The map box was hidden until just
// now, so the map first measures its box again ("resize", as for Street View) and the view is
// set only in the next frame, when the box has its size. If the map still shows no tiles after
// a few seconds (it stayed grey until the user zoomed, user's test 2026-11-02), one zoom step
// out and back makes it load them, as the user's own zoom did.
function showRevealView(bounds) {
  requestAnimationFrame(() => {
    google.maps.event.trigger(revealMap, "resize");
    revealMap.fitBounds(bounds, 50);
    let tilesLoaded = false;
    google.maps.event.addListenerOnce(revealMap, "tilesloaded", () => { tilesLoaded = true; });
    setTimeout(() => {
      if (tilesLoaded || document.getElementById("reveal-panel").hidden) return;
      const zoom = revealMap.getZoom();
      google.maps.event.addListenerOnce(revealMap, "idle", () => revealMap.setZoom(zoom));
      revealMap.setZoom(zoom - 1);
    }, 3000);
  });
}

function showReveal(result) {
  document.getElementById("reveal-panel").hidden = false;
  // Always start at the top of the text (the points), not where the last round was scrolled to.
  document.querySelector(".reveal-text").scrollTop = 0;
  for (const object of revealObjects) object.setMap(null);
  const truth = { lat: result.pano.lat, lng: result.pano.lon };
  const guess = { lat: result.guess.lat, lng: result.guess.lon };
  revealObjects = [
    new google.maps.Marker({ position: guess, map: revealMap, label: "?" }),
    new google.maps.Marker({ position: truth, map: revealMap, icon: truthIcon() }),
    new google.maps.Polyline({ path: [guess, truth], geodesic: true, map: revealMap,
                               strokeColor: "#b5400a", strokeWeight: 3 })
  ];
  const bounds = new google.maps.LatLngBounds();
  bounds.extend(guess);
  bounds.extend(truth);
  showRevealView(bounds);

  document.getElementById("reveal-distance").textContent =
    t("reveal_distance", { km: formatNumber(Math.round(result.distance)), points: pointsText(result.points) });
  document.getElementById("reveal-climate").textContent =
    t("reveal_climate_points", { points: pointsText(result.climate.points) });
  document.getElementById("reveal-climate-text").textContent = climateText(result);
  document.getElementById("reveal-place").textContent = t("reveal_place", {
    place: regionName(result.pano.region_id), date: formatDate(result.pano.date), home: game.place.phrase
  });
  document.getElementById("play-score").textContent = pointsText(totalPoints());
  const last = game.roundIndex + 1 === game.rounds.length;
  document.getElementById("next-button").textContent = last ? t("to_results") : t("next_round");
}

function nextRound() {
  if (game.state !== "revealed") return;                             // e.g. a double tap
  game.state = "guessing";
  game.roundIndex += 1;
  if (game.roundIndex < game.rounds.length) {
    startRound();
  } else {
    sendGameFinished();
    onFinished(game);
  }
}

function truthIcon() {
  return { path: google.maps.SymbolPath.CIRCLE, scale: 8, fillColor: "#1a9850", fillOpacity: 1,
           strokeColor: "white", strokeWeight: 2 };
}


// ---------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------

// "Ohio, Vereinigte Staaten" from the region table (names in the language of the app).
function regionName(regionId) {
  const region = game.regions.get(regionId);
  if (region === undefined) return "?";
  return region.name === region.country ? region.name : region.name + ", " + region.country;
}

// "2025-07" -> "Juli 2025" (month names from the language file).
function formatDate(date) {
  const [year, month] = String(date).split("-");
  if (!month) return year;
  return t("month_" + Number(month)) + " " + year;
}

function formatNumber(value) {
  return value.toLocaleString(locale());
}

// "1 Punkt", "1'237 Punkte"
function pointsText(points) {
  return points === 1 ? t("points_one") : t("points_many", { points: formatNumber(points) });
}

// The event at the end of a game, with the five rounds in it (ethics application, Anhang 2):
// without any game or device id, the single «guess_made» events cannot be put together to one
// game, so the rounds are sent here again, as one list per field in the order of the rounds
// (e.g. guess_lats [47.4, 44.8, ...]). Guesses rounded to 0.1 degree, as in «guess_made».
function sendGameFinished() {
  const results = game.results;
  sendEvent("game_finished", {
    bundle: game.place.cell.bundle,
    points: totalPoints(),
    pano_ids: results.map(r => r.pano.pano_id),
    region_ids: results.map(r => r.pano.region_id),
    guess_lats: results.map(r => Math.round(r.guess.lat * 10) / 10),
    guess_lons: results.map(r => Math.round(r.guess.lon * 10) / 10),
    distances_km: results.map(r => Math.round(r.distance)),
    round_points: results.map(r => r.points),
    round_climate_points: results.map(r => r.climate.points)
  });
}

// Distance points and climate points of all rounds so far.
function totalPoints() {
  return game.results.reduce((sum, r) => sum + r.points + r.climate.points, 0);
}

// The line below the climate points: "Ein normaler Sommer am Ort deines Tipps, verglichen mit
// deinem Sommer 2026 in Zürich (ZH): 1.8 °C kühler, 35 % feuchter." The comparison is with the
// place's own summer 2026 (the numbers of the results screen); differences below 0.5 °C or
// 10 % count as "about the same" (climateDirection in climate.js).
function climateText(result) {
  return climateSentence(result.climate, game.place, regionName(result.guessRegionId));
}

// The same sentence for any place (also used on the detail screen, js/detail.js). guessRegion:
// name of the region of the guess («Bayern, Deutschland»), or "?" / null if unknown.
export function climateSentence(climate, place, guessRegion = null) {
  if (climate.failed) return "";
  if (climate.sea) return t("reveal_climate_sea");
  if (climate.meanT === undefined) return t("reveal_climate_area");   // orange area without 8 km data

  const direction = climateDirection(climate, place.cell);
  let warmth = t("climate_same_t");
  if (direction.t === "warmer") warmth = t("climate_warmer", { value: formatDecimal(direction.differenceT) });
  if (direction.t === "cooler") warmth = t("climate_cooler", { value: formatDecimal(-direction.differenceT) });
  let wetness = t("climate_same_p");
  if (direction.p === "wetter") wetness = t("climate_wetter", { value: formatNumber(Math.round(direction.differenceP)) });
  if (direction.p === "drier") wetness = t("climate_drier", { value: formatNumber(Math.round(-direction.differenceP)) });
  const region = guessRegion === null || guessRegion === "?" ? "" : " (" + guessRegion + ")";
  let text = t("reveal_climate_compare", { warmth: warmth, wetness: wetness, home: place.phrase, region: region });
  if (climate.inArea) text += " " + t("reveal_climate_in_area");
  return text;
}

function formatDecimal(value) {
  return value.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function showLoading(loading) {
  const message = document.getElementById("play-loading");
  message.hidden = !loading;
  message.textContent = t("play_loading");
}

// On phones the guess map is a panel that opens from below; on wide screens it is always
// shown (the CSS decides; the class only matters on narrow screens).
function openGuessPanel(open) {
  document.getElementById("guess-panel").classList.toggle("open", open);
  document.getElementById("guess-backdrop").hidden = !open;   // a tap on the image closes the map
  // Google maps need to be told when their box changed size.
  if (open && guessMap !== null) google.maps.event.trigger(guessMap, "resize");
}

function setUpButtons() {
  buttonsReady = true;
  document.getElementById("guess-open").addEventListener("click", () => openGuessPanel(true));
  document.getElementById("guess-close").addEventListener("click", () => openGuessPanel(false));
  document.getElementById("guess-backdrop").addEventListener("click", () => openGuessPanel(false));
  document.getElementById("guess-button").addEventListener("click", confirmGuess);
  document.getElementById("next-button").addEventListener("click", nextRound);
  document.getElementById("walk-back").addEventListener("click", walkBack);
}

// «Zurück zum Start» (only with walking on): the drawn panorama and the first view again.
function walkBack() {
  if (game === null || game.state !== "guessing") return;
  streetView.setPano(game.rounds[game.roundIndex].pano_id);
  streetView.setPov(game.startPov);
  streetView.setZoom(0);
}
