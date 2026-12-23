using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;

namespace Transpiler.Runtime;

public sealed class JsEvent : JsObject
{
    public EventArgs Args { get; }

    public JsEvent(string type, EventArgs args, JsObject element)
    {
        Args = args;
        JsObject target = new JsObject().S(element);
        if (args is ChangeEventArgs { Value: bool isChecked })
        {
            _ = target.P("checked", isChecked);
        }
        else if (args is ChangeEventArgs change)
        {
            _ = target.P("value", change.Value is string[] list ? Js.Arr(list) : (object)Js.Str(change.Value ?? ""));
        }

        _ = P("type", type).P("target", target).P("currentTarget", target).P("nativeEvent", this).P("defaultPrevented", false);
        _ = P("preventDefault", Js.Fn("preventDefault", _ => { Write("defaultPrevented", true); return Js.Undefined; }));
        _ = P("isDefaultPrevented", Js.Fn("isDefaultPrevented", _ => Read("defaultPrevented")));
        _ = P("stopPropagation", Js.Fn("stopPropagation", _ => Js.Undefined)).P("persist", Js.Fn("persist", _ => Js.Undefined));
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

    void Modifiers(bool ctrl, bool shift, bool alt, bool meta) => P("ctrlKey", ctrl).P("shiftKey", shift).P("altKey", alt).P("metaKey", meta);
}

public static class JsEvents
{
    public static readonly string[] Names = ["onClick", "onDoubleClick", "onMouseDown", "onMouseUp", "onMouseMove", "onMouseOver", "onMouseOut", "onMouseEnter", "onMouseLeave", "onWheel", "onContextMenu", "onKeyDown", "onKeyUp", "onKeyPress", "onFocus", "onBlur",
        "onChange", "onInput", "onSelect", "onSubmit", "onReset", "onInvalid", "onCopy", "onCut", "onPaste", "onDrag", "onDragStart", "onDragEnd", "onDragEnter", "onDragLeave", "onDragOver", "onDrop", "onTouchStart", "onTouchMove", "onTouchEnd", "onTouchCancel",
        "onPointerDown", "onPointerUp", "onPointerMove", "onPointerEnter", "onPointerLeave", "onPointerOver", "onPointerOut", "onPointerCancel", "onScroll", "onLoad", "onError", "onToggle", "onTransitionEnd", "onAnimationEnd"];
    [ThreadStatic] static List<Task>? pending;

    public static void Track(Task task) => pending?.Add(task);

    static Task Run(Action body)
    {
        List<Task>? outer = pending;
        List<Task> own = pending = [];
        try { body(); } finally { pending = outer; }
        return Task.WhenAll(own);
    }

    public static void Add(RenderTreeBuilder builder, string tag, JsElement element, string name, object? handler)
    {
        if (handler is not JsFunction function || name.EndsWith("Capture", StringComparison.Ordinal))
        {
            return;
        }

        string type = name[2..].ToLowerInvariant();
        bool isTyping = tag == "textarea" || (tag == "input" && Js.Str(element.Props.Read("type")) is not ("checkbox" or "radio" or "file"));
        string attribute = name switch
        {
            "onChange" when isTyping => "oninput",
            "onDoubleClick" => "ondblclick",
            "onFocus" => "onfocusin",
            "onBlur" => "onfocusout",
            _ => "on" + type
        };
        builder.AddAttribute(13, attribute, EventCallback.Factory.Create<EventArgs>(element, args => Run(() => function.Body([new JsEvent(type, args, element.Props)]))));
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
            Track(value is EventCallback callback ? callback.InvokeAsync(source)
                : (Task)invoke!.Invoke(value, [invoke.GetParameters()[0].ParameterType.IsInstanceOfType(source) ? source : null])!);
            return Js.Undefined;
        })!;
    }
}
