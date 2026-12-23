import { flushSync, mount, tick } from "svelte";
import * as components from "./index.js";

const { verify } = window;
const target = document.querySelector("[data-verify]");
const instances = $state(verify.instances.map(values => ({ ...values })));
document.addEventListener("panel-toggle", event => verify.emit(0, "onPanelToggle", event.detail));

flushSync(() => {
  instances.forEach((props, index) => {
    if (verify.item === "ActionButton") props.onToggle = () => verify.emit(index, "onToggle");
    if (verify.item === "Option") props.onSelectedChanged = value => verify.emit(index, "onSelectedChanged", value);
    mount(components[verify.item], { target, props });
  });
});
verify.update = (index, values) => {
  Object.assign(instances[index], values);
  return tick();
};
verify.ready();
