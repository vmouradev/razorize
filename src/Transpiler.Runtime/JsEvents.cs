using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;

namespace Transpiler.Runtime;

public sealed class JsEvent : JsObject
{
    static readonly string[] facts = ["id", "name", "type"];
    readonly string type;
    public EventArgs Args { get; }

    public JsEvent(string type, EventArgs args, JsObject element, JsRemote? node)
    {
        this.type = type;
        Args = args;
        JsObject target = node is null ? new JsObject().S(element) : new JsObject();
        if (args is ChangeEventArgs { Value: bool isChecked })
        {
            _ = target.P("checked", isChecked);
        }
        else if (args is ChangeEventArgs change)
        {
            _ = target.P("value", change.Value is string[] list ? Js.Arr(list) : (object)Js.Str(change.Value ?? ""));
        }

        if (node is not null)
        {
            node.Cache.Clear();
            foreach (string name in target.Names().Concat(facts.Where(element.Fields.ContainsKey)))
            {
                node.Cache[name] = target.Fields.TryGetValue(name, out object? value) ? value : element.Read(name);
            }
        }

        _ = P("type", type).P("currentTarget", node ?? target).P("defaultPrevented", false);
        if (node is null || args is ChangeEventArgs)
        {
            _ = P("target", node ?? target);
        }
        _ = P("preventDefault", Js.Fn("preventDefault", _ => { Write("defaultPrevented", true); JsHost.Current?.Prevent(); return Js.Undefined; }));
        _ = P("isDefaultPrevented", Js.Fn("isDefaultPrevented", _ => Read("defaultPrevented")));
        _ = P("isPropagationStopped", Js.Fn("isPropagationStopped", _ => Fields.ContainsKey("cancelBubble")));
        _ = P("stopPropagation", Js.Fn("stopPropagation", _ => P("cancelBubble", true))).P("persist", Js.Fn("persist", _ => Js.Undefined));
        if (args is KeyboardEventArgs key)
        {
            _ = P("key", key.Key).P("code", key.Code).P("repeat", key.Repeat);
            Modifiers(key.CtrlKey, key.ShiftKey, key.AltKey, key.MetaKey);
        }
        else if (args is MouseEventArgs mouse)
        {
            _ = P("button", (double)mouse.Button).P("buttons", (double)mouse.Buttons).P("detail", (double)mouse.Detail).P("clientX", mouse.ClientX).P("clientY", mouse.ClientY).P("pageX", mouse.PageX).P("pageY", mouse.PageY);
            Modifiers(mouse.CtrlKey, mouse.ShiftKey, mouse.AltKey, mouse.MetaKey);
        }
    }

    public override object? Read(string key)
    {
        if (Fields.ContainsKey(key))
        {
            return base.Read(key);
        }

        JsRemote? native = JsHost.Current?.LastEvent(type, base.Read("currentTarget") as JsRemote, Args switch
        {
            KeyboardEventArgs item => ["key", item.Key, "code", item.Code],
            MouseEventArgs item => ["clientX", item.ClientX, "clientY", item.ClientY, "button", (double)item.Button],
            _ => []
        });
        object? value = key == "nativeEvent" ? native ?? (object)this : native?.Read(key) ?? (key == "target" ? base.Read("currentTarget") : key == "relatedTarget" ? null : Js.Undefined);
        _ = P(key, value);
        return value;
    }

    void Modifiers(bool ctrl, bool shift, bool alt, bool meta) => P("ctrlKey", ctrl).P("shiftKey", shift).P("altKey", alt).P("metaKey", meta);
}

public static class JsEvents
{
    public static readonly string[] Names = ["onClick", "onDoubleClick", "onMouseDown", "onMouseUp", "onMouseMove", "onMouseOver", "onMouseOut", "onMouseEnter", "onMouseLeave", "onWheel", "onContextMenu", "onKeyDown", "onKeyUp", "onKeyPress", "onFocus", "onBlur",
        "onChange", "onInput", "onSelect", "onSubmit", "onReset", "onInvalid", "onCopy", "onCut", "onPaste", "onDrag", "onDragStart", "onDragEnd", "onDragEnter", "onDragLeave", "onDragOver", "onDrop", "onTouchStart", "onTouchMove", "onTouchEnd", "onTouchCancel",
        "onPointerDown", "onPointerUp", "onPointerMove", "onPointerEnter", "onPointerLeave", "onPointerOver", "onPointerOut", "onPointerCancel", "onScroll", "onLoad", "onError", "onToggle", "onTransitionRun", "onTransitionStart", "onTransitionCancel", "onTransitionEnd", "onAnimationStart", "onAnimationIteration", "onAnimationEnd"];
    [ThreadStatic] static List<Task>? pending;

