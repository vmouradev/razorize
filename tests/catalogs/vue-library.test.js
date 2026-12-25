import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { convertPackage } from "../../src/Transpiler.Tsx/package-library.js";

const files = {
  "node_modules/@acme/vue/package.json": '{"name":"@acme/vue","version":"1.0.0","license":"MIT","type":"module","exports":{".":{"types":"./index.d.ts","import":"./index.js"}}}',
  "node_modules/@acme/vue/LICENSE": "MIT License",
  "node_modules/@acme/vue/index.d.ts": `import type { AllowedComponentProps, Plugin, VNodeProps } from "vue";
type Own<Props, Slots = {}> = new () => { $props: VNodeProps & AllowedComponentProps & Props; $slots: Slots };
export declare const Counter: Own<{ label: string; modelValue?: number; tone?: "a" | "b"; "onUpdate:modelValue"?: (value: number) => void; onDone?: (text: string) => void; endIcon?: string }, { default?: () => any; icon?: () => any; endicon?: () => any }>;
export declare const Group: Own<{ name: string }>;
export declare const Item: Own<{ text?: string }>;
export declare const Acme: Plugin;
export declare const helper: (value: string) => string;`,
  "node_modules/@acme/vue/index.js": `import { computed, defineComponent, h, inject, onMounted, provide, reactive, ref, watch } from "vue";
export const helper = value => value;
export const Acme = { install: app => app.provide("prefix", "acme") };
export const Counter = defineComponent({ props: { label: String, modelValue: { type: Number, default: 0 }, tone: { type: String, default: "a" } }, emits: ["update:modelValue", "done"], setup(props, { emit, slots, attrs }) {
  const doubled = computed(() => props.modelValue * 2), seen = ref([]), prefix = inject("prefix");
  watch(() => props.modelValue, value => { seen.value.push(value); if (value === 2) emit("done", "fim" + value); });
  return () => h("section", { class: [prefix, props.tone] }, [h("button", { type: "button", onClick: () => emit("update:modelValue", props.modelValue + 1) }, [slots.icon?.(), props.label + ":" + props.modelValue]), h("output", doubled.value + "|" + seen.value.join()), h("small", { innerHTML: "<i>html</i>" }), h("div", { class: "corpo" }, slots.default?.())]);
} });
export const Group = defineComponent({ props: ["name"], setup(props, { slots }) { const state = reactive({ items: [] }); provide("grupo", { name: computed(() => props.name), state }); const list = ref(null), photo = ref("");
  onMounted(() => { const image = document.createElement("img"); image.src = "data:image/png,x"; if (list.value.offsetWidth >= 0) setTimeout(() => image.addEventListener("load", () => {}), 0); image.addEventListener("error", () => { photo.value = "falhou"; }); });
  return () => h("ul", { ref: list, "data-photo": photo.value, "data-total": state.items.length }, slots.default?.()); } });
export const Item = defineComponent({ props: ["text"], setup(props) { const own = inject("grupo"); own.state.items.push(props.text); return () => h("li", own.name.value + "/" + props.text + "/" + own.state.items.indexOf(props.text)); } });`
};

const page = `@using Microsoft.AspNetCore.Components.Web
<Counter id="contador" Label="@label" @bind-ModelValue="total" Tone="b" OnDone="(string? text) => done += text">
    <Icon><i class="@(total > 0 ? "cheio" : "vazio")">*</i></Icon>
    <ChildContent><b title="t">Texto @total</b> solto <Clock /><input id="campo" @bind="typed" @bind:event="oninput" /></ChildContent>
</Counter>
<Group Name="@label">@foreach (string item in items) { <Item @key="item" Text="@item" /> }<li><button id="dentro" @onclick="@(() => items.Add("c"))">mais</button></li></Group>
@if (isShown) { <Counter id="outro" Label="outro">fora</Counter> }
<output id="estado">@total/@done/@typed</output>
<button id="nome" @onclick="@(() => label = "novo")">nome</button>
<button id="some" @onclick="@(() => isShown = false)">some</button>
@code {
    readonly List<string> items = ["a", "b"];
    string label = "conta", done = "", typed = "";
    double? total = 0;
    bool isShown = true;
}
`;

