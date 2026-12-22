/*
 * career-counter.js
 * Q9 / Q10: the career counters. Championships, wins, podiums or points (today's system) accumulate race by race
 * since 1950, for drivers (data/f1-careers.js) or constructors (data/f1-constructors.js), against
 * the calendar or against races started. One panel holds both kinds on the same plot; a pill
 * toggle switches between them. One script runs every panel on the page:
 *   <section class="f1-career f1-counter" data-kind="drivers">
 * with its controls marked by data-part (see f1-viz-demo.html).
 *
 * Scaling to many drivers: only the leaders at the playhead (as many as there is room to
 * label, at most CAREER.maxLeaders) get a colour and a label; everyone else selected is drawn
 * as a thin grey line, fainter still once the selection is large. The vertical axis follows
 * the leader at the playhead, so a replay shows totals outgrowing earlier eras.
 * Dragging along the chart, or its arrow keys, moves the playhead; Replay runs it from the start.
 *
 * Controls are compact: the count, the axis and the preset are <select>s, so the toolbar wraps to
 * two short rows on a phone. Story buttons (data-story-*) jump to a ready-made comparison and
 * replay it. The chart's viewBox follows the panel's width, so text stays readable on a phone,
 * and its height is capped by the screen. The number of coloured leaders comes from the CSS
 * custom property --f1-leaders (the palette in css/f1-viz.css), up to CAREER.maxLeaders.
 */
