/*
 * theme.js
 * The theme switch in the top bar: light or dark.
 * The page follows the device's setting until the visitor picks the other theme; that choice is remembered, and
 * picking the device's own theme again forgets it. The script in index.html's <head> sets data-theme on <html>
 * before the page draws; this keeps it in step with the switch and with the device. Themes change color only
 * (css/base.css), so nothing is measured again on a switch.
 */
(function (Site) {
  "use strict";

  const STORAGE_KEY = "theme";   // "light", "dark", or absent to follow the device

  // SCRIPT:
  //  - With accessibility reduced motion and or animations paused: the colors swap via a slow cross fade.
  //  - Otherwise: the radar beam sweeps the new theme in.
  const REVEAL_MIN_SHARE = 1 / 3;   // share of the screen that must follow the theme for the beam or fade to play
  //  - the idea here being that that off-clock-build photo won't sweep because it looks odd.

  const root = document.documentElement;
  const toggle = document.querySelector(".theme-toggle");
  const fixedParts = Array.from(document.querySelectorAll("[data-theme-fixed]"));
  const systemLight = window.matchMedia("(prefers-color-scheme: light)");
  const toolbarColors = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
    .map((meta) => ({ meta, deviceColor: meta.getAttribute("content") }));
  let picked = readPick();   // the visitor's choice, or null while following the device
  let askedFor = null;       // the theme the latest press asked for
  let transitionCount = 0;
  let turns = 0;

  function readPick() {
    try {
      const theme = localStorage.getItem(STORAGE_KEY);
      return theme === "light" || theme === "dark" ? theme : null;
    } catch (error) {
      return null;
    }
  }

  function remember(theme) {
    picked = theme;
    try {
      if (theme) {
        localStorage.setItem(STORAGE_KEY, theme);
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch (error) {
      // Storage blocked: the choice lasts for this visit.
    }
  }

  function deviceTheme() {
    return systemLight.matches ? "light" : "dark";
  }

  // Applies the theme in force. The switch reads pressed in the dark theme, and the browser's toolbar takes the
  // paper of the theme showing. Color transitions sit out the change for two frames (css/base.css).
  function showTheme() {
    const theme = picked || deviceTheme();
    if (root.dataset.theme !== theme) {
      if (toggle) {
        toggle.style.setProperty("--turns", ++turns);
      }
      root.classList.add("is-theme-switching");
      root.dataset.theme = theme;
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("is-theme-switching")));
    }
    if (toggle) {
      toggle.setAttribute("aria-pressed", String(theme === "dark"));
    }
    const paper = getComputedStyle(root).getPropertyValue("--paper").trim();
    toolbarColors.forEach(({ meta, deviceColor }) => {
      meta.setAttribute("content", picked ? paper : deviceColor);
    });
  }

  function useTheme(theme) {
    if (askedFor === theme) {
      askedFor = null;
    }
    remember(theme === deviceTheme() ? null : theme);
    showTheme();
  }

  // How much of the screen follows the theme, parts marked data-theme-fixed on screen.
  // Measured boxes include transforms, so the build photo counts at whatever size its zoom has reached.
  function themedShare() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    let fixedArea = 0;
    fixedParts.forEach((part) => {
      const box = part.getBoundingClientRect();
      const across = Math.min(box.right, width) - Math.max(box.left, 0);
      const down = Math.min(box.bottom, height) - Math.max(box.top, 0);
      if (across > 0 && down > 0) {
        fixedArea += across * down;
      }
    });
    return Math.max(0, 1 - fixedArea / (width * height));
  }

  // Plays the switch as a view transition (css/base.css): "reveal" sweeps the new theme in behind a line from the
  // centroid, "fade" crossfades the two.
  function transitionTheme(theme, style) {
    const count = ++transitionCount;
    root.classList.remove("is-theme-reveal", "is-theme-fade");
    if (style === "reveal") {
      root.style.setProperty("--reveal-from", getComputedStyle(root).getPropertyValue("--paper").trim());
      // Nothing is named while the old screen is captured, and the switch sits out that frame; it's named in the
      // update, after the capture (css/base.css says why).
      root.classList.add("is-theme-capturing");
    }
    const transition = document.startViewTransition(() => {
      root.classList.remove("is-theme-capturing");
      root.classList.add(style === "reveal" ? "is-theme-reveal" : "is-theme-fade");
      useTheme(theme);
    });
    const stopOnScroll = () => transition.skipTransition();
    window.addEventListener("scroll", stopOnScroll, { passive: true, once: true });
    const finish = () => {
      window.removeEventListener("scroll", stopOnScroll);
      if (count === transitionCount) {   // a second press mid-transition keeps its own
        root.classList.remove("is-theme-reveal", "is-theme-fade", "is-theme-capturing");
        root.style.removeProperty("--reveal-from");
      }
    };
    transition.ready.catch(() => {});   // cut short by the next press or a scroll
    transition.finished.then(finish, finish);
  }

  if (toggle) {
    toggle.addEventListener("click", () => {
      const theme = (askedFor || picked || deviceTheme()) === "dark" ? "light" : "dark";
      askedFor = theme;
      if (typeof document.startViewTransition !== "function" || themedShare() < REVEAL_MIN_SHARE) {
        useTheme(theme);
      } else if (Site && Site.motionEnabled && !Site.animationsPaused) {
        transitionTheme(theme, "reveal");
      } else {
        transitionTheme(theme, "fade");
      }
    });
  }

  systemLight.addEventListener("change", showTheme);
  showTheme();
})(window.Site);
