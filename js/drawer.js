/*
 * drawer.js
 * The slide-in side pane. Anything with data-drawer="template-id" opens it, filled from that <template> at the end of
 * index.html: "Build details", the ski winch card, and the keyboard and band phrases in the tinker time line.
 */
(function (Site) {
  "use strict";

  const root = document.documentElement;
  const drawer = document.getElementById("drawer");
  const drawerBody = document.getElementById("drawer-body");
  const scrollArea = drawer.querySelector(".drawer-scroll-area");

  let openedFrom = null;      // the button that opened the pane
  let pageScrollY = 0;        // where the page was when it opened
  let touchStartY = 0;

  /* ---------- Loading a pane's media ----------
     Hover or press warms the photo cache; keyboard focus loads nothing. Clips stay preload="none" until the pane
     opens (js/video.js then plays them on screen), and keep their state across openings. */
  const preparedVideos = new Map();
  const warmed = new Set();

  function warmPhotos(templateId) {
    const template = document.getElementById(templateId);
    if (!template || warmed.has(templateId)) {
      return;
    }
    warmed.add(templateId);
    template.content.querySelectorAll("img").forEach((image) => {
      const photo = new Image();
      photo.src = image.getAttribute("src");
    });
  }

  function prepareVideos(templateId) {
    if (preparedVideos.has(templateId)) {
      return preparedVideos.get(templateId);
    }
    const template = document.getElementById(templateId);
    if (!template) {
      return [];
    }
    // importNode: a template's own copy can't load media.
    const videos = Array.from(template.content.querySelectorAll("video")).map((templateVideo) => document.importNode(templateVideo, true));
    preparedVideos.set(templateId, videos);
    return videos;
  }

  function openDrawer(trigger) {
    const templateId = trigger.getAttribute("data-drawer");
    const template = document.getElementById(templateId);
    if (!template) {
      return;
    }
    // Swap the template clips for loaded, then let js/video.js play them while on screen.
    const content = template.content.cloneNode(true);
    const videos = prepareVideos(templateId);
    content.querySelectorAll("video").forEach((video, index) => {
      if (videos[index]) {
        video.replaceWith(videos[index]);
      }
    });
    drawerBody.replaceChildren(content);
    const heading = drawerBody.querySelector("h2, h3");
    if (heading) {
      heading.id = "drawer-heading";
      drawer.removeAttribute("aria-label");
      drawer.setAttribute("aria-labelledby", "drawer-heading");
    } else {
      drawer.removeAttribute("aria-labelledby");
      drawer.setAttribute("aria-label", "Project details");
    }
    if (Site && Site.watchVideo) {
      videos.forEach(Site.watchVideo);
    }
    openedFrom = trigger;
    pageScrollY = window.scrollY;
    if (typeof drawer.showModal === "function") {
      drawer.showModal();
    } else {
      drawer.setAttribute("open", "");
    }
    root.classList.add("is-drawer-open");
    setPageScrollBlocked(true);
    scrollArea.scrollTop = 0;
  }

  document.querySelectorAll("[data-drawer]").forEach((trigger) => {
    const prepare = () => { warmPhotos(trigger.getAttribute("data-drawer")); };
    trigger.addEventListener("pointerenter", prepare);
    trigger.addEventListener("pointerdown", prepare);

    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      openDrawer(trigger);
    });

    // Links acting as buttons open on Space too
    if (trigger.tagName === "A") {
      trigger.addEventListener("keydown", (event) => {
        if (event.key === " ") {
          event.preventDefault();
          trigger.click();
        }
      });
    }
  });

  document.getElementById("drawer-close").addEventListener("click", () => { drawer.close(); });

  drawer.addEventListener("close", () => {
    root.classList.remove("is-drawer-open");
    setPageScrollBlocked(false);
    if (Math.abs(window.scrollY - pageScrollY) > 1) {
      window.scrollTo({ top: pageScrollY, behavior: "instant" });
    }
    if (openedFrom) {
      openedFrom.focus({ preventScroll: true });
    }
  });

  // Clicking the dimmed backdrop closes it.
  drawer.addEventListener("click", (event) => {
    const drawerBox = drawer.getBoundingClientRect();
    const clickedOutside = event.clientX < drawerBox.left || event.clientX > drawerBox.right
      || event.clientY < drawerBox.top || event.clientY > drawerBox.bottom;
    if (clickedOutside) {
      drawer.close();
    }
  });

  // True when a scroll gesture would move the page behind: it's over the backdrop, or the pane is already
  // at its top or bottom in that direction.
  function wouldScrollPage(event, downward) {
    if (!scrollArea.contains(event.target)) {
      return true;
    }
    const atTop = scrollArea.scrollTop <= 0;
    const atBottom = scrollArea.scrollTop + scrollArea.clientHeight >= scrollArea.scrollHeight - 1;
    return downward ? atBottom : atTop;
  }

  // Listened for on the whole window while the pane is open: over the backdrop, browsers send these events to the
  // page behind (which the open dialog makes inert) rather than to the dialog itself.
  function blockWheel(event) {
    if (wouldScrollPage(event, event.deltaY > 0)) {
      event.preventDefault();
    }
  }

  function rememberTouch(event) {
    touchStartY = event.touches[0] ? event.touches[0].clientY : 0;
  }

  function blockTouchScroll(event) {
    const touch = event.touches[0];
    if (touch && wouldScrollPage(event, touch.clientY < touchStartY)) {
      event.preventDefault();
    }
  }

  function blockScrollKeys(event) {
    const scrollKeys = [" ", "PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End"];
    if (scrollKeys.includes(event.key) && !scrollArea.contains(event.target)) {
      event.preventDefault();
    }
  }

  function setPageScrollBlocked(isBlocked) {
    const method = isBlocked ? "addEventListener" : "removeEventListener";
    window[method]("wheel", blockWheel, { passive: false });
    window[method]("touchstart", rememberTouch, { passive: true });
    window[method]("touchmove", blockTouchScroll, { passive: false });
    window[method]("keydown", blockScrollKeys);
  }
})(window.Site);