(function (Site) {
  "use strict";
  const { clamp, motionEnabled } = Site;
  const F1 = window.F1_DATA;
  if (!F1) {
    return;
  }

  /* ---------- Settings you can tweak ---------- */

  const CAREER = {
    width: 1000,               // the SVG's viewBox width; it scales to the panel
    height: 470,
    margin: { top: 14, right: 132, bottom: 36, left: 58 },
    marginNarrow: { top: 12, right: 12, bottom: 34, left: 40 },   // phones: labels flip inside the plot (placeLabels)
    narrow: 600,               // below this many CSS pixels wide, the phone layout
    narrowAspect: 1.05,        // phone chart height, as a share of its width
    screenRoom: 300,           // the chart never grows taller than the screen minus this
    maxLeaders: 10,            // coloured and labelled drivers (slots 0-9 in css/f1-viz.css)
    labelGap: 15,              // minimum vertical space between labels
    crowded: 20,               // above this many drivers the grey lines fade further
    maxSelected: 80,
    replaySeconds: 20,         // a full replay, whatever the range
    easing: 0.14,              // how quickly the vertical axis follows the leader (per frame)
    headroom: 1.06,            // the axis reaches 6% above the leader
    gapYears: 1,               // a longer break between races lifts the pen (season axis)
    rescore: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]   // today's points for 1st-10th
  };
  const KINDS = {
    drivers: {
      data: () => F1.careers,
      started: "Grand Prix starts",
      unit: "starts",
      axisCareer: "By races started",
      addLabel: "Add a driver",
      note: "Excludes the Indianapolis 500 rounds of 1950–1960. Championships count at each title season's final race. Points score with today's system: every classified finish 25-18-15-12-10-8-6-4-2-1. Only the leaders are coloured; other selected drivers are grey lines (hover for names).",
      // [driverID, name, code, nationality, raceIndexes, positions, points]
      entities: (data) => data.drivers.map(([id, name, , nationality, raceIndexes, positions, points]) => {
        const parts = name.split(" ");
        return {
          id, name, nationality, raceIndexes, points,
          short: parts[parts.length - 1],
          initial: parts[0].charAt(0) + ".",
          titleRaces: data.titles[id] || [],
          value: {
            wins: (i) => (Math.abs(positions[i]) === 1 ? 1 : 0),
            podiums: (i) => (positions[i] !== 0 && Math.abs(positions[i]) <= 3 ? 1 : 0),
            rescored: (i) => (positions[i] > 0 && positions[i] <= 10 ? CAREER.rescore[positions[i] - 1] : 0)
          }
        };
      })
    },
    constructors: {
      data: () => F1.constructors,
      started: "Grand Prix entered",
      unit: "races",
      axisCareer: "By races entered",
      addLabel: "Add a constructor",
      note: "Constructors are chassis makers: Lotus-Climax, Lotus-Ford and Team Lotus count as Lotus. The constructors' championship began in 1958, so championships count from then. Points score with today's system: every classified car 25-18-15-12-10-8-6-4-2-1, from 1950. Podiums count each car on the podium.",
      // [constructorID, name, nationality, raceIndexes, cars, wins, podiums, awardedPoints, rescoredPoints]
      entities: (data) => data.constructors.map(([id, name, nationality, raceIndexes, , wins, podiums, awardedPoints, rescored]) => ({
        id, name, nationality, raceIndexes, points: awardedPoints,
        short: name,
        initial: "",
        titleRaces: data.titles[id] || [],
        value: {
          wins: (i) => wins[i],
          podiums: (i) => podiums[i],
          rescored: (i) => rescored[i]
        }
      }))
    }
  };
  const METRIC_LABELS = {
    titles: "championships", wins: "wins", podiums: "podiums", rescored: "points (today's system)"
  };

  // The chart frame's width inside its padding (css/f1-viz.css frames it like the painter's chart): what the SVG fills.
  function contentWidth(element) {
    const style = getComputedStyle(element);
    return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  }

  document.querySelectorAll(".f1-counter[data-kind]").forEach((panel) => {
    const kind = KINDS[panel.dataset.kind];
    if (kind && kind.data()) {
      setUpCounter(panel);
    }
  });

  function setUpCounter(panel) {
    panel.hidden = false;

    /* ---------- Elements ---------- */

    const SVG_NS = "http://www.w3.org/2000/svg";
    const part = (name) => panel.querySelector('[data-part="' + name + '"]');
    const chart = part("chart");
    const readout = part("readout");
    const playButton = part("play");
    const search = part("search");
    const nameList = part("names");
    const chipList = part("chips");
    const note = part("note");
    const metricSelect = part("metric");
    const axisSelect = part("axis");
    const presetSelect = part("preset");
    const storyButtons = Array.from(panel.querySelectorAll("[data-story-ids]"));
    const kindInputs = Array.from(panel.querySelectorAll('input[name="career-kind"]'));
    const axisCareerLabel = part("axis-career");
    const addLabel = part("add-label");
    const tableView = part("table-view");
    const table = part("table");
    const tableNote = part("table-note");
    const statusLine = part("status");
    const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

    function svgElement(name, attributes, parent) {
      const element = document.createElementNS(SVG_NS, name);
      Object.keys(attributes || {}).forEach((key) => element.setAttribute(key, attributes[key]));
      if (parent) {
        parent.appendChild(element);
      }
      return element;
    }

    // Layout in viewBox units, set by layout() from the chart's width on screen.
    let { top, right, bottom, left } = CAREER.margin;
    let viewWidth = CAREER.width;
    let viewHeight = CAREER.height;
    let plotWidth = viewWidth - left - right;
    let plotHeight = viewHeight - top - bottom;
    let laidOutWidth = 0;
    let laidOutHeight = 0;
    const svg = svgElement("svg", { class: "f1-career-svg", viewBox: "0 0 " + viewWidth + " " + viewHeight, "aria-hidden": "true", focusable: "false" }, chart);
    const plotArea = svgElement("rect", { class: "f1-career-plot", x: left, y: top, width: plotWidth, height: plotHeight }, svg);
    const axisLayer = svgElement("g", { class: "f1-career-axis" }, svg);
    const mutedLayer = svgElement("g", { class: "f1-career-muted" }, svg);
    const leadLayer = svgElement("g", { class: "f1-career-leads" }, svg);
    const labelLayer = svgElement("g", { class: "f1-career-labels" }, svg);
    const cursorLine = svgElement("line", { class: "f1-career-cursor", y1: top, y2: top + plotHeight }, svg);

    // One viewBox unit is about one CSS pixel up to CAREER.width, so labels keep their size on a
    // phone instead of shrinking with a 1000-wide drawing. Returns true when the layout changed.
    function layout() {
      const shownWidth = contentWidth(chart);
      const screenHeight = Site.viewportHeight || window.innerHeight;
      // The most the chart may take so the whole frame (text, toolbar, chips, note) holds on screen:
      // the screen, less the top bar, a little air, and everything in the frame that isn't the chart.
      const frame = panel.closest(".f1-feature") || panel;
      // Leaves out an open table (F1.openTableHeight).
      const others = frame.offsetHeight - svg.getBoundingClientRect().height - F1.openTableHeight(frame);
      const navHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-height")) || 64;
      const room = Site.isPhoneWidth() ? screenHeight - CAREER.screenRoom : screenHeight - navHeight - 18 - others;
      if (!shownWidth || (Math.abs(shownWidth - laidOutWidth) < 2 && Math.abs(room - laidOutHeight) < 2)) {
        return false;
      }
      laidOutWidth = shownWidth;
      laidOutHeight = room;
      const isNarrow = shownWidth < CAREER.narrow;
      ({ top, right, bottom, left } = isNarrow ? CAREER.marginNarrow : CAREER.margin);
      viewWidth = Math.round(clamp(shownWidth, 320, CAREER.width));
      const scale = shownWidth / viewWidth;
      const wanted = shownWidth * (isNarrow ? CAREER.narrowAspect : CAREER.height / CAREER.width);
      const screen = room;
      viewHeight = Math.round(Math.min(wanted, Math.max(260, screen)) / scale);
      plotWidth = viewWidth - left - right;
      plotHeight = viewHeight - top - bottom;
      svg.setAttribute("viewBox", "0 0 " + viewWidth + " " + viewHeight);
      plotArea.setAttribute("x", left);
      plotArea.setAttribute("y", top);
      plotArea.setAttribute("width", plotWidth);
      plotArea.setAttribute("height", plotHeight);
      cursorLine.setAttribute("y1", top);
      cursorLine.setAttribute("y2", top + plotHeight);
      return true;
    }

    // How many leaders get a colour: the palette's --f1-leaders, capped at CAREER.maxLeaders.
    function leaderCount() {
      const fromCss = parseInt(getComputedStyle(panel).getPropertyValue("--f1-leaders"), 10);
      return fromCss > 0 ? Math.min(fromCss, CAREER.maxLeaders) : CAREER.maxLeaders;
    }

    /* ---------- Data ---------- */

    // The kind-dependent state. loadKind() fills it from the active kind; switchKind() re-runs it.
    let kindName = panel.dataset.kind;
    let kind = KINDS[kindName];
    let data, races, latestSeason, latest, inProgress, axisEnd, endLabel, drivers, byId, byLabel;

    function loadKind() {
      kind = KINDS[kindName];
      data = kind.data();
      races = data.races;   // [calendarX, season, round, name, date]
      latestSeason = races[races.length - 1][1];
      // A season still in progress (data.latest.complete === false) ends the axis at its latest race
      // and is labelled "so far"; older data files without "latest" behave as a finished season.
      latest = data.latest || {};
      inProgress = latest.complete === false && latest.season === latestSeason;
      axisEnd = inProgress ? races[races.length - 1][0] + 0.02 : latestSeason + 1;
      if (inProgress) {
        endLabel = latestSeason + " so far (" + latest.roundsRun + (latest.rounds ? " of " + latest.rounds : "") + " rounds)";
      } else {
        endLabel = "End of " + latestSeason;
      }
      drivers = kind.entities(data).map((entity) => Object.assign(entity, {
        firstSeason: races[entity.raceIndexes[0]][1],
        lastSeason: races[entity.raceIndexes[entity.raceIndexes.length - 1]][1],
        starts: entity.raceIndexes.length,
        calendar: Float64Array.from(entity.raceIndexes, (race) => races[race][0]),
        cumulative: {}
      }));
      byId = new Map(drivers.map((driver) => [driver.id, driver]));

      // The name list, the labels, and the note describe the active kind.
      while (nameList.firstChild) {
        nameList.removeChild(nameList.firstChild);
      }
      drivers.slice().sort((a, b) => a.short.localeCompare(b.short) || a.name.localeCompare(b.name)).forEach((driver) => {
        const option = document.createElement("option");
        option.value = driver.name + " (" + driver.firstSeason + "–" + driver.lastSeason + ")";
        nameList.appendChild(option);
      });
      byLabel = new Map(drivers.map((driver) => [driver.name + " (" + driver.firstSeason + "–" + driver.lastSeason + ")", driver.id]));
      writeNote(false);
      axisCareerLabel.textContent = kind.axisCareer;
      addLabel.textContent = kind.addLabel;
      search.placeholder = kind.addLabel;
    }

    // Move the plot to the other kind. The selection cannot carry over, so the top 10 load fresh.
    function switchKind(newKindName) {
      if (newKindName === kindName || !KINDS[newKindName]) {
        return;
      }
      cursor = Infinity;
      stop();
      kindName = newKindName;
      panel.dataset.kind = newKindName;   // the CSS colour ramp follows the kind
      loadKind();
      hidden.clear();
      slots.clear();
      homeSlots.clear();
      setSelection(presets.top10());
      presetSelect.value = "top10";
    }

    // How many of an entity's starts came at or before a race (binary search on its race indexes).
    function startsUpTo(driver, raceIndex) {
      let low = 0;
      let high = driver.raceIndexes.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (driver.raceIndexes[middle] <= raceIndex) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      return low;
    }

    // Where a metric's running total changes: x on the calendar, x in starts, and the total there.
    // Results change at starts; championships change at each title season's final Grand Prix.
    function totals(driver, metric) {
      if (!driver.cumulative[metric]) {
        const series = { calendar: [], ordinal: [], total: [] };
        let sum = 0;
        if (metric === "titles") {
          driver.titleRaces.forEach((race) => {
            sum += 1;
            series.calendar.push(races[race][0]);
            series.ordinal.push(startsUpTo(driver, race));
            series.total.push(sum);
          });
        } else {
          const valueOf = driver.value[metric];
          for (let i = 0; i < driver.starts; i++) {
            sum += valueOf(i);
            series.calendar.push(driver.calendar[i]);
            series.ordinal.push(i + 1);
            series.total.push(sum);
          }
        }
        series.final = sum;
        driver.cumulative[metric] = series;
      }
      return driver.cumulative[metric];
    }

    /* ---------- State ---------- */

    let metric = "wins";
    let axis = "year";           // "year" (calendar) or "career" (races started)
    const selection = [];        // driver ids in the order they were added
    const hidden = new Set();    // selected but switched off
    const slots = new Map();     // leader id -> colour slot, kept while they stay a leader
    let cursor = Infinity;       // playhead on the x axis; Infinity = the end
    let isPlaying = false;
    let playStart = 0;
    let playFrom = 0;
    let shownMax = 1;            // the axis maximum on screen, easing toward the target
    let targetMax = 1;

    /* ---------- Scales ---------- */

    function startX(driver, index) {
      return axis === "year" ? driver.calendar[index] : index + 1;
    }

    function domain(shown) {
      if (axis === "career") {
        const most = Math.max(10, ...shown.map((driver) => driver.starts));
        return [0, most];
      }
      const first = shown.length ? Math.min(...shown.map((driver) => driver.firstSeason)) : races[0][1];
      return [Math.floor(first / 5) * 5, axisEnd];
    }

    // The last element of a sorted x list at or before x (binary search), or -1.
    function lastAtOrBefore(list, length, x, read) {
      let low = 0;
      let high = length - 1;
      let found = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (read(list, middle) <= x) {
          found = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      return found;
    }

    function lastStartAt(driver, x) {
      return lastAtOrBefore(driver, driver.starts, x, (entity, i) => startX(entity, i));
    }

    function valueAt(driver, x) {
      const series = totals(driver, metric);
      const xs = axis === "year" ? series.calendar : series.ordinal;
      const index = lastAtOrBefore(xs, xs.length, x, (list, i) => list[i]);
      return index < 0 ? 0 : series.total[index];
    }

    function scaleY(value, max) {
      const fraction = clamp(value / max, 0, 1.05);
      return top + plotHeight - fraction * plotHeight;
    }

    // Points an entity scored in the latest season. The grid preset uses it to skip zero scorers.
    function latestSeasonPoints(entity) {
      let sum = 0;
      for (let j = 0; j < entity.raceIndexes.length; j++) {
        if (races[entity.raceIndexes[j]][1] === latestSeason) {
          sum += entity.points[j];
        }
      }
      return sum;
    }

    /* ---------- Drawing ---------- */

    function clear(group) {
      while (group.firstChild) {
        group.removeChild(group.firstChild);
      }
    }

    function shownDrivers() {
      return selection.map((id) => byId.get(id)).filter((driver) => driver && !hidden.has(driver.id));
    }

    function labelFor(driver, shown) {
      const twin = driver.initial && shown.some((other) => other !== driver && other.short === driver.short);
      return (twin ? driver.initial + " " : "") + driver.short;
    }

    function render() {
      const shown = shownDrivers();
      const [x0, x1] = domain(shown);
      const at = Math.min(cursor, x1);
      const sx = (x) => left + (clamp(x, x0, x1) - x0) / (x1 - x0) * plotWidth;

      // Rank at the playhead; the leaders get colours, everyone else is a grey line.
      const ranked = shown.map((driver) => ({ driver, value: valueAt(driver, at) }))
        .sort((a, b) => b.value - a.value || a.driver.name.localeCompare(b.driver.name));
      const room = Math.floor(plotHeight / CAREER.labelGap);
      const leaders = ranked.filter((entry) => entry.value > 0).slice(0, Math.min(leaderCount(), room));
      assignSlots(leaders.map((entry) => entry.driver.id));
      targetMax = Math.max(1, (ranked.length ? ranked[0].value : 1) * CAREER.headroom);
      if (!isPlaying || !motionEnabled) {
        shownMax = targetMax;
      }

      // Nothing to replay with nobody shown: Replay greys out (the site's disabled pill), and the note
      // under the chart says how to bring it back.
      if (shown.length === 0 && isPlaying) {
        stop();
      }
      playButton.disabled = shown.length === 0;
      writeNote(shown.length === 0);

      [axisLayer, mutedLayer, leadLayer, labelLayer].forEach(clear);
      drawAxes(x0, x1, sx);
      svg.classList.toggle("is-crowded", shown.length > CAREER.crowded);

      const leaderIds = new Set(leaders.map((entry) => entry.driver.id));
      const labels = [];
      ranked.forEach(({ driver, value }) => {
        const last = lastStartAt(driver, at);
        if (last < 0) {
          return;
        }
        // Step line from the first start: flat until the total changes, ending at the last start
        // so far. On the season axis the pen lifts across absences (no race for over a year), so
        // Mercedes doesn't seem to run from 1955 to 2010.
        const endX = sx(startX(driver, last));
        let path = "";
        let previous = 0;
        for (let i = 0; i <= last; i++) {
          const x = sx(startX(driver, i)).toFixed(1);
          const total = valueAt(driver, startX(driver, i));
          const gap = i > 0 && axis === "year" && driver.calendar[i] - driver.calendar[i - 1] > CAREER.gapYears;
          if (i === 0) {
            path = "M" + x + " " + scaleY(0, shownMax).toFixed(1);
          } else if (gap) {
            path += "M" + x + " " + scaleY(previous, shownMax).toFixed(1);
          } else {
            path += "H" + x;
          }
          if (total !== previous) {
            path += "V" + scaleY(total, shownMax).toFixed(1);
            previous = total;
          }
        }
        const isLeader = leaderIds.has(driver.id);
        const line = svgElement("path", { class: "f1-career-line" + (isLeader ? " is-leader" : ""), d: path }, isLeader ? leadLayer : mutedLayer);
        svgElement("title", {}, line).textContent = driver.name + ": " + number.format(value) + " " + METRIC_LABELS[metric]
          + " (" + driver.firstSeason + "–" + driver.lastSeason + ", " + driver.starts + " " + kind.unit + ")";
        if (isLeader) {
          line.dataset.slot = slots.get(driver.id);
          labels.push({ driver, value, x: endX, y: scaleY(value, shownMax), slot: slots.get(driver.id) });
        }
      });
      placeLabels(labels, shown);

      const atEnd = cursor >= x1;
      cursorLine.classList.toggle("is-hidden", atEnd && !isPlaying);
      cursorLine.setAttribute("x1", sx(at).toFixed(1));
      cursorLine.setAttribute("x2", sx(at).toFixed(1));
      writeReadout(ranked, at, atEnd);
      updateChips(ranked);
      writeTable(at, atEnd);
      announceChange(ranked, at, atEnd);
      chart.setAttribute("aria-valuenow", String(Math.round((at - x0) / (x1 - x0) * 100)));
    }

    function drawAxes(x0, x1, sx) {
      // Vertical: linear ticks.
      const ticks = [];
      const step = niceStep(shownMax / 5);
      for (let value = 0; value <= shownMax * 1.02; value += step) {
        ticks.push(value);
      }
      ticks.forEach((value) => {
        const y = scaleY(value, shownMax).toFixed(1);
        svgElement("line", { class: value === 0 ? "f1-career-baseline" : "f1-career-gridline", x1: left, x2: left + plotWidth, y1: y, y2: y }, axisLayer);
        svgElement("text", { class: "f1-career-tick is-y", x: left - 8, y }, axisLayer).textContent = number.format(value);
      });
      // Horizontal: decades (or five-year steps) on the calendar; races started otherwise.
      // Ticks sit at least about 48 units apart, so labels never run together on a phone.
      const span = x1 - x0;
      const tickRoom = Math.max(3, Math.floor(plotWidth / 48));
      let xStep = axis === "year" ? (span > 40 ? 10 : 5) : niceStep(span / Math.min(8, tickRoom));
      while (span / xStep > tickRoom) {
        xStep *= 2;
      }
      for (let value = Math.ceil(x0 / xStep) * xStep; value <= x1; value += xStep) {
        const x = sx(value).toFixed(1);
        svgElement("line", { class: "f1-career-gridline", x1: x, x2: x, y1: top, y2: top + plotHeight }, axisLayer);
        svgElement("text", { class: "f1-career-tick is-x", x, y: top + plotHeight + 18 }, axisLayer).textContent = String(value);
      }
      svgElement("text", { class: "f1-career-axis-label", x: left + plotWidth / 2, y: viewHeight - 2 }, axisLayer)
        .textContent = axis === "year" ? "Season" : kind.started;
    }

    function niceStep(raw) {
      const power = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
      const scaled = raw / power;
      return Math.max(1, (scaled < 1.5 ? 1 : scaled < 3.5 ? 2 : scaled < 7.5 ? 5 : 10) * power);
    }

    // Labels sit at the end of their line; labels that would overlap (close in x, too close in y)
    // are pushed apart, first downward, then back up from the bottom of the plot.
    function placeLabels(labels, shown) {
      const near = (a, b) => Math.abs(a.x - b.x) < Math.min(150, Math.max(right + 20, 110));   // about a label's width
      labels.sort((a, b) => a.y - b.y);
      for (let i = 0; i < labels.length; i++) {
        for (let j = 0; j < i; j++) {
          if (near(labels[i], labels[j]) && labels[i].y - labels[j].y < CAREER.labelGap) {
            labels[i].y = labels[j].y + CAREER.labelGap;
          }
        }
      }
      for (let i = labels.length - 1; i >= 0; i--) {
        let limit = top + plotHeight;
        for (let j = i + 1; j < labels.length; j++) {
          if (near(labels[i], labels[j])) {
            limit = Math.min(limit, labels[j].y - CAREER.labelGap);
          }
        }
        labels[i].y = clamp(Math.min(labels[i].y, limit), top + 6, top + plotHeight);
      }
      labels.forEach((label) => {
        const text = svgElement("text", { class: "f1-career-label", x: (label.x + 6).toFixed(1), y: label.y.toFixed(1), "data-slot": label.slot }, labelLayer);
        svgElement("tspan", { class: "f1-career-label-name" }, text).textContent = labelFor(label.driver, shown) + " ";
        svgElement("tspan", { class: "f1-career-label-value" }, text).textContent = number.format(label.value);
        // A label that would run past the chart's right edge sits to the left of its line's end instead
        // (on a phone the plot runs nearly to the edge, so there is no label margin there).
        if (label.x + 6 + text.getComputedTextLength() > viewWidth - 2) {
          text.setAttribute("x", (label.x - 6).toFixed(1));
          text.setAttribute("text-anchor", "end");
        }
      });
    }

    // Colours: the ten drivers with the highest career totals in the selection each have a home
    // colour, used whenever they lead. A leader without one keeps whatever free colour it was
    // given for as long as it stays a leader, so nothing changes colour mid-replay.
    const homeSlots = new Map();

    function assignSlots(leaderIds) {
      const keep = new Set(leaderIds);
      Array.from(slots.keys()).forEach((id) => {
        if (!keep.has(id)) {
          slots.delete(id);
        }
      });
      const used = new Set(slots.values());
      const homeFirst = leaderIds.slice().sort((a, b) => (homeSlots.has(a) ? 0 : 1) - (homeSlots.has(b) ? 0 : 1));
      homeFirst.forEach((id) => {
        if (slots.has(id)) {
          return;
        }
        let slot = homeSlots.has(id) && !used.has(homeSlots.get(id)) ? homeSlots.get(id) : null;
        if (slot === null) {
          // a free colour, preferring ones that aren't another selected driver's home colour
          const homeColours = new Set(homeSlots.values());
          for (let pass = 0; pass < 2 && slot === null; pass++) {
            for (let candidate = 0; candidate < leaderCount(); candidate++) {
              const key = String(candidate);
              if (!used.has(key) && (pass === 1 || !homeColours.has(key) || !homeOwnerLeads(key, keep))) {
                slot = key;
                break;
              }
            }
          }
        }
        slots.set(id, slot);
        used.add(slot);
      });
    }

    function homeOwnerLeads(slot, leaders) {
      for (const [id, home] of homeSlots) {
        if (home === slot) {
          return leaders.has(id);
        }
      }
      return false;
    }

    // On the calendar the playhead at 1989.0 means "through 1988"; mid-season it means that season.
    function whereText(at, atEnd) {
      const season = Number.isInteger(at) ? at - 1 : Math.floor(at);
      return axis === "year"
        ? (atEnd ? endLabel : "Season " + season)
        : (atEnd ? "Whole careers" : "After " + Math.floor(at) + " " + kind.unit);
    }

    function writeReadout(ranked, at, atEnd) {
      const where = whereText(at, atEnd);
      const leading = ranked.filter((entry) => entry.value > 0).slice(0, 5)
        .map((entry) => entry.driver.short + " " + number.format(entry.value));
      readout.textContent = where + " · " + (leading.length ? leading.join(", ") : "no " + METRIC_LABELS[metric] + " yet");
      chart.setAttribute("aria-valuetext", where + ", leaders: " + (leading.length ? leading.join(", ") : "none"));
    }

    /* ---------- Table and status ---------- */

    const METRIC_TITLES = { titles: "Championships", wins: "Wins", podiums: "Podiums", rescored: "Points, today's system" };
    let tableKey = "";

    // Selected entries at the playhead, hidden ones included.
    function writeTable(at, atEnd) {
      const where = whereText(at, atEnd);
      const key = [kindName, metric, axis, where, selection.join(","), Array.from(hidden).join(",")].join("|");
      if (key === tableKey) {
        return;
      }
      tableKey = key;
      const entries = selection.map((id) => byId.get(id)).filter(Boolean)
        .map((driver) => ({ driver, value: valueAt(driver, at), starts: lastStartAt(driver, at) + 1 }))
        .sort((a, b) => b.value - a.value || a.driver.name.localeCompare(b.driver.name));
      let rank = 0;
      let previous = null;
      const rows = entries.map((entry, index) => {
        if (entry.value !== previous) {
          rank = index + 1;
          previous = entry.value;
        }
        return [String(rank), entry.driver.name, number.format(entry.value), String(entry.starts),
          entry.driver.firstSeason + "–" + entry.driver.lastSeason];
      });
      const who = kindName === "drivers" ? "Driver" : "Constructor";
      const columns = [
        { label: "Rank", numeric: true },
        { label: who, rowHeader: true },
        { label: METRIC_TITLES[metric], numeric: true },
        { label: kindName === "drivers" ? "Starts" : "Races", numeric: true },
        { label: "Seasons" }
      ];
      F1.writeTable(table, METRIC_TITLES[metric] + " for the selected " + kindName + ": " + where, columns, rows);
      tableNote.textContent = rows.length
        ? "Ties share a rank. How totals are counted is in the note above."
        : "Nobody is selected.";
    }

    F1.setUpTableToggle(tableView, [part("table-toggle")]);

    // Announces deliberate changes once settled; silent on load and scrubbing.
    let announcedKey = null;
    let announceTimer = 0;
    function announceChange(ranked, at, atEnd) {
      const key = [kindName, metric, axis, selection.join(","), Array.from(hidden).join(",")].join("|");
      if (announcedKey === null) {
        announcedKey = key;
        return;
      }
      if (key === announcedKey) {
        return;
      }
      announcedKey = key;
      clearTimeout(announceTimer);
      announceTimer = setTimeout(() => {
        const shown = shownDrivers().length;
        const leader = ranked.find((entry) => entry.value > 0);
        statusLine.textContent = METRIC_TITLES[metric] + " for " + shown + " " + (shown === 1 ? kindName.replace(/s$/, "") : kindName)
          + ", " + (axis === "year" ? "by season" : "by " + kind.unit) + ". "
          + (leader ? whereText(at, atEnd) + ": " + leader.driver.name + " leads with " + number.format(leader.value) + "." : "");
      }, 600);
    }

    /* ---------- Driver chips ---------- */

    // Chips are rebuilt only when the selection or metric changes (in career order, most first);
    // each render just updates their numbers and colours, so they don't move under the pointer.
    const chips = new Map();   // id -> { item, toggle, value }

    function buildChips() {
      chipList.innerHTML = "";
      chips.clear();
      const order = selection.slice().sort((a, b) => finalTotal(byId.get(b)) - finalTotal(byId.get(a)));
      homeSlots.clear();
      slots.clear();
      order.slice(0, leaderCount()).forEach((id, index) => homeSlots.set(id, String(index)));
      order.forEach((id) => {
          const driver = byId.get(id);
          const item = document.createElement("li");
          item.className = "f1-career-chip";
          const toggle = document.createElement("button");
          toggle.type = "button";
          toggle.className = "f1-career-chip-toggle";
          toggle.title = driver.name + " (" + driver.firstSeason + "–" + driver.lastSeason + "): show or hide";
          toggle.innerHTML = '<span class="f1-career-swatch" aria-hidden="true"></span><span class="f1-career-chip-name"></span><span class="f1-career-chip-value"></span>';
          toggle.querySelector(".f1-career-chip-name").textContent = driver.name;
          toggle.addEventListener("click", () => {
            if (hidden.has(id)) {
              hidden.delete(id);
            } else {
              hidden.add(id);
            }
            render();
          });
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "f1-career-chip-remove";
          remove.setAttribute("aria-label", "Remove " + driver.name);
          remove.textContent = "×";
          remove.addEventListener("click", () => {
            removeDriver(id);
          });
          item.append(toggle, remove);
          chipList.appendChild(item);
          chips.set(id, { item, toggle, value: toggle.querySelector(".f1-career-chip-value") });
        });
    }

    function updateChips(ranked) {
      const values = new Map(ranked.map((entry) => [entry.driver.id, entry.value]));
      chips.forEach((chip, id) => {
        const isHidden = hidden.has(id);
        chip.toggle.setAttribute("aria-pressed", isHidden ? "false" : "true");
        chip.value.textContent = isHidden ? "" : number.format(values.get(id) || 0);
        if (slots.has(id) && !isHidden) {
          chip.item.dataset.slot = slots.get(id);
        } else {
          delete chip.item.dataset.slot;
        }
      });
    }

    function finalTotal(driver) {
      return totals(driver, metric).final;
    }

    function addDriver(id) {
      if (!byId.has(id)) {
        return;
      }
      hidden.delete(id);
      if (!selection.includes(id)) {
        if (selection.length >= CAREER.maxSelected) {
          note.textContent = "Up to " + CAREER.maxSelected + " drivers at once; remove some to add more.";
          return;
        }
        selection.push(id);
      }
      presetSelect.value = "custom";
      clearStory();
      buildChips();
      render();
    }

    function removeDriver(id) {
      const at = selection.indexOf(id);
      if (at >= 0) {
        selection.splice(at, 1);
      }
      hidden.delete(id);
      slots.delete(id);
      presetSelect.value = "custom";
      buildChips();
      render();
    }

    function setSelection(ids) {
      selection.length = 0;
      hidden.clear();
      slots.clear();
      ids.slice(0, CAREER.maxSelected).forEach((id) => selection.push(id));
      cursor = Infinity;
      buildChips();
      render();
    }

    // The note under the chart: what the counts mean, or, while Replay is greyed out, how to turn it back on.
    function writeNote(isEmpty) {
      const who = kindName === "constructors" ? "constructor" : "driver";
      if (!isEmpty) {
        note.textContent = kind.note;
      } else if (selection.length) {
        note.textContent = "Replay is off while every selected " + who + " is hidden: tap a name below the chart to show it again.";
      } else {
        note.textContent = "Replay is off until a " + who + " is added: type a name in “Add a " + who + "”, or choose Top 10 or Top 25.";
      }
    }

    /* ---------- Presets and search ---------- */

    function topBy(count, pool, floor) {
      return (pool || drivers)
        .filter((driver) => !floor || finalTotal(driver) > 0)
        .map((driver) => [driver.id, finalTotal(driver)])
        .sort((a, b) => b[1] - a[1])
        .slice(0, count)
        .map(([id]) => id);
    }

    const presets = {
      top10: () => topBy(10, null, true),
      top25: () => topBy(25, null, true),
      grid: () => topBy(40, drivers.filter((driver) =>
        driver.lastSeason === latestSeason && latestSeasonPoints(driver) > 0)),
      clear: () => []
    };
    // Clear, beside Replay, empties the plot; Replay greys out until someone is added.
    panel.querySelectorAll('button[data-preset="clear"]').forEach((button) => {
      button.addEventListener("click", () => {
        stop();
        clearStory();
        setSelection([]);
        presetSelect.value = "none";
      });
    });

    presetSelect.addEventListener("change", () => {
      if (!presets[presetSelect.value]) {
        return;
      }
      stop();
      clearStory();
      setSelection(presets[presetSelect.value]());
    });

    // The search box offers every entity of the active kind; picking one (or pressing Enter on an
    // exact name) adds them.
    function addFromSearch() {
      const text = search.value.trim();
      let id = byLabel.get(text);
      if (id === undefined) {
        const matches = drivers.filter((driver) => driver.name.toLowerCase() === text.toLowerCase());
        id = matches.length === 1 ? matches[0].id : undefined;
      }
      if (id !== undefined) {
        addDriver(id);
        search.value = "";
      }
    }
    search.addEventListener("change", addFromSearch);
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        addFromSearch();
      }
    });

    /* ---------- Metric, axis and scale ---------- */

    metricSelect.addEventListener("change", () => {
      metric = metricSelect.value;
      clearStory();
      buildChips();
      render();
    });
    axisSelect.addEventListener("change", () => {
      axis = axisSelect.value;
      clearStory();
      stop();
      cursor = Infinity;
      render();
    });

    // The pill toggle moves the same plot between drivers and constructors.
    kindInputs.forEach((input) => input.addEventListener("change", () => {
      if (input.checked) {
        clearStory();
        switchKind(input.value);
      }
    }));

    /* ---------- Stories: ready-made comparisons ---------- */

    function clearStory() {
      storyButtons.forEach((button) => button.setAttribute("aria-pressed", "false"));
    }

    // A story sets the kind, count, axis and selection, then replays from the start.
    function showStory(button) {
      const story = button.dataset;
      stop();
      if (story.storyKind && story.storyKind !== kindName) {
        kindInputs.forEach((input) => { input.checked = input.value === story.storyKind; });
        switchKind(story.storyKind);
      }
      if (story.storyMetric) {
        metric = story.storyMetric;
        metricSelect.value = metric;
      }
      if (story.storyAxis) {
        axis = story.storyAxis;
        axisSelect.value = axis;
      }
      const ids = story.storyIds.split(",").map(Number).filter((id) => byId.has(id));
      setSelection(ids);
      presetSelect.value = "custom";
      clearStory();
      button.setAttribute("aria-pressed", "true");
      if (motionEnabled && !Site.animationsPaused) {
        play();
      }
    }
    storyButtons.forEach((button) => {
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => showStory(button));
    });

    /* ---------- Replay and scrubbing ---------- */

    function play() {
      if (!shownDrivers().length) {
        return;
      }
      const [x0, x1] = domain(shownDrivers());
      if (cursor >= x1) {
        cursor = x0;
        shownMax = 1;
      }
      isPlaying = true;
      playFrom = cursor;
      playStart = performance.now();
      playButton.textContent = "Pause";
    }

    function stop() {
      isPlaying = false;
      playButton.textContent = cursor === Infinity ? "Replay" : "Play";
    }

    playButton.addEventListener("click", () => {
      if (isPlaying) {
        stop();
        return;
      }
      if (Site.animationsPaused && Site.setAnimationsPaused) {
        Site.setAnimationsPaused(false);   // playing the demo resumes everything, so the top-bar button agrees
      }
      play();
    });

    Site.onFrame((now) => {
      if (isPlaying) {
        const [x0, x1] = domain(shownDrivers());
        const next = playFrom + (now - playStart) / 1000 / CAREER.replaySeconds * (x1 - x0);
        if (next >= x1) {
          cursor = Infinity;
          isPlaying = false;
          shownMax = targetMax;
          playButton.textContent = "Replay";
          render();
          return;
        }
        cursor = next;
        shownMax += (targetMax - shownMax) * CAREER.easing;   // the axis grows with the leader
        render();
      }
    });

    Site.onPauseChange((isPaused) => {
      if (isPaused && isPlaying) {
        stop();
      }
    });

    function seekTo(x) {
      if (isPlaying) {
        stop();
      }
      const [x0, x1] = domain(shownDrivers());
      cursor = x >= x1 ? Infinity : clamp(x, x0, x1);
      playButton.textContent = cursor === Infinity ? "Replay" : "Play";
      render();
    }

    Site.makeScrubbable(chart, {
      area: plotArea,
      shiftSteps: 10,
      onFraction: (fraction) => {
        const [x0, x1] = domain(shownDrivers());
        seekTo(x0 + fraction * (x1 - x0));
      },
      onStep: (steps) => {
        const [, x1] = domain(shownDrivers());
        const from = cursor === Infinity ? x1 : cursor;
        seekTo(Math.round(from) + steps);   // one season, or one start, per arrow press
      }
    });

    /* ---------- Start ---------- */

    metric = metricSelect.value || metric;
    axis = axisSelect.value || axis;
    loadKind();
    layout();
    // The chart's height follows the screen's, so a window that only gets shorter redraws it too. This
    // runs inside the site's measure pass, before the scroll pauses (order 20) size their frames.
    Site.onMeasure(() => {
      if (layout()) {
        render();
      }
    }, 15);
    if ("ResizeObserver" in window) {
      new ResizeObserver(() => {
        if (layout()) {
          render();
        }
      }).observe(chart);
    }
    const start = (panel.dataset.ids || "").split(",").map(Number).filter((id) => byId.has(id));
    setSelection(start.length ? start : presets.top10());
  }
})(window.Site);
