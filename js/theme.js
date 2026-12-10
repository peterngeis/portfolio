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

  const root = document.documentElement;
  const toggle = document.querySelector(".theme-toggle");
  const systemLight = window.matchMedia("(prefers-color-scheme: light)");
  const toolbarColors = Array.from(document.querySelectorAll('meta[name="theme-color"]'))
    .map((meta) => ({ meta, deviceColor: meta.getAttribute("content") }));
  let picked = readPick();   // the visitor's choice, or null while following the device
  let askedFor = null;       // the theme the latest press asked for, until it shows (a reveal applies it a frame later)
  let revealCount = 0;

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

  // The new theme opens through a circle grown from the switch (css/base.css) while the old one holds still.
  function revealTheme(theme) {
    const key = toggle.getBoundingClientRect();
    const x = key.left + key.width / 2;
    const y = key.top + key.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    root.style.setProperty("--reveal-x", `${x.toFixed(1)}px`);
    root.style.setProperty("--reveal-y", `${y.toFixed(1)}px`);
    root.style.setProperty("--reveal-radius", `${Math.ceil(radius)}px`);
    root.classList.add("is-theme-reveal");
    const reveal = ++revealCount;
    const finish = () => {
      if (reveal === revealCount) {   // a second press mid-reveal keeps its own circle
        root.classList.remove("is-theme-reveal");
        ["--reveal-x", "--reveal-y", "--reveal-radius"].forEach((name) => root.style.removeProperty(name));
      }
    };
    const transition = document.startViewTransition(() => useTheme(theme));
    transition.ready.catch(() => {});   // a reveal cut short by the next press
    transition.finished.then(finish, finish);
  }

  if (toggle) {
    toggle.addEventListener("click", () => {
      const theme = (askedFor || picked || deviceTheme()) === "dark" ? "light" : "dark";
      askedFor = theme;
      if (Site && Site.motionEnabled && typeof document.startViewTransition === "function") {
        revealTheme(theme);
      } else {
        useTheme(theme);
      }
    });
  }

  systemLight.addEventListener("change", showTheme);
  showTheme();
})(window.Site);
