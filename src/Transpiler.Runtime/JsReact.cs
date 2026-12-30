using System.Runtime.CompilerServices;
namespace Transpiler.Runtime;

public sealed class JsElement : JsObject
{
    public JsElement(object? type, object? key, object? props) => P("type", type).P("key", key).P("props", props);
    public object? Type => Fields["type"];
    public object? Key => Fields["key"];
    public JsObject Props => (JsObject)Fields["props"]!;
}

public sealed class JsMemo(object? type, JsFunction? compare) : JsFunction("memo", args => Js.Call(type, args))
{
    internal static object? Unwrap(object? type) => type is JsMemo memo ? Unwrap(memo.Inner) : type;
    internal object? Inner { get; } = type;
    internal bool IsAlike(object? before, object? after)
    {
        try
        {
            return compare is null ? JsInstance.IsAlike(before, after) : Js.True(compare.Body([before, after]));
        }
        catch (JsPending)
        {
            return false;
        }
    }
}

public sealed class JsContext(object? initial) : JsObject { public object? Initial { get; } = initial; }
public sealed record JsScope(JsContext Context, object? Value, JsScope? Parent)
{
    internal static object? Near(JsScope? scope, JsContext context) => scope is null || ReferenceEquals(scope.Context, context) ? scope?.Value : Near(scope.Parent, context);
    public static bool IsHidden(JsScope? scope) => scope is not null && ((ReferenceEquals(scope.Context, JsReact.Visibility) && scope.Value is not "visible") || IsHidden(scope.Parent));
    public static bool IsConcealing(JsScope? scope) => scope is not null && (ReferenceEquals(scope.Context, JsReact.Visibility) ? scope.Value is "hidden" : IsConcealing(scope.Parent));
}

internal sealed class JsTurn
{
    readonly List<Func<Task>> callbacks = [];
    public bool IsEnded { get; private set; }
    public void Then(Func<Task> callback) => callbacks.Add(callback);

    public List<Func<Task>> End()
    {
        IsEnded = true;
        return callbacks;
    }
}

public sealed class JsEffect(int phase) : JsObject
{
    JsFunction? cleanup;
    object? waiting;
    bool isGone;
    public object? Body { get; set; }
    public object? Deps { get; set; }
    public bool IsPending { get; set; }
    public bool IsInsertion => phase == 1;

    public Task Start(JsHost host, string path, Action<Exception> failed, JsComponent? page = null)
    {
        IsPending = false;
        Task cleaning = Stop(host, path, failed);
        page?.Enter();
        object? body = Body;
        JsObject own = new();
        waiting = own;
        Task running = host.Schedule(phase, path, () =>
        {
            page?.Enter(host.OpenTurn());
            Clean();
            cleanup = Js.Call(body, Js.None) as JsFunction;
            if (waiting == own)
            {
                waiting = null;
            }
            else if (waiting is null)
            {
                host.Defer(() => Stop(host, path, failed, isGone, page));
            }
        }, failed);
        return cleaning.IsCompleted ? running : cleaning;
    }

    public Task Pause(JsHost host, string path, Action<Exception> failed)
    {
        IsPending = true;
        return Stop(host, path, failed);
    }

    public Task Stop(JsHost host, string path, Action<Exception> failed, bool isLeaving = false, JsComponent? page = null)
    {
        waiting = null;
        isGone = isLeaving;
        return cleanup is null ? Task.CompletedTask : isLeaving ? host.Leave(page, phase == 6 ? 5 : 0, path, Clean, failed) : host.Schedule(phase == 4 ? 2 : phase - 1, path, Clean, failed);
    }

    void Clean()
    {
        JsFunction? own = cleanup;
        cleanup = null;
        _ = own?.Body(Js.None);
    }
}

public static class JsReact
{
    static readonly ConditionalWeakTable<JsProxy, JsRemote> containers = [];
    internal static JsContext Page { get; } = new(null);

    internal static bool IsCaught(JsScope? scope, Exception error)
    {
        for (; scope is not null; scope = scope.Parent)
        {
            if (ReferenceEquals(scope.Context, Boundary) && scope.Value is JsInstance { IsGone: false } owner)
            {
                owner.Catch(Js.Caught(error));
                return true;
            }
        }

        return false;
    }

