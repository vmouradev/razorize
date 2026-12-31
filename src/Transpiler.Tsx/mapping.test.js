import assert from "node:assert/strict";
import test from "node:test";
import {
  MAPPING_SCHEMA_VERSION,
  buildMapping,
  diffMappings,
  formatMappingMarkdown,
  isValidLibraryName,
  isValidNamespace,
  lookupBySource,
  lookupByTarget,
  lookupToken,
  mapParameterNames,
  scopeFromName,
  toPascalIdentifier,
  tokenOverrideName,
  tokenSourceName
} from "./mapping.js";

test("library name, namespace, scope and token mapping follow Razorize conventions", () => {
  assert.equal(MAPPING_SCHEMA_VERSION, 1);
  assert.equal(isValidLibraryName("Demo.Ui"), true);
  assert.equal(isValidLibraryName("demo"), false);
  assert.equal(isValidLibraryName("System.Ui"), false);
  assert.equal(isValidLibraryName("Microsoft.Ui"), false);

  assert.equal(isValidNamespace("Demo.Ui.Components"), true);
  assert.equal(isValidNamespace("Demo.class.Ui"), false);
  assert.equal(isValidNamespace("1Demo.Ui"), false);

  assert.equal(scopeFromName("Demo.Ui"), "demo-ui");
  assert.equal(scopeFromName("MantineUI"), "mantine-ui");
  assert.equal(scopeFromName("HTMLCard"), "html-card");

  assert.equal(tokenOverrideName("--accent", "demo-ui"), "--demo-ui-accent");
  assert.equal(tokenSourceName("--demo-ui-accent", "demo-ui"), "--accent");
  assert.equal(tokenSourceName("--other-accent", "demo-ui"), null);
  assert.throws(() => tokenOverrideName("accent", "demo-ui"), /custom property/i);
});

test("toPascalIdentifier and mapParameterNames handle reserved names, collisions, two-way bindings and object companions", () => {
  assert.equal(toPascalIdentifier("aria-label"), "AriaLabel");
  assert.equal(toPascalIdentifier("123"), "Ui123");
  assert.equal(toPascalIdentifier("com1"), "UiCom1");
  assert.equal(toPascalIdentifier("lpt9"), "UiLpt9");

  const razor = mapParameterNames([
    { name: "open", kind: "flag", isRequired: false },
    { name: "onOpenChanged", kind: "flag-event", isRequired: false },
    { name: "toString", kind: "text", isRequired: false },
    { name: "con", kind: "text", isRequired: false },
    { name: "label", kind: "text", isRequired: true }
  ], { owner: "Panel", mode: "razor" });
  assert.equal(razor.sourceToTarget.open, "Open");
  assert.equal(razor.sourceToTarget.onOpenChanged, "OpenChanged");
  assert.equal(razor.sourceToTarget.toString, "ToString2");
  assert.equal(razor.sourceToTarget.con, "Con2");
  assert.equal(razor.sourceToTarget.label, "Label");
  assert.equal(razor.targetToSource.OpenChanged, "onOpenChanged");

  const pkg = mapParameterNames([
    { name: "children", kind: "content", isRequired: false },
    { name: "gap", kind: "text-value", isRequired: false },
    { name: "style", kind: "style", isRequired: false },
    { name: "tabs", kind: "text", isRequired: false },
    { name: "modelValue", kind: "text", isRequired: false },
    { name: "onUpdate:modelValue", kind: "value-event", isRequired: false },
    { name: "ref", kind: "reference", isRequired: false }
  ], { owner: "Tabs", mode: "package" });
  assert.equal(pkg.sourceToTarget.children, "ChildContent");
  assert.equal(pkg.sourceToTarget.gap, "Gap");
  assert.equal(pkg.entries.find(item => item.source === "gap").objectTarget, "GapObject");
  assert.equal(pkg.entries.find(item => item.source === "style").objectTarget, "StyleObject");
  assert.equal(pkg.sourceToTarget.tabs, "TabsValue");
  assert.equal(pkg.sourceToTarget["onUpdate:modelValue"], "ModelValueChanged");
  assert.equal(pkg.entries.find(item => item.source === "onUpdate:modelValue").binds, "text");
  assert.equal(pkg.sourceToTarget.ref, "ElementRef");
});

