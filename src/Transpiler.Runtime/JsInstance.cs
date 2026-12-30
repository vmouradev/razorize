using System.Runtime.CompilerServices;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public sealed class JsInstance(JsNode node) : JsObject
{
    static readonly ConditionalWeakTable<JsObject, JsInstance> known = [];
    static readonly JsObject bare = new();
    public static readonly JsFunction Component = CreateBase("Component", null);
    public static readonly JsFunction PureComponent = CreateBase("PureComponent", Component);

    readonly List<(object? Change, bool IsForced)> changes = [];
    readonly List<Action> commits = [];
    JsObject? self;
    object? source;
    object? resolved;
    object? output;
    bool isFailed;
    int updates;
    int calls;

    public bool IsBoundary { get; private set; }

    static JsFunction CreateBase(string name, JsFunction? parent)
    {
        static object? Prepare(object? self, object?[] args)
        {
            if (self is JsObject item)
            {
                _ = item.P("props", Js.Arg(args, 0)).P("context", Js.Arg(args, 1)).P("refs", new JsObject());
            }

            return Js.Undefined;
        }

        JsFunction own = (JsFunction)Js.Fn(name, false, false, Prepare)!;
        own.Builder = (args, target) =>
        {
            JsObject self = Js.Instance(target);
            _ = Prepare(self, args);
            return self;
        };
        if (parent is not null)
        {
            own.Prototype.Parent = parent.Prototype;
            _ = own.Prototype.P("isPureReactComponent", true);
            return own;
        }

        _ = own.Prototype.P("isReactComponent", new JsObject())
            .P("setState", Js.Fn("setState", false, false, (self, args) => Change(self, Js.Arg(args, 0), Js.Arg(args, 1), false)))
            .P("forceUpdate", Js.Fn("forceUpdate", false, false, (self, args) => Change(self, null, Js.Arg(args, 0), true)));
        return own;
    }

    static object? Change(object? self, object? change, object? callback, bool isForced)
    {
        if (change is not (JsObject or JsUndefined or null))
        {
            throw Js.Error("takes an object of state variables to update or a function which returns an object of state variables.");
        }

        if (self is JsObject item && known.TryGetValue(item, out JsInstance? own))
        {
            own.Add(change, callback, isForced);
        }

        return Js.Undefined;
    }

    void Add(object? change, object? callback, bool isForced)
    {
        lock (changes)
        {
            changes.Add((change, isForced));
            if (callback is JsFunction function)
            {
                commits.Add(() => function.Run(self, Js.None));
                calls++;
            }
        }

        node.Refresh();
    }

    public static bool IsClass(object? type) => type is JsFunction own && own.Read("prototype") is JsObject prototype && Js.True(prototype.Read("isReactComponent"));

    internal static object? Render(JsNode node, JsFunction type, object? props) => ((JsInstance)node.Slot(() => new JsInstance(node))).Render(type, props);

    object? Render(JsFunction type, object? props)
    {
        (object?, object?, object?, bool, int) kept = (source, resolved, output, isFailed, updates);
        node.Undo(() => (source, resolved, output, isFailed, updates) = kept);
        IsBoundary = Has(type, "getDerivedStateFromError") || (type.Read("prototype") as JsObject)?.Read("componentDidCatch") is JsFunction;
        object? context = type.Read("contextType") is JsContext known ? node.Find(known) : bare;
        object? before = resolved;
        if (self is null || !ReferenceEquals(source, props))
        {
            (source, resolved) = (props, Resolve(type, props));
        }

        Action? update = self is null ? Mount(type, context) : Update(type, before, context);
        JsObject own = self!;
        _ = JsReact.Effect(4, Js.Fn("mount", _ => { Notify(own, "componentDidMount"); return Js.Undefined; }), Js.Arr([]));
        _ = JsReact.Effect(4, Js.Fn("update", _ => { (Action? body, update) = (update, null); body?.Invoke(); return Js.Undefined; }), Js.Arr([(double)updates]));
        _ = JsReact.Effect(4, Js.Fn("commit", _ => { Commit(); return Js.Undefined; }), Js.Arr([(double)calls]));
        object? target = Js.Get(props, "ref");
        _ = JsReact.Effect(4, Js.Fn("ref", _ => Attach(target, own)), Js.Arr([target]));
        _ = JsReact.Effect(4, Js.Fn("leave", _ => Js.Fn("unmount", _ => { Notify(own, "componentWillUnmount"); return Js.Undefined; })), Js.Arr([]));
        return output;
    }

    Action? Mount(JsFunction type, object? context)
    {
        JsObject own = Js.Create(type, [resolved, context]) as JsObject ?? throw Js.Error("A class component must create an object.");
        _ = own.P("props", resolved).P("context", context);
        object? state = own.Read("state") is JsUndefined ? null : own.Read("state");
        _ = own.P("state", state);
        self = own;
        known.AddOrUpdate(own, this);
        node.Undo(() => self = null);
        if (Has(type, "getDerivedStateFromProps"))
        {
            _ = own.P("state", Derive(type, state));
        }
        else if (!Has(own, "getSnapshotBeforeUpdate"))
        {
            Notify(own, "componentWillMount");
            Notify(own, "UNSAFE_componentWillMount");
            (state, _) = Drain(own, own.Read("state"));
            _ = own.P("state", state);
        }

        output = Js.Invoke(own, "render", Js.None);
        return null;
    }

    Action? Update(JsFunction type, object? oldProps, object? context)
    {
        JsObject own = self!;
        (object? oldState, object? oldContext) = (own.Read("state"), own.Read("context"));
        node.Undo(() => own.P("props", oldProps).P("state", oldState).P("context", oldContext));
        bool isDerived = Has(type, "getDerivedStateFromProps");
        bool isModern = isDerived || Has(own, "getSnapshotBeforeUpdate");
        bool isMoved = !ReferenceEquals(oldProps, resolved) || !Js.IsSame(oldContext, context);
        if (!isModern && isMoved)
        {
            Notify(own, "componentWillReceiveProps", resolved, context);
            Notify(own, "UNSAFE_componentWillReceiveProps", resolved, context);
        }

        (object? state, bool isForced) = Drain(own, oldState);
        if (!isMoved && !isForced && ReferenceEquals(state, oldState))
        {
            return null;
        }

        state = isDerived ? Derive(type, state) : state;
        bool isDue = isForced || (Has(own, "shouldComponentUpdate") ? Js.True(Js.Invoke(own, "shouldComponentUpdate", [resolved, state, context]))
            : own.Read("isPureReactComponent") is not true || !IsAlike(oldProps, resolved) || !IsAlike(oldState, state));
        if (isDue && !isModern)
        {
            Notify(own, "componentWillUpdate", resolved, state, context);
            Notify(own, "UNSAFE_componentWillUpdate", resolved, state, context);
        }

        _ = own.P("props", resolved).P("state", state).P("context", context);
        if (!isDue)
        {
            return null;
        }

        output = isFailed ? null : Js.Invoke(own, "render", Js.None);
        isFailed = false;
        object? snapshot = Has(own, "getSnapshotBeforeUpdate") ? Js.Invoke(own, "getSnapshotBeforeUpdate", [oldProps, oldState]) : Js.Undefined;
        updates++;
        return () => Notify(own, "componentDidUpdate", oldProps, oldState, snapshot);
    }

    (object? State, bool IsForced) Drain(JsObject own, object? state)
    {
        (object? Change, bool IsForced)[] items;
        lock (changes)
        {
            items = [.. changes];
            changes.Clear();
        }

        node.Undo(() =>
        {
            lock (changes)
            {
                changes.InsertRange(0, items);
            }
        });
        foreach ((object? change, _) in items)
        {
            object? value = change is JsFunction function ? function.Run(own, [state, resolved]) : change;
            state = Js.Nullish(value) ? state : new JsObject().S(state).S(value);
        }

        return (state, items.Any(item => item.IsForced));
    }

    object? Derive(JsFunction type, object? state)
    {
        object? value = Js.Invoke(type, "getDerivedStateFromProps", [resolved, state]);
        return Js.Nullish(value) ? state : new JsObject().S(state).S(value);
    }

    static object? Resolve(JsFunction type, object? props)
    {
        JsObject? defaults = type.Read("defaultProps") as JsObject;
        if (props is not JsObject given || (defaults is null && !given.Names().Contains("ref")))
        {
            return props;
        }

        JsObject merged = new JsObject().S(given);
        _ = merged.Fields.Remove("ref");
        foreach (string name in defaults?.Names().Where(name => merged.Read(name) is JsUndefined) ?? [])
        {
            _ = merged.P(name, defaults!.Read(name));
        }

        return merged;
    }

    internal static bool IsAlike(object? before, object? after) => Js.IsSame(before, after) || (before is JsObject old && after is JsObject next && old.Names().Count() == next.Names().Count()
        && old.Names().All(name => next.Fields.ContainsKey(name) && Js.IsSame(old.Read(name), next.Read(name))));
    static bool Has(JsObject owner, string name) => owner.Read(name) is JsFunction;

    static void Notify(JsObject own, string name, params object?[] args)
    {
        if (Has(own, name))
        {
            _ = Js.Invoke(own, name, args);
        }
    }

    static object? Attach(object? target, JsObject own)
    {
        if (target is JsFunction function)
        {
            return function.Body([own]) is JsFunction clean ? clean : Js.Fn("detach", _ => function.Body([null]));
        }

        if (target is not JsObject item)
        {
            return Js.Undefined;
        }

        item.Write("current", own);
        return Js.Fn("detach", _ => { item.Write("current", null); return Js.Undefined; });
    }

    void Commit()
    {
        Action[] items;
        lock (changes)
        {
            items = [.. commits];
            commits.Clear();
        }

        Array.ForEach(items, item => item());
    }

    internal void Fail(Exception error) => node.Fail(error);

    internal bool IsGone => node.IsDisposed;
    internal void Catch(object? error)
    {
        JsObject own = self!;
        JsFunction type = (JsFunction)JsMemo.Unwrap(node.Type)!;
        bool isDerived = Has(type, "getDerivedStateFromError");
        lock (changes)
        {
            isFailed = !isDerived;
            changes.Add((isDerived ? Js.Fn("", _ => Js.Invoke(type, "getDerivedStateFromError", [error])) : null, true));
            commits.Add(() =>
            {
                JsHost.Current?.Report(Js.Describe(error));
                Notify(own, "componentDidCatch", error, new JsObject().P("componentStack", ""));
            });
            calls++;
        }

        node.Refresh();
    }
}

