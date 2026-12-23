import assert from "node:assert/strict";
import test from "node:test";
import { readSvelteComponent, scanSvelteComponent } from "./svelte-reader.js";

function read(source, name = "Test", options) {
  return readSvelteComponent(source, name + ".svelte", options);
}

test("a controlled variant maps the equality and emits one proposed boolean", () => {
  const [model] = read(`<script lang="ts">
    let {selected, variant="plain", onChange}: {selected:boolean;variant?:string;onChange:(next:boolean)=>void}=$props()
  </script><button class={variant === "strong" ? "strong" : "plain"} onclick={()=>onChange(!selected)}>Choose</button>`).document.components;
  assert.deepEqual(model.diagnostics, []);
  const [button] = model.content;
  assert.equal(button.attributes[0].value.expression.condition.kind, "equals");
  assert.deepEqual(button.events.map(({ name, handlerParameter, toggle }) => [name, handlerParameter, toggle]),
    [["click", "onChange", "selected"]]);
});

test("Svelte properties, control state and a dispatched value use the shared component contract", () => {
  const button = read(`<script lang="ts">
    let {open, toggle, disabled=false}: {open:boolean;toggle:()=>void;disabled?:boolean}=$props();
  </script><button aria-expanded={open} {disabled} onclick={toggle}>{open?"Hide":"Show"}</button>`, "Button");
  const target = button.targets.get("default");
  assert.equal(target.paramMeta.get("disabled").defaultValue.value, false);
  const [root] = target.roots;
  assert.equal(root.events[0].handlerParameter, "toggle");
  assert.equal(root.children[0].expression.kind, "conditional");
  assert.equal(root.attributes[0].value.expression.name, "open");

  const source = `<script>
    import Button from "./Button.svelte";
    let open=$state(false);
    function toggle(){open=!open; document.dispatchEvent(new CustomEvent("panel-toggle",{detail:open}));}
  </script><article><Button {open} {toggle}/><div hidden={!open}>Tasks</div></article>`;
  const scan = scanSvelteComponent(source, "Card.svelte");
  assert.deepEqual(scan.edges, [{spec:"./Button.svelte", original:"default", local:"Button"}]);
  assert.deepEqual([...scan.names], ["default"]);
  const [card] = read(source, "Card", {resolveComponent: name => name === "Button" && target}).document.components;
  assert.deepEqual(card.diagnostics, []);
  assert.equal(card.states[0].initial.value, false);
  assert.equal(card.parameters[0].kind, "flag-event");
  const [child, panel] = card.content[0].children;
  assert.equal(child.targetComponentId, target.candidate.id);
  assert.equal(child.events[0].handlerParameter, "onPanelToggle");
  assert.equal(child.events[0].toggle, "open");
  assert.equal(panel.attributes[0].value.expression.whenFalse.value, true);
});

test("Svelte static content retains entities and explicit spaces", () => {
  const [status] = read('<p role="status"><span aria-hidden="true"></span>Ready &amp; waiting</p>').targets.get("default").roots;
  assert.equal(status.children[1].text, "Ready & waiting");
  assert.equal(status.attributes[0].value.value, "status");
});

test("Svelte rejects unsupported effects, markup, handlers and styles without evaluation", () => {
  for (const source of [
    "<script>globalThis.svelteProbe=true;</script><p>Hi</p>",
    "<script module>export const value=1;</script><div/>",
    "<style>p { color:red }</style><p>Hi</p>",
    "<p>{@html unsafe}</p>", "<div {...attrs}></div>", "<Missing/>",
    "<button onclick={()=>alert(1)}>Hi</button>", "<p>{unknown}</p>",
    "<script>let value=$state(false); function click(){value=!value; sideEffect()}</script><button onclick={click}/>"
  ]) {
    const [component] = read(source).document.components;
    assert.equal(component.content.length, 0, source);
    assert.ok(component.diagnostics[0].code, source);
  }
  assert.equal(globalThis.svelteProbe, undefined);
  assert.throws(() => read("<p>{</p>"), {code:"syntax"});
});
