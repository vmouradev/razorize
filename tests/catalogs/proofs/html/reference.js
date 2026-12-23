import catalog from "./catalog.html";
import options from "./option.html";

const { verify } = window;
const root = document.querySelector("[data-verify]");
const scripts = { BuildCard: () => import("./card.js"), Option: () => import("./option.js"), Pulse: () => import("./pulse.js") };
const templates = { ActionButton: "action", Disclosure: "panel", Activity: "activity", OptionStrong: "option-strong", OptionDisabled: "option-disabled" };

document.addEventListener("panel-toggle", event => verify.emit(0, "onPanelToggle", event.detail));
document.addEventListener("option-change", event => verify.emit(0, "onOptionChange", event.detail));
root.id = "app";
if (scripts[verify.item]) await scripts[verify.item]();
else {
  const page = new DOMParser().parseFromString(catalog + options, "text/html");
  root.append(page.getElementById(templates[verify.item]).content.firstElementChild.cloneNode(true));
}
verify.ready();
