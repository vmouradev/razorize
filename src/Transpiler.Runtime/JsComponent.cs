using System.Collections;
using System.Globalization;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public abstract class JsComponent : ComponentBase, IDisposable
{
    JsHost? host;

    [CascadingParameter] public JsScope? ScriptScope { get; set; }
    [Parameter(CaptureUnmatchedValues = true)] public IReadOnlyDictionary<string, object>? AdditionalAttributes { get; set; }

    [Inject] protected internal IServiceProvider ScriptServices { get; set; } = default!;

    protected abstract object? ScriptType { get; }
    protected abstract void WriteProps(JsObject props);

    protected override void OnInitialized() => (host = JsHost.For(ScriptServices))?.Attach(this);

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        builder.OpenRegion(0);
        try
        {
            JsElement element = JsReact.Root(RendererInfo.IsInteractive, () => ToElement(null));
            JsRender.Value(builder, element, new(JsReact.Page, this, ScriptScope));
        }
        catch (JsPending pending) when (pending.Load is not null)
        {
            _ = InvokeAsync(() => LoadAsync(pending.Load));
        }

        builder.CloseRegion();
        builder.OpenRegion(1);
        JsHost.For(ScriptServices)?.RenderRoots(this, builder);
        builder.CloseRegion();
    }

    async Task LoadAsync(Action load)
    {
        try
        {
            await JsHost.For(ScriptServices)!.RunAsync(load);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            await DispatchExceptionAsync(error);
            return;
        }

        StateHasChanged();
    }

    object? ReadType()
    {
        try
        {
            return JsHost.Current is null && JsReact.IsInteractive && JsHost.For(ScriptServices)?.Loading > 0 ? throw new JsPending() : ScriptType;
        }
        catch (JsPending pending)
        {
            pending.Load ??= () => _ = ScriptType;
            throw;
        }
    }

    int entering;
    JsTurn? turn;
    internal bool IsDisposed { get; private set; }
    internal void Enter() => Interlocked.Increment(ref entering);
    internal void Enter(JsTurn current)
    {
        turn = current;
        _ = Interlocked.Decrement(ref entering);
    }

    internal JsTurn? Unsettled(JsHost own) => !IsDisposed ? null : turn is { IsEnded: false } ? turn : Volatile.Read(ref entering) > 0 ? own.OpenTurn() : null;
    internal void Refresh() => JsHost.Outside(() => _ = InvokeAsync(StateHasChanged));

    public virtual void Dispose()
    {
        IsDisposed = true;
        host?.Detach(this);
        GC.SuppressFinalize(this);
    }

    internal JsElement ToElement(object? key)
    {
        JsObject props = new();
        foreach ((string name, object value) in AdditionalAttributes ?? new Dictionary<string, object>())
        {
            _ = props.P(JsRender.PropertyName(name), JsEvents.Handler(value) ?? From(value, ScriptServices));
        }

        object? attributeClass = props.Read("className");
        WriteProps(props);
        if (attributeClass is string css && props.Read("className") is string own && !ReferenceEquals(css, own))
        {
            _ = props.P("className", own + " " + css);
        }

        return new JsElement(ReadType(), key, props);
    }

    protected void Set(JsObject props, string name, object? value)
    {
        if (value is not null)
        {
            _ = props.P(name, From(value, ScriptServices));
        }
    }

    protected void SetText(JsObject props, string name, string? value, bool isNumeric) =>
        Set(props, name, isNumeric && double.TryParse(value, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out double number) && Js.Str(number) == value ? number : value);

    protected static void SetStyle(JsObject props, string? value)
    {
        if (value is not null)
        {
            _ = props.P("style", JsRender.ParseStyle(value));
        }
    }

    protected static void SetReference(JsObject props, Action<ElementReference>? capture)
    {
        if (capture is not null)
        {
            _ = props.P("ref", Js.Fn("ref", args =>
            {
                ElementReference element = JsHost.Current?.Reference(Js.Arg(args, 0) as JsRemote) ?? default;
                JsEvents.Track(() => { capture(element); return Task.CompletedTask; });
                return Js.Undefined;
            }));
        }
    }

    protected static void SetEvent(JsObject props, string name, EventCallback<EventArgs> callback)
    {
        if (callback.HasDelegate)
        {
            _ = props.P(name, Js.Fn(name, args => { JsEvents.Track(() => callback.InvokeAsync((Js.Arg(args, 0) as JsEvent)?.Args ?? EventArgs.Empty)); return Js.Undefined; }));
        }
    }

    protected static void SetEvent<T>(JsObject props, string name, EventCallback<T> callback, Func<object?, T> read)
    {
        if (callback.HasDelegate)
        {
            _ = props.P(name, Js.Fn(name, args => { T value = read(Js.Arg(args, 0)); JsEvents.Track(() => callback.InvokeAsync(value)); return Js.Undefined; }));
        }
    }

    protected static bool ReadFlag(object? value) => Js.True(value);
    protected static double ReadNumber(object? value) => Js.ToNumber(value);
    protected static string? ReadText(object? value) => Js.Nullish(value) ? null : Js.Str(value);
    protected static object? ReadValue(object? value) => value switch
    {
        JsUndefined => null,
        JsDate date => date.ToClr(),
        JsArray list => list.Items.Select(ReadValue).ToArray(),
        JsFunction or JsMap or JsRegex or JsElement or JsEvent => value,
        JsObject item => item.Names().ToDictionary(name => name, name => ReadValue(item.Read(name))),
        _ => value
    };

    public static object? From(object? value, IServiceProvider services) => value switch
    {
        null or string or bool or double or JsObject or JsUndefined => value,
        DateTime date => JsDate.From(date),
        DateTimeOffset date => JsDate.From(date),
        DateOnly date => JsDate.From(date.ToDateTime(TimeOnly.MinValue)),
        ElementReference element => element.Id is null ? null : JsHost.For(services)?.Remote("b" + element.Id, JsKinds.Of("")),
        RenderFragment fragment => JsContent.Read(fragment, services),
        IConvertible number when Type.GetTypeCode(value.GetType()) is >= TypeCode.SByte and <= TypeCode.Decimal => number.ToDouble(CultureInfo.InvariantCulture),
        IDictionary map => map.Keys.Cast<object>().Aggregate(new JsObject(), (item, key) => item.P(key, From(map[key], services))),
        IEnumerable list => Js.Arr(list.Cast<object?>().Select(item => From(item, services)).ToArray()),
        Delegate => throw new ArgumentException("Use Js.Fn to pass a function to a translated component."),
        _ => value.GetType().GetProperties().Where(item => item.GetIndexParameters().Length == 0).Aggregate(new JsObject(), (item, property) => item.P(property.Name, From(property.GetValue(value), services)))
    };
}
