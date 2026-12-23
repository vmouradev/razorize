import assert from "node:assert/strict";
import test from "node:test";
import { readAngularComponent, scanAngularComponent } from "./angular-reader.js";

const component = (template, body = "", metadata = "") => `
  import { Component, Input, Output, EventEmitter, ViewEncapsulation } from "@angular/core";
  @Component({ selector:"ui-item", standalone:true, template:\`${template}\`, ${metadata} })
  export class Item { ${body} }`;
const read = (source, options) => readAngularComponent(source, "item.component.ts", options);
const first = result => result.document.components[0];

test("Angular inputs map to text, boolean and typed callbacks with their original spans", () => {
  const source = component(`<button [attr.aria-pressed]="selected" [disabled]="disabled"
    (click)="changed.emit(!selected)">{{ selected ? 'Remove' : label }}</button>`,
    `@Input({required:true}) selected!: boolean;
     @Input() disabled = false;
     @Input() label = "Add";
     @Output() changed = new EventEmitter<boolean>();`);
  const item = first(read(source));
  assert.deepEqual(item.diagnostics, []);
  assert.equal(item.parameters[0].isRequired, true);
  assert.equal(item.parameters[1].defaultValue.value, false);
  assert.equal(item.parameters[3].kind, "flag-event");
  const [button] = item.content[0].children;
  assert.equal(button.span.startLine, 3);
  assert.equal(button.events[0].handlerParameter, "changed");
  assert.equal(button.events[0].toggle, "selected");
  assert.equal(button.children[0].expression.whenFalse.name, "label");
});

test("Angular default content and component events use linked imports and per-instance state", () => {
  const child = read(component('<button (click)="toggle.emit()"><ng-content></ng-content></button>',
    "@Output() toggle = new EventEmitter<void>();"));
  assert.equal(first(child).content[0].children[0].children[0].kind, "slot");
  const parent = `import { Component, Output, EventEmitter } from "@angular/core";
    import {Item as Child} from "./item.component";
    @Component({selector:"ui-parent", standalone:true, imports:[Child],
      template:'<ui-item (toggle)="change()">Switch</ui-item>'})
    export class Parent {
      open = false;
      @Output() changed = new EventEmitter<boolean>();
      change() { this.open = !this.open; this.changed.emit(this.open); }
    }`;
  const scan = scanAngularComponent(parent, "parent.component.ts");
  assert.deepEqual([...scan.names], ["Parent"]);
  assert.deepEqual(scan.edges, [{spec:"./item.component",original:"Item",local:"Child"}]);
  const model = first(readAngularComponent(parent, "parent.component.ts", {
    resolveComponent: name => name === "Child" && child.targets.get("Item")
  }));
  assert.deepEqual(model.diagnostics, []);
  assert.equal(model.states[0].initial.value, false);
  const ref = model.content[0].children[0];
  assert.equal(ref.targetComponentId, child.targets.get("Item").candidate.id);
  assert.equal(ref.children[0].text, "Switch");
  assert.equal(ref.events[0].handlerParameter, "changed");
  assert.equal(ref.events[0].toggle, "open");
});

test("Angular blocks unsupported features instead of running source or assuming their semantics", () => {
  for (const [source, code] of [
    [component("<p></p>", "constructor(service: Service) {}"), "unsupported-service"],
    [component("<p></p>", "", "providers: [Service]"), "unsupported-service"],
    [component("<p></p>", "", "encapsulation: ViewEncapsulation.ShadowDom"), "unsupported-encapsulation"],
    [component("<p></p>", "", 'styles: ["p { color:red }"]'), "unsupported-encapsulation"],
    [component('<ng-content select=".heading"></ng-content>'), "unsupported-slot"],
    [component('<div *ngIf="ok"></div>'), "unsupported-directive"],
    [component('<button (click)="run()">Go</button>', 'run(){ globalThis.angularProbe = true; }'), "opaque-handler"],
    [component('<div [innerHTML]="payload"></div>'), "unsupported-binding"],
    [component("<custom-box></custom-box>"), "external-component"],
    [component("<p>{{ value | currency }}</p>"), "opaque-expression"],
    [component("<p></p>") + "; globalThis.angularProbe=true;", "unsupported-script"]
  ]) {
    const item = first(read(source));
    assert.equal(item.diagnostics[0]?.code, code, source);
    assert.deepEqual(item.content, []);
  }
  assert.equal(globalThis.angularProbe, undefined);
});

test("Angular metadata and assignments must be statically attributable to the declared component", () => {
  const injected = component("<p>Hi</p>", "service = inject(Service);").replace("ViewEncapsulation }", "ViewEncapsulation, inject }");
  const cases = [
    [injected, "unsupported-service"],
    [component("<p></p>").replace("@angular/core", "./impostor"), "unsupported-decorator"],
    [component("<section><style>p{color:red}</style></section>"), "unsupported-encapsulation"],
    [component("<label>{{ name }}</label>", '@Input("name") name = "x";'), "unsupported-input"],
    [component("<ng-content></ng-content><ng-content></ng-content>"), "unsupported-slot"],
    [component("<button (click)=\"click()\">X</button>", "open=false; click() { this.open=true; }"), "opaque-handler"],
    [component("<div #box></div>"), "unsupported-directive"],
    [component("<p></p>").replace('template:`<p></p>`', 'template: external()'), "unsupported-template"]
  ];
  for (const [source, code] of cases) {
    const model = first(read(source));
    assert.deepEqual(model.content, []);
    assert.equal(model.diagnostics[0].code, code, source);
  }
});
