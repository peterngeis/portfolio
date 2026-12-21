/*
 * pill-menu.js
 * Draws a <select data-pill-menu> as the site's own controls instead of the browser's dropdown:
 * closed, it is a .pill showing the chosen option and a chevron; open, the options are a
 * .segmented-control stacked in a column, with the chosen one filled in ink (css/class-demo.css).
 *
 *   <select data-pill-menu aria-label="Count"> <option>…</option> </select>
 *   <select data-pill-menu="wide" aria-label="Race"></select>   (grows to fill the row on phones)
 *
 * The <select> stays in the page, hidden, and remains the source of truth: scripts read and set
 * select.value and listen for "change" exactly as before. Picking an option sets the select and
 * fires "change" on it. Options added, removed or renamed later (the race list per season) are
 * picked up by a MutationObserver, and a script setting select.value updates the pill's label.
 * Options marked hidden are left out of the list but can still be shown as the current value.
 *
 * Keys: Enter, Space or Down opens the menu on the chosen option; the arrow keys move and apply;
 * Enter or Space closes; Escape closes and returns to the pill. A click outside closes it.
 */
(function () {
  "use strict";

  const SELECT_VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  const SELECT_INDEX = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "selectedIndex");
  const menus = [];
  let count = 0;

  function closeAll(except) {
    menus.forEach((menu) => {
      if (menu !== except) {
        menu.close(false);
      }
    });
  }

  function enhance(select) {
    const id = "pill-menu-" + (++count);
    const name = select.getAttribute("aria-label") || select.name || "Choose";

    const wrapper = document.createElement("div");
    wrapper.className = "pill-menu" + (select.dataset.pillMenu === "wide" ? " pill-menu-wide" : "");
    select.parentNode.insertBefore(wrapper, select);
    wrapper.appendChild(select);
    select.classList.add("pill-menu-source");
    select.tabIndex = -1;
    select.setAttribute("aria-hidden", "true");

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "pill pill-menu-toggle";
    toggle.setAttribute("aria-haspopup", "true");
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", id);
    toggle.innerHTML = '<span class="pill-menu-value"></span><span class="pill-menu-chevron" aria-hidden="true"></span>';
    const valueText = toggle.querySelector(".pill-menu-value");
    wrapper.appendChild(toggle);

    const list = document.createElement("fieldset");
    list.className = "segmented-control pill-menu-list";
    list.id = id;
    list.hidden = true;
    wrapper.appendChild(list);

    let isOpen = false;
    let commitByPointer = false;

    function sync() {
      const option = select.options[select.selectedIndex];
      const text = option ? option.textContent : "";
      valueText.textContent = text;
      toggle.setAttribute("aria-label", name + ": " + text);
      list.querySelectorAll("input").forEach((input) => {
        input.checked = input.value === select.value;
      });
    }

    function build() {
      list.innerHTML = "";
      const legend = document.createElement("legend");
      legend.className = "visually-hidden";
      legend.textContent = name;
      list.appendChild(legend);
      let longest = 0;
      let shown = 0;
      Array.from(select.options).forEach((option, index) => {
        if (option.hidden) {
          return;
        }
        shown += 1;
        longest = Math.max(longest, option.textContent.length);
        const input = document.createElement("input");
        input.type = "radio";
        input.name = id;
        input.id = id + "-" + index;
        input.value = option.value;
        input.disabled = option.disabled;
        const label = document.createElement("label");
        label.htmlFor = input.id;
        label.textContent = option.textContent;
        list.append(input, label);
      });
      // Many short options (the seasons) sit in a grid instead of one tall column.
      list.classList.toggle("is-grid", shown > 10 && longest <= 6);
      sync();
    }

    function apply(value) {
      if (value === select.value) {
        return;
      }
      SELECT_VALUE.set.call(select, value);
      sync();
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }

    function place() {
      // Open below the pill, flipped to its right edge if it would run off the screen.
      list.classList.remove("is-right");
      const box = list.getBoundingClientRect();
      if (box.right > document.documentElement.clientWidth - 8) {
        list.classList.add("is-right");
      }
    }

    function open() {
      if (isOpen) {
        return;
      }
      closeAll(menu);
      isOpen = true;
      list.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      wrapper.classList.add("is-open");
      place();
      const current = list.querySelector("input:checked") || list.querySelector("input:not(:disabled)");
      if (current) {
        current.focus({ preventScroll: true });
        const label = list.querySelector('label[for="' + current.id + '"]');
        if (label) {
          label.scrollIntoView({ block: "nearest" });
        }
      }
    }

    function close(returnFocus) {
      if (!isOpen) {
        return;
      }
      isOpen = false;
      list.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      wrapper.classList.remove("is-open");
      if (returnFocus) {
        toggle.focus({ preventScroll: true });
      }
    }

    const menu = { close };
    menus.push(menu);

    toggle.addEventListener("click", () => (isOpen ? close(true) : open()));
    toggle.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        open();
      }
    });

    // A pointer pick closes the menu; arrow keys apply as they move, like a native select.
    // A touch that turns into a scroll through a long list fires pointercancel, so it picks nothing.
    list.addEventListener("pointerdown", () => { commitByPointer = true; });
    list.addEventListener("pointercancel", () => { commitByPointer = false; });
    list.addEventListener("click", (event) => {
      if (commitByPointer && event.target.matches("input")) {
        commitByPointer = false;
        apply(event.target.value);       // also closes on the option that was already chosen
        close(true);
      }
    });
    list.addEventListener("change", (event) => {
      apply(event.target.value);
    });
    list.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (event.target.matches("input")) {
          apply(event.target.value);
        }
        close(true);
      } else if (event.key === "Tab") {
        close(false);
      }
    });
    wrapper.addEventListener("focusout", (event) => {
      if (isOpen && event.relatedTarget && !wrapper.contains(event.relatedTarget)) {
        close(false);
      }
    });

    // Scripts that set select.value or selectedIndex move the pill's label with it.
    Object.defineProperty(select, "value", {
      configurable: true,
      get() { return SELECT_VALUE.get.call(this); },
      set(value) { SELECT_VALUE.set.call(this, value); sync(); }
    });
    Object.defineProperty(select, "selectedIndex", {
      configurable: true,
      get() { return SELECT_INDEX.get.call(this); },
      set(value) { SELECT_INDEX.set.call(this, value); sync(); }
    });

    new MutationObserver(build).observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden", "disabled"] });
    build();
  }

  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".pill-menu")) {
      closeAll(null);
    }
  });
  window.addEventListener("resize", () => closeAll(null));

  document.querySelectorAll("select[data-pill-menu]").forEach(enhance);
})();