test("a Vue package keeps state, events, slots and injected values in Blazor", { timeout: 600000 }, async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "vue-library-")));
  let app;
  t.after(() => {
    if (app) spawnSync("taskkill", ["/pid", String(app.pid), "/t", "/f"]);
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, "in", path)), { recursive: true });
    writeFileSync(join(root, "in", path), content);
  }
  for (const name of ["vue", "@vue", "csstype"]) cpSync(join(import.meta.dirname, "node_modules", name), join(root, "in/node_modules", name), { recursive: true });
  const result = await convertPackage(join(root, "in"), { packageName: "@acme/vue", plugin: "@acme/vue#Acme", output: join(root, "out"), name: "Demo.Vue", compile: () => [] });
  assert.deepEqual(result.exports.map(item => [item.export, item.conversion, item.diagnostics]), [["Counter", "complete", []], ["Group", "complete", []], ["Item", "complete", []]]);
  assert.deepEqual(result.exports[0].parameters, { label: "Label", modelValue: "ModelValue", tone: "Tone", "onUpdate:modelValue": "ModelValueChanged", onDone: "OnDone", children: "ChildContent", "#icon": "Icon", endIcon: "EndIcon", "#endicon": "EndiconContent" });

  const gallery = join(root, "out/samples/Gallery");
  writeFileSync(join(gallery, "Showcase.razor"), page);
  writeFileSync(join(gallery, "Clock.razor"), '<button id="relogio" @onclick="() => count++">relogio @count</button>\n@code { int count; }\n');
  writeFileSync(join(gallery, "_Imports.razor"), "@using Demo.Vue.Components\n@using Microsoft.AspNetCore.Components.Web\n");
  app = spawn("dotnet", ["run", "-c", "Release", "--project", gallery, "--urls", "http://127.0.0.1:0"], { windowsHide: true });
  let log = "";
  const address = await new Promise((done, failed) => {
    for (const stream of [app.stdout, app.stderr]) stream.on("data", data => { log += data; const found = /Now listening on: (\S+)/.exec(log); if (found) done(found[1]); });
    app.on("exit", () => failed(new Error(log)));
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const view = await browser.newPage();
  const errors = [];
  view.on("pageerror", error => errors.push(error.message));
  view.on("console", message => message.type() === "error" && errors.push(message.text()));
  await view.goto(address);
  const read = () => view.evaluate(() => ({ button: document.querySelector("#contador button")?.textContent, classes: document.querySelector("#contador")?.className, output: document.querySelector("#contador output")?.textContent, icon: document.querySelector("#contador button i")?.className,
    body: document.querySelector("#contador .corpo b")?.textContent, clock: document.querySelector("#contador .corpo #relogio")?.textContent, items: [...document.querySelectorAll("ul > li")].map(item => item.textContent), total: document.querySelector("ul")?.dataset.total, photo: document.querySelector("ul")?.dataset.photo, state: document.querySelector("#estado").textContent, other: document.querySelector("#outro .corpo")?.textContent }));
  const settle = async expected => { let found; for (let turn = 0; turn < 100; turn++) { found = await read(); if (JSON.stringify(found) === JSON.stringify(expected)) break; await view.waitForTimeout(100); } assert.deepEqual(found, expected, log.slice(-3000) + errors.join("\n")); };
  const markup = () => view.locator("#contador small > i").textContent();
  const start = { button: "*conta:0", classes: "acme b", output: "0|", icon: "vazio", body: "Texto 0", clock: "relogio 0", items: ["conta/a/0", "conta/b/1", "mais"], total: "2", photo: "falhou", state: "0//", other: "fora" };
  await settle(start);
  assert.equal(await markup(), "html");
  await view.locator("#contador > button").first().click();
  await settle({ ...start, button: "*conta:1", output: "2|1", icon: "cheio", body: "Texto 1", state: "1//" });
  await view.locator("#contador > button").first().click();
  await view.locator("#relogio").click();
  await view.locator("#campo").pressSequentially("abc");
  await settle({ ...start, button: "*conta:2", output: "4|1,2", icon: "cheio", body: "Texto 2", clock: "relogio 1", state: "2/fim2/abc" });
  await view.locator("#dentro").click();
  await view.locator("#nome").click();
  await view.locator("#some").click();
  await settle({ button: "*novo:2", classes: "acme b", output: "4|1,2", icon: "cheio", body: "Texto 2", clock: "relogio 1", items: ["novo/a/0", "novo/b/1", "novo/c/2", "mais"], total: "3", photo: "falhou", state: "2/fim2/abc", other: undefined });
  assert.deepEqual(errors, []);
});