    static JsRemote? ContainerOf(object? node)
    {
        if (node is not JsProxy stand || Js.Get(stand, "nodeType") is not (1d or 9d or 11d))
        {
            return node as JsRemote;
        }

        return containers.GetValue(stand, proxy =>
        {
            object? mark = Js.Invoke(Js.Global("document"), "createComment", [""]);
            _ = Js.Invoke(proxy, "appendChild", [mark]);
            JsRemote container = Js.Get(mark, "parentNode") as JsRemote ?? throw Js.Error("Target container is not a DOM element.");
            _ = Js.Invoke(mark, "remove", []);
            return container;
        });
    }

    [ThreadStatic] static JsNode? current;
    public static readonly object Fragment = JsSymbol.For("react.fragment");
    public static readonly object Activity = new JsSymbol("react.activity");
    public static readonly object Portal = new JsSymbol("react.portal");
    public static readonly JsContext Visibility = new(null);
    public static readonly JsContext Boundary = new(null);
    static int detachedId;

    [ThreadStatic] static bool isRooted;
    public static bool IsInteractive => isRooted || current is { IsConnected: true } || JsHost.Draft is not null;

    internal static Action Detach()
    {
        (JsNode? node, bool isInteractive) = (current, isRooted);
        (current, isRooted) = (null, false);
        return () => (current, isRooted) = (node, isInteractive);
    }

    internal static T Root<T>(bool isInteractive, Func<T> body)
    {
        bool outer = isRooted;
        isRooted = isInteractive;
        try { return body(); } finally { isRooted = outer; }
    }

    internal static JsHost? Host => current?.Host ?? JsHost.Draft;

    public static object? Run(JsNode? node, Func<object?> body)
    {
        JsNode? outer = current;
        current = node;
        try { return body(); } finally { current = outer; }
    }

    static JsNode Node => current ?? throw Js.Error("Invalid hook call");
    static object? Element(object?[] args)
    {
        JsObject props = new JsObject().S(args[1]);
        object? key = args.Length > 2 && args[2] is not JsUndefined ? Js.Str(args[2]) : null;
        return new JsElement(args[0], key, props);
    }
    static object? Create(object?[] args)
    {
        JsObject props = new();
        object? key = null;
        if (args.Length > 1 && !Js.Nullish(args[1]))
        {
            foreach (string name in Js.Keys(args[1]))
            {
                if (name == "key")
                {
                    key = Js.Str(Js.Get(args[1], name));
                }
                else
                {
                    props.P(name, Js.Get(args[1], name));
                }
            }
        }

        if (args[0] is JsObject type && type.Read("defaultProps") is JsObject defaults)
        {
            foreach (string name in Js.Keys(defaults).Where(name => props.Read(name) == Js.Undefined))
            {
                props.P(name, defaults.Read(name));
            }
        }

        if (args.Length > 2)
        {
            props.P("children", args.Length == 3 ? args[2] : Js.Arr(args.Skip(2).ToArray()));
        }

        return new JsElement(args[0], key, props);
    }
    static bool IsStable(object? before, object? after) => before is JsArray old && after is JsArray next && old.Items.Count == next.Items.Count && old.Items.Zip(next.Items).All(pair => Js.IsSame(pair.First, pair.Second));

    static void Keep(JsNode node, JsObject slot)
    {
        if (!ReferenceEquals(node, current))
        {
            return;
        }

        (object? value, object? deps) = (slot.Read("value"), slot.Read("deps"));
        node.Undo(() => slot.P("value", value).P("deps", deps));
    }

