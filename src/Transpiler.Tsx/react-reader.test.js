import assert from "node:assert/strict";
import test from "node:test";
import { readReactComponents } from "./react-reader.js";

test("converts a button with props, defaults, children, literal vs expression, and absent vs false", () => {
  const source = `
import Icon, { Badge as Pill, type ButtonTone } from "./ui";

interface ButtonProps {
  label: string;
  title?: string;
  disabled?: boolean;
  optionalFlag?: boolean;
  onClick?: () => void;
  children?: React.ReactNode;
}

export function ActionButton({
  label,
  title = label,
  disabled = false,
  optionalFlag,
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
      <span>
        Salvar &amp; sair
      </span>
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

  const comp = doc.components[0];
  assert.equal(comp.exportName, "ActionButton");
  const params = new Map(comp.parameters.map(p => [p.name, p]));
  assert.equal(params.get("label").isRequired, true);
  assert.deepEqual(params.get("title").defaultValue, { kind: "text-expression", expression: { kind: "reference", name: "label" } });
  assert.deepEqual(params.get("disabled").defaultValue, { kind: "literal-flag", value: false });
  assert.deepEqual(params.get("optionalFlag").defaultValue, { kind: "absent" });

  const button = comp.content[0];
  assert.deepEqual(
    button.attributes.map(a => a.name),
    ["type", "class", "title", "aria-label", "data-empty", "data-unset", "disabled"]
  );
  assert.deepEqual(button.attributes[4].value, { kind: "empty" });
  assert.deepEqual(button.attributes[5].value, { kind: "absent" });
  assert.equal(button.events[0].name, "click");
  assert.equal(button.children[1].children[0].text, "Salvar & sair");
  assert.equal(button.children[3].kind, "slot");
});

test("preserves attribute precedence with supported spread, optional rest override, computed keys, and unknown spread", () => {
  const source = `
type KnownProps = {
  label: string;
  title?: string;
  disabled?: boolean;
  tabIndex?: number;
};

export function SupportedSpread({ label, ...rest }: KnownProps) {
  const base = { type: "button", title: "Base" };
  return <button {...base} title="Override" {...rest}>{label}</button>;
}

export function ComputedAndOpenSpread({ label, dynamicKey }: { label: string; dynamicKey: string }) {
  return <button {...{ [dynamicKey]: label }} onDoubleClick={() => {}} onClickCapture={() => {}}>Ok</button>;
}
`;

  const doc = readReactComponents(source, "src/Spread.tsx");
  const firstEl = doc.components[0].content[0];
  assert.equal(firstEl.attributes[0].name, "type");
  assert.equal(firstEl.attributes[1].name, "title");
  assert.deepEqual(firstEl.attributes[1].value, { kind: "literal-text", value: "Override" });
  assert.equal(firstEl.attributes[2].value.kind, "opaque");
  assert.equal(firstEl.attributes[2].value.diagnostic.code, "unknown-spread");
  assert.equal(firstEl.attributes[3].name, "disabled");
  assert.equal(firstEl.attributes[4].value.kind, "opaque");
  assert.equal(firstEl.attributes[4].value.diagnostic.code, "unknown-spread");

  const secondEl = doc.components[1].content[0];
  assert.equal(secondEl.attributes[0].value.diagnostic.code, "unknown-spread");
  assert.equal(secondEl.attributes[1].value.diagnostic.code, "opaque-handler");
  assert.equal(secondEl.attributes[2].value.diagnostic.code, "opaque-handler");
});

test("preserves export aliases, default exports, ignores utility helpers, SVG className, and local component keys", () => {
  const source = `
export function cn(a: string, b: string) {
  return a + b;
}

function LocalIcon({ name, disabled }: { name: string; disabled?: boolean }) {
  return (
    <svg className="icon" viewBox="0 0 16 16">
      <g>
        <path data-name={name} />
      </g>
    </svg>
  );
}

const InternalButton = ({ label, onPress }: { label: string; onPress?: () => void }) => (
  <button disabled={false} onDoubleClick={onPress}>
    <LocalIcon key="k1" name="check" disabled={undefined} />
    {label}
  </button>
);

export { InternalButton as PrimaryButton, InternalButton as SecondaryButton };
export default () => <div className="wrap" />;
`;

  const doc = readReactComponents(source, "src/SvgButton.tsx");
  assert.deepEqual(doc.components.map(c => c.exportName), ["LocalIcon", "PrimaryButton", "SecondaryButton", "default"]);

  const svg = doc.components[0].content[0];
  assert.equal(svg.namespace, "svg");
  assert.equal(svg.attributes[0].name, "class");

  const primaryBtn = doc.components[1].content[0];
  assert.equal(primaryBtn.events[0].name, "dblclick");
  const iconRef = primaryBtn.children[0];
  assert.equal(iconRef.kind, "component");
  assert.equal(iconRef.attributes[0].name, "key");
  assert.equal(iconRef.attributes[0].value.diagnostic.code, "react-key");
  assert.equal(iconRef.attributes[2].kind, "flag");
  assert.deepEqual(iconRef.attributes[2].value, { kind: "absent" });
});

test("diagnoses hooks in subexpressions/JSX, conditional returns, default handlers, handler overrides, and external component handlers", () => {
  const source = `
import { useId, useUser } from "./hooks";
import Card from "./card";

export function Complex({
  title,
  count,
  onClick = () => {},
  onSave,
}: {
  title: string;
  count: number;
  onClick?: () => void;
  onSave?: () => void;
}) {
  const userName = useUser().name;
  if (!title) return <span />;
  return (
    <section id={useId()}>
      <button onClick={onClick} {...{ onClick: () => {} }}>{userName}{count}</button>
      <Card onClick={onClick}>
        <button onClick={onSave}>{title}</button>
      </Card>
    </section>
  );
}
`;

  const doc = readReactComponents(source, "src/Complex.tsx");
  const comp = doc.components[0];
  const diagCodes = comp.diagnostics.map(d => d.code);
  assert.ok(diagCodes.includes("unsupported-prop-type"));
  assert.ok(diagCodes.includes("opaque-handler"));
  assert.ok(diagCodes.includes("unknown-hook"));
  assert.ok(diagCodes.includes("conditional-return"));

  assert.equal(comp.content[0].kind, "opaque");
  assert.equal(comp.content[0].diagnostic.code, "conditional-return");

  const section = comp.content[1];
  const btn = section.children[0];
  assert.equal(btn.events.length, 0);
  assert.equal(btn.attributes[0].name, "onClick");
  assert.equal(btn.attributes[0].value.diagnostic.code, "opaque-handler");
  assert.equal(btn.children[1].kind, "opaque");
  assert.equal(btn.children[1].diagnostic.code, "unsupported-prop-type");
});
