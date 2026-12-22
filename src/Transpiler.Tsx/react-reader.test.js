import assert from "node:assert/strict";
import test from "node:test";
import { readReactComponents } from "./react-reader.js";

test("converts a button with props, defaults, children, literal vs expression, and absent vs false", () => {
  const source = `
import Icon, { Badge as Pill, type ButtonTone } from "./ui";

interface ButtonProps {
  label: string;
  disabled?: boolean;
  optionalFlag?: boolean;
  title?: string;
  onClick?: () => void;
  children?: React.ReactNode;
}

export function ActionButton({
  label,
  disabled = false,
  optionalFlag,
  title = "",
  onClick,
  children,
}: ButtonProps) {
  return (
    <button
      type="button"
      className="btn-primary"
      title={title}
      aria-label="Fixo"
      data-empty=""
      data-unset={undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon />
      <span>{label}</span>
      {children}
    </button>
  );
}
`;

  const doc = readReactComponents(source, "src/ActionButton.tsx");
  assert.equal(doc.componentSchemaVersion, 1);
  assert.equal(doc.expressionSchemaVersion, 1);

  assert.equal(doc.imports.length, 3);
  assert.equal(doc.imports[0].localName, "Icon");
  assert.equal(doc.imports[0].importedName, "default");
  assert.equal(doc.imports[0].kind, "default");
  assert.equal(doc.imports[1].localName, "Pill");
  assert.equal(doc.imports[1].importedName, "Badge");
  assert.equal(doc.imports[1].isTypeOnly, false);
  assert.equal(doc.imports[2].localName, "ButtonTone");
  assert.equal(doc.imports[2].isTypeOnly, true);

  assert.equal(doc.components.length, 1);
  const comp = doc.components[0];
  assert.equal(comp.exportName, "ActionButton");
  assert.equal(comp.span.source, "src/ActionButton.tsx");

  const params = new Map(comp.parameters.map(p => [p.name, p]));
  assert.equal(params.get("label").isRequired, true);
  assert.deepEqual(params.get("label").defaultValue, { kind: "absent" });
  assert.equal(params.get("disabled").isRequired, false);
  assert.deepEqual(params.get("disabled").defaultValue, { kind: "literal-flag", value: false });
  assert.equal(params.get("optionalFlag").isRequired, false);
  assert.deepEqual(params.get("optionalFlag").defaultValue, { kind: "absent" });
  assert.deepEqual(params.get("title").defaultValue, { kind: "empty" });
  assert.equal(params.get("onClick").kind, "event");

  const button = comp.content[0];
  assert.equal(button.kind, "element");
  assert.equal(button.tagName, "button");
  assert.equal(button.namespace, "html");
  assert.deepEqual(
    button.attributes.map(a => a.name),
    ["type", "class", "title", "aria-label", "data-empty", "data-unset", "disabled"]
  );
  assert.deepEqual(button.attributes[0].value, { kind: "literal-text", value: "button" });
  assert.deepEqual(button.attributes[2].value, { kind: "text-expression", expression: { kind: "reference", name: "title" } });
  assert.deepEqual(button.attributes[3].value, { kind: "literal-text", value: "Fixo" });
  assert.deepEqual(button.attributes[4].value, { kind: "empty" });
  assert.deepEqual(button.attributes[5].value, { kind: "absent" });
  assert.deepEqual(button.attributes[6].value, { kind: "flag-expression", expression: { kind: "reference", name: "disabled" } });

  assert.equal(button.events.length, 1);
  assert.equal(button.events[0].name, "click");
  assert.equal(button.events[0].handlerParameter, "onClick");

  assert.equal(button.children[0].kind, "opaque");
  assert.equal(button.children[0].diagnostic.code, "external-component");
  assert.equal(button.children[1].kind, "element");
  assert.equal(button.children[1].children[0].kind, "expression");
  assert.equal(button.children[2].kind, "slot");
  assert.equal(button.children[2].name, "default");
});

