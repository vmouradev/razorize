const label = "Avisar por e-mail";
const card = {
  name: "BuildCard",
  cases: [{
    name: "panel",
    steps: [
      { name: "focus", press: "Tab" }, { name: "open", press: "Enter" }, { name: "closed", press: "Space" },
      { name: "interrupted", press: "Enter", times: 3 }, { name: "pointer", tap: "button" }, { name: "hover", hover: "button" }
    ]
  }]
};
const activity = { name: "Activity", cases: [{ name: "pair", instances: [{}, {}] }] };
const pulse = {
  name: "Pulse",
  cases: [{
    name: "motion",
    steps: [
      { name: "focus", press: "Tab" }, { name: "started", press: "Enter" }, { name: "returned", tap: "button" },
      { name: "interrupted", press: "Space", times: 2, at: 250 }, { name: "resumed", press: "Enter", times: 3, at: 180 }
    ]
  }]
};
const hold = (point, count) => Array(count).fill(point);
const flick = [[10, 2], [30, 6], [60, 10], [100, 14]];
const magnet = {
  name: "Magnet",
  cases: [{
    name: "pointer",
    steps: [
      { name: "focus", press: "Tab" }, { name: "followed", hover: "button", path: hold([40, 10], 40) },
      { name: "returned", hover: "button", path: [...hold([30, -10], 8), ...hold([260, 200], 3), ...hold([-20, 6], 6), [260, 200]] }
    ]
  }]
};
const slider = {
  name: "Slider",
  cases: [{
    name: "drag",
    steps: [
      { name: "held", drag: ".thumb >> nth=0", path: [[8, 0], [30, 4], ...hold([90, 9], 20)] },
      { name: "limit", drag: ".thumb >> nth=0", path: [[60, 0], [180, 0], [300, 0], [340, 0]] },
      { name: "momentum", drag: ".thumb >> nth=0", path: flick.map(([x, y]) => [-x, y]) },
      { name: "returned", drag: ".return", path: flick }, { name: "clicked", drag: ".return", path: [[1, 1]] }
    ]
  }]
};
const still = (name, exportName) => ({ name, export: exportName, cases: [{ name: "static", steps: [{ name: "focus", press: "Tab" }] }] });

const properties = [
  card, activity, pulse, magnet, slider,
  {
    name: "ActionButton",
    cases: [{
      name: "controlled", instances: [{ open: false }, { open: true }],
      steps: [
        { name: "focus", press: "Tab" }, { name: "rejected", press: "Enter" }, { name: "accepted", set: { open: true } },
        { name: "second", tap: "button >> nth=1" }
      ]
    }]
  },
  { name: "Disclosure", cases: [{ name: "controlled", instances: [{ open: false }], steps: [{ name: "open", set: { open: true } }] }] },
  {
    name: "Option",
    cases: [{
      name: "variants",
      instances: [{ label, selected: false }, { label, variant: "strong", selected: true }, { label, disabled: true, selected: false }],
      steps: [
        { name: "focus", press: "Tab" }, { name: "pressed", press: "Space" }, { name: "disabled", tap: "button:disabled" },
        { name: "hover", hover: ".strong" }, { name: "changed", set: { selected: true, variant: "strong", disabled: true } }
      ]
    }]
  }
];

export const items = {
  react: properties,
  vue: properties,
  svelte: properties.filter(({ name }) => ["BuildCard", "Activity", "ActionButton", "Disclosure", "Option"].includes(name))
    .map(item => item.name !== "ActionButton" ? item : {
      ...item, cases: item.cases.map(scenario => ({
        ...scenario, steps: [...scenario.steps, { name: "disable", set: { disabled: true } },
          { name: "disabled", tap: "button:disabled" }]
      }))
    }),
  html: [
    pulse, { ...card, export: "Card" }, { ...activity, cases: [{ name: "static" }] }, still("ActionButton", "Action"), still("Disclosure", "Panel"),
    {
      name: "Option",
      cases: [{ name: "local", steps: [{ name: "focus", press: "Tab" }, { name: "selected", press: "Space" }, { name: "cleared", tap: "button" }] }]
    },
    still("OptionStrong", "OptionStrong"), still("OptionDisabled", "OptionDisabled")
  ]
};

export function plan(technology, isQuick) {
  return {
    schemaVersion: 1, reference: "reference",
    stage: `body { display: block; place-items: normal; min-height: 0; margin: 0; padding: 24px; background: #f2f5fa; }
      [data-theme="dark"] body { background: #101722; } main { width: min(26rem, 90vw); }`,
    viewports: [{ width: 390, height: 844, touch: true }, ...isQuick ? [] : [{ width: 768, height: 844 }, { width: 1440, height: 844 }]],
    themes: { light: { attributes: { "data-theme": "light" } }, dark: { attributes: { "data-theme": "dark" }, colorScheme: "dark" } },
    motion: isQuick ? ["no-preference"] : ["no-preference", "reduce"],
    items: items[technology]
  };
}
