import templates from "./catalog.html";

const source = new DOMParser().parseFromString(templates, "text/html");
const create = id => source.getElementById(id).content.firstElementChild.cloneNode(true);
const card = create("card");
const action = create("action");
const panel = create("panel");

action.addEventListener("click", () => {
  panel.hidden = !panel.hidden;
  action.setAttribute("aria-expanded", String(!panel.hidden));
  action.textContent = panel.hidden ? "Ver etapas" : "Ocultar etapas";
  document.dispatchEvent(new CustomEvent("panel-toggle", { detail: !panel.hidden }));
});

card.append(create("activity"), action, panel);
document.getElementById("app").append(card);