    static object? State(object?[] args)
    {
        JsNode node = Node;
        Func<object?> start = () => args.Length == 0 ? Js.Undefined : args[0] is JsFunction initial ? initial.Body(Js.None) : args[0];
        JsObject slot = node.Slot(() => { JsObject state = new(); state.P("value", start()); state.P("set", Js.Fn("set", next => { object? value = next[0] is JsFunction change ? change.Body([state.Read("value")]) : next[0]; if (!Js.IsSame(value, state.Read("value"))) { Keep(node, state); state.P("value", value); node.Refresh(); } return Js.Undefined; })); return state; });
        return Js.Arr([slot.Read("value"), slot.Read("set")]);
    }
    static object? Reduce(object?[] args)
    {
        JsNode node = Node;
        JsObject slot = node.Slot(() => { JsObject state = new(); state.P("value", args.Length > 2 && args[2] is JsFunction start ? start.Body([args[1]]) : args[1]); state.P("set", Js.Fn("dispatch", next => { Keep(node, state); state.P("value", Js.Call(state.Read("reducer"), [state.Read("value"), Js.Arg(next, 0)])); node.Refresh(); return Js.Undefined; })); return state; });
        slot.P("reducer", args[0]);
        return Js.Arr([slot.Read("value"), slot.Read("set")]);
    }
    static object? Memo(object?[] args, Func<object?> create)
    {
        JsObject slot = Node.Slot(() => new JsObject());
        object? deps = args.Length > 1 ? args[1] : Js.Undefined;
        if (!slot.Fields.ContainsKey("value") || !IsStable(slot.Read("deps"), deps))
        {
            object? value = create();
            Keep(Node, slot);
            slot.P("value", value).P("deps", deps);
        }

        return slot.Read("value");
    }
    static object? Context(object?[] args) => Node.Find((JsContext)args[0]!);
    static IEnumerable<object?> Children(object? value) => value is JsArray list ? list.Items.SelectMany(Children) : [Js.Nullish(value) || value is bool ? null : value];
    internal static object? Effect(int phase, object? body, object? deps)
    {
        JsEffect slot = (JsEffect)Node.Slot(() => new JsEffect(phase));
        if (slot.Body is null || !IsStable(slot.Deps, deps))
        {
            (object? Body, object? Deps, bool IsPending) before = (slot.Body, slot.Deps, slot.IsPending);
            Node.Undo(() => (slot.Body, slot.Deps, slot.IsPending) = before);
            (slot.Body, slot.Deps, slot.IsPending) = (body, deps, true);
        }

        return Js.Undefined;
    }

    static object? Store(object?[] args)
    {
        JsNode node = Node;
        JsObject slot = node.Slot(() => new JsObject());
        object? value = Js.Call(node.IsInteractive || args.Length < 3 ? args[1] : args[2], Js.None);
        _ = slot.P("value", value).P("read", args[1]);
        void Check()
        {
            if (!Js.IsSame(Js.Call(slot.Read("read"), Js.None), slot.Read("value")))
            {
                node.Refresh();
            }
        }

        _ = Effect(6, Js.Fn("subscribe", _ => { Check(); return Js.Call(args[0], [Js.Fn("change", _ => { Check(); return Js.Undefined; })]); }), Js.Arr([args[0]]));
        return value;
    }

    static object? Handle(object?[] args) => Effect(4, Js.Fn("handle", none =>
    {
        object? value = Js.Call(args[1], Js.None);
        if (args[0] is JsFunction function)
        {
            _ = function.Body([value]);
            return Js.Fn("clear", rest => function.Body([null]));
        }

        if (args[0] is JsObject target)
        {
            target.Write("current", value);
        }

        return Js.Undefined;
    }), args.Length > 2 && args[2] is JsArray deps ? Js.Arr([.. deps.Items, args[0]]) : Js.Undefined);

    static object? Latest(object?[] args)
    {
        JsObject slot = Node.Slot(() => { JsObject created = new(); return created.P("call", Js.Fn("event", input => Js.Call(created.Read("body"), input))); });
        return slot.P("body", args[0]).Read("call");
    }

