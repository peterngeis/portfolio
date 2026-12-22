/*
 * painter.js
 * The class demo: a browser re-creation of the concurrent canvas painter.
 *
 * Runs the painters once in wasm/painter.c (compiled to WebAssembly), recording the order
 * pixels were painted, and plays that recording back at a fixed frame rate. The two render
 * rates only change which recorded moments become frames:
 *   linear      every frame covers an equal share of the painters' rounds
 *   non-linear  frames are spaced by pixels painted, slowing near the end
 */
(function (Site) {
  "use strict";
  const { clamp, motionEnabled } = Site;

  /* ---------- Settings you can tweak ---------- */

  const PAINTER = {
    size: 240,             // canvas width and height in pixels (up to 512)
    framesPerSecond: 36,   // playback frame rate
    holdStart: 12,         // frames held on the starting dots
    holdEnd: 20,           // frames held on the finished canvas
    targetFrames: 450,     // TARGET_FRAMES from the C version
    stepLimit: 9e7         // safety cap on painter steps
  };

  /* ---------- Elements and shared state ---------- */

  const canvas = document.getElementById("painter-canvas");
  if (!canvas) {
    return;
  }
  const context = canvas.getContext("2d");
  const canvasWidth = PAINTER.size;
  const canvasHeight = PAINTER.size;
  const pixelCount = canvasWidth * canvasHeight;
  const imageData = context.createImageData(canvasWidth, canvasHeight);
  const pixelBytes = imageData.data;   // red, green, blue, alpha for every pixel

  // One painter per logical core of the visitor's device (between 4 and 16).
  const painterCount = Math.max(4, Math.min(16, navigator.hardwareConcurrency || 8));

  const BASE_COLORS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 0, 255], [0, 255, 255]];

  const FRAMES_PER_SECOND = PAINTER.framesPerSecond;
  const HOLD_START_FRAMES = PAINTER.holdStart;
  const HOLD_END_FRAMES = PAINTER.holdEnd;
  const TARGET_FRAMES = PAINTER.targetFrames;
  const STEP_LIMIT = PAINTER.stepLimit;

  let baseColorIndex = 3;     // the first run is always purple; later runs pick a random color
  let isFirstRun = true;
  let recording = null;       // the recorded painting (see startRecording)
  let isRecording = false;
  let playWhenReady = false;
  const frameSchedules = { linear: null, nonlinear: null };   // for each render rate: how many pixels are shown in each frame
  let renderRate = "nonlinear";
  let frameIndex = 0;         // the frame currently shown
  let pixelsDrawn = 0;        // how many recorded pixels are drawn on the canvas right now
  let isPlaying = false;
  let playbackStartTime = 0;
  let playbackStartIndex = 0;

  const playButton = document.getElementById("painter-play");
  const statusLabel = document.getElementById("painter-status");
  const retryButton = document.createElement("button");
  retryButton.type = "button";
  retryButton.className = "pill painter-retry";
  retryButton.textContent = "Retry";
  retryButton.hidden = true;
  statusLabel.after(retryButton);
  retryButton.addEventListener("click", () => {
    playButton.focus();
    ensureRecording(playWhenReady);
  });
  const chart = document.getElementById("painter-chart");
  const currentCurve = chart.querySelector(".curve-current");
  const otherCurve = chart.querySelector(".curve-other");
  const playhead = chart.querySelector(".playhead");
  const percentReadout = document.getElementById("painter-percent");
  const tailReadout = document.getElementById("painter-tail-share");

  // Blank pixels take the theme's --paper.
  let paper = [255, 255, 255];
  function readPaper() {
    const probe = document.createElement("span");
    probe.style.color = "var(--paper)";
    canvas.parentElement.appendChild(probe);
    const rgb = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g);
    probe.remove();
    if (rgb && rgb.length >= 3) {
      paper = rgb.slice(0, 3).map(Number);
    }
  }
  readPaper();

  function clearCanvas() {
    for (let byteIndex = 0; byteIndex < pixelBytes.length; byteIndex += 4) {
      pixelBytes[byteIndex] = paper[0];
      pixelBytes[byteIndex + 1] = paper[1];
      pixelBytes[byteIndex + 2] = paper[2];
      pixelBytes[byteIndex + 3] = 255;
    }
    pixelsDrawn = 0;
  }

  new MutationObserver(() => {
    readPaper();
    const shown = pixelsDrawn;
    clearCanvas();
    if (recording && shown) {
      paintUpTo(shown);
    } else {
      context.putImageData(imageData, 0, 0);
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  clearCanvas();
  context.putImageData(imageData, 0, 0);

  /* ---------- Recording: run the painters once ---------- */

  let painterModule = null;   // wasm/painter.wasm's exports, once loaded

  // A rejection isn't cached, so Retry fetches again.
  function loadPainters() {
    if (!painterModule) {
      painterModule = fetch("wasm/painter.wasm")
        .then((response) => {
          if (!response.ok) {
            throw new Error("HTTP " + response.status);
          }
          return response.arrayBuffer();
        })
        .then((bytes) => WebAssembly.instantiate(bytes))
        .then((result) => result.instance.exports)
        .catch((error) => {
          painterModule = null;
          throw error;
        });
    }
    return painterModule;
  }

  function startRecording(painters) {
    if (!isFirstRun) {
      baseColorIndex = (Math.random() * BASE_COLORS.length) | 0;
    }
    isFirstRun = false;

    // Each painter gets a darker or lighter shade of one base color.
    const baseColor = BASE_COLORS[baseColorIndex];
    const shades = [];
    for (let painterId = 0; painterId < painterCount; painterId++) {
      const brightness = 0.1 + 0.85 * (painterId / painterCount);
      shades.push([(baseColor[0] * brightness) | 0, (baseColor[1] * brightness) | 0, (baseColor[2] * brightness) | 0]);
    }

    const seed = crypto.getRandomValues(new Uint32Array(2));
    painters.start(canvasWidth, painterCount, STEP_LIMIT, seed[0], seed[1]);
    recording = { shades, isDone: false };
  }

  function finishRecording(painters) {
    painters.build_schedules(HOLD_START_FRAMES, HOLD_END_FRAMES, TARGET_FRAMES);

    // Copied out of wasm memory, which the next run reuses.
    const memory = painters.memory.buffer;
    const paintedCount = painters.painted_count();
    recording.paintOrder = new Int32Array(memory, painters.paint_order(), paintedCount).slice();
    recording.paintedBy = new Uint8Array(memory, painters.painted_by(), paintedCount).slice();
    recording.isDone = true;
    frameSchedules.linear = new Int32Array(memory, painters.linear_schedule(), painters.linear_length()).slice();
    frameSchedules.nonlinear = new Int32Array(memory, painters.nonlinear_schedule(), painters.nonlinear_length()).slice();
    tailReadout.textContent = painters.tail_share() + "%";   // share of the rounds the last 1% of pixels took
  }

  /* ---------- Chart ---------- */

  // The curve of "share of the canvas painted" over playback time, drawn in a 600 x 100 box.
  function curvePath(schedule) {
    const lastIndex = schedule.length - 1;
    const sampleSpacing = Math.max(1, Math.floor(lastIndex / 400));
    let path = "";
    for (let index = 0; index <= lastIndex; index += sampleSpacing) {
      path += (index ? "L" : "M") + (index / lastIndex * 600).toFixed(1) + " " + (100 - schedule[index] / pixelCount * 100).toFixed(2);
    }
    return path + "L600 " + (100 - schedule[lastIndex] / pixelCount * 100).toFixed(2);
  }

  function drawCurves() {
    if (!frameSchedules.linear) {
      return;
    }
    const otherRate = renderRate === "linear" ? "nonlinear" : "linear";
    currentCurve.setAttribute("d", curvePath(frameSchedules[renderRate]));
    otherCurve.setAttribute("d", curvePath(frameSchedules[otherRate]));
  }

  /* ---------- Drawing and playback ---------- */

  // Draws recorded pixels until exactly `targetCount` are on the canvas (clearing first when going backward).
  function paintUpTo(targetCount) {
    if (targetCount < pixelsDrawn) {
      clearCanvas();
    }
    const { paintOrder, paintedBy, shades } = recording;
    for (let index = pixelsDrawn; index < targetCount; index++) {
      const byteIndex = paintOrder[index] * 4;
      const shade = shades[paintedBy[index]];
      pixelBytes[byteIndex] = shade[0];
      pixelBytes[byteIndex + 1] = shade[1];
      pixelBytes[byteIndex + 2] = shade[2];
    }
    pixelsDrawn = targetCount;
    context.putImageData(imageData, 0, 0);
  }

  function showFrame(requestedIndex) {
    const schedule = frameSchedules[renderRate];
    const lastIndex = schedule.length - 1;
    frameIndex = clamp(requestedIndex, 0, lastIndex);
    paintUpTo(schedule[frameIndex]);

    const playheadX = (frameIndex / lastIndex * 600).toFixed(1);
    playhead.setAttribute("x1", playheadX);
    playhead.setAttribute("x2", playheadX);

    const percentPainted = Math.floor(schedule[frameIndex] / pixelCount * 100);
    percentReadout.textContent = percentPainted + "%";
    chart.setAttribute("aria-valuenow", String(Math.round(frameIndex / lastIndex * 100)));
    chart.setAttribute("aria-valuetext", "Frame " + (frameIndex + 1) + " of " + schedule.length + ", " + percentPainted + "% painted");
  }

  // Makes sure the painting has been recorded, then plays it if asked to.
  function ensureRecording(playWhenDone) {
    if (playWhenDone) {
      playWhenReady = true;
    }
    if (recording && recording.isDone) {
      if (playWhenReady && !Site.animationsPaused) {   // while paused, it waits for the site to resume
        playWhenReady = false;
        play();
      }
      return;
    }
    if (isRecording) {
      return;
    }
    isRecording = true;
    retryButton.hidden = true;
    statusLabel.textContent = "Running " + painterCount + " painters…";
    statusLabel.hidden = false;

    loadPainters().then((painters) => {
      startRecording(painters);

      // Record in short slices so the page stays responsive while the painters run.
      (function runNextSlice() {
        if (!recording) {   // "New run" was pressed mid-recording
          startRecording(painters);
        }
        const startTime = performance.now();
        let isFinished = false;
        while (!isFinished && performance.now() - startTime < 14) {
          isFinished = painters.run(256);
        }
        statusLabel.textContent = "Running " + painterCount + " painters… " + Math.floor(painters.painted_count() / pixelCount * 100) + "%";
        if (!isFinished) {
          setTimeout(runNextSlice, 0);
          return;
        }
        finishRecording(painters);
        isRecording = false;
        statusLabel.hidden = true;
        drawCurves();
        clearCanvas();
        showFrame(0);
        if (playWhenReady) {
          playWhenReady = false;
          play();
        } else {
          playButton.textContent = "Play";
        }
      })();
    }, (error) => {
      console.error("painter.wasm failed to load:", error);
      isRecording = false;
      statusLabel.textContent = "The painters couldn't load.";
      retryButton.hidden = false;
    });
  }

  let playbackFrame = 0;   // one playback chain at a time

  function advancePlayback(now) {
    if (!isPlaying) {
      return;
    }
    const schedule = frameSchedules[renderRate];
    const lastIndex = schedule.length - 1;
    const targetIndex = playbackStartIndex + Math.floor((now - playbackStartTime) * FRAMES_PER_SECOND / 1000);
    if (targetIndex >= lastIndex) {
      showFrame(lastIndex);
      isPlaying = false;
      playButton.textContent = "Replay";
      return;
    }
    if (targetIndex !== frameIndex) {
      showFrame(targetIndex);
    }
    playbackFrame = requestAnimationFrame(advancePlayback);
  }

  function play() {
    if (!recording || !recording.isDone) {
      ensureRecording(true);
      return;
    }
    const lastIndex = frameSchedules[renderRate].length - 1;
    if (frameIndex >= lastIndex) {
      frameIndex = 0;
    }
    isPlaying = true;
    playbackStartIndex = frameIndex;
    playbackStartTime = performance.now();
    playButton.textContent = "Pause";
    cancelAnimationFrame(playbackFrame);
    playbackFrame = requestAnimationFrame(advancePlayback);
  }

  function pause() {
    isPlaying = false;
    cancelAnimationFrame(playbackFrame);
    const isAtEnd = frameSchedules[renderRate] && frameIndex >= frameSchedules[renderRate].length - 1;
    playButton.textContent = isAtEnd ? "Replay" : "Play";
  }

  /* ---------- Controls ---------- */

  playButton.addEventListener("click", () => {
    if (isPlaying) {
      pause();
    } else if (Site.animationsPaused) {
      Site.setAnimationsPaused(false);   // playing the demo resumes everything, so the top-bar button agrees
      if (!isPlaying) {
        play();
      }
    } else {
      play();
    }
  });

  document.getElementById("painter-new-run").addEventListener("click", () => {
    isPlaying = false;
    cancelAnimationFrame(playbackFrame);
    recording = null;
    frameSchedules.linear = null;
    frameSchedules.nonlinear = null;
    frameIndex = 0;
    currentCurve.removeAttribute("d");
    otherCurve.removeAttribute("d");
    tailReadout.textContent = "–";
    clearCanvas();
    context.putImageData(imageData, 0, 0);
    ensureRecording(true);
  });

  document.getElementById("painter-render-rate").addEventListener("change", (event) => {
    renderRate = event.target.value;
    drawCurves();
    if (recording && recording.isDone) {
      pause();
      frameIndex = 0;
      showFrame(0);
      play();
    }
  });

  // Scrubbing: dragging along the chart, or its keys, jumps to that moment.
  function seekToFrame(index) {
    if (!recording || !recording.isDone) {
      return;
    }
    if (isPlaying) {
      pause();
    }
    showFrame(index);
    playButton.textContent = frameIndex >= frameSchedules[renderRate].length - 1 ? "Replay" : "Play";
  }

  Site.makeScrubbable(chart, {
    shiftSteps: 20,
    onFraction: (fraction) => seekToFrame(Math.round(fraction * (frameSchedules[renderRate] ? frameSchedules[renderRate].length - 1 : 0))),
    onStep: (steps) => seekToFrame(frameIndex + steps)
  });

  // The demo and the top-bar pause button work as one: pausing site-wide pauses the demo, and resuming plays it
  // again if it's on screen and was stopped partway (whichever button stopped it), or hasn't started yet. A
  // finished demo stays on Replay.
  let isOnScreen = false;
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      entries.forEach((entry) => { isOnScreen = entry.isIntersecting; });
    }, { threshold: 0.25 }).observe(canvas);
  }

  Site.onPauseChange((isPaused) => {
    if (isPaused) {
      if (isPlaying) {
        pause();
      }
      return;
    }
    if (!isOnScreen || isPlaying) {
      return;
    }
    if (recording && recording.isDone) {
      const lastIndex = frameSchedules[renderRate].length - 1;
      if (frameIndex < lastIndex) {
        playWhenReady = false;
        play();
      }
    } else {
      ensureRecording(true);
    }
  });

  /* ---------- Start the recording early, and play when the canvas is on screen ---------- */

  if ("IntersectionObserver" in window) {
    // Start recording while the canvas is still up to 900px away, so playback can begin instantly.
    const recordingObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          ensureRecording(false);
          recordingObserver.disconnect();
        }
      });
    }, { rootMargin: "900px 0px" });
    recordingObserver.observe(canvas);

    if (motionEnabled) {
      const autoplayObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && !Site.animationsPaused) {   // while paused, it waits for its Play button
            ensureRecording(true);
            autoplayObserver.disconnect();
          }
        });
      }, { threshold: 0.75 });   // starts once the canvas is mostly on screen, as its pause begins
      autoplayObserver.observe(canvas);
    }
  }
})(window.Site);
