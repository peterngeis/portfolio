/*
 * glance-filter.js
 * The FaceForward glance filter demo. A recording of both webcams (side by side in one video) comes with the model's
 * live scores for it (js/faceforward-recording.js, written by faceswitch/export_demo.py). The scores run through the
 * same rules as faceswitch/hysteresis.py, and the demo shows the results.
 * The sliders re-run the filter, Reset to defaults puts them back at the recording's settings.
 * Dragging along the chart scrubs.
 * The video plays while on screen and stops with the top bar's pause button; with reduced motion it waits for Play.
 */
(function (Site) {
  "use strict";
  const { clamp, motionEnabled } = Site;

  const DEMO = {
    thumbnailFps: 15,   // how often the camera tiles' thumbnails redraw while the video plays
    keyStep: 0.5        // seconds the arrow keys move the playhead on the chart (Shift: 5 times as far)
  };

  const recording = window.FACEFORWARD_RECORDING;
  const panel = document.getElementById("glance-panel");
  if (!recording || !panel) {
    return;   // no recording exported yet: the demo stays hidden beside the write-up
  }
  panel.hidden = false;

  const LEFT = 0;
  const RIGHT = 1;
  const AWAY = 2;
  const SIDE_NAMES = ["Left camera", "Right camera"];
  const CHART_WIDTH = 1000;   // the SVGs' viewBox width
  const duration = recording.duration;

  const demo = document.getElementById("glance-demo");
  const video = document.getElementById("glance-video");
  const screen = demo.querySelector(".glance-screen");
  const tiles = Array.from(demo.querySelectorAll(".glance-camera"));
  const tileMeters = tiles.map((tile) => tile.querySelector(".glance-camera-meter"));
  const tileViews = tiles.map((tile) => tile.querySelector("canvas"));
  const tileContexts = tileViews.map((canvas) => canvas.getContext("2d"));
  const chart = document.getElementById("glance-chart");
  const rawStrip = document.getElementById("glance-raw");
  const selectedStrip = document.getElementById("glance-selected");
  const curve = chart.querySelector(".glance-curve");
  const leadPath = chart.querySelector(".glance-lead");
  const band = chart.querySelector(".glance-band");
  const playhead = document.getElementById("glance-playhead");
  const playButton = document.getElementById("glance-play");
  const resetButton = document.getElementById("glance-reset");
  const readouts = {
    switches: document.getElementById("glance-switches"),
    rawSwitches: document.getElementById("glance-raw-switches"),
    ignored: document.getElementById("glance-ignored")
  };

  const sliders = {
    dwell: { input: document.getElementById("glance-dwell"), output: document.getElementById("glance-dwell-value"), format: (value) => value.toFixed(1) + " s" },
    tau: { input: document.getElementById("glance-tau"), output: document.getElementById("glance-tau-value"), format: (value) => value.toFixed(2) },
    holdoff: { input: document.getElementById("glance-holdoff"), output: document.getElementById("glance-holdoff-value"), format: (value) => value.toFixed(1) + " s" }
  };
  const settings = {};

  // The sliders start at the settings the recording was made with.
  Object.keys(sliders).forEach((name) => {
    if (recording.defaults && recording.defaults[name] !== undefined) {
      sliders[name].input.value = String(recording.defaults[name]);
    }
  });

  // What Reset to defaults goes back to: the recording's settings, or the page's own where the recording has none.
  const defaultValues = {};
  Object.keys(sliders).forEach((name) => {
    defaultValues[name] = sliders[name].input.value;
  });

  function readSettings() {
    let atDefaults = true;
    Object.keys(sliders).forEach((name) => {
      settings[name] = parseFloat(sliders[name].input.value);
      sliders[name].output.textContent = sliders[name].format(settings[name]);
      atDefaults = atDefaults && sliders[name].input.value === defaultValues[name];
    });
    if (resetButton) {
      resetButton.disabled = atDefaults;
    }
  }

  // One entry per inference: [time on the video, p_left, p_right, p_away]. Times before 0 are warm-up.
  const samples = recording.samples.map(([t, left, right, away]) => {
    // run.py's rule: "away" when the away class is the largest and above the threshold.
    const isAway = away > recording.awayThreshold && away > left && away > right;
    return { t, left, right, isAway, raw: isAway ? AWAY : (right > left ? RIGHT : LEFT) };
  });

  /* ---------- faceswitch/hysteresis.py ---------- */

  const totals = { switches: 0, rawSwitches: 0, ignored: 0 };

  function runFilter() {
    const alpha = recording.defaults.alpha;
    const dwell = Math.max(settings.dwell, 1e-6);
    let selected = LEFT;
    let emaLeft = 0.5;
    let emaRight = 0.5;
    let candidate = -1;          // the side waiting out the dwell time, or -1
    let candidateSince = 0;
    let lastSwitch = -Infinity;
    let lastRaw = -1;
    totals.switches = 0;
    totals.rawSwitches = 0;
    totals.ignored = 0;

    samples.forEach((sample) => {
      const hadCandidate = candidate >= 0;
      let switched = false;
      if (!sample.isAway) {
        emaLeft = (1 - alpha) * emaLeft + alpha * sample.left;
        emaRight = (1 - alpha) * emaRight + alpha * sample.right;
        const leader = emaLeft >= emaRight ? LEFT : RIGHT;
        if (Math.abs(emaRight - emaLeft) < settings.tau || leader === selected) {
          candidate = -1;                         // no clear lead, or the leader is already on air
        } else if (sample.t - lastSwitch < settings.holdoff) {
          // just switched: wait out the hold-off
        } else if (candidate !== leader) {
          candidate = leader;                     // a new candidate starts its dwell
          candidateSince = sample.t;
        } else if (sample.t - candidateSince >= dwell) {
          selected = leader;
          lastSwitch = sample.t;
          candidate = -1;
          switched = true;
        }
      }
      sample.lead = emaRight - emaLeft;
      sample.selected = selected;
      sample.candidate = candidate;
      sample.candidateSince = candidateSince;

      // Counts cover the video itself, not the warm-up before it.
      if (sample.t >= 0) {
        totals.switches += switched ? 1 : 0;
        totals.ignored += hadCandidate && candidate < 0 && !switched ? 1 : 0;
        if (sample.raw !== AWAY && lastRaw >= 0 && sample.raw !== lastRaw) {
          totals.rawSwitches++;
        }
      }
      if (sample.raw !== AWAY) {
        lastRaw = sample.raw;
      }
    });
  }

  // The newest sample at or before a time on the video, or -1.
  function sampleIndexAt(time) {
    let low = 0;
    let high = samples.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (samples[middle].t <= time) {
        found = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    return found;
  }

  /* ---------- The chart  ---------- */

  function chartX(time) {
    return clamp(time, 0, duration) / duration * CHART_WIDTH;
  }

  function curveY(lead) {
    return (50 - clamp(lead, -1, 1) * 40).toFixed(1);
  }

  // One filled path per side: each sample's value lasts until the next sample. Away is left empty.
  function drawStrip(svg, valueOf) {
    const paths = ["", ""];
    let runValue = null;
    let runStart = 0;
    const closeRun = (end) => {
      if (runValue === LEFT || runValue === RIGHT) {
        const x0 = chartX(runStart);
        const x1 = chartX(end);
        if (x1 > x0) {
          paths[runValue] += "M" + x0.toFixed(1) + " 0H" + x1.toFixed(1) + "V10H" + x0.toFixed(1) + "Z";
        }
      }
    };
    samples.forEach((sample) => {
      const value = valueOf(sample);
      if (value !== runValue) {
        closeRun(sample.t);
        runValue = value;
        runStart = sample.t;
      }
    });
    closeRun(duration);
    svg.querySelector(".strip-left").setAttribute("d", paths[0]);
    svg.querySelector(".strip-right").setAttribute("d", paths[1]);
  }

  function drawChart() {
    band.setAttribute("y", curveY(settings.tau));
    band.setAttribute("height", (settings.tau * 80).toFixed(1));
    let lead = "";
    const firstShown = Math.max(0, sampleIndexAt(0));
    for (let i = firstShown; i < samples.length; i++) {
      lead += (lead ? "L" : "M") + chartX(samples[i].t).toFixed(1) + " " + curveY(samples[i].lead);
    }
    leadPath.setAttribute("d", lead + "H" + CHART_WIDTH);
    drawStrip(rawStrip, (sample) => sample.raw);
    drawStrip(selectedStrip, (sample) => sample.selected);
    readouts.switches.textContent = String(totals.switches);
    readouts.rawSwitches.textContent = String(totals.rawSwitches);
    readouts.ignored.textContent = String(totals.ignored);
  }

  function rerun() {
    readSettings();
    runFilter();
    drawChart();
    lastShownSide = -1;
    showTime(position);
  }

  /* ---------- Showing a moment ---------- */

  let lastShownSide = -1;
  let position = 0;   // seconds into the video; video can't seek before it has loaded
  let plotLeft = 0;
  let plotWidth = 1;

  function snapToPixel(cssPixels) {
    const ratio = window.devicePixelRatio || 1;
    return Math.round(cssPixels * ratio) / ratio;
  }

  // Puts the playhead over the plot column, from the top strip to the bottom one.
  function measureChart() {
    // Measured from the chart's padding edge, where the absolutely placed playhead starts.
    const chartBox = chart.getBoundingClientRect();
    const originLeft = chartBox.left + chart.clientLeft;
    const originTop = chartBox.top + chart.clientTop;
    const curveBox = curve.getBoundingClientRect();
    plotLeft = curveBox.left - originLeft;
    plotWidth = curveBox.width || 1;
    // Whole device pixels, so the line's ends aren't smeared across two rows (that left a faint trail as it moved).
    const top = snapToPixel(rawStrip.getBoundingClientRect().top - originTop - 4);
    const bottom = snapToPixel(selectedStrip.getBoundingClientRect().bottom - originTop + 4);
    playhead.style.top = top + "px";
    playhead.style.height = (bottom - top) + "px";
  }

  function showTime(time) {
    position = time;
    const index = sampleIndexAt(time);
    const sample = index >= 0 ? samples[index] : null;
    const side = sample ? sample.selected : LEFT;
    if (side !== lastShownSide) {
      lastShownSide = side;
      screen.classList.toggle("is-right", side === RIGHT);
      tiles.forEach((tile, tileSide) => {
        tile.classList.toggle("is-on-air", tileSide === side);   // the outline shows which camera is live
      });
    }
    tiles.forEach((tile, tileSide) => {
      const waiting = sample && sample.candidate === tileSide
        ? clamp((time - sample.candidateSince) / Math.max(settings.dwell, 1e-6), 0, 1)
        : 0;
      tileMeters[tileSide].style.transform = "scaleX(" + waiting.toFixed(3) + ")";
    });
    const progress = clamp(time / duration, 0, 1);
    playhead.style.transform = "translateX(" + snapToPixel(plotLeft + progress * plotWidth) + "px)";
    chart.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    chart.setAttribute("aria-valuetext", time.toFixed(1) + " seconds, " + SIDE_NAMES[side].toLowerCase() + " on air");
  }

  // The tiles' thumbnails: each half of the video, drawn small.
  let lastThumbnailTime = 0;
  function drawThumbnails() {
    if (video.readyState < 2 || !video.videoWidth) {
      return;
    }
    const halfWidth = video.videoWidth / 2;
    tileContexts.forEach((context, side) => {
      context.drawImage(video, side * halfWidth, 0, halfWidth, video.videoHeight, 0, 0, tileViews[side].width, tileViews[side].height);
    });
  }

  /* ---------- Playback ---------- */

  let isVisible = false;
  let visitorChoice = null;   // true after Play, false after Pause; null leaves it to autoplay

  function updatePlayback() {
    const autoplay = motionEnabled && !Site.animationsPaused;
    const shouldPlay = isVisible && (visitorChoice === true || (visitorChoice === null && autoplay));
    if (shouldPlay && video.paused) {
      const playPromise = video.play();
      if (playPromise && playPromise.catch) {
        playPromise.catch(() => { visitorChoice = false; showPlayButton(); });
      }
    } else if (!shouldPlay && !video.paused) {
      video.pause();
    }
  }

  function showPlayButton() {
    playButton.textContent = video.paused ? "Play" : "Pause";
  }

  playButton.addEventListener("click", () => {
    visitorChoice = video.paused;
    if (visitorChoice) {
      video.preload = "auto";
    }
    updatePlayback();
  });
  video.addEventListener("play", showPlayButton);
  video.addEventListener("pause", showPlayButton);
  ["loadeddata", "seeked"].forEach((eventName) => {
    video.addEventListener(eventName, () => {
      drawThumbnails();
      showTime(video.currentTime);
    });
  });

  // The top bar's pause button stops the video; resuming hands it back to autoplay.
  Site.onPauseChange(() => {
    visitorChoice = null;
    updatePlayback();
  });

  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      isVisible = entries[entries.length - 1].isIntersecting;
      if (isVisible && video.preload === "none") {
        video.preload = "auto";   // load the first frame for the thumbnails, even before it plays
      }
      updatePlayback();
    }, { threshold: 0.25 }).observe(demo);
  } else {
    isVisible = true;
    video.preload = "auto";
  }

  /* ---------- Scrubbing ---------- */

  function seekTo(time) {
    if (!video.paused) {
      visitorChoice = false;
      video.pause();
    }
    const target = clamp(time, 0, Math.max(0, duration - 0.001));
    if (video.readyState >= 1) {
      video.currentTime = target;
    } else {
      video.preload = "auto";
      video.addEventListener("loadedmetadata", () => { video.currentTime = target; }, { once: true });
    }
    showTime(target);
  }

  Site.makeScrubbable(chart, {
    area: curve,
    onFraction: (fraction) => seekTo(fraction * duration),
    onStep: (steps) => seekTo(position + steps * DEMO.keyStep)
  });

  /* ---------- Start ---------- */

  // Debounced summary for screen readers; silent on load.
  const statusLine = document.getElementById("glance-status");
  const ANNOUNCE_DELAY = 700;   // ms after the last change
  let announceTimer = 0;

  function count(number, one, many) {
    return number + " " + (number === 1 ? one : many);
  }

  function announceResult() {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      if (!statusLine) {
        return;
      }
      statusLine.textContent = "Dwell " + sliders.dwell.format(settings.dwell)
        + ", margin " + sliders.tau.format(settings.tau)
        + ", hold-off " + sliders.holdoff.format(settings.holdoff) + ": "
        + count(totals.switches, "switch", "switches") + " with the filter, "
        + totals.rawSwitches + " without it, "
        + count(totals.ignored, "glance", "glances") + " ignored.";
    }, ANNOUNCE_DELAY);
  }

  Object.keys(sliders).forEach((name) => sliders[name].input.addEventListener("input", () => {
    rerun();
    announceResult();
  }));
  if (resetButton) {
    resetButton.addEventListener("click", () => {
      Object.keys(sliders).forEach((name) => {
        sliders[name].input.value = defaultValues[name];
      });
      playButton.focus();   // the button greys out now, and a disabled button can't keep the keyboard's focus
      rerun();
      announceResult();
    });
  }
  readSettings();
  runFilter();
  drawChart();
  Site.onMeasure(() => {
    measureChart();
    showTime(position);
  });

  Site.onFrame((now) => {
    if (!isVisible || video.paused) {
      return;
    }
    showTime(video.currentTime);
    if (now - lastThumbnailTime >= 1000 / DEMO.thumbnailFps) {
      lastThumbnailTime = now;
      drawThumbnails();
    }
  });
})(window.Site);