    public static readonly JsObject Module = Build();
    static JsObject Build()
    {
        JsObject module = new();
        void Add(string name, Func<object?[], object?> body) => module.P(name, Js.Fn(name, body));
        module.P("Fragment", Fragment).P("Activity", Activity).P("StrictMode", Fragment).P("Suspense", Fragment).P("version", "19.0.0");
        module.P("Component", JsInstance.Component).P("PureComponent", JsInstance.PureComponent);
        Add("jsx", Element); Add("jsxs", Element); Add("createElement", Create);
        Add("createContext", args => { JsContext context = new(Js.Arg(args, 0)); context.P("Provider", context).P("Consumer", Js.Fn("Consumer", input => Js.Call(Js.Get(input[0], "children"), [Context([context])]))); return context; });
        Add("use", Context); Add("useContext", Context); Add("useState", State); Add("useReducer", Reduce);
        Add("useRef", args => Node.Slot(() => new JsObject().P("current", args.Length > 0 ? args[0] : Js.Undefined)));
        Add("createRef", _ => new JsObject().P("current", null));
        Add("useMemo", args => Memo(args, () => Js.Call(args[0], Js.None))); Add("useCallback", args => Memo(args, () => args[0]));
        Add("useId", _ => Node.Slot(() =>
        {
            int id = Host?.NextClientId() ?? Interlocked.Increment(ref detachedId) - 1;
            return new JsObject().P("value", "_r_" + Js.Radix(id, 32) + "_");
        }).Read("value"));
        Add("useEffect", args => Effect(6, args[0], Js.Arg(args, 1))); Add("useLayoutEffect", args => Effect(4, args[0], Js.Arg(args, 1))); Add("useInsertionEffect", args => Effect(1, args[0], Js.Arg(args, 1)));
        Add("useImperativeHandle", Handle); Add("useDebugValue", _ => Js.Undefined);
        Add("useEffectEvent", Latest);
        Add("useSyncExternalStore", Store);
        Add("forwardRef", args => Js.Fn("forwardRef", input => Js.Call(args[0], [Js.In("ref", input[0]) is true ? Js.Omit(input[0], ["ref"]) : input[0], Js.Get(input[0], "ref") is JsUndefined ? null : Js.Get(input[0], "ref")])));
        Add("memo", args => new JsMemo(args[0], Js.Arg(args, 1) as JsFunction));
        Add("isValidElement", args => args[0] is JsElement);
        Add("cloneElement", args =>
        {
            JsElement source = args[0] as JsElement ?? throw Js.Error("The argument must be a React element.");
            JsObject props = new JsObject().S(source.Props);
            object? key = source.Key;
            if (args.Length > 1 && !Js.Nullish(args[1]))
            {
                foreach (string name in Js.Keys(args[1]))
                {
                    if (name == "key")
                    {
                        key = Js.Str(Js.Get(args[1], name));
                    }
                    else
                    {
                        props.P(name, Js.Get(args[1], name));
                    }
                }
            }

            if (args.Length > 2)
            {
                props.P("children", args.Length == 3 ? args[2] : Js.Arr(args.Skip(2).ToArray()));
            }

            return new JsElement(source.Type, key, props);
        });
        Add("createPortal", args => ContainerOf(args[1]) is { } target ? new JsElement(Portal, args.Length > 2 && !Js.Nullish(args[2]) ? Js.Str(args[2]) : null, new JsObject().P("children", args[0]).P("target", target)) : throw Js.Error("Target container is not a DOM element.")); Add("flushSync", args => { object? value = Js.Call(args[0], Js.None); JsHost.Flush(); return value; });
        Add("createRoot", args => (JsHost.Current ?? Host) is { } host && ContainerOf(args[0]) is { } container ? host.CreateRoot(container) : throw Js.Error("Target container is not a DOM element."));
        Add("unstable_batchedUpdates", args => Js.Call(args[0], args.Skip(1).ToArray()));
        Add("startTransition", args => { _ = Js.Call(args[0], Js.None); return Js.Undefined; });
        Add("useTransition", _ => Js.Arr([false, module.Read("startTransition")])); Add("useDeferredValue", args => args[0]);
        JsObject children = new();
        children.P("toArray", Js.Fn("toArray", args => Js.Arr(Children(args[0]).Where(item => item is not null).Select((item, index) => item is JsElement own ? new JsElement(own.Type, own.Key ?? "." + index, own.Props) : item).ToArray())));
        children.P("map", Js.Fn("map", args => Js.Nullish(args[0]) ? args[0] : Js.Arr(Children(args[0]).Select((item, index) => Js.Call(args[1], [item, (double)index])).Where(item => item is not null).ToArray())));
        children.P("forEach", Js.Fn("forEach", args => { int index = 0; if (!Js.Nullish(args[0])) { foreach (object? item in Children(args[0])) { Js.Call(args[1], [item, (double)index++]); } } return Js.Undefined; }));
        children.P("count", Js.Fn("count", args => Js.Nullish(args[0]) ? 0d : (double)Children(args[0]).Count()));
        children.P("only", Js.Fn("only", args => args[0] is JsElement ? args[0] : throw Js.Error("React.Children.only expected to receive a single React element child.")));
        return module.P("Children", children);
    }
}