test("buildMapping creates bidirectional source/target lookup from conversion, lock and CSS tokens", () => {
  const conversion = {
    schemaVersion: 1,
    library: { name: "Demo.Ui", namespace: "Demo.Ui.Components", scope: "demo-ui", source: "@acme/ui", version: "2.1.0" },
    exports: [
      {
        export: "Tabs",
        component: "Tabs",
        file: "src/Demo.Ui/Components/Tabs.cs",
        conversion: "complete",
        parameters: { value: "Value", gap: "Gap", tabs: "TabsValue", onPick: "OnPick", children: "ChildContent" },
        dependencies: ["Tab"]
      },
      {
        export: "Loader",
        component: null,
        file: null,
        conversion: "blocked",
        parameters: { url: "Url" },
        diagnostics: [{ code: "unsupported-script" }]
      }
    ]
  };
  const lock = {
    source: { modules: [{ path: "node_modules/@acme/ui/index.mjs", sha256: "abc" }] },
    contract: {
      components: {
        Tabs: [
          { name: "Value", kind: "text", isRequired: false, default: null },
          { name: "Gap", kind: "text-value", isRequired: false, default: null },
          { name: "TabsValue", kind: "text", isRequired: false, default: null },
          { name: "OnPick", kind: "text-event", isRequired: false, default: null },
          { name: "ChildContent", kind: "content", isRequired: false, default: null }
        ]
      },
      tokens: {
        "--accent": { override: "--demo-ui-accent", values: [{ selector: ":root", conditions: [], value: "blue" }] }
      }
    }
  };
  const mapping = buildMapping(conversion, { lock });
  assert.equal(mapping.schemaVersion, 1);
  assert.equal(mapping.library.scope, "demo-ui");
  assert.equal(mapping.components.length, 2);
  assert.equal(mapping.files.byComponent.Tabs, "src/Demo.Ui/Components/Tabs.cs");
  assert.deepEqual(mapping.files.sources, ["node_modules/@acme/ui/index.mjs"]);

  const forward = lookupBySource(mapping, "Tabs", "tabs");
  assert.equal(forward.component.qualifiedName, "Demo.Ui.Components.Tabs");
  assert.equal(forward.parameter.target, "TabsValue");
  assert.equal(forward.parameter.kind, "text");

  const reverse = lookupByTarget(mapping, "Tabs", "tabsvalue");
  assert.equal(reverse.component.exportName, "Tabs");
  assert.equal(reverse.parameter.source, "tabs");

  assert.equal(lookupToken(mapping, "--accent").override, "--demo-ui-accent");
  assert.equal(lookupToken(mapping, "--demo-ui-accent").source, "--accent");
  assert.equal(lookupBySource(mapping, "Missing"), null);
  assert.equal(lookupByTarget(mapping, "Missing"), null);
});

test("diffMappings and formatMappingMarkdown track breaking API changes and render tables", () => {
  const before = buildMapping({
    library: { name: "Demo.Ui", namespace: "Demo.Ui.Components", scope: "demo-ui", source: "@acme/ui", version: "1.0.0" },
    exports: [
      { export: "Button", component: "Button", file: "src/Demo.Ui/Components/Button.razor", conversion: "complete", parameters: { label: "Label", tone: "Tone" } },
      { export: "Badge", component: "Badge", file: "src/Demo.Ui/Components/Badge.razor", conversion: "complete", parameters: { text: "Text" } }
    ]
  }, {
    lock: {
      contract: {
        components: {
          Button: [
            { name: "Label", kind: "text", isRequired: false, default: null },
            { name: "Tone", kind: "text", isRequired: false, default: null }
          ],
          Badge: [{ name: "Text", kind: "text", isRequired: true, default: null }]
        },
        tokens: { "--accent": { override: "--demo-ui-accent", values: [{ selector: ":root", conditions: [], value: "blue" }] } }
      }
    }
  });
  const after = buildMapping({
    library: { name: "Demo.Ui", namespace: "Demo.Ui.Components", scope: "demo-ui", source: "@acme/ui", version: "2.0.0" },
    exports: [
      { export: "Button", component: "Button", file: "src/Demo.Ui/Components/Button.razor", conversion: "complete", parameters: { label: "Label", size: "Size" } },
      { export: "Card", component: "Card", file: "src/Demo.Ui/Components/Card.razor", conversion: "complete", parameters: { title: "Title" } }
    ]
  }, {
    lock: {
      contract: {
        components: {
          Button: [
            { name: "Label", kind: "text", isRequired: true, default: null },
            { name: "Size", kind: "number", isRequired: false, default: null }
          ],
          Card: [{ name: "Title", kind: "text", isRequired: false, default: null }]
        },
        tokens: { "--accent": { override: "--demo-ui-accent", values: [{ selector: ":root", conditions: [], value: "navy" }] } }
      }
    }
  });

  const delta = diffMappings(before, after);
  assert.equal(delta.hasBreakingChanges, true);
  assert.deepEqual(delta.components.added, ["Card"]);
  assert.deepEqual(delta.components.removed, ["Badge"]);
  assert.deepEqual(delta.parameters.map(item => [item.component, item.parameter, item.change, item.isBreaking]), [
    ["Button", "Size", "added", false],
    ["Button", "Label", "changed", true],
    ["Button", "Tone", "removed", true]
  ]);
  assert.deepEqual(delta.tokens.map(item => [item.source, item.change]), [["--accent", "changed"]]);

  const markdown = formatMappingMarkdown(after);
  assert.match(markdown, /^# Mapeamento Demo\.Ui/m);
  assert.match(markdown, /`Button`/);
  assert.match(markdown, /`--demo-ui-accent`/);
});
