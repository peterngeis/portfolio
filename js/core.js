/*
 * core.js
 * Shared helpers and the single animation loop that drives every scroll effect.
 *
 * Other scripts plug in through two hooks:
 *   Site.onMeasure(measureFunction, order)
 *       Runs on load, on a real resize, and on web font update.
 *       A lower "order" runs first: Scripts that change the layout run before scripts that read positions.
 *   Site.onFrame(frameFunction)
 *       Runs every frame as frameFunction(now, framesElapsed).
 * Functions with the same order are listed in index.html.
 */
window.Site = (function () {
  "use strict";

  // Desktop and trackpad: how quickly the smoothed scroll position catches up to the real one (0 to 1; higher = snappier).
  const SCROLL_SMOOTHING = 0.16;

  // After the page loads, a link like petergeis.com/#off-the-clock is re-aligned for this many milliseconds,
  // because sections above it finish sizing themselves after the browser first jumps there.
  const HASH_SETTLE_DURATION = 1500;

  // In-page links (the top bar, the On the clock / Off the clock panels) slide to their section when it's close,
  // the way scrolling there would. A link that would scroll through a section marked data-scroll-scene in index.html
  // (the field photo map tour, the build photo zoom), or that is far away, jumps straight there behind a quick fade
  // instead, so nothing plays on the way. Either way the site moves the page itself and updates the address without
  // a navigation, rather than handing the link to the browser.
  const LONG_JUMP = {
    screens: 1.5,         // closer than this always slides
    slideScreens: 3,      // up to this far slides too, if no scroll scene is in the way
    fadeTime: 170         // milliseconds; matches the fade in css/base.css
  };

  // Addresses for the parts of the page worth linking to, like petergeis.com/#off-the-clock/faceforward.
  // There are helper methods that make the address bar quietly update to follow the section on screen below.
  const SECTION_LINKS = [
    { path: "on-the-clock", id: "on-the-clock", through: "senior-design" },
    { path: "on-the-clock/class-demos", id: "class-demo" },
    { path: "on-the-clock/class-demos/painter", id: "painter" },
    { path: "on-the-clock/class-demos/f1", id: "class-demo-f1" },
    { path: "on-the-clock/senior-design", id: "senior-design" },
    { path: "off-the-clock", id: "off-the-clock", through: "builds" },
    { path: "off-the-clock/faceforward", id: "faceforward" },
    { path: "contact", id: "contact" }
  ];
  const ADDRESS_LINE = 0.33;   // the section percentage scrolled is the one you're in

  // The landing screen waits for the web font before it appears, so the name never visibly resizes.
  // On a slow connection it stops waiting after this many milliseconds and uses the fallback font.
  const FONT_WAIT_LIMIT = 2500;

  const root = document.documentElement;
  const measureSteps = [];
  const frameSteps = [];

  // Touch screens already scroll with native momentum. Smoothing it a second time makes effects driven by
  // script lag behind the native layers, so phones and tablets follow the real scroll position exactly.
  const isTouchScreen = window.matchMedia("(pointer: coarse)").matches;

  // An invisible element as tall as the "small viewport" (100svh). Unlike window.innerHeight, it does not
  // change when a phone's address bar slides in and out, so layout measurements stay stable while scrolling.
  const viewportProbe = document.createElement("div");
  viewportProbe.setAttribute("aria-hidden", "true");
  viewportProbe.style.cssText = "position:fixed;left:0;top:0;width:1px;height:100svh;visibility:hidden;pointer-events:none;";
  document.body.appendChild(viewportProbe);

  function readViewportHeight() {
    const probeHeight = viewportProbe.offsetHeight;
    return probeHeight > 0 ? probeHeight : window.innerHeight;
  }

  const Site = {
    // False when the visitor's device asks for reduced motion (set by the small script in <head>).
    motionEnabled: root.classList.contains("motion-enabled"),

    // Viewport size, refreshed before every measure pass. The height is the small viewport height (see above).
    viewportHeight: readViewportHeight(),
    viewportWidth: window.innerWidth,

    // Phone breakpoint, matching css/responsive.css. Modules use this instead of repeating the number.
    phoneMaximumWidth: 760,

    // Smoothed scroll position, and how far it moved since the last frame.
    scrollY: window.scrollY,
    velocity: 0,

    // Scroll-pause frames, filled in by js/scroll-pause.js:
    pauseFrames: {},

    clamp(value, minimum, maximum) {
      return value < minimum ? minimum : value > maximum ? maximum : value;
    },

    // Ease-out curve used by the photo zoom and the loader. A higher exponent gives a longer, softer finish.
    easeOut(progress) {
      return 1 - Math.pow(1 - progress, 2);
    },

    // Distance from the top of the page to an element. Only trust this inside a measure pass:
    // (see html.is-measuring in css/scroll-pause.css).
    documentTop(element) {
      return element.getBoundingClientRect().top + window.scrollY;
    },

    onMeasure(measureFunction, order) {
      measureSteps.push({
        run: measureFunction,
        order: order === undefined ? 50 : order,
        registrationIndex: measureSteps.length
      });
      measureSteps.sort((first, second) => {
        return first.order - second.order || first.registrationIndex - second.registrationIndex;
      });
    },

    onFrame(frameFunction) {
      frameSteps.push(frameFunction);
    },

    // Resolves once the display font has loaded (or after FONT_WAIT_LIMIT), so text can be measured for good.
    fontsReady: new Promise((resolve) => {
      if (!document.fonts || !document.fonts.load) {
        resolve();
        return;
      }
      const giveUp = setTimeout(resolve, FONT_WAIT_LIMIT);
      document.fonts.load("800 100px Epilogue")
        .then(() => document.fonts.ready)
        .then(() => { clearTimeout(giveUp); resolve(); }, () => { clearTimeout(giveUp); resolve(); });
    }),

    // Runs a layout pass right away instead of on the next frame.
    measureNow() {
      measureLayout();
    },

    // A chart that scrubs playback: drag along `area`, or use the arrow keys (Shift: shiftSteps), Home, and End.
    makeScrubbable(chart, { area = chart, shiftSteps = 5, onFraction, onStep }) {
      const seekToPointer = (clientX) => {
        const box = area.getBoundingClientRect();
        onFraction(Site.clamp((clientX - box.left) / box.width, 0, 1));
      };
      chart.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) {
          return;
        }
        chart.setPointerCapture(event.pointerId);
        seekToPointer(event.clientX);
      });
      chart.addEventListener("pointermove", (event) => {
        if (chart.hasPointerCapture(event.pointerId)) {
          seekToPointer(event.clientX);
        }
      });
      chart.addEventListener("keydown", (event) => {
        const steps = event.shiftKey ? shiftSteps : 1;
        if (event.key === "ArrowRight" || event.key === "ArrowUp") {
          onStep(steps);
        } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
          onStep(-steps);
        } else if (event.key === "Home") {
          onFraction(0);
        } else if (event.key === "End") {
          onFraction(1);
        } else {
          return;
        }
        event.preventDefault();
      });
    }
  };

  let lastMeasuredWidth = Site.viewportWidth;
  let lastMeasuredHeight = Site.viewportHeight;

  // Runs every animation once, so the first frame painted after a layout is up to date.
  function runEveryFrameFunctionOnce() {
    const now = performance.now();
    for (const frameStep of frameSteps) {
      frameStep(now, 0);
    }
  }

  // A layout pass briefly puts pinned frames back in place, which can make the browser nudge the scroll anchoring
  //  or clamp it near the bottom of the page. So each pass notes which top-level block of the page
  // the visitor is in and how far into it, and puts them back exactly there afterward.
  const pageBlocks = Array.from(document.querySelectorAll("main > *, body > footer"));

  function rememberScrollPlace() {
    const scrollTop = window.scrollY;
    if (scrollTop <= 0) {
      return null;
    }
    let currentBlock = null;
    for (const block of pageBlocks) {
      if (block.getBoundingClientRect().top <= 1) {
        currentBlock = block;
      }
    }
    return currentBlock ? { block: currentBlock, offset: -currentBlock.getBoundingClientRect().top } : null;
  }

  function returnToScrollPlace(place) {
    if (!place) {
      return;
    }
    const goal = Math.round(place.block.getBoundingClientRect().top + window.scrollY + place.offset);
    if (Math.abs(window.scrollY - goal) > 1) {
      window.scrollTo({ top: goal, behavior: "instant" });
      Site.scrollY = window.scrollY;
    }
  }

  function measureLayout() {
    Site.viewportHeight = readViewportHeight();
    Site.viewportWidth = window.innerWidth;
    lastMeasuredWidth = Site.viewportWidth;
    lastMeasuredHeight = Site.viewportHeight;

    const scrollPlace = rememberScrollPlace();
    root.classList.add("is-measuring");
    for (const measureStep of measureSteps) {
      measureStep.run();
    }
    root.classList.remove("is-measuring");
    returnToScrollPlace(scrollPlace);

    runEveryFrameFunctionOnce();
  }

  // Links such as /#off-the-clock: sections above the target change height while the page settles,
  // jump to the target again until the visitor takes over with the wheel, a touch, or a key.
  let isSettling = true;
  let visitorHasInteracted = false;
  ["wheel", "touchstart", "keydown", "pointerdown"].forEach((eventName) => {
    window.addEventListener(eventName, () => { visitorHasInteracted = true; }, { passive: true, once: true });
  });

  const scrollScenes = Array.from(document.querySelectorAll("[data-scroll-scene]"));

  // Whether scrolling from here to the target would pass through a scroll scene (the target itself doesn't count).
  function crossesScrollScene(target) {
    const targetTop = target.getBoundingClientRect().top;
    const from = Math.min(0, targetTop) + 2;
    const to = Math.max(0, targetTop) - 2;
    return scrollScenes.some((scene) => {
      if (scene === target || scene.contains(target)) {
        return false;
      }
      const box = scene.getBoundingClientRect();
      return box.top < to && box.bottom > from;
    });
  }

  // A slide: eases in and out, longer for longer distances. Any wheel, touch, or key stops it where it is.
  let linkSlide = 0;

  function stopLinkSlide() {
    cancelAnimationFrame(linkSlide);
    linkSlide = 0;
  }

  ["wheel", "touchstart", "keydown"].forEach((eventName) => {
    window.addEventListener(eventName, stopLinkSlide, { passive: true });
  });

  function slideTo(goal) {
    stopLinkSlide();
    const from = window.scrollY;
    const duration = Site.clamp(350 + 250 * Math.abs(goal - from) / Site.viewportHeight, 400, 900);
    const startTime = performance.now();
    const frame = (now) => {
      const t = Site.clamp((now - startTime) / duration, 0, 1);
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      window.scrollTo({ top: Math.round(from + (goal - from) * eased), behavior: "instant" });
      linkSlide = t < 1 ? requestAnimationFrame(frame) : 0;
    };
    linkSlide = requestAnimationFrame(frame);
  }

  // Where the page stops for a link's target as just under the top bar.
  function scrollGoalFor(target) {
    const padding = (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0) + (parseFloat(getComputedStyle(target).scrollMarginTop) || 0);
    const largest = document.documentElement.scrollHeight - window.innerHeight;
    let goal = target.getBoundingClientRect().top + window.scrollY - padding;
    // land where centered where the pinned scroll effect is active.
    const pause = target.querySelector(".scroll-pause.is-pinned");
    const frame = pause && Site.pauseFrames[pause.getAttribute("data-pause")];
    if (frame && frame.active) {
      const pinStart = pause.getBoundingClientRect().top + window.scrollY - frame.stickTop;
      const room = parseFloat(getComputedStyle(target).paddingTop) - (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0);
      if (pinStart > goal && pinStart - goal <= room) {
        goal = pinStart;
      }
    }
    return Site.clamp(Math.round(goal), 0, Math.max(0, largest));
  }

  // The target becomes the starting point for the keyboard, as it would after the browser followed the link.
  function moveFocusTo(target) {
    if (!target.hasAttribute("tabindex")) {
      target.setAttribute("tabindex", "-1");
    }
    target.focus({ preventScroll: true });
  }

  /* ---------- Section links ---------- */

  const sectionLinks = SECTION_LINKS.map((entry) => ({
    path: entry.path,
    element: document.getElementById(entry.id),
    last: document.getElementById(entry.through || entry.id)
  })).filter((entry) => entry.element && entry.last);

  // What a hash points at, and the address to show for it: a path from SECTION_LINKS, or an element's own id.
  function resolveHash(hash) {
    let name = "";
    try {
      name = decodeURIComponent((hash || "").replace(/^#/, ""));
    } catch (error) {
      return null;   // a malformed address
    }
    if (!name) {
      return null;
    }
    const byPath = sectionLinks.find((entry) => entry.path === name);
    if (byPath) {
      return { target: byPath.element, hash: "#" + byPath.path };
    }
    const element = document.getElementById(name);
    if (!element) {
      return null;
    }
    const byId = sectionLinks.find((entry) => entry.element === element);
    return { target: element, hash: "#" + (byId ? byId.path : name) };
  }

  function showAddress(hash) {
    const address = hash ? hash : location.pathname + location.search;
    if ((hash || "") !== location.hash) {
      history.replaceState(null, "", address);
    }
  }

  // Executes a link's target: a slide when it's close, a quick fade and jump when it's far
  // the previous behaviour of #on-the-clock etc.
  function goToTarget(target) {
    moveFocusTo(target);
    if (!Site.motionEnabled) {
      window.scrollTo({ top: scrollGoalFor(target), behavior: "instant" });
      Site.scrollY = window.scrollY;
      return;
    }
    const distance = Math.abs(target.getBoundingClientRect().top);
    if (distance < Site.viewportHeight * LONG_JUMP.screens
      || (distance < Site.viewportHeight * LONG_JUMP.slideScreens && !crossesScrollScene(target))) {
      slideTo(scrollGoalFor(target));
      return;
    }
    stopLinkSlide();
    root.classList.add("is-jumping");
    setTimeout(() => {
      window.scrollTo({ top: scrollGoalFor(target), behavior: "instant" });
      Site.scrollY = window.scrollY;   // and no smoothing through the sections in between
      requestAnimationFrame(() => { root.classList.remove("is-jumping"); });
    }, LONG_JUMP.fadeTime);
  }

  document.addEventListener("click", (event) => {
    const link = event.target.closest ? event.target.closest('a[href^="#"]') : null;
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const resolved = resolveHash(link.getAttribute("href"));
    if (!resolved) {
      return;
    }
    event.preventDefault();
    showAddress(resolved.hash);
    goToTarget(resolved.target);
  });

  // An address typed or pasted into the bar while the page is open.
  window.addEventListener("hashchange", () => {
    const resolved = resolveHash(location.hash);
    if (resolved) {
      showAddress(resolved.hash);
      goToTarget(resolved.target);
    }
  });

  function realignToLinkTarget() {
    if (!isSettling || visitorHasInteracted || location.hash.length < 2) {
      return;
    }
    const resolved = resolveHash(location.hash);
    if (resolved) {
      window.scrollTo({ top: scrollGoalFor(resolved.target), behavior: "instant" });
      Site.scrollY = window.scrollY;
    }
  }

  // The address bar follows the reading: the most specific section crossing ADDRESS_LINE, or the bare address where
  // no section has one. It waits until a linked visit has settled and replaces the address rather than adding history
  // (so Back still leaves the page in one step), pretty slick.
  let lastAddressCheck = -1;
  function followAddress() {
    if ((isSettling && !visitorHasInteracted) || linkSlide || root.classList.contains("is-jumping")) {
      return;
    }
    const scrollTop = Math.round(window.scrollY);
    if (scrollTop === lastAddressCheck) {
      return;
    }
    lastAddressCheck = scrollTop;
    const line = Site.viewportHeight * ADDRESS_LINE;
    const atBottom = scrollTop >= document.documentElement.scrollHeight - window.innerHeight - 2;
    let current = null;
    for (const entry of sectionLinks) {
      const top = entry.element.getBoundingClientRect().top;
      const bottom = entry.last.getBoundingClientRect().bottom;
      // At the very bottom, being on screen counts.
      const covers = atBottom ? top < Site.viewportHeight && bottom > 0 : top <= line && bottom > line;
      if (covers && (!current || entry.last === entry.element)) {
        current = entry;   // a single section wins over the chapter it sits in
      }
    }
    showAddress(current ? "#" + current.path : "");
  }
  let addressFrame = 0;
  Site.onFrame(() => {
    addressFrame = (addressFrame + 1) % 8;   // a few times a second is plenty
    if (addressFrame === 0) {
      followAddress();
    }
  });

  let measureIsScheduled = 0;
  function scheduleMeasure() {
    if (measureIsScheduled) {
      return;
    }
    measureIsScheduled = requestAnimationFrame(() => {
      measureIsScheduled = 0;
      measureLayout();
      realignToLinkTarget();
    });
  }

  // Phones resize while the address bar slides in and out. Layout only uses the width and the small
  // viewport height, so a resize is ignored instead of redoing every measurement mid-scroll.
  function handleResize() {
    if (window.innerWidth === lastMeasuredWidth && readViewportHeight() === lastMeasuredHeight) {
      return;
    }
    scheduleMeasure();
  }

  let lastFrameTime = performance.now();
  function animationLoop(now) {
    const framesElapsed = Math.min(3, (now - lastFrameTime) / 16.667);   // 1 = one 60 Hz frame
    lastFrameTime = now;

    const nativeScrollY = window.scrollY;
    const previousScrollY = Site.scrollY;
    const shouldSmooth = Site.motionEnabled && !isTouchScreen;
    Site.scrollY = shouldSmooth
      ? previousScrollY + (nativeScrollY - previousScrollY) * Math.min(1, SCROLL_SMOOTHING * framesElapsed)
      : nativeScrollY;
    if (Math.abs(nativeScrollY - Site.scrollY) < 0.05) {
      Site.scrollY = nativeScrollY;
    }
    Site.velocity = Site.scrollY - previousScrollY;

    for (const frameStep of frameSteps) {
      frameStep(now, framesElapsed);
    }
    requestAnimationFrame(animationLoop);
  }

  // Deferred scripts all run before DOMContentLoaded, so every hook is registered by now.
  document.addEventListener("DOMContentLoaded", () => {
    window.addEventListener("resize", handleResize);
    window.addEventListener("load", () => {
      scheduleMeasure();
      setTimeout(() => { isSettling = false; }, HASH_SETTLE_DURATION);
    });
    if (document.fonts) {
      // The web font arrives after the first measurement.
      document.fonts.ready.then(scheduleMeasure);
      document.fonts.addEventListener("loadingdone", scheduleMeasure);
    }
    const arrival = resolveHash(location.hash);
    if (arrival) {
      showAddress(arrival.hash);   // an older address follows the #off-the-clock/faceforward paradigm
    }
    measureLayout();
    realignToLinkTarget();         // creates a path like #on-the-clock/class-demo
    requestAnimationFrame(animationLoop);
  });

  /* ---------- Looping animations off screen ----------
     Sections marked data-offscreen-pause in index.html get .is-offscreen while no part of them is on screen, and
     their stylesheets pause CSS loops with it. */
  if ("IntersectionObserver" in window) {
    const offscreenObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => entry.target.classList.toggle("is-offscreen", !entry.isIntersecting));
    });
    document.querySelectorAll("[data-offscreen-pause]").forEach((section) => offscreenObserver.observe(section));
  }

  /* ---------- Pausing animations ----------
     The pause button in the top bar stops everything that moves on its own: Scroll-driven effects keep
     working. The choice is remembered for the next visit. With reduced, the button is hidden in css/base.css */
  const PAUSE_KEY = "animations-paused";
  const pauseListeners = [];
  let pausedAt = 0;
  let pausedTotal = 0;

  Site.animationsPaused = false;

  // A clock for animations that stops while they're paused and picks up where it left off.
  Site.animationNow = (now) => (Site.animationsPaused ? pausedAt : now) - pausedTotal;

  // Calls listener(isPaused) whenever the visitor pauses or resumes.
  Site.onPauseChange = (listener) => { pauseListeners.push(listener); };

  Site.setAnimationsPaused = (isPaused) => {
    if (isPaused === Site.animationsPaused) {
      return;
    }
    const now = performance.now();
    if (isPaused) {
      pausedAt = now;
    } else {
      pausedTotal += now - pausedAt;
    }
    Site.animationsPaused = isPaused;
    root.classList.toggle("is-animation-paused", isPaused);
    try {
      localStorage.setItem(PAUSE_KEY, String(isPaused));
    } catch (error) {
      // storage blocked: the choice just lasts for this visit
    }
    pauseListeners.forEach((listener) => listener(isPaused));
  };

  try {
    if (Site.motionEnabled && localStorage.getItem(PAUSE_KEY) === "true") {
      Site.animationsPaused = true;
      pausedAt = performance.now();
      root.classList.add("is-animation-paused");
    }
  } catch (error) {
    // storage blocked: start playing
  }

  const pauseToggles = Array.from(document.querySelectorAll(".motion-toggle"));
  function showPauseState() {
    const label = Site.animationsPaused ? "Play animations" : "Pause animations";
    pauseToggles.forEach((toggle) => {
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
    });
  }
  pauseToggles.forEach((toggle) => {
    toggle.addEventListener("click", () => { Site.setAnimationsPaused(!Site.animationsPaused); });
  });
  Site.onPauseChange(showPauseState);
  showPauseState();

  return Site;
})();
