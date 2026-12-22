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
  const attempts = {};
  const SEASON_TIMEOUT = 15000;   // ms; a stalled request rejects so Retry can try again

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
        tag.src = `${base}f1-${kind}-${season}.js` + (attempts[key] ? "?retry=" + attempts[key] : "");
        attempts[key] = (attempts[key] || 0) + 1;
        const fail = () => {
          clearTimeout(timer);
          tag.remove();
          delete pending[key];
          reject(new Error("season data unavailable"));
        };
        const timer = setTimeout(fail, SEASON_TIMEOUT);
        tag.onload = () => {
          if (F1[kind][season]) {
            clearTimeout(timer);
            resolve(F1[kind][season]);
          } else {
            fail();
          }
        };
        tag.onerror = fail;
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

  /* ---------- Table views (js/career-counter.js, js/race-chart.js) ---------- */

  // columns: [{ label, numeric, rowHeader }]; rows: arrays of text.
  F1.writeTable = function (table, caption, columns, rows) {
    table.caption.textContent = caption;
    const headRow = document.createElement("tr");
    columns.forEach((column) => {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = column.label;
      if (column.numeric) {
        cell.className = "is-number";
      }
      headRow.appendChild(cell);
    });
    table.tHead.replaceChildren(headRow);
    const body = document.createDocumentFragment();
    rows.forEach((row) => {
      const line = document.createElement("tr");
      row.forEach((text, index) => {
        const column = columns[index];
        const cell = document.createElement(column.rowHeader ? "th" : "td");
        if (column.rowHeader) {
          cell.scope = "row";
        }
        if (column.numeric) {
          cell.className = "is-number";
        }
        cell.textContent = String(text);
        line.appendChild(cell);
      });
      body.appendChild(line);
    });
    table.tBodies[0].replaceChildren(body);
  };

  F1.openTableHeight = function (frame) {
    let extra = 0;
    frame.querySelectorAll(".f1-table-view.is-open").forEach((view) => { extra += view.offsetHeight; });
    return extra;
  };

  // Always readable by screen readers; the toggles only show it.
  F1.setUpTableToggle = function (view, toggles) {
    const scrollBox = view.querySelector(".f1-table-scroll");
    const labels = toggles.map((toggle) => toggle.textContent);
    if (!view.id) {
      view.id = "f1-table-" + Math.random().toString(36).slice(2, 8);
    }
    toggles.forEach((toggle) => {
      toggle.setAttribute("aria-controls", view.id);
      toggle.addEventListener("click", () => {
        const isOpen = !view.classList.contains("is-open");
        view.classList.toggle("is-open", isOpen);
        toggles.forEach((each, index) => {
          each.setAttribute("aria-expanded", String(isOpen));
          each.textContent = isOpen ? "Hide table" : labels[index];
        });
        if (scrollBox) {
          scrollBox.tabIndex = isOpen ? 0 : -1;
        }
        if (window.Site && window.Site.measureNow) {
          window.Site.measureNow();
        }
      });
    });
  };

  // .f1-strip: keyboard focus scrolls clear of the fade (scroll-padding).
  document.addEventListener("focusin", (event) => {
    const target = event.target;
    const strip = target.closest ? target.closest(".f1-strip") : null;
    if (!strip || strip.scrollWidth <= strip.clientWidth || !target.matches(":focus-visible")) {
      return;
    }
    const style = getComputedStyle(strip);
    const item = target.getBoundingClientRect();
    const area = strip.getBoundingClientRect();
    const clearLeft = area.left + (parseFloat(style.scrollPaddingLeft) || 0);
    const clearRight = area.right - (parseFloat(style.scrollPaddingRight) || 0);
    if (item.left < clearLeft) {
      strip.scrollLeft -= clearLeft - item.left;
    } else if (item.right > clearRight) {
      strip.scrollLeft += item.right - clearRight;
    }
  });

})();
