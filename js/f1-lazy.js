/*
 * f1-lazy.js
 * Keeps the F1 data files and chart modules off the critical path. The F1 section sits far
 * below the fold, so this waits until the section nears the viewport, then loads the files
 * in their original order: index, career data, constructor data, then the two modules.
 * Each tag sets async=false, so the browser fetches in parallel but runs them in order.
 * After the last module runs, the charts keep drawing while season data streams in, which
 * changes the height of the scroll-pause frames around them. A ResizeObserver on both frames
 * re-runs the layout passes (Site.measureNow) after each change, so the pauses never go stale.
 */
(function (Site) {
  "use strict";

  const FILES = [
    "f1-data/f1-index.js",
    "f1-data/f1-careers.js",
    "f1-data/f1-constructors.js",
    "js/career-counter.js",
    "js/race-chart.js"
  ];
  const VIEWPORT_AHEAD = 1200; // start loading this many pixels before the section is visible

  function remeasureFrames() {
    // The race chart draws in stages as season data arrives; coalesce the redraws into one pass.
    let timer = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (Site && Site.measureNow) {
          Site.measureNow();
        }
      }, 150);
    });
    document.querySelectorAll('.scroll-pause[data-pause^="f1"] > :first-child').forEach((frame) => ro.observe(frame));
  }

  function loadAll() {
    FILES.forEach((src, i) => {
      const tag = document.createElement("script");
      tag.src = src;
      tag.async = false;
      if (i === FILES.length - 1) {
        tag.onload = () => {
          remeasureFrames();
          if (Site && Site.measureNow) {
            Site.measureNow();
          }
        };
      }
      document.body.appendChild(tag);
    });
  }

  const section = document.getElementById("class-demo-f1");
  if (!section || !("IntersectionObserver" in window)) {
    loadAll();
    return;
  }
  const io = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      io.disconnect();
      loadAll();
    }
  }, { rootMargin: VIEWPORT_AHEAD + "px 0px" });
  io.observe(section);
})(window.Site);