/*
 * f1-data.js
 * Loads one season of F1 data on demand for js/race-chart.js.
 * Each season is a plain script (data/f1-races-YYYY.js, written by
 * tools/build_f1_data.py) that adds itself to window.F1_DATA, so it loads from file:// too.
 * data/f1-index.js (every race) must be included as a normal <script> before this file.
 *
 * The data folder defaults to ../data/ next to this script; set data-f1-base on this
 * script's tag to put it somewhere else, e.g. <script src="js/f1-data.js" data-f1-base="/assets/f1/">.
 *
 * Shared with f1-viz-demo/js/f1-data.js; this copy is trimmed for the portfolio.
 */
(function () {
  "use strict";
  window.F1_DATA = window.F1_DATA || {};
  const F1 = window.F1_DATA;
  const script = document.currentScript;
  const base = (script && script.dataset.f1Base)
    || (script && script.src ? new URL("../data/", script.src).href : "data/");
  const pending = {};

  // kind: "races". Resolves with that season's object.
  F1.loadSeason = function (kind, season) {
    F1[kind] = F1[kind] || {};
    if (F1[kind][season]) {
      return Promise.resolve(F1[kind][season]);
    }
    const key = kind + season;
    if (!pending[key]) {
      pending[key] = new Promise((resolve, reject) => {
        const tag = document.createElement("script");
        tag.src = `${base}f1-${kind}-${season}.js`;
        tag.onload = () => {
          if (F1[kind][season]) {
            resolve(F1[kind][season]);
          } else {
            delete pending[key];
            reject(new Error(`${tag.src} loaded but added no data`));
          }
        };
        tag.onerror = () => {
          delete pending[key];
          reject(new Error(`Couldn't load ${tag.src}`));
        };
        document.head.appendChild(tag);
      });
    }
    return pending[key];
  };

  // Seasons present in the index, newest first, optionally only races with some data (a "has" bit).
  F1.seasons = function (hasBit) {
    const seasons = new Set();
    for (const race of F1.index || []) {
      if (!hasBit || (race.has & hasBit)) {
        seasons.add(race.season);
      }
    }
    return Array.from(seasons).sort((a, b) => b - a);
  };

  F1.racesIn = function (season, hasBit) {
    return (F1.index || []).filter((race) => race.season === season && (!hasBit || (race.has & hasBit)));
  };

  F1.HAS_PITS = 1;
  F1.HAS_NEUTRAL = 2;
})();
