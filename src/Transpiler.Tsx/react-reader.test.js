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

test("structured display paths require declared scalar leaves and fixed indices", () => {
  const [card] = readReactComponents(`
    interface Item { name: string; qty: number; visible: boolean }
    export function Card(p: { rows: Item[]; key: number }) {
      return <div title={p.rows[0].name}>{p.rows[1].qty}{p.rows[p.key].qty}{p.rows[0].visible}{p.rows[0].missing}{p.rows[0]}</div>
    }`).components;
  const root = card.content[0];
  assert.deepEqual(root.attributes[0].value.expression, {kind:"data-text", name:"rows", path:"0.name"});
  assert.deepEqual(root.children[0].expression, {kind:"data-text", name:"rows", path:"1.qty"});
  assert.deepEqual(root.children.slice(1).map(n => n.kind), Array(4).fill("opaque"));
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
  count: bigint;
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

test("preserves optional rest events, nested opaque handlers, React namespace hooks, memo wrappers, SVG camelCase, children defaults, body destructuring, and mutation guards", () => {
  const source = `
import * as R from "react";

type Tone = "primary" | "secondary";

function Pill({ tone }: { tone: Tone }) {
  return <span data-tone={tone} />;
}

export const MemoBox = R.memo(({ label, children = "Padrao" }: { label: string; children?: R.ReactNode }) => (
  <svg className="box" viewBox="0 0 10 10">
    <path strokeWidth="2" fillRule="evenodd" />
    <text title="Salvar &amp; sair &mdash; ok">{label}</text>
    {children}
  </svg>
));

export function RestAndMutations(props: {
  label: string;
  open?: boolean;
  onSave: () => void;
  onClick?: () => void;
  children?: R.ReactNode;
}) {
  const { label, open, children } = props;
  R.useEffect(() => {});
  const obj = { title: "a" };
  obj.title = "b";
  return (
    <div {...obj}>
      <Pill tone="primary" data-testid="p1" />
      {open && <button onClick={props.onSave}>Fechar</button>}
      {children}
      <span>{label}</span>
      {unknown && <button onClick={props.onSave}/>}
    </div>
  );
}

export function OptionalRestEvent({ onSave, ...rest }: { onSave: () => void; onClick?: () => void }) {
  return <button onClick={onSave} {...rest}>Go</button>;
}
`;

  const doc = readReactComponents(source, "src/EdgeCases.tsx");
  assert.deepEqual(doc.components.map(c => c.exportName), ["Pill", "MemoBox", "RestAndMutations", "OptionalRestEvent"]);

  const memoSvg = doc.components[1].content[0];
  assert.equal(memoSvg.children[0].attributes[0].name, "stroke-width");
  assert.equal(memoSvg.children[0].attributes[1].name, "fill-rule");
  assert.equal(memoSvg.children[1].attributes[0].value.value, "Salvar & sair \u2014 ok");
  assert.equal(memoSvg.children[2].kind, "slot");
  assert.equal(memoSvg.children[2].fallback[0].text, "Padrao");

  const restMut = doc.components[2];
  assert.ok(restMut.diagnostics.some(d => d.code === "unknown-hook"));
  assert.ok(restMut.diagnostics.some(d => d.code === "opaque-handler"));
  const div = restMut.content[0];
  assert.equal(div.attributes[0].value.diagnostic.code, "unknown-spread");
  const pillRef = div.children[0];
  assert.equal(pillRef.attributes[0].name, "tone");
  assert.equal(pillRef.attributes[1].value.diagnostic.code, "opaque-attribute");
  assert.equal(div.children[1].kind, "conditional");
  assert.equal(div.children[1].whenTrue[0].events[0].handlerParameter, "onSave");
  assert.equal(div.children[2].kind, "slot");
  assert.equal(div.children[3].children[0].kind, "expression");
  assert.equal(div.children[4].kind, "opaque");

  const optEventBtn = doc.components[3].content[0];
  assert.equal(optEventBtn.events[0].handlerParameter, "onSave");
  assert.equal(optEventBtn.attributes[0].value.diagnostic.code, "unknown-spread");
});

test("handles inherited open prop types, string-keyed props, JSX handlers in locals/attrs, accented entities, props.children string, and Fragment aliases", () => {
  const source = `
import * as R from "react";
import { Fragment as F } from "react";

interface OpenButtonProps extends R.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
}

function OpenBtn({ label, disabled, className }: OpenButtonProps) {
  return <button className={className} disabled={disabled}>{label}</button>;
}

function TextSlot(props: { children: string }) {
  return <b>{props.children}</b>;
}

export function Showcase({
  "aria-label": ariaLabel,
  onSave,
}: {
  "aria-label"?: string;
  onSave: () => void;
}) {
  const footer = <button onClick={onSave}>Rodape</button>;
  const renderRow = () => <button onClick={onSave}>Linha</button>;
  return (
    <R.Fragment>
      <F>
        <OpenBtn label="Configura&ccedil;&atilde;o" />
        <TextSlot>Texto</TextSlot>
        <span aria-label={ariaLabel}>Configura&ccedil;&atilde;o &unknownent;</span>
        <div data-slot={<button onClick={onSave}>Slot</button>}>
          {footer}
          {renderRow()}
        </div>
      </F>
    </R.Fragment>
  );
}
`;

  const doc = readReactComponents(source, "src/OpenAndEntities.tsx");
  const openBtn = doc.components[0];
  const openParams = new Map(openBtn.parameters.map(p => [p.name, p]));
  assert.equal(openParams.get("disabled").kind, "flag");
  assert.equal(openParams.get("disabled").isRequired, false);
  assert.equal(openParams.get("className").isRequired, false);

  const textSlot = doc.components[1];
  assert.equal(textSlot.parameters.length, 0);
  assert.equal(textSlot.content[0].children[0].kind, "slot");

  const showcase = doc.components[2];
  assert.equal(showcase.parameters.map(p => p.name).includes("ariaLabel"), false);
  const diagCodes = showcase.diagnostics.map(d => d.code);
  assert.ok(diagCodes.includes("unsupported-prop-name"));
  assert.ok(diagCodes.includes("unknown-html-entity"));
  assert.equal(showcase.diagnostics.filter(d => d.code === "opaque-handler").length, 3);
  assert.equal(showcase.content[0].kind, "component");
  assert.equal(showcase.content[0].attributes[0].value.value, "Configuração");
  assert.equal(showcase.content[2].children[0].text, "Configuração &unknownent;");

  const badFlagDoc = readReactComponents(
    `export function BadFlag({ label }: { label: string }) { return <button disabled={"yes"} title={label} />; }`,
    "src/BadFlag.tsx"
  );
  const badDisabled = badFlagDoc.components[0].content[0].attributes.find(a => a.name === "disabled");
  assert.equal(badDisabled.kind, "flag");
  assert.equal(badDisabled.value.kind, "opaque");

  const bodyDestructuredDoc = readReactComponents(
    `import * as R from "react";
import Fragment from "./CustomFragment";
interface OpenProps extends R.ButtonHTMLAttributes<HTMLButtonElement> { label: string; }
export function BodyOpen(props: OpenProps) {
  const { label, disabled, "aria-label": ariaLabel } = props;
  let extra = <button onClick={props.onClick} />;
  return <Fragment><button disabled={disabled} aria-label={ariaLabel}>{label}{extra}</button></Fragment>;
}`,
    "src/BodyOpen.tsx"
  );
  const bodyOpen = bodyDestructuredDoc.components[0];
  assert.equal(bodyOpen.parameters.find(p => p.name === "disabled").kind, "flag");
  assert.equal(bodyOpen.parameters.find(p => p.name === "disabled").isRequired, false);
  assert.equal(bodyOpen.parameters.some(p => p.name === "ariaLabel"), false);
  assert.equal(bodyOpen.content[0].kind, "opaque");
  assert.equal(bodyOpen.content[0].diagnostic.code, "external-component");
  assert.ok(bodyOpen.diagnostics.some(d => d.code === "opaque-handler"));
  assert.ok(bodyOpen.diagnostics.some(d => d.code === "unsupported-prop-name"));
});

test("handles React.FC/forwardRef/memo generics, hook JSX handlers, props/children/rest mutations, SVG roots, export collisions, body defaults, and digit HTML entities", () => {
  const source = `
import * as R from "react";

export const FcComp: R.FC<{ label: string; count: number; loading: boolean }> = ({
  label,
  count,
  loading,
}) => <b title={count} data-loading={loading}>{label} m&sup2; &frac12; &foo2;</b>;

export const FwdComp = R.forwardRef<HTMLButtonElement, { label: string; disabled?: boolean }>(
  ({ label, disabled }, ref) => <button disabled={disabled}>{label}</button>
);

export const MemoGeneric = R.memo<{ label: string; count: number }>(({ label, count }) => (
  <span title={count}>{label}</span>
));

export function HookJsxHandler({ onSave }: { onSave: () => void }) {
  const row = R.useMemo(() => <button onClick={onSave}>Salvar</button>, [onSave]);
  return <div>{row}</div>;
}

export function MutatedProps(props: { label: string; onClick?: () => void }) {
  props = { label: "x" };
  return <button onClick={props.onClick}>{props.label}</button>;
}

export function MutatedChildrenAndRest({
  children,
  ...rest
}: {
  title?: string;
  children?: R.ReactNode;
}) {
  children = null;
  rest.title = "z";
  return <div {...rest}>{children}</div>;
}

function Shape() {
  return <path strokeWidth="2" className="p" />;
}

function SvgGroup({ children }: { children?: R.ReactNode }) {
  return <g>{children}</g>;
}

export function Icon() {
  return (
    <svg>
      <Shape />
      <SvgGroup>
        <a xlinkHref="#id">Link</a>
      </SvgGroup>
    </svg>
  );
}

export function BodyDefaultConflict(props: { title?: string }) {
  const { title = "x" } = props;
  return <b title={title}>{props.title}</b>;
}

function Button() {
  return <b />;
}

const Fancy = () => <Button />;
export { Fancy as Button };
`;

  const doc = readReactComponents(source, "src/Round3Fixes.tsx");
  const byExport = new Map(doc.components.map(c => [c.exportName, c]));

  const fc = byExport.get("FcComp");
  const fcParams = new Map(fc.parameters.map(p => [p.name, p]));
  assert.equal(fcParams.get("label").isRequired, true);
  assert.equal(fcParams.get("loading").kind, "flag");
  assert.equal(fcParams.get("count").kind, "number");
  assert.ok(!fc.diagnostics.some(d => d.code === "unsupported-prop-type"));
  assert.ok(fc.diagnostics.some(d => d.code === "unknown-html-entity"));
  assert.deepEqual(fc.content[0].attributes[0].value.expression, { kind: "number-text", name: "count" });
  assert.equal(fc.content[0].children[1].text, " m\u00B2 \u00BD &foo2;");

  const fwd = byExport.get("FwdComp");
  assert.equal(fwd.parameters.find(p => p.name === "label").isRequired, true);
  assert.equal(fwd.parameters.find(p => p.name === "disabled").kind, "flag");
  assert.equal(fwd.parameters.find(p => p.name === "disabled").isRequired, false);

  const memoGen = byExport.get("MemoGeneric");
  assert.ok(!memoGen.diagnostics.some(d => d.code === "unsupported-prop-type"));
  assert.deepEqual(memoGen.content[0].attributes[0].value.expression, { kind: "number-text", name: "count" });

  const hookJsx = byExport.get("HookJsxHandler");
  assert.ok(hookJsx.diagnostics.some(d => d.code === "unknown-hook"));
  assert.ok(hookJsx.diagnostics.some(d => d.code === "opaque-handler"));

  const mutProps = byExport.get("MutatedProps");
  assert.ok(mutProps.diagnostics.some(d => d.code === "mutated-binding"));
  assert.equal(mutProps.content[0].events.length, 0);
  assert.equal(mutProps.content[0].children[0].kind, "opaque");
  assert.equal(mutProps.content[0].children[0].diagnostic.code, "mutated-binding");

  const mutRest = byExport.get("MutatedChildrenAndRest");
  assert.equal(mutRest.content[0].attributes[0].value.kind, "opaque");
  assert.equal(mutRest.content[0].attributes[0].value.diagnostic.code, "mutated-binding");
  assert.equal(mutRest.content[0].children[0].kind, "opaque");
  assert.equal(mutRest.content[0].children[0].diagnostic.code, "mutated-binding");

  const shape = byExport.get("Shape");
  assert.equal(shape.content[0].namespace, "svg");
  assert.equal(shape.content[0].attributes[0].name, "stroke-width");
  assert.equal(shape.content[0].attributes[1].name, "class");

  const icon = byExport.get("Icon");
  const svgGroupRef = icon.content[0].children[1];
  assert.equal(svgGroupRef.children[0].namespace, "svg");
  assert.equal(svgGroupRef.children[0].attributes[0].name, "xlink:href");

  const bodyDef = byExport.get("BodyDefaultConflict");
  assert.deepEqual(bodyDef.parameters[0].defaultValue, { kind: "absent" });
  assert.equal(bodyDef.content[0].attributes[0].value.kind, "opaque");
  assert.equal(bodyDef.content[0].attributes[0].value.diagnostic.code, "opaque-default");
  assert.equal(bodyDef.content[0].children[0].kind, "expression");

  assert.ok(byExport.has("__local_Button"));
  assert.ok(byExport.has("Button"));
  assert.equal(byExport.get("Button").content[0].targetComponentId, byExport.get("__local_Button").id);
});

test("is declaration-order independent, resolves utility prop types, diagnoses inferred props, preserves default/object handlers, tracks delete/Object.assign mutations, and respects foreignObject slot namespace", () => {
  const source = `
import * as R from "react";

export function CallerFirst({ onSave }: { onSave: () => void }) {
  return <OpenBodyTarget disabled onClick={onSave} />;
}

function OpenBodyTarget(props: R.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { disabled, onClick } = props;
  return <button disabled={disabled} onClick={onClick} />;
}

type BaseShape = { label: string; loading: boolean; count: number; extra?: string };

export const WithChildrenUtility: R.FC<R.PropsWithChildren<Omit<BaseShape, "extra">>> = ({
  label,
  loading,
  count,
  children,
}) => <b data-loading={loading} title={count}>{label}{children}</b>;

export function HandlersInObjectAndDefault({
  icon = <button onClick={onSave}>Icone</button>,
  onSave,
}: {
  icon?: R.ReactNode;
  onSave: () => void;
}) {
  const cfg = { badge: <button onClick={onSave}>Badge</button> };
  return <div>{icon}{cfg.badge}</div>;
}

export function DeleteAndAssignMutations(props: { label: string }) {
  Object.assign(props, { label: "mutated" });
  return <span>{props.label}</span>;
}

export function DeleteRestMutation({ label, ...rest }: { label: string; onClick: () => void }) {
  delete rest.onClick;
  return <button {...rest}>{label}</button>;
}

export function DestructuringAssignmentMutation({ label }: { label: string }) {
  ({ label } = { label: "other" });
  return <span>{label}</span>;
}

function ForeignWrap({ children }: { children?: R.ReactNode }) {
  return <foreignObject>{children}</foreignObject>;
}

export function SvgWithForeignObject() {
  return (
    <svg>
      <ForeignWrap>
        <label htmlFor="field-id">Nome</label>
      </ForeignWrap>
    </svg>
  );
}
`;

  const doc = readReactComponents(source, "src/Round4Fixes.tsx");
  const byExport = new Map(doc.components.map(c => [c.exportName, c]));

  const caller = byExport.get("CallerFirst");
  const refNode = caller.content[0];
  assert.equal(refNode.kind, "component");
  assert.equal(refNode.attributes[0].name, "disabled");
  assert.equal(refNode.attributes[0].kind, "flag");
  assert.deepEqual(refNode.attributes[0].value, { kind: "literal-flag", value: true });
  assert.equal(refNode.events[0].name, "onClick");
  assert.equal(refNode.events[0].handlerParameter, "onSave");

  const openTarget = byExport.get("OpenBodyTarget");
  assert.ok(openTarget.diagnostics.some(d => d.code === "inferred-prop-type"));

  const withUtil = byExport.get("WithChildrenUtility");
  const utilParams = new Map(withUtil.parameters.map(p => [p.name, p]));
  assert.equal(utilParams.get("label").isRequired, true);
  assert.equal(utilParams.get("loading").kind, "flag");
  assert.equal(utilParams.get("count").kind, "number");
  assert.equal(utilParams.has("extra"), false);
  assert.ok(!withUtil.diagnostics.some(d => d.code === "unsupported-prop-type"));
  assert.equal(withUtil.diagnostics.some(d => d.code === "inferred-prop-type"), false);
  assert.equal(withUtil.content[0].children[1].kind, "slot");

  const handlersComp = byExport.get("HandlersInObjectAndDefault");
  assert.equal(handlersComp.diagnostics.filter(d => d.code === "opaque-handler").length, 2);

  const assignMut = byExport.get("DeleteAndAssignMutations");
  assert.ok(assignMut.diagnostics.some(d => d.code === "mutated-binding"));
  assert.equal(assignMut.content[0].children[0].kind, "opaque");
  assert.equal(assignMut.content[0].children[0].diagnostic.code, "mutated-binding");

  const deleteMut = byExport.get("DeleteRestMutation");
  assert.equal(deleteMut.content[0].events.length, 0);
  assert.equal(deleteMut.content[0].attributes[0].value.kind, "opaque");
  assert.equal(deleteMut.content[0].attributes[0].value.diagnostic.code, "mutated-binding");

  const destructMut = byExport.get("DestructuringAssignmentMutation");
  assert.equal(destructMut.content[0].children[0].kind, "opaque");
  assert.equal(destructMut.content[0].children[0].diagnostic.code, "mutated-binding");

  const foreignSvg = byExport.get("SvgWithForeignObject");
  const labelNode = foreignSvg.content[0].children[0].children[0];
  assert.equal(labelNode.namespace, "html");
  assert.equal(labelNode.attributes[0].name, "for");
});

test("avoids false Object.assign mutation, honors local utility-named/generic types, extends utility clauses, conditional slot namespace, and mutated destructuring default handlers", () => {
  const source = `
import * as R from "react";

type PropsWithChildren = { label: string; onSave: () => void; children?: R.ReactNode };
type GenericProps<T> = { label: string; onSave: () => void; item?: T };
interface BaseExt { label: string; loading: boolean; }
interface ExtendedWithUtil extends R.PropsWithChildren<BaseExt> {}

export function SafeAssignClone(props: { label: string }) {
  const clone = Object.assign({ ...props }, { extra: 1 });
  return <b>{props.label}</b>;
}

export function LocalShadowedType(props: PropsWithChildren) {
  return <button onClick={props.onSave}>{props.label}{props.children}</button>;
}

export function LocalGenericType(props: GenericProps<string>) {
  return <button onClick={props.onSave}>{props.label}</button>;
}

export function ExtendedUtilityInterface(props: ExtendedWithUtil) {
  return <b data-loading={props.loading}>{props.label}{props.children}</b>;
}

export function MutatedDestructDefaultHandler(props: { icon?: R.ReactNode; onSave: () => void }) {
  let { icon = <button onClick={props.onSave}>i</button> } = props;
  icon = null;
  return <div>{icon}</div>;
}

function ConditionalForeign({ show, children }: { show: boolean; children?: R.ReactNode }) {
  return <foreignObject>{show && children}</foreignObject>;
}

function GuardedForeign({ children }: { children?: R.ReactNode }) {
  return <g>{children && <foreignObject>{children}</foreignObject>}</g>;
}

export function SvgConditionalForeign() {
  return (
    <svg>
      <ConditionalForeign show><label htmlFor="k">x</label></ConditionalForeign>
      <GuardedForeign><label htmlFor="g">y</label></GuardedForeign>
    </svg>
  );
}
`;

  const doc = readReactComponents(source, "src/Round5Fixes.tsx");
  const byExport = new Map(doc.components.map(c => [c.exportName, c]));

  const safeClone = byExport.get("SafeAssignClone");
  assert.equal(safeClone.diagnostics.some(d => d.code === "mutated-binding"), false);
  assert.equal(safeClone.content[0].children[0].kind, "expression");

  const shadowed = byExport.get("LocalShadowedType");
  assert.deepEqual(shadowed.parameters.map(p => p.name), ["label", "onSave"]);
  assert.equal(shadowed.content[0].events[0].handlerParameter, "onSave");

  const generic = byExport.get("LocalGenericType");
  assert.deepEqual(generic.parameters.map(p => p.name), ["label", "onSave"]);
  assert.equal(generic.content[0].events[0].handlerParameter, "onSave");

  const extended = byExport.get("ExtendedUtilityInterface");
  assert.equal(extended.parameters.find(p => p.name === "loading").kind, "flag");
  assert.equal(extended.content[0].children[1].kind, "slot");

  const mutDef = byExport.get("MutatedDestructDefaultHandler");
  assert.ok(mutDef.diagnostics.some(d => d.code === "opaque-handler"));

  const condSvg = byExport.get("SvgConditionalForeign");
  const condLabel = condSvg.content[0].children[0].children[0];
  assert.equal(condLabel.namespace, "html");
  assert.equal(condLabel.attributes[0].name, "for");
  const guardedLabel = condSvg.content[0].children[1].children[0];
  assert.equal(guardedLabel.namespace, "html");
  assert.equal(guardedLabel.attributes[0].name, "for");
});

test("lowers JSX branches in returns and children while keeping text ternaries as expressions", () => {
  const { components: [panel, badge] } = readReactComponents(`
    export function Panel({ show }: { show: boolean }) {
      return show ? <section>{show && <b/>}{show ? null : <i/>}{show ? "yes" : "no"}</section> : <aside/>;
    }
    export const Badge = (p: { show: boolean }) => p.show && <><b/><i/></>;
  `, "Panel.tsx");
  const root = panel.content[0];
  assert.equal(root.kind, "conditional");
  assert.deepEqual(root.condition, { kind: "reference", name: "show" });
  assert.equal(root.whenFalse[0].tagName, "aside");
  const [guard, inverse, text] = root.whenTrue[0].children;
  assert.equal(guard.whenTrue[0].tagName, "b");
  assert.deepEqual(guard.whenFalse, []);
  assert.deepEqual(inverse.whenTrue, []);
  assert.equal(inverse.whenFalse[0].tagName, "i");
  assert.equal(text.kind, "expression");
  assert.equal(text.expression.kind, "conditional");
  assert.deepEqual(badge.content[0].whenTrue.map(n => n.tagName), ["b", "i"]);
});

test("maps string lists to keyed components and elements with a scoped string reference", () => {
  const { components: [list, rows] } = readReactComponents(`
    export const List = ({ items: names }: { items: string[] }) =>
      <ul>{names.map(item => <li key={item}>{item}</li>)}{item}</ul>;
    export const Rows = (p: { items: Array<string> }) =>
      p.items.map(item => <Row key={item} label={item}/>);
    function Row({ label }: { label: string }) { return <span>{label}</span>; }
  `, "List.tsx");
  const [elements, outside] = list.content[0].children;
  const refs = rows.content[0];
  for (const [component, node] of [[list, elements], [rows, refs]]) {
    assert.equal(component.parameters[0].kind, "text-list");
    assert.deepEqual(component.parameters[0].defaultValue, { kind: "absent" });
    assert.equal(node.kind, "keyed-list");
    assert.ok(node.id && node.span);
    assert.equal(node.items, "items");
    assert.equal(node.item, "item");
    assert.equal(node.content.length, 1);
  }
  const reference = { kind: "reference", name: "item" };
  assert.deepEqual(elements.content[0].attributes, []);
  assert.deepEqual(elements.content[0].children[0].expression, reference);
  assert.equal(outside.kind, "opaque");
  assert.equal(refs.content[0].kind, "component");
  assert.deepEqual(refs.content[0].attributes.map(a => a.name), ["label"]);
  assert.deepEqual(refs.content[0].attributes[0].value.expression, reference);
});

test("keeps unsupported conditions, keys, lists and render contexts opaque", () => {
  const { components: [list] } = readReactComponents(`
    export const List = ({ items, label }: { items: string[]; label: string }) => <div>
      {label && <b/>}
      {missing ? <b/> : null}
      {items.map(x => <b>{x}</b>)}
      {items.map(x => <b key={label}/>)}
      {items.map((x, i) => <b key={i}/>)}
      {items.map(label => <b key={label}/>)}
      {items.map(x => <b {...attrs} key={x}/>)}
      {items.map(x => <b key={x} key={x}/>)}
      {items.map(x => <b key={x.id}/>)}
      {items.map(x => <b key={x}>{x}</b>, other)}
      {unknown.map(x => <b key={x}/>)}
      {context => <b>{context.name}</b>}
    </div>;
  `, "Unknown.tsx");
  const children = list.content[0].children;
  assert.equal(children.length, 12);
  for (const node of children) {
    assert.equal(node.kind, "opaque");
    assert.ok(node.diagnostic.code);
  }
});

test("does not map lists with unsupported defaults or non-string elements", () => {
  const { components } = readReactComponents(`
    export const Defaults = ({ items = [] }: { items?: string[] }) =>
      items.map(x => <b key={x}>{x}</b>);
    export const Numbers = (p: { items: number[] }) =>
      p.items.map(x => <b key={x}>{x}</b>);
  `, "Unsupported.tsx");
  assert.equal(components[0].content[0].kind, "opaque");
  assert.equal(components[1].content[0].kind, "opaque");
});

test("local boolean state captures the initial parameter and toggles its own reference", () => {
  const [local] = readReactComponents(`
    import { useState } from "react";
    export function Local({initial}:{initial:boolean}) {
      const [active,setActive] = useState(initial);
      return <button onClick={() => setActive(!active)}>{active?"yes":"no"}</button>
    }`).components;
  assert.deepEqual(local.diagnostics, []);
  assert.deepEqual(local.states[0].initial, {kind:"reference", name:"initial"});
  assert.equal(local.states[0].name, "active");
  const {name, handlerParameter, toggle} = local.content[0].events[0];
  assert.deepEqual([name, handlerParameter, toggle], ["click", "", "active"]);
});

test("controlled flags use typed callbacks and allow forwarding to compatible components", () => {
  const [control, parent, direct] = readReactComponents(`
    export function Control({value,onValueChanged}:{value:boolean;onValueChanged:(next:boolean)=>void}) {
      return <button onClick={()=>onValueChanged(!value)}>{value?"yes":"no"}</button>
    }
    export function Parent({onValueChange}:{onValueChange:(next:boolean)=>void}) {
      return <Control value={false} onValueChanged={onValueChange}/>
    }
    export function Direct({onValueChange}:{onValueChange:(next:boolean)=>void}) {
      return <button onClick={onValueChange}/>
    }`).components;
  assert.equal(control.parameters[1].kind, "flag-event");
  assert.equal(control.content[0].events[0].handlerParameter, "onValueChanged");
  assert.equal(control.content[0].events[0].toggle, "value");
  assert.equal(parent.content[0].events[0].handlerParameter, "onValueChange");
  assert.equal(direct.content[0].events.length, 0);
});

test("state hooks require a React binding and unsupported effects and actions cannot disappear", () => {
  const [local, effect, fake, action] = readReactComponents(`
    import * as R from "react";
    import { useEffect as listen } from "react";
    import { useState } from "./other";
    export function Local(){const [a,setA]=R.useState(false);return <button onClick={()=>setA(!a)}/>}
    export function Effect(){listen(()=>subscribe(),[]);return <div/>}
    export function Fake(){const [a,setA]=useState(false);return <div/>}
    export function Action(){const [a,setA]=R.useState(false);return <button onClick={()=>setA(true)}/>}
  `).components;
  assert.deepEqual(local.states[0].initial, {kind:"literal",value:false});
  assert.ok(effect.diagnostics.some(d=>d.code==="unknown-hook"));
  assert.ok(fake.diagnostics.some(d=>d.code==="unknown-hook"));
  assert.equal(action.content[0].events.length, 0);
  assert.equal(action.content[0].attributes[0].value.diagnostic.code,"opaque-handler");
});

test("calls changing state during render cannot be silently removed", () => {
  const [local, controlled] = readReactComponents(`
    import { useState as state } from "react";
    export function Local(){
      const [active, set] = state(false);
      set(!active);
      return <button/>
    }
    export function Controlled({onValueChange}:{onValueChange:(next:boolean)=>void}){
      onValueChange(false);
      return <button/>
    }`).components;
  for (const component of [local, controlled]) {
    assert.ok(component.diagnostics.some(d => d.code === "render-action"));
  }
});

test("actions hidden in nested functions or aliases are diagnosed instead of being dropped", () => {
  const bodies = [
    "setTimeout(() => setActive(true), 1)",
    "[1].forEach(() => setActive(!active))",
    "(() => { setActive(!active); })()",
    "const enable = () => setActive(true); enable()",
    "const alias = setActive; alias(true)",
    "queueMicrotask(() => onValueChange(!value))",
  ];
  for (const body of bodies) {
    const [component] = readReactComponents(`import { useState } from "react";
      export function Hidden({value,onValueChange}:{value:boolean;onValueChange:(next:boolean)=>void}) {
        const [active,setActive] = useState(false);
        ${body};
        return <i>{active ? "yes" : "no"}</i>;
      }`).components;
    assert.ok(component.diagnostics.some(d => d.code === "render-action"), body);
  }
  const [nested] = readReactComponents(`import * as React from "react";
    export function Nested(){const run=()=>React.useEffect(()=>{});run();return <i/>}`).components;
  assert.ok(nested.diagnostics.some(d => d.code === "unknown-hook"));
});

test("toggles inside keyed lists and conditionals keep converting", () => {
  const [component] = readReactComponents(`import { useState } from "react";
    export function Rows({items}:{items:string[]}) {
      const [open,setOpen] = useState(false);
      return <div>{open && <button onClick={()=>setOpen(!open)}>close</button>}
        {items.map(item => <button key={item} onClick={()=>setOpen(!open)}>{item}</button>)}</div>;
    }`).components;
  assert.deepEqual(component.diagnostics, []);
  assert.equal(JSON.stringify(component).match(/"toggle":"open"/g).length, 2);
});

test("finite variants from comparisons, templates and constant maps become typed conditionals", () => {
  const [button] = readReactComponents(`
    const sizes = { sm: "p-1", "x-lg": "p-6" } as const;
    export function Button({size = "sm", active}:{size?:keyof typeof sizes | "sm"; active:boolean}) {
      return <button className={\`btn \${sizes[size]} \${active ? "on" : "off"}\`} disabled={size !== "sm"}>{size === "sm" ? "S" : "L"}</button>;
    }`.replace('keyof typeof sizes | "sm"', '"sm" | "x-lg"')).components;
  assert.deepEqual(button.diagnostics, []);
  const [{ value: className }, { value: disabled }] = button.content[0].attributes;
  const size = expected => ({ kind: "equals", value: { kind: "reference", name: "size" }, expected });
  const literal = value => ({ kind: "literal", value });
  const active = (yes, no) => ({
    kind: "conditional", condition: { kind: "reference", name: "active" }, whenTrue: literal(yes), whenFalse: literal(no)
  });
  assert.deepEqual(className.expression, {
    kind: "conditional", condition: size("sm"), whenTrue: active("btn p-1 on", "btn p-1 off"),
    whenFalse: {
      kind: "conditional", condition: size("x-lg"), whenTrue: active("btn p-6 on", "btn p-6 off"),
      whenFalse: active("btn  on", "btn  off")
    }
  });
  assert.deepEqual(disabled.expression, {
    kind: "conditional", condition: size("sm"), whenTrue: literal(false), whenFalse: literal(true)
  });
});

test("indeterminate templates and maps that can change remain opaque", () => {
  const cases = [
    "const m={a:'x'}; export function A({v}:{v?:string}){return <i className={`p-${v}`}/>}",
    "const m={a:'x'}; m.a='y'; export function A({v}:{v:string}){return <i className={m[v]}/>}",
    "const m={a:'x'}; change(m); export function A({v}:{v:string}){return <i className={m[v]}/>}",
    "let m={a:'x'}; export function A({v}:{v:string}){return <i className={m[v]}/>}",
    "const m={a:pick()}; export function A({v}:{v:string}){return <i className={m[v]}/>}",
    "const m={a:'x',...other}; export function A({v}:{v:string}){return <i className={m[v]}/>}",
    "const m={a:'x'}; export function A({v,m}:{v:string;m:string}){return <i className={m[v]}/>}",
    "const m={a:'x'}; export function A({v}:{v:string}){return <i className={v == 'a' ? 'x' : 'y'}/>}",
  ];
  for (const source of cases) {
    const [component] = readReactComponents(source).components;
    assert.equal(component.content[0].attributes[0].value.kind, "opaque", source);
  }
});

test("instance identifiers require React and combine with finite and open text", () => {
  const [field, fake] = readReactComponents(`import { useId } from "react"; import { useId as other } from "./x";
    export function Field({label}:{label:string}) {
      const id = useId();
      return <p id={id} title={`+"`${id}-${label}`"+`}/>;
    }
    export function Fake() { const id = other(); return <p id={id}/>; }`).components;
  assert.deepEqual(field.diagnostics, []);
  assert.deepEqual(field.identifiers.map(item => item.name), ["id"]);
  const reference = name => ({ kind: "reference", name });
  assert.deepEqual(field.content[0].attributes[0].value.expression, reference("id"));
  assert.deepEqual(field.content[0].attributes[1].value.expression, {
    kind: "concat", left: { kind: "concat", left: reference("id"), right: { kind: "literal", value: "-" } }, right: reference("label")
  });
  assert.equal(fake.identifiers, undefined);
  assert.equal(fake.content[0].attributes[0].value.kind, "opaque");
});

test("a local function toggles the state and notifies the page or the parent", () => {
  const read = (body, use = "<Child toggle={go}/>") => readReactComponents(`import { useState } from "react";
    function Child({toggle}:{toggle:()=>void}) { return <button onClick={toggle}/>; }
    export function Card({value, onValueChange}:{value:boolean;onValueChange:(next:boolean)=>void}) {
      const [open,setOpen] = useState(false);
      ${body}
      return <div title={open ? "a" : "b"} hidden={value}>${use}</div>;
    }`).components.find(item => item.exportName === "Card");
  const dispatch = 'document.dispatchEvent(new CustomEvent("panel-toggle", { detail: !open }));';
  const card = read(`function go() { setOpen(!open); ${dispatch} }`);
  assert.deepEqual(card.diagnostics, []);
  assert.deepEqual(card.parameters.map(item => [item.name, item.kind, item.isRequired]).at(-1), ["onPanelToggle", "flag-event", false]);
  const { name, toggle, handlerParameter } = card.content[0].children[0].events[0];
  assert.deepEqual([name, toggle, handlerParameter], ["toggle", "open", "onPanelToggle"]);
  const [event] = read("const go = () => { onValueChange(!open); setOpen(!open); };", "<button onClick={go}/>").content[0].children[0].events;
  assert.deepEqual([event.name, event.toggle, event.handlerParameter], ["click", "open", "onValueChange"]);
  const refused = [
    "function go() { setOpen(true); }", `function go() { setOpen(!open); setOpen(!open); ${dispatch} }`,
    `function go() { setOpen(!open); document.dispatchEvent(new CustomEvent("x", { detail: open })); }`,
    "async function go() { setOpen(!open); }", "function go() { if (open) setOpen(!open); }", "function go() { setOpen(!open); fetch('x'); }"
  ];
  for (const body of refused) assert.equal(read(body).content[0].children[0].attributes[0]?.value.diagnostic.code, "opaque-handler", body);
  assert.ok(read("function go() { setOpen(!open); } go();").diagnostics.some(item => item.code === "render-action"));
});