test("preserves attribute precedence with supported spread and diagnoses unknown spread", () => {
  const source = `
type KnownProps = {
  label: string;
  title?: string;
  disabled?: boolean;
};

export function SupportedSpread({ label, ...rest }: KnownProps) {
  const base = { type: "button", title: "Base" };
  return <button {...base} title="Override" {...rest}>{label}</button>;
}

interface OpenProps {
  label: string;
  [key: string]: unknown;
}

export function UnknownSpread({ label, ...extra }: OpenProps) {
  return <button type="button" {...extra} aria-label={label}>Ok</button>;
}
`;

  const doc = readReactComponents(source, "src/Spread.tsx");
  assert.equal(doc.components.length, 2);

  const firstEl = doc.components[0].content[0];
  assert.deepEqual(firstEl.attributes.map(a => a.name), ["type", "title", "disabled"]);
  assert.deepEqual(firstEl.attributes[0].value, { kind: "literal-text", value: "button" });
  assert.deepEqual(firstEl.attributes[1].value, { kind: "text-expression", expression: { kind: "reference", name: "title" } });
  assert.deepEqual(firstEl.attributes[2].value, { kind: "flag-expression", expression: { kind: "reference", name: "disabled" } });

  const secondEl = doc.components[1].content[0];
  assert.equal(secondEl.attributes.length, 3);
  assert.equal(secondEl.attributes[0].name, "type");
  assert.equal(secondEl.attributes[1].value.kind, "opaque");
  assert.equal(secondEl.attributes[1].value.diagnostic.code, "unknown-spread");
  assert.equal(secondEl.attributes[2].name, "aria-label");
});

test("preserves export aliases, HTML and SVG namespaces, and local component references", () => {
  const source = `
function LocalIcon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 16 16">
      <g>
        <path data-name={name} />
      </g>
    </svg>
  );
}

const InternalButton = ({ label }: { label: string }) => (
  <button disabled={false}>
    <LocalIcon name="check" />
    {label}
  </button>
);

export { InternalButton as PrimaryButton };
`;

  const doc = readReactComponents(source, "src/SvgButton.tsx");
  assert.equal(doc.components.length, 2);

  const icon = doc.components[0];
  const svg = icon.content[0];
  assert.equal(svg.namespace, "svg");
  assert.equal(svg.children[0].namespace, "svg");
  assert.equal(svg.children[0].children[0].namespace, "svg");

  const button = doc.components[1];
  assert.equal(button.exportName, "PrimaryButton");
  const el = button.content[0];
  assert.equal(el.namespace, "html");
  assert.deepEqual(el.attributes[0].value, { kind: "literal-flag", value: false });
  assert.equal(el.children[0].kind, "component");
  assert.equal(el.children[0].targetComponentId, icon.id);
});

test("diagnoses unknown hooks, unknown render functions, and never discards inline handlers", () => {
  const source = `
import { useState } from "react";

export function InteractiveCard({ title }: { title: string }) {
  const [count, setCount] = useState(0);
  const renderFooter = () => <footer>Fim</footer>;
  return (
    <section>
      <button onClick={() => setCount(count + 1)}>{title}</button>
      {renderFooter()}
      {() => <span>dynamic</span>}
    </section>
  );
}
`;

  const doc = readReactComponents(source, "src/InteractiveCard.tsx");
  const card = doc.components[0];
  assert.equal(card.diagnostics.length, 1);
  assert.equal(card.diagnostics[0].code, "unknown-hook");

  const section = card.content[0];
  const button = section.children[0];
  assert.equal(button.attributes.length, 1);
  assert.equal(button.attributes[0].name, "onClick");
  assert.equal(button.attributes[0].value.kind, "opaque");
  assert.equal(button.attributes[0].value.diagnostic.code, "opaque-handler");

  assert.equal(section.children[1].kind, "opaque");
  assert.equal(section.children[1].diagnostic.code, "unknown-render-function");
  assert.equal(section.children[2].kind, "opaque");
  assert.equal(section.children[2].diagnostic.code, "unknown-render-function");
});