    internal static Action Detach()
    {
        List<Task>? outer = pending;
        pending = null;
        return () => pending = outer;
    }

    public static void Track(Func<Task> callback)
    {
        if (JsHost.Current is { } host)
        {
            host.Defer(callback);
        }
        else
        {
            pending?.Add(callback());
        }
    }

    static Task Run(Action body)
    {
        List<Task>? outer = pending;
        List<Task> own = pending = [];
        try { body(); } finally { pending = outer; }
        return Task.WhenAll(own);
    }

    public static bool IsCapture(string name) => name.EndsWith("Capture", StringComparison.Ordinal) && !name.EndsWith("PointerCapture", StringComparison.Ordinal);
    public static bool IsNative(string name) => name.StartsWith("onTransition", StringComparison.Ordinal) || name.StartsWith("onAnimation", StringComparison.Ordinal);
    public static string NativeName(string name) => (IsCapture(name) ? name[2..^7] : name[2..]) switch
    {
        "DoubleClick" => "dblclick",
        "Focus" => "focusin",
        "Blur" => "focusout",
        "Change" => "input",
        string other => other.ToLowerInvariant()
    };

    public static bool IsTyping(string tag, JsElement element) => tag == "textarea" || (tag == "input" && Js.Str(element.Props.Read("type")) is not ("checkbox" or "radio" or "file"));

    public static void Add(RenderTreeBuilder builder, string tag, JsElement element, JsTag? owner, string name, object? handler)
    {
        if (handler is not JsFunction function || IsCapture(name) || IsNative(name))
        {
            return;
        }

        string type = name[2..].ToLowerInvariant();
        bool isTyping = IsTyping(tag, element);
        string attribute = name switch
        {
            "onChange" when isTyping => "oninput",
            "onDoubleClick" => "ondblclick",
            "onFocus" => "onfocusin",
            "onBlur" => "onfocusout",
            _ => "on" + type
        };
        string source = attribute == "ondblclick" ? "dblclick" : type;
        string? controlled = name is not ("onChange" or "onInput") ? null : Js.Nullish(element.Props.Read("checked")) ? "value" : "checked";
        bool isControlled = controlled is not null && !Js.Nullish(element.Props.Read(controlled));
        builder.AddAttribute(12, attribute, EventCallback.Factory.Create<EventArgs>(element, args =>
        {
            if (owner?.Host is not { } host)
            {
                return Run(() => function.Body([new JsEvent(type, args, element.Props, null)]));
            }

            Task Send() => host.SendAsync(source, args, () =>
            {
                owner.Enter(source);
                host.Dispatch(source, owner.Path, owner.Element?.Props.Read(name) as JsFunction ?? function, new JsEvent(source, args, element.Props, owner.Node));
            });
            return isControlled && args is ChangeEventArgs change ? owner.ChangeAsync(controlled!, change.Value, Send) : Send();
        }));
        if (isControlled)
        {
            builder.SetUpdatesAttributeName(controlled!);
        }

        if (function.IsPreventing)
        {
            builder.AddEventPreventDefaultAttribute(15, attribute, true);
        }

        if (function.IsStopping)
        {
            builder.AddEventStopPropagationAttribute(16, attribute, true);
        }
    }

    public static JsFunction? Handler(object value)
    {
        System.Reflection.MethodInfo? invoke = value is EventCallback or Delegate ? null : value.GetType().GetMethods().FirstOrDefault(item => item.Name == "InvokeAsync" && item.GetParameters().Length == 1);
        if (value is not EventCallback && invoke is null)
        {
            return null;
        }

        return (JsFunction)Js.Fn("handler", args =>
        {
            EventArgs source = (Js.Arg(args, 0) as JsEvent)?.Args ?? EventArgs.Empty;
            Track(() => value is EventCallback callback ? callback.InvokeAsync(source)
                : (Task)invoke!.Invoke(value, [invoke.GetParameters()[0].ParameterType.IsInstanceOfType(source) ? source : null])!);
            return Js.Undefined;
        })!;
    }
}
