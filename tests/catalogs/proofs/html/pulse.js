import template from "./pulse.html";

const source = new DOMParser().parseFromString(template, "text/html");
const pulse = source.getElementById("pulse").content.firstElementChild.cloneNode(true);
const dot = pulse.querySelector("i");
const frames = [{ scale: 1 }, { scale: 1.6, offset: 0.3, easing: "ease-out" }, { scale: 1 }];

pulse.addEventListener("click", () => {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    dot.animate(frames, { duration: 500, delay: 40, iterations: 2, direction: "alternate", fill: "backwards" });
  }
  pulse.setAttribute("aria-expanded", String(pulse.getAttribute("aria-expanded") !== "true"));
});

document.getElementById("app").append(pulse);
