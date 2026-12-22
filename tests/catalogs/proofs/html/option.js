import templates from "./option.html";

const source = new DOMParser().parseFromString(templates, "text/html");
const option = source.getElementById("option").content.firstElementChild.cloneNode(true);

option.addEventListener("click", () => {
  const isSelected = option.getAttribute("aria-pressed") === "true";
  option.setAttribute("aria-pressed", String(!isSelected));
  document.dispatchEvent(new CustomEvent("option-change", { detail: !isSelected }));
});

document.getElementById("app").append(option);
