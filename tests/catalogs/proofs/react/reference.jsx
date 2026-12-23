import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import * as components from "./index";

const { verify } = window;
const Component = components[verify.item];
const instances = verify.instances.map(values => ({ ...values }));
const root = createRoot(document.querySelector("[data-verify]"));
const handlers = index => ({
  ActionButton: { toggle: () => verify.emit(index, "toggle") },
  Option: { onSelectedChange: value => verify.emit(index, "onSelectedChange", value) },
  Slider: { onDrop: () => verify.emit(index, "onDrop") }
})[verify.item];

function draw() {
  flushSync(() => root.render(instances.map((values, index) => <Component key={index} {...handlers(index)} {...values} />)));
}

document.addEventListener("panel-toggle", event => verify.emit(0, "onPanelToggle", event.detail));
verify.update = (index, values) => {
  Object.assign(instances[index], values);
  draw();
};
draw();
verify.ready();
