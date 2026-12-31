using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public sealed class JsTag : ComponentBase, IDisposable
{
    ElementReference reference;
    string? attachedId;
    object? attached;
    bool isDisposed;
    JsFunction? detach;
    readonly HashSet<string> captured = [];
    string? typedName;
    object? typed;
    int typing;
    string? trackedId;
    string? shown;

    [Inject] private IServiceProvider Services { get; set; } = default!;
    [Parameter] public JsElement? Element { get; set; }
    [Parameter] public JsScope? Scope { get; set; }
    [Parameter] public string Path { get; set; } = "";

    internal JsHost? Host { get; private set; }
    internal JsRemote? Node => reference.Id is null ? null : Host?.Remote("b" + reference.Id, JsKinds.Of(Element?.Type as string ?? ""));
    internal void Enter(string type)
    {
        if (trackedId is not null && type is ("change" or "input" or "keydown" or "blur"))
        {
            Host!.EnterTyping(Node!, type is "keydown" or "blur" ? type : "input");
        }
    }

    internal object? Current(string name, object? value) => typing > 0 && name == typedName ? typed : value;

    internal async Task ChangeAsync(string name, object? value, Func<Task> send)
    {
        (typedName, typed, typing) = (name, JsComponent.From(value, Services), typing + 1);
        try
        {
            await send();
            await Task.Yield();
        }
        finally
        {
            typing--;
            StateHasChanged();
        }

        if (trackedId is not null && Node is { } field)
        {
            await Host!.RunAsync(() =>
            {
                string text = Text(Element!.Props.Read("value"));
                Host.SettleTyping(field, text);
                if (HasTextDefault && typing == 0)
                {
                    Host.Write(field, "defaultValue", text);
                }
            });
        }

        if (typing == 0 && IsRadio)
        {
            await Task.Yield();
            await Host!.RestoreAsync(Js.Str(Element!.Props.Read("name")));
        }
    }

    static string Text(object? value) => Js.Nullish(value) ? "" : Js.Str(value);
    bool IsAnsweringText => Element!.Type is string tag && JsEvents.IsTyping(tag, Element) && (Element.Props.Read("onChange") is JsFunction || Element.Props.Read("onInput") is JsFunction);
    bool IsControlled => IsAnsweringText && !Js.Nullish(Element!.Props.Read("value"));
    bool IsSelfWritten => IsAnsweringText && Js.Nullish(Element!.Props.Read("value"));
    bool IsRadio => Element!.Props.Read("type") is "radio" && Element.Props.Read("checked") is bool;
    bool HasTextDefault => Element!.Type is "input" && (Js.Nullish(Element.Props.Read("type")) || Element.Props.Read("type") is "text" or "search" or "tel" or "url" or "email");

    internal void Capture(ElementReference value) => reference = value;

    public override Task SetParametersAsync(ParameterView parameters) => Host is not null && ReferenceEquals(parameters.GetValueOrDefault<object>(nameof(Element)), Element)
        && Equals(parameters.GetValueOrDefault<JsScope>(nameof(Scope)), Scope) && parameters.GetValueOrDefault<string>(nameof(Path)) == Path ? JsCell.Spread(Scope, Path) : base.SetParametersAsync(parameters);

    protected override void OnInitialized() => Host = JsHost.For(Services);

    protected override void BuildRenderTree(RenderTreeBuilder builder) => JsRender.Within(Path, () => JsRender.Tag(builder, Element!, Scope, this));

    protected override Task OnAfterRenderAsync(bool firstRender)
    {
        if (Host is null)
        {
            return Task.CompletedTask;
        }

        if (Element!.Props.Read("onFocus") is JsFunction || Element.Props.Read("onBlur") is JsFunction)
        {
            Host.TrackFocus(this);
        }

        if (firstRender && IsRadio)
        {
            Host.Track(this);
        }

        if (reference.Id is not null && reference.Id != trackedId && IsControlled)
        {
            trackedId = reference.Id;
            shown = null;
            JsRemote field = Node!;
            _ = Host.Schedule(0, Path, () => Host.TrackTyping(field));
        }

        if (trackedId is not null && IsControlled)
        {
            string value = Text(Element!.Props.Read("value"));
            if (HasTextDefault && typing == 0 && shown != value)
            {
                JsRemote field = Node!;
                _ = Host.Schedule(0, Path, () => Host.Write(field, "defaultValue", value));
            }
            else if (Element.Type is "textarea" && typing == 0 && shown is not null && shown != value)
            {
                JsRemote field = Node!;
                _ = Host.Schedule(0, Path, () => Host.SettleTyping(field, value));
            }

            shown = value;
        }

        if (reference.Id != attachedId)
        {
            if (reference.Id is not null && IsSelfWritten)
            {
                JsRemote field = Node!;
                _ = Host.Schedule(0, Path, () => Host.ManageText(field));
            }

            captured.Clear();
        }

        string[] captures = Element!.Props.Names().Where(name => (JsEvents.IsCapture(name) || JsEvents.IsNative(name)) && Element.Props.Read(name) is JsFunction && captured.Add(name)).ToArray();
        Task listening = captures.Length == 0 ? Task.CompletedTask : Host.Schedule(3, Path, () => Array.ForEach(captures, Listen));
        Task attaching = AttachAsync(Element.Props.Read("ref"));
        return listening.IsCompleted ? attaching : listening;
    }

    void Listen(string name) => _ = Host!.Call(Node!, "addEventListener", [JsEvents.NativeName(name), Js.Fn(name, args =>
    {
        if (args[0] is JsRemote native && Element!.Props.Read(name) is JsFunction function)
        {
            _ = native.P("nativeEvent", native).P("isPropagationStopped", Js.Fn("isPropagationStopped", _ => false));
            _ = function.Body([native]);
        }

        return Js.Undefined;
    }), new JsObject().P("capture", JsEvents.IsCapture(name)).P("replayMotion", JsEvents.IsNative(name))]);

    Task AttachAsync(object? target)
    {
        if (Js.IsSame(target, attached) && reference.Id == attachedId)
        {
            return Task.CompletedTask;
        }

        JsFunction? clean = detach;
        object? before = attached;
        (attached, attachedId, detach) = (target, reference.Id, null);
        JsRemote? node = Node;
        if (before is not JsFunction && target is not JsFunction)
        {
            Assign(before, null);
            Assign(target, node);
            return Task.CompletedTask;
        }

        return Host!.Schedule(4, Path, () => { Clear(before, clean); detach = Assign(target, node) as JsFunction; }, Fail);
    }

    static object? Assign(object? target, object? node) => target switch
    {
        JsFunction function => function.Body([node]),
        JsObject item => Js.Set(item, "current", node),
        _ => null
    };

    void Fail(Exception error)
    {
        if (JsReact.IsCaught(Scope, error))
        {
            return;
        }

        if (isDisposed)
        {
            Host!.Report("Uncaught " + Js.Describe(Js.Caught(error)));
        }
        else
        {
            JsHost.Outside(() => _ = InvokeAsync(() => DispatchExceptionAsync(error)));
        }
    }

    static void Clear(object? target, JsFunction? clean) => _ = clean is null ? Assign(target, null) : clean.Body(Js.None);

    public void Dispose()
    {
        isDisposed = true;
        Host?.Forget(this);
        if (Host is null)
        {
            Assign(attached, null);
        }
        else if (attached is not null and not JsUndefined)
        {
            JsRemote? node = Node;
            _ = Host.Leave(JsScope.Near(Scope, JsReact.Page) as JsComponent, 0, Path, () =>
            {
                if (attached is JsFunction || ReferenceEquals(Js.Get(attached, "current"), node))
                {
                    Clear(attached, detach);
                }
            }, Fail);
        }
    }
}