public sealed class JsBoundary : ErrorBoundaryBase
{
    bool isRetrying;

    [Parameter] public JsInstance Owner { get; set; } = default!;
    [Parameter] public object? Content { get; set; }
    [Parameter] public JsScope? Scope { get; set; }
    [Parameter] public string Path { get; set; } = "";

    public override Task SetParametersAsync(ParameterView parameters) => CurrentException is null && Owner is not null && ReferenceEquals(parameters.GetValueOrDefault<object>(nameof(Content)), Content)
        && Equals(parameters.GetValueOrDefault<JsScope>(nameof(Scope)), Scope) && parameters.GetValueOrDefault<string>(nameof(Path)) == Path ? JsCell.Spread(Scope, Path) : base.SetParametersAsync(parameters);

    protected override void OnParametersSet() => Recover();

    protected override Task OnErrorAsync(Exception exception)
    {
        if (CurrentException is not null)
        {
            return Task.CompletedTask;
        }

        _ = CatchAsync(exception, isRetrying);
        isRetrying = true;
        return Task.CompletedTask;
    }

    async Task CatchAsync(Exception error, bool isRepeated)
    {
        await Task.Yield();
        if (isRepeated)
        {
            Owner.Fail(error);
        }
        else
        {
            Owner.Catch(Js.Caught(error));
        }
    }

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        if (CurrentException is null)
        {
            JsRender.Within(Path, () => JsRender.Value(builder, Content, new(JsReact.Boundary, Owner, Scope)));
        }
    }

    protected override void OnAfterRender(bool firstRender) => isRetrying &= CurrentException is not null;
}
