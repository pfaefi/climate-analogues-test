// Demo for reviewers (app_plan.md §28): index.html?demo opens the results screen of a fixed
// example game for Zürich, with the question box and the three levels of study information,
// so that the ethics commission can look at them without playing first (user, 2026-12-01).
// Nothing is sent and nothing is stored in the browser in this mode (settings.js demo,
// js/events.js, js/survey.js); without ?demo this file is not used. While the game is built,
// main.js shows a short note instead of the start screen.
//
// The five rounds are fixed: one image per continent from Zürich's analogue regions and a
// plausible guess for each. The points and the climate comparison are calculated as in a real
// game (play.js), from the same data. If Google no longer has one of the images, another image
// of the same region is used, else the round is left out (as in real games).
// For speed, the images' positions and dates are written here (from the Street View pool of
// script 28, 2026-12-01), and the five rounds are calculated at the same time; the whole pool
// (about 2 MB) is loaded only if an image has to be replaced.

import { t } from "./i18n.js";
import { loadCell, loadBundlePanoramas, loadPool, loadRegions, loadBundle, regionAt } from "./data.js";
import { loadGoogleMaps } from "./google.js";
import { climateOfGuess } from "./climate.js";
import { panoramaExists, distanceKm, MAX_POINTS, SCALE_KM } from "./play.js";

// The place: Zürich (ZH), the point of the place search.
const PLACE = { name: "Zürich (ZH)", lon: 8.5417, lat: 47.3769 };

// The rounds: the panorama as in the pool (id, position, date, region) and the guess.
const ROUNDS = [
  { pano: { pano_id: "_9NxSMyF2_9pYVdmnJqI-Q", lon: -100.537383, lat: 42.145207, date: "2026-09", region_id: 3281 },
    guess: { lat: 37.6, lon: -99.3 } },     // Nebraska; guess in Kansas
  { pano: { pano_id: "mlQ-5ldtWFb6m0mqyPrWxg", lon: 19.006534, lat: 45.386663, date: "2024-09", region_id: 833 },
    guess: { lat: 45.1, lon: 10.6 } },      // Serbia; guess in the Po Valley
  { pano: { pano_id: "r95vvk4XICvEGllTH5qFPA", lon: 26.526483, lat: -26.706868, date: "2026-02", region_id: 1081 },
    guess: { lat: 39.4, lon: -3.9 } },      // South Africa; guess in Spain
  { pano: { pano_id: "8QWwp5TX7GZyufJMAG9w3Q", lon: -64.295258, lat: -37.770027, date: "2024-03", region_id: 3856 },
    guess: { lat: -33.2, lon: 147.0 } },    // Argentina; guess in Australia
  { pano: { pano_id: "0KIkzo8tMiwdcWH1AdsHXg", lon: 39.163388, lat: 44.386228, date: "2013-07", region_id: 211 },
    guess: { lat: 40.9, lon: 33.6 } }       // Krasnodar; guess in Turkey
];

// Build the place and the finished game, as play.js hands them to the results screen.
// Returns { place, game }, or null if the data could not be loaded.
export async function loadDemoGame() {
  try {
    const cellResult = await loadCell(PLACE.lon, PLACE.lat);
    const cell = cellResult.cell;
    // The bundle's image list is needed only for «Nochmals spielen» (a normal game).
    const [positions, regions, bundle, google] = await Promise.all(
      [loadBundlePanoramas(cell.bundle), loadRegions(), loadBundle(cell.bundle), loadGoogleMaps()]);
    const place = { name: PLACE.name, phrase: t("place_in", { name: PLACE.name }), lon: PLACE.lon, lat: PLACE.lat,
                    cell: cell, panoramas: positions };

    // The five rounds at the same time: check the image at Google, then points and climate.
    const service = new google.maps.StreetViewService();
    const replacements = { positions: positions, panoramas: null };
    const rounds = await Promise.all(ROUNDS.map(async round => {
      const pano = await demoPanorama(round.pano, service, replacements);
      if (pano === null) return null;
      return demoResult(pano, round.guess, bundle);
    }));
    const results = rounds.filter(result => result !== null);
    if (results.length === 0) return null;

    const game = {
      place: place,
      regions: regions,
      bundle: bundle,
      rounds: results.map(result => result.pano),
      roundIndex: results.length,
      state: "finished",
      results: results,
      gamesOnDevice: 1,
      record: { previous: null, isNew: false },   // no record line, and the record is not changed
      demo: true
    };
    return { place: place, game: game };
  } catch (error) {
    console.error(error);
    return null;
  }
}

// Google sometimes takes several seconds to answer whether a panorama exists (measured
// 2026-12-01: 4 s for two of the five). The demo waits at most CHECK_MS; without an answer by
// then, the panorama counts as existing, as panoramaExists() counts every answer except a
// clear "ZERO_RESULTS". If it is gone after all, «Bild nochmals ansehen» says so.
const CHECK_MS = 1000;

function existsSoon(service, panoId) {
  const timeout = new Promise(resolve => setTimeout(() => resolve(true), CHECK_MS));
  return Promise.race([panoramaExists(service, panoId), timeout]);
}

// The panorama of a round: the fixed one if Google still has it, else another one of the same
// region from the pool (the first that exists), else null.
async function demoPanorama(fixed, service, replacements) {
  if (await existsSoon(service, fixed.pano_id)) return fixed;
  console.warn("Demo: panorama " + fixed.pano_id + " not available; using another one of its region");
  if (replacements.panoramas === null) {
    const pool = await loadPool();
    replacements.panoramas = replacements.positions.map(position => pool(position));
  }
  const sameRegion = replacements.panoramas.filter(p => p.region_id === fixed.region_id && p.pano_id !== fixed.pano_id);
  for (const candidate of sameRegion.slice(0, 10)) {
    if (await existsSoon(service, candidate.pano_id)) return candidate;
  }
  return null;
}

// One round's result, calculated as in confirmGuess() of play.js.
async function demoResult(pano, guess, bundle) {
  const distance = distanceKm(guess.lat, guess.lon, pano.lat, pano.lon);
  const points = Math.round(MAX_POINTS * Math.exp(-distance / SCALE_KM));
  const [climate, guessRegionId] = await Promise.all(
    [climateOfGuess(bundle, guess.lon, guess.lat), regionAt(guess.lon, guess.lat)]);
  return { pano: pano, guess: guess, distance: distance, points: points, climate: climate,
           guessRegionId: guessRegionId };
}
