/*
 * f1-lazy.js
 * Loads the F1 data and chart modules (FILES, in order) once the section nears the screen, with a loading line and,
 * on failure, Retry. ResizeObserver, where available, re-runs Site.measureNow as the charts grow.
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
  const VIEWPORT_AHEAD = 1200; // px before the section is visible
  const FILE_TIMEOUT = 20000;  // ms per file

  const section = document.getElementById("class-demo-f1");
  let loaded = 0;              // files done, so Retry resumes where it stopped
  let attempt = 0;
  let isLoading = false;

  const status = document.createElement("div");
  status.className = "f1-load-status";
  status.setAttribute("role", "status");
  status.innerHTML = '<span class="f1-load-message"></span> <button type="button" class="pill f1-retry" hidden>Retry</button>';
  const message = status.querySelector(".f1-load-message");
  const retry = status.querySelector(".f1-retry");
  if (section) {
    section.prepend(status);
  }

  function show(text, canRetry) {
    message.textContent = text;
    retry.hidden = !canRetry;
    status.hidden = !text;
  }

  function measure() {
    if (Site && Site.measureNow) {
      Site.measureNow();
    }
  }

  function remeasureFrames() {
    if (!("ResizeObserver" in window)) {
      return;
    }
    let timer = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, 150);
    });
    document.querySelectorAll(".scroll-pause[data-pause^='f1'] > :first-child").forEach((frame) => ro.observe(frame));
  }

  function loadFile(src) {
    return new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.src = attempt ? src + "?retry=" + attempt : src;
      const timer = setTimeout(() => { tag.remove(); reject(new Error("timeout")); }, FILE_TIMEOUT);
      tag.onload = () => { clearTimeout(timer); resolve(); };
      tag.onerror = () => { clearTimeout(timer); tag.remove(); reject(new Error("failed")); };
      document.body.appendChild(tag);
    });
  }

  function loadAll() {
    if (isLoading) {
      return;
    }
    isLoading = true;
    show("Loading the F1 charts…", false);
    const next = () => {
      if (loaded === FILES.length) {
        isLoading = false;
        if (document.activeElement === retry) {
          section.setAttribute("tabindex", "-1");
          section.focus({ preventScroll: true });
        }
        show("", false);
        remeasureFrames();
        measure();
        return;
      }
      loadFile(FILES[loaded]).then(() => {
        loaded += 1;
        next();
      }, () => {
        isLoading = false;
        show("The F1 charts couldn't load.", true);
        measure();
      });
    };
    next();
  }

  retry.addEventListener("click", () => {
    attempt += 1;
    loadAll();
  });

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
