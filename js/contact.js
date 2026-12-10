/*
 * contact.js
 * Sizes the email address in the contact block to the width of the heading. It is measured
 * at its stylesheet size and scaled from there by running on load, on resize, and when the web font arrives.
 */
(function (Site) {
  "use strict";

  const FILL = 0.995;   // rounding never pushes the address past the card

  const card = document.querySelector(".contact-card");
  const email = card && card.querySelector(".email-link");
  if (!email) {
    return;
  }

  function fitEmail() {
    email.style.removeProperty("font-size");
    const text = document.createRange();
    text.selectNodeContents(email);
    const textWidth = text.getBoundingClientRect().width;
    if (!textWidth || !card.clientWidth) {
      return;
    }
    const size = parseFloat(getComputedStyle(email).fontSize);
    email.style.fontSize = `${(size * FILL * card.clientWidth / textWidth).toFixed(2)}px`;
  }

  Site.onMeasure(fitEmail, 10);
})(window.Site);
