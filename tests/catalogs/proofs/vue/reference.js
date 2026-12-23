import { createApp, h, nextTick, reactive } from "vue";
import * as components from "./index.js";

const { verify } = window;
const instances = reactive(verify.instances.map(values => ({ ...values })));
const handlers = index => ({
  ActionButton: { onToggle: () => verify.emit(index, "onToggle") },
  Option: { "onUpdate:selected": value => verify.emit(index, "onSelectedChanged", value) },
  Slider: { onDrop: () => verify.emit(index, "onDrop") }
})[verify.item];

document.addEventListener("panel-toggle", event => verify.emit(0, "onPanelToggle", event.detail));
createApp({ render: () => instances.map((values, index) => h(components[verify.item], { key: index, ...handlers(index), ...values })) })
  .mount("[data-verify]");
verify.update = (index, values) => {
  Object.assign(instances[index], values);
  return nextTick();
};
verify.ready();
