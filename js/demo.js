// Demo for reviewers (app_plan.md §28): index.html?demo opens the results screen of a fixed
// example game for Zürich, with the question box and the three levels of study information,
// so that the ethics commission can look at them without playing first (user, 2026-12-01).
// Nothing is sent and nothing is stored in the browser in this mode (settings.js demo,
// js/events.js, js/survey.js); without ?demo this file is not used.
//
// The five rounds are fixed: one image per continent from Zürich's analogue regions and a
// plausible guess for each. The points and the climate comparison are calculated as in a real
// game (play.js), from the same data. If Google no longer has one of the images, another image
// of the same region is used, else the round is left out (as in real games).

import { t } from "./i18n.js";
import { loadCell, loadBundlePanoramas, loadPool, loadRegions, loadBundle, regionAt } from "./data.js";
import { loadGoogleMaps } from "./google.js";
import { climateOfGuess } from "./climate.js";
import { panoramaExists, distanceKm, MAX_POINTS, SCALE_KM } from "./play.js";

// The place: Zürich (ZH), the point of the place search.
const PLACE = { name: "Zürich (ZH)", lon: 8.5417, lat: 47.3769 };

// The rounds: panorama (with its region, for a replacement) and the guess.
const ROUNDS = [
  { pano_id: "_9NxSMyF2_9pYVdmnJqI-Q", region_id: 3281, guess: { lat: 37.6, lon: -99.3 } },  // Nebraska; guess in Kansas
  { pano_id: "mlQ-5ldtWFb6m0mqyPrWxg", region_id: 833, guess: { lat: 45.1, lon: 10.6 } },    // Serbia; guess in the Po Valley
  { pano_id: "r95vvk4XICvEGllTH5qFPA", region_id: 1081, guess: { lat: 39.4, lon: -3.9 } },   // South Africa; guess in Spain
  { pano_id: "8QWwp5TX7GZyufJMAG9w3Q", region_id: 3856, guess: { lat: -33.2, lon: 147.0 } }, // Argentina; guess in Australia
  { pano_id: "0KIkzo8tMiwdcWH1AdsHXg", region_id: 211, guess: { lat: 40.9, lon: 33.6 } }     // Krasnodar; guess in Turkey
];

// Build the place and the finished game, as play.js hands them to the results screen.
// Returns { place, game }, or null if the data could not be loaded.
export async function loadDemoGame() {
  try {
    const cellResult = await loadCell(PLACE.lon, PLACE.lat);
    const cell = cellResult.cell;
    const [positions, pool, regions, bundle, google] = await Promise.all(
      [loadBundlePanoramas(cell.bundle), loadPool(), loadRegions(), loadBundle(cell.bundle), loadGoogleMaps()]);
    const panoramas = positions.map(position => pool(position));
    const place = { name: PLACE.name, phrase: t("place_in", { name: PLACE.name }), lon: PLACE.lon, lat: PLACE.lat,
                    cell: cell, panoramas: positions };

    // The panoramas of the rounds, checked at Google.
    const service = new google.maps.StreetViewService();
    const results = [];
    for (const round of ROUNDS) {
      const pano = await demoPanorama(round, panoramas, service);
      if (pano === null) continue;
      results.push(await demoResult(pano, round.guess, bundle));
    }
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

// The panorama of a round: the fixed one if Google still has it, else another one of the same
// region (the first that exists), else null.
async function demoPanorama(round, panoramas, service) {
  const fixed = panoramas.find(p => p.pano_id === round.pano_id);
  if (fixed !== undefined && await panoramaExists(service, fixed.pano_id)) return fixed;
  console.warn("Demo: panorama " + round.pano_id + " not available; using another one of its region");
  const sameRegion = panoramas.filter(p => p.region_id === round.region_id && p.pano_id !== round.pano_id);
  for (const candidate of sameRegion.slice(0, 10)) {
    if (await panoramaExists(service, candidate.pano_id)) return candidate;
  }
  return null;
}

// One round's result, calculated as in confirmGuess() of play.js.
async function demoResult(pano, guess, bundle) {
  const distance = distanceKm(guess.lat, guess.lon, pano.lat, pano.lon);
  const points = Math.round(MAX_POINTS * Math.exp(-distance / SCALE_KM));
  const climate = await climateOfGuess(bundle, guess.lon, guess.lat);
  const guessRegionId = await regionAt(guess.lon, guess.lat);
  return { pano: pano, guess: guess, distance: distance, points: points, climate: climate,
           guessRegionId: guessRegionId };
}
