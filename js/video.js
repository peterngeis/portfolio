/*
 * video.js
 * Plays muted, looping clips while they're on screen and pauses them
 * when they scroll away. Reduced motion and autoplay off keeps the play controls.
 *
 * Clips in the page are picked up on load. Clips that arrive later (the side pane's, js/drawer.js) are handed over
 * with Site.watchVideo(video).
 *
 * Each clip gets a Pause / Play button (.video-toggle); data-user-paused survives scrolling and global resume.
 */
(function (Site) {
  "use strict";

  Site.watchVideo = () => {};   // replaced below when clips may play on their own

  if (!Site.motionEnabled || !("IntersectionObserver" in window)) {
    return;
  }

  const watchedVideos = new WeakSet();
  const visibleVideos = new Set();
  const toggles = new WeakMap();   // video -> its Pause / Play button

  const isUserPaused = (video) => video.dataset.userPaused === "true";

  function playIfAllowed(video) {
    if (Site.animationsPaused || isUserPaused(video) || document.hidden) {
      return;   // while animations are paused, a visitor has paused this clip, or the tab is hidden, clips wait
    }
    const playPromise = video.play();
    if (playPromise && playPromise.catch) {
      playPromise.catch(() => { video.setAttribute("controls", ""); });
    }
  }

  function clipName(video) {
    const figure = video.closest("figure");
    const caption = figure && figure.querySelector("figcaption");
    return (caption && caption.textContent.trim()) || video.getAttribute("aria-label") || "video";
  }

  function showToggleState(video) {
    const toggle = toggles.get(video);
    if (!toggle) {
      return;
    }
    // Play only while the visitor has paused it.
    const action = isUserPaused(video) ? "Play" : "Pause";
    toggle.setAttribute("aria-label", action + " " + clipName(video));
    toggle.classList.toggle("is-paused", isUserPaused(video));
  }

  // Made once per clip; follows it into the side pane.
  function placeToggle(video) {
    let toggle = toggles.get(video);
    if (!toggle) {
      toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "video-toggle";
      toggle.innerHTML = '<span class="video-toggle-icon" aria-hidden="true"></span>';
      toggle.addEventListener("click", () => {
        if (isUserPaused(video)) {
          delete video.dataset.userPaused;
          if (visibleVideos.has(video)) {
            playIfAllowed(video);
          }
        } else {
          video.dataset.userPaused = "true";
          video.pause();
        }
        showToggleState(video);
      });
      toggles.set(video, toggle);
    }
    const holder = video.parentElement;
    if (holder && toggle.parentElement !== holder) {
      holder.classList.add("has-video-toggle");
      video.after(toggle);
    }
    showToggleState(video);
  }

  // One observer for every clip. Inside the side pane, "on screen" means visible within the pane's scrolling area.
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const video = entry.target;
      if (entry.isIntersecting) {
        visibleVideos.add(video);
        playIfAllowed(video);
      } else {
        visibleVideos.delete(video);
        video.pause();
      }
    });
  }, { threshold: 0.25 });

  Site.watchVideo = (video) => {
    placeToggle(video);
    if (watchedVideos.has(video)) {
      return;
    }
    watchedVideos.add(video);
    video.muted = true;
    video.removeAttribute("controls");
    observer.observe(video);
  };

  document.querySelectorAll("video[data-autoplay]").forEach(Site.watchVideo);

  Site.onPauseChange((isPaused) => {
    if (isPaused) {
      visibleVideos.forEach((video) => video.pause());
    } else {
      visibleVideos.forEach(playIfAllowed);
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      visibleVideos.forEach((video) => video.pause());
    } else {
      visibleVideos.forEach(playIfAllowed);
    }
  });
})(window.Site);
