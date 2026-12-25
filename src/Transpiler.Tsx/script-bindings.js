export const reactBinding = {
  name: "React",
  modules: ["react", "react/jsx-runtime", "react-dom", "react-dom/client"],
  members: ["Fragment", "Activity", "StrictMode", "Suspense", "version", "jsx", "jsxs", "createElement", "createContext", "use", "useContext", "useState", "useReducer", "useRef", "createRef", "useMemo", "useCallback", "useId", "useEffect", "useLayoutEffect",
    "useInsertionEffect", "useImperativeHandle", "useDebugValue", "useEffectEvent", "useSyncExternalStore", "forwardRef", "memo", "Component", "PureComponent", "isValidElement", "cloneElement", "createPortal", "createRoot", "flushSync", "unstable_batchedUpdates", "startTransition", "useTransition", "useDeferredValue", "Children"],
  runtime: "JsReact.Module"
};

export const contentBinding = { name: "Blazor content", modules: ["razorize/content"], members: ["attributes"], runtime: "JsContent.Module" };

export const defaultBindings = [reactBinding];

export function indexBindings(bindings) {
  const modules = new Map();
  for (const { name, modules: names, members, runtime } of bindings) {
    if (!name || !Array.isArray(names) || !names.length || !Array.isArray(members) ||
        typeof runtime !== "string" || !/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/.test(runtime)) throw new Error("invalid-script-binding");
    const binding = { name, runtime, members: new Set(members) };
    for (const spec of names) {
      if (typeof spec !== "string" || !spec || spec.startsWith(".") || modules.has(spec)) throw new Error("invalid-script-module");
      modules.set(spec, binding);
    }
  }
  return modules;
}
