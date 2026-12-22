/*
 * race-chart.js
 * Q7: a lap-by-lap race chart. Every car's position after every lap of a Grand Prix,
 * 1996-2025, with pit stops (2011+) and safety car, VSC and red-flag laps (2018+).
 * Data: data/f1-index.js plus data/f1-races-YYYY.js, loaded through js/f1-data.js.
 *
 * Highlighted drivers (the podium to start with) are coloured; the driver buttons toggle
 * them, as many as you like. Each pick takes the next free colour slot (data-slot, --f1-1 ... --f1-8 in css/f1-viz.css);
 * past CHART.colours picks, colours repeat (the labels still name every line). Clear highlights
 * empties the picks. Story buttons (data-story-race) jump to a standout race. Dragging along the chart, or its arrow keys, moves to a lap; Replay draws the race
 * from the start. Hovering a line shows the driver.
 *
 * Shared with f1-viz-demo/js/race-chart.js; keep the two copies in sync.
 */
(function (Site) {
  "use strict";
  const { clamp } = Site;
  const F1 = window.F1_DATA;
  const panel = document.getElementById("f1-race-panel");
  if (!panel || !F1 || !F1.index || !F1.loadSeason) {
    return;
  }
  panel.hidden = false;

  /* ---------- Settings you can tweak ---------- */

  const CHART = {
    width: 1000,          // the widest viewBox; narrower panels get about one unit per CSS pixel
    narrow: 600,          // below this many CSS pixels wide, the phone layout
    rowHeight: 18,        // vertical space per position
    rowHeightNarrow: 15,
    top: 26,              // room for the safety-car labels
    bottom: 30,           // room for the lap axis
    left: 64,             // room for the grid labels
    right: 64,            // room for the finishing labels
    sideNarrow: 48,       // left and right room on a phone
    lapsPerSecond: 6,     // replay speed
    colours: 8,           // distinct highlight colours (--f1-1 ... --f1-8 in css/f1-viz.css), then they repeat
    keyStepShift: 5       // laps per arrow press with Shift
  };

  // The chart frame's width inside its padding (css/f1-viz.css frames it like the painter's chart): what the SVG fills.
  function contentWidth(element) {
    const style = getComputedStyle(element);
    return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  }

  /* ---------- Elements ---------- */

  const SVG_NS = "http://www.w3.org/2000/svg";
  const seasonSelect = document.getElementById("f1-race-season");
  const raceSelect = document.getElementById("f1-race-select");
  const playButton = document.getElementById("f1-race-play");
  const lapReadout = document.getElementById("f1-race-lap");
  const chart = document.getElementById("f1-race-chart");
  const driverList = document.getElementById("f1-race-drivers");
  const note = document.getElementById("f1-race-note");
  const storyButtons = Array.from(panel.querySelectorAll("[data-story-race]"));
  const clearButton = document.getElementById("f1-race-clear");
  const tableView = document.getElementById("f1-race-table-view");
  const table = document.getElementById("f1-race-table");
  const tableNote = document.getElementById("f1-race-table-note");
  const statusLine = document.getElementById("f1-race-status");
  const retryButton = document.createElement("button");
  retryButton.type = "button";
  retryButton.className = "f1-text-button";
  retryButton.textContent = "Retry race data";
  retryButton.hidden = true;
  note.parentElement.after(retryButton);
  retryButton.addEventListener("click", () => showRace(Number(retryButton.dataset.race), pendingOptions));

  function svgElement(name, attributes, parent) {
    const element = document.createElementNS(SVG_NS, name);
    Object.keys(attributes || {}).forEach((key) => element.setAttribute(key, attributes[key]));
    if (parent) {
      parent.appendChild(element);
    }
    return element;
  }

  // The SVG is built once; each race redraws its groups, so the scrub area stays the same element.
  const svg = svgElement("svg", { class: "f1-race-svg", "aria-hidden": "true", focusable: "false" }, chart);
  const clipRect = svgElement("rect", { x: "0", y: "0", height: "0", width: "0" },
    svgElement("clipPath", { id: "f1-race-reveal" }, svgElement("defs", {}, svg)));
  const plotArea = svgElement("rect", { class: "f1-race-plot" }, svg);
  const bandLayer = svgElement("g", { class: "f1-race-bands" }, svg);
  const axisLayer = svgElement("g", { class: "f1-race-axis" }, svg);
  const lineLayer = svgElement("g", { class: "f1-race-lines", "clip-path": "url(#f1-race-reveal)" }, svg);
  const markLayer = svgElement("g", { class: "f1-race-marks", "clip-path": "url(#f1-race-reveal)" }, svg);
  const labelLayer = svgElement("g", { class: "f1-race-labels" }, svg);
  const playhead = svgElement("line", { class: "f1-race-playhead" }, svg);

  /* ---------- State ---------- */

  let race = null;         // the index entry on show
  let data = null;         // its lap data: { cars, positions, pits, neutral }
  let totalLaps = 1;
  let lap = 0;             // the lap on show (fractional while replaying)
  let picks = [];          // highlighted car indexes, in the order they were picked
  let lines = [];          // one path per car
  let endLabels = [];      // finishing labels, per car (or null)
  let isPlaying = false;
  let playStartTime = 0;
  let playStartLap = 0;
  let requestToken = 0;    // ignores a season that finishes loading after another was picked

  let plotWidth = 1;
  let viewWidth = CHART.width;
  let side = { left: CHART.left, right: CHART.right };
  let rowHeight = CHART.rowHeight;
  let laidOutWidth = 0;
  const x = (lapNumber) => side.left + lapNumber / totalLaps * plotWidth;
  const y = (position) => CHART.top + (position - 1) * rowHeight;

  // Wide screens draw the chart larger than 1000 units; if the frame (text, toolbar, drivers, note and chart)
  // then won't fit between the bar and the bottom of the screen, the chart is made narrower, down to 1000px,
  // so the frame can hold still like the career counter's.
  function fitFrame() {
    if (Site.isPhoneWidth() || !data) {
      if (chart.style.maxWidth) {
        chart.style.maxWidth = "";
      }
      return;
    }
    const drawn = svg.getBoundingClientRect().height;
    if (!drawn) {
      return;
    }
    const frame = panel.closest(".f1-feature") || panel;
    const navHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-height")) || 64;
    const others = frame.offsetHeight - drawn - F1.openTableHeight(frame);   // an open table doesn't shrink the chart
    const room = (Site.viewportHeight || window.innerHeight) - navHeight - 18 - others;
    // Drawn height is the viewBox height at 1000 wide or less, and grows with width beyond that.
    const heightAt1000 = drawn * CHART.width / Math.max(contentWidth(chart), CHART.width);
    // The cap applies to the frame, so it adds the frame's padding and border back.
    const wanted = Math.max(CHART.width, Math.floor(room * CHART.width / heightAt1000)) + (chart.offsetWidth - contentWidth(chart));
    const current = parseFloat(chart.style.maxWidth) || Infinity;
    if (wanted >= panel.clientWidth) {
      if (chart.style.maxWidth) {
        chart.style.maxWidth = "";
      }
    } else if (Math.abs(wanted - current) > 3) {
      chart.style.maxWidth = wanted + "px";
    }
  }
  Site.onMeasure(fitFrame, 15);

  // About one viewBox unit per CSS pixel up to CHART.width, so labels stay readable on a phone.
  function layout() {
    const shownWidth = contentWidth(chart) || CHART.width;
    laidOutWidth = shownWidth;
    const isNarrow = shownWidth < CHART.narrow;
    viewWidth = Math.round(clamp(shownWidth, 320, CHART.width));
    side = isNarrow ? { left: CHART.sideNarrow, right: CHART.sideNarrow } : { left: CHART.left, right: CHART.right };
    rowHeight = isNarrow ? CHART.rowHeightNarrow : CHART.rowHeight;
  }

  /* ---------- Pickers ---------- */

  function fillSeasons() {
    seasonSelect.innerHTML = "";
    F1.seasons().forEach((season) => {
      seasonSelect.add(new Option(String(season), String(season)));
    });
  }

  function fillRaces(season) {
    raceSelect.innerHTML = "";
    F1.racesIn(season).forEach((entry) => {
      raceSelect.add(new Option(entry.round + ". " + entry.name.replace(" Grand Prix", " GP"), String(entry.id)));
    });
  }

  let pendingOptions;
  function showRace(raceId, options) {
    pendingOptions = options;
    const { pickCodes = [], autoplay = false } = options || {};
    const entry = F1.index.find((candidate) => candidate.id === raceId);
    if (!entry) {
      return;
    }
    const token = ++requestToken;
    seasonSelect.value = String(entry.season);
    if (raceSelect.dataset.season !== String(entry.season)) {
      fillRaces(entry.season);
      raceSelect.dataset.season = String(entry.season);
    }
    raceSelect.value = String(entry.id);
    stop();
    chart.setAttribute("aria-busy", "true");
    F1.loadSeason("races", entry.season).then((season) => {
      if (token !== requestToken) {
        return;
      }
      chart.removeAttribute("aria-busy");
      if (document.activeElement === retryButton) {
        chart.focus({ preventScroll: true });
      }
      retryButton.hidden = true;
      race = entry;
      data = season[entry.id];
      if (!data) {
        note.textContent = "No lap data for this race.";
        return;
      }
      totalLaps = Math.max(1, entry.laps);
      lap = totalLaps;                      // the finished race; Replay draws it from the start
      picks = podium();
      pickCodes.forEach((code) => {          // a story's driver joins the podium, coloured first
        const index = data.cars.findIndex((car) => car[0] === code);
        if (index >= 0 && !picks.includes(index)) {
          picks.unshift(index);
        }
      });
      draw();
      fillDrivers();
      tableLap = -1;
      showLap(lap);
      playButton.textContent = "Replay";
      writeNote();
      announceRace();
      if (autoplay && Site.motionEnabled && !Site.animationsPaused) {
        play();
      }
    }, () => {
      if (token !== requestToken) {
        return;
      }
      chart.removeAttribute("aria-busy");
      note.textContent = "This race's data couldn't load.";
      retryButton.hidden = false;
      retryButton.dataset.race = String(entry.id);
    });
  }

  function podium() {
    const chosen = [];
    data.cars.forEach((car, index) => {
      if (car[5] !== null && car[5] <= 3 && chosen.length < 3) {
        chosen.push(index);
      }
    });
    return chosen;
  }

  /* ---------- Drawing ---------- */

  function clear(group) {
    while (group.firstChild) {
      group.removeChild(group.firstChild);
    }
  }

  function draw() {
    [bandLayer, axisLayer, lineLayer, markLayer, labelLayer].forEach(clear);
    const cars = data.cars;
    const positions = data.positions;

    // Rows: the deepest position anyone held, on the grid or on a lap.
    let rows = 1;
    positions.forEach((laps) => laps.forEach((position) => { rows = Math.max(rows, position || 0); }));
    cars.forEach((car) => { rows = Math.max(rows, car[4] || 0); });

    layout();
    const height = CHART.top + (rows - 1) * rowHeight + CHART.bottom;
    plotWidth = viewWidth - side.left - side.right;
    svg.setAttribute("viewBox", "0 0 " + viewWidth + " " + height);
    const plotBottom = y(rows) + rowHeight / 2;
    plotArea.setAttribute("x", side.left);
    plotArea.setAttribute("y", CHART.top - rowHeight / 2);
    plotArea.setAttribute("width", plotWidth);
    plotArea.setAttribute("height", plotBottom - (CHART.top - rowHeight / 2));
    clipRect.setAttribute("y", "0");
    clipRect.setAttribute("height", String(height));
    playhead.setAttribute("y1", String(CHART.top - rowHeight / 2));
    playhead.setAttribute("y2", String(plotBottom));

    drawNeutralLaps(plotBottom);
    drawAxis(plotBottom);

    // One line per car: from its grid slot (lap 0) through each lap; gaps break the line.
    lines = cars.map((car, index) => {
      const laps = positions[index];
      let path = "";
      let penDown = false;
      if (car[4] > 0 && laps.length && laps[0] !== null) {
        path = "M" + x(0).toFixed(1) + " " + y(car[4]);
        penDown = true;
      }
      laps.forEach((position, lapIndex) => {
        if (position === null) {
          penDown = false;
          return;
        }
        path += (penDown ? "L" : "M") + x(lapIndex + 1).toFixed(1) + " " + y(position);
        penDown = true;
      });
      const line = svgElement("path", { class: "f1-race-line", d: path || "M0 0", "data-car": String(index) }, lineLayer);
      svgElement("title", {}, line).textContent = describeCar(car);
      line.addEventListener("pointerenter", () => line.classList.add("is-hover"));
      line.addEventListener("pointerleave", () => line.classList.remove("is-hover"));
      return line;
    });

    // Pit stops: a ring where the in-lap ends. Retirements: a cross where the line ends.
    data.pits.forEach(([index, pitLap]) => {
      const position = positions[index][pitLap - 1];
      if (position) {
        svgElement("circle", { class: "f1-race-pit", cx: x(pitLap).toFixed(1), cy: y(position), r: "3.2", "data-car": String(index) }, markLayer);
      }
    });
    cars.forEach((car, index) => {
      const laps = positions[index];
      const retired = car[7] !== null && car[7] >= 10 && car[7] < 30;   // accident, mechanical, DSQ
      if (retired && laps.length && laps[laps.length - 1] !== null) {
        const cx = x(laps.length);
        const cy = y(laps[laps.length - 1]);
        svgElement("path", { class: "f1-race-out", d: "M" + (cx - 3.5) + " " + (cy - 3.5) + "l7 7m0 -7l-7 7", "data-car": String(index) }, markLayer);
      }
    });

    // Labels: grid order on the left, finishing order on the right.
    endLabels = cars.map(() => null);
    cars.forEach((car, index) => {
      if (car[4] > 0) {
        const label = svgElement("text", { class: "f1-race-label is-start", x: side.left - 8, y: y(car[4]), "data-car": String(index) }, labelLayer);
        label.textContent = car[0] + " " + car[4];
      }
      const laps = positions[index];
      if (car[5] !== null && laps.length && laps[laps.length - 1] !== null) {
        const label = svgElement("text", { class: "f1-race-label is-end", x: x(laps.length) + 8, y: y(laps[laps.length - 1]), "data-car": String(index) }, labelLayer);
        label.textContent = car[5] + " " + car[0];
        endLabels[index] = label;
      }
    });
    applyPicks();
    fitFrame();
  }

  // Shaded bands for laps under red flag, safety car or VSC (worst status wins), labelled once per run.
  function drawNeutralLaps(plotBottom) {
    const kinds = { 1: ["red", "Red flag"], 2: ["sc", "SC"], 4: ["vsc", "VSC"] };
    let run = null;
    const flush = () => {
      if (!run) {
        return;
      }
      const left = x(run.from - 1);
      const width = Math.max(1, x(run.to) - left);
      svgElement("rect", { class: "f1-race-band is-" + kinds[run.kind][0], x: left.toFixed(1), y: CHART.top - rowHeight / 2,
        width: width.toFixed(1), height: (plotBottom - CHART.top + rowHeight / 2).toFixed(1) }, bandLayer);
      const text = svgElement("text", { class: "f1-race-band-label", x: (left + width / 2).toFixed(1), y: CHART.top - rowHeight / 2 - 4 }, bandLayer);
      text.textContent = kinds[run.kind][1];
      run = null;
    };
    data.neutral.forEach(([neutralLap, flags]) => {
      const kind = flags & 1 ? 1 : (flags & 2 ? 2 : 4);
      if (run && run.kind === kind && neutralLap === run.to + 1) {
        run.to = neutralLap;
      } else {
        flush();
        run = { kind, from: neutralLap, to: neutralLap };
      }
    });
    flush();
  }

  function drawAxis(plotBottom) {
    const roomy = plotWidth / totalLaps * 5 >= 24;        // tick labels need about 24 units apart
    const step = totalLaps > 60 || !roomy ? 10 : 5;
    for (let mark = 0; mark <= totalLaps; mark += step) {
      svgElement("line", { class: "f1-race-gridline", x1: x(mark), x2: x(mark), y1: CHART.top - rowHeight / 2, y2: plotBottom }, axisLayer);
      const label = svgElement("text", { class: "f1-race-tick", x: x(mark), y: plotBottom + 16 }, axisLayer);
      label.textContent = mark === 0 ? "Grid" : String(mark);
    }
  }

  function describeCar(car) {
    const result = car[5] !== null ? "finished " + ordinal(car[5]) : (car[6] || "did not finish");
    return car[1] + " (" + car[2] + "): " + (car[4] > 0 ? "started " + ordinal(car[4]) : "pit-lane start") + ", " + result;
  }

  function ordinal(number) {
    const suffix = number % 100 >= 11 && number % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[number % 10] || "th");
    return number + suffix;
  }

  /* ---------- Highlighted drivers ---------- */

  function fillDrivers() {
    driverList.innerHTML = "";
    data.cars.forEach((car, index) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "f1-race-driver";
      button.dataset.car = String(index);
      button.title = describeCar(car);
      button.innerHTML = '<span class="f1-race-driver-pos"></span><span class="f1-race-driver-code"></span>';
      button.querySelector(".f1-race-driver-pos").textContent = car[5] !== null ? String(car[5]) : "–";
      button.querySelector(".f1-race-driver-code").textContent = car[0];
      button.setAttribute("aria-label", describeCar(car));
      button.addEventListener("click", () => togglePick(index));
      item.appendChild(button);
      driverList.appendChild(item);
    });
    applyPicks();
  }

  function togglePick(index) {
    const at = picks.indexOf(index);
    if (at >= 0) {
      picks.splice(at, 1);
    } else {
      picks.push(index);
    }
    applyPicks();
    showLap(lap);
  }

  // Each pick keeps a colour slot that isn't already taken; once all are taken, colours repeat
  // in pick order.
  function applyPicks() {
    const slots = {};
    const used = new Set();
    picks.forEach((index) => {
      const previous = lines[index] && lines[index].dataset.slot;
      if (previous !== undefined && previous !== "" && !used.has(previous)) {
        slots[index] = previous;
        used.add(previous);
      }
    });
    picks.forEach((index, order) => {
      if (slots[index] === undefined) {
        for (let slot = 0; slot < CHART.colours; slot++) {
          if (!used.has(String(slot))) {
            slots[index] = String(slot);
            used.add(String(slot));
            break;
          }
        }
      }
      if (slots[index] === undefined) {
        slots[index] = String(order % CHART.colours);
      }
    });
    svg.classList.toggle("has-picks", picks.length > 0);
    if (clearButton) {
      clearButton.hidden = picks.length === 0;
    }
    svg.querySelectorAll("[data-car]").forEach((element) => {
      const index = Number(element.dataset.car);
      const slot = slots[index];
      element.classList.toggle("is-picked", slot !== undefined);
      if (slot !== undefined) {
        element.dataset.slot = slot;
      } else {
        delete element.dataset.slot;
      }
    });
    picks.forEach((index) => {                    // picked lines on top
      if (lines[index]) {
        lineLayer.appendChild(lines[index]);
      }
    });
    driverList.querySelectorAll(".f1-race-driver").forEach((button) => {
      const slot = slots[Number(button.dataset.car)];
      button.setAttribute("aria-pressed", slot !== undefined ? "true" : "false");
      if (slot !== undefined) {
        button.dataset.slot = slot;
      } else {
        delete button.dataset.slot;
      }
    });
  }

  /* ---------- Showing a lap ---------- */

  function standingsAt(lapNumber) {
    const order = [];
    data.positions.forEach((laps, index) => {
      const position = lapNumber === 0 ? data.cars[index][4] : laps[lapNumber - 1];
      if (position > 0) {
        order.push([position, index]);
      }
    });
    return order.sort((a, b) => a[0] - b[0]);
  }

  function neutralAt(lapNumber) {
    const entry = data.neutral.find(([neutralLap]) => neutralLap === lapNumber);
    if (!entry) {
      return "";
    }
    return entry[1] & 1 ? "red flag" : (entry[1] & 2 ? "safety car" : "virtual safety car");
  }

  function showLap(requested) {
    if (!data) {
      return;
    }
    lap = clamp(requested, 0, totalLaps);
    const reveal = x(lap) + (lap >= totalLaps ? side.right : 0);
    clipRect.setAttribute("width", Math.max(0, reveal).toFixed(1));
    playhead.setAttribute("x1", x(lap).toFixed(1));
    playhead.setAttribute("x2", x(lap).toFixed(1));
    playhead.classList.toggle("is-hidden", lap >= totalLaps && !isPlaying);
    endLabels.forEach((label) => {
      if (label) {
        label.classList.toggle("is-hidden", lap < totalLaps);
      }
    });

    const whole = Math.floor(lap);
    const top = standingsAt(whole).slice(0, 3).map(([position, index]) => position + " " + data.cars[index][0]);
    const neutral = neutralAt(whole);
    const lapText = whole === 0 ? "Grid" : "Lap " + whole + " of " + totalLaps;
    lapReadout.textContent = lapText + (top.length ? " · " + top.join(", ") : "") + (neutral ? " · " + neutral : "");
    chart.setAttribute("aria-valuenow", String(Math.round(lap / totalLaps * 100)));
    chart.setAttribute("aria-valuetext", lapText + (top.length ? ", leader " + data.cars[standingsAt(whole)[0][1]][1] : "") + (neutral ? ", " + neutral : ""));
    writeTable(whole);
  }

  function writeNote() {
    const missing = [];
    if (!(race.has & F1.HAS_PITS)) {
      missing.push(race.season < 2011 ? "pit stops (recorded from 2011)" : "pit stops");
    }
    if (!(race.has & F1.HAS_NEUTRAL)) {
      missing.push(race.season < 2018 ? "safety-car laps (recorded from 2018)" : "safety-car laps (none recorded)");
    }
    note.textContent = race.name + ", " + race.circuit + ", " + race.date + ". "
      + (missing.length ? "Not shown: " + missing.join("; ") + "." : "");
  }

  /* ---------- Table and status ---------- */

  // Running order, then cars no longer running.
  let tableLap = -1;

  function lastLapRun(index) {
    const laps = data.positions[index];
    for (let i = laps.length - 1; i >= 0; i--) {
      if (laps[i] > 0) {
        return i + 1;
      }
    }
    return 0;
  }

  function writeTable(whole) {
    if (!data || whole === tableLap) {
      return;
    }
    tableLap = whole;
    const hasPits = Boolean(race.has & F1.HAS_PITS);
    const atEnd = whole >= totalLaps;
    const running = standingsAt(whole);
    const listed = new Set(running.map(([, index]) => index));
    const rest = data.cars.map((car, index) => index).filter((index) => !listed.has(index))
      .sort((a, b) => lastLapRun(b) - lastLapRun(a) || (data.cars[a][5] || 99) - (data.cars[b][5] || 99));
    const pitsBy = (index) => data.pits.filter(([car, pitLap]) => car === index && pitLap <= whole).length;
    const statusOf = (index, isRunning) => {
      const car = data.cars[index];
      if (whole === 0) {
        return car[4] > 0 ? "On the grid" : "Pit-lane start";
      }
      if (isRunning) {
        return atEnd ? car[6] || "Finished" : "Running";
      }
      const last = lastLapRun(index);
      if (car[5] !== null) {
        return car[6] || "Finished";   // classified a lap or more down: its race ended a lap or more early
      }
      return last ? "Out after lap " + last + (car[6] ? " (" + car[6] + ")" : "") : car[6] || "Did not start";
    };
    const rowFor = (index, position, isRunning) => {
      const car = data.cars[index];
      const row = [position, car[1], car[2], car[4] > 0 ? String(car[4]) : "Pit lane"];
      if (hasPits) {
        row.push(String(pitsBy(index)));
      }
      row.push(statusOf(index, isRunning));
      return row;
    };
    const rows = running.map(([position, index]) => rowFor(index, String(position), true))
      .concat(rest.map((index) => rowFor(index, atEnd && data.cars[index][5] !== null ? String(data.cars[index][5]) : "–", false)));
    const columns = [
      { label: "Position", numeric: true },
      { label: "Driver", rowHeader: true },
      { label: "Team" },
      { label: "Grid", numeric: true }
    ];
    if (hasPits) {
      columns.push({ label: "Pit stops so far", numeric: true });
    }
    columns.push({ label: "Status" });
    const when = whole === 0 ? "starting grid" : (atEnd ? "result after lap " : "order after lap ") + whole + " of " + totalLaps;
    F1.writeTable(table, race.season + " " + race.name + ": " + when, columns, rows);
    const notes = ["Cars no longer running are listed after the running order."];
    if (!hasPits) {
      notes.push(race.season < 2011
        ? "Pit stops aren't in the data before 2011, so there is no pit-stop column."
        : "No pit stops are recorded for this race, so there is no pit-stop column.");
    }
    tableNote.textContent = notes.join(" ");
  }

  F1.setUpTableToggle(tableView, Array.from(panel.querySelectorAll(".f1-table-toggle")));

  // Silent for the first race and during replay.
  let announceTimer = 0;
  let isFirstRace = true;
  function announceRace() {
    if (isFirstRace) {
      isFirstRace = false;
      return;
    }
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      const winner = data.cars.find((car) => car[5] === 1);
      statusLine.textContent = race.season + " " + race.name + ", " + totalLaps + " laps"
        + (winner ? ", won by " + winner[1] : "") + ".";
    }, 400);
  }

  /* ---------- Replay ---------- */

  function play() {
    if (!data) {
      return;
    }
    if (lap >= totalLaps) {
      lap = 0;
    }
    isPlaying = true;
    playStartLap = lap;
    playStartTime = performance.now();
    playButton.textContent = "Pause";
    showLap(lap);
  }

  function stop() {
    isPlaying = false;
    playButton.textContent = lap >= totalLaps ? "Replay" : "Play";
  }

  playButton.addEventListener("click", () => {
    if (isPlaying) {
      stop();
    } else {
      if (Site.animationsPaused && Site.setAnimationsPaused) {
        Site.setAnimationsPaused(false);   // playing the demo resumes everything, so the top-bar button agrees
      }
      play();
    }
  });

  Site.onFrame((now) => {
    if (!isPlaying) {
      return;
    }
    const next = playStartLap + (now - playStartTime) / 1000 * CHART.lapsPerSecond;
    if (next >= totalLaps) {
      isPlaying = false;
      showLap(totalLaps);
      stop();
      return;
    }
    showLap(next);
  });

  Site.onPauseChange((isPaused) => {
    if (isPaused && isPlaying) {
      stop();
    }
  });

  /* ---------- Scrubbing ---------- */

  function seekToLap(target) {
    if (isPlaying) {
      stop();
    }
    showLap(Math.round(clamp(target, 0, totalLaps)));
    playButton.textContent = lap >= totalLaps ? "Replay" : "Play";
  }

  Site.makeScrubbable(chart, {
    area: plotArea,
    shiftSteps: CHART.keyStepShift,
    onFraction: (fraction) => seekToLap(fraction * totalLaps),
    onStep: (steps) => seekToLap(Math.round(lap) + steps)
  });

  /* ---------- Start ---------- */

  function clearStory() {
    storyButtons.forEach((button) => button.setAttribute("aria-pressed", "false"));
  }

  seasonSelect.addEventListener("change", () => {
    const races = F1.racesIn(Number(seasonSelect.value));
    clearStory();
    if (races.length) {
      showRace(races[races.length - 1].id);
    }
  });
  raceSelect.addEventListener("change", () => {
    clearStory();
    showRace(Number(raceSelect.value));
  });

  if (clearButton) {
    clearButton.addEventListener("click", () => {
      picks = [];
      applyPicks();
      showLap(lap);
    });
  }

  storyButtons.forEach((button) => {
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => {
      clearStory();
      button.setAttribute("aria-pressed", "true");
      const pickCodes = (button.dataset.storyPicks || "").split(",").filter(Boolean);
      showRace(Number(button.dataset.storyRace), { pickCodes, autoplay: true });
    });
  });

  // Redraw at the new width (keeping the lap and the picks) when the panel changes size.
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => {
      if (data && Math.abs(contentWidth(chart) - laidOutWidth) >= 2) {
        draw();
        showLap(lap);
      }
    }).observe(chart);
  }

  fillSeasons();
  const preferred = Number(panel.dataset.race);            // data-race="4264" picks the opening race
  const latest = F1.index[F1.index.length - 1];
  showRace(F1.index.some((entry) => entry.id === preferred) ? preferred : latest.id);
})(window.Site);
