using System.Diagnostics.CodeAnalysis;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public static class JsRender
{
    static readonly HashSet<string> unitless = ["animationIterationCount", "aspectRatio", "borderImageOutset", "borderImageSlice", "borderImageWidth", "boxFlex", "boxFlexGroup", "boxOrdinalGroup", "columnCount", "columns", "flex", "flexGrow", "flexPositive", "flexShrink", "flexNegative", "flexOrder", "gridArea", "gridRow", "gridRowEnd", "gridRowSpan", "gridRowStart", "gridColumn", "gridColumnEnd", "gridColumnSpan", "gridColumnStart", "fontWeight", "lineClamp", "lineHeight", "opacity", "order", "orphans", "scale", "tabSize", "widows", "zIndex", "zoom", "fillOpacity", "floodOpacity", "stopOpacity", "strokeDasharray", "strokeDashoffset", "strokeMiterlimit", "strokeOpacity", "strokeWidth"];
    static readonly HashSet<string> flags = ["allowFullScreen", "async", "autoFocus", "autoPlay", "controls", "default", "defer", "disabled", "disablePictureInPicture", "formNoValidate", "hidden", "inert", "loop", "noModule", "noValidate", "open", "playsInline", "readOnly", "required", "reversed", "scoped", "seamless", "itemScope", "checked", "multiple", "muted", "selected"];
    static readonly HashSet<string> camel = ["viewBox", "preserveAspectRatio", "gradientUnits", "gradientTransform", "patternUnits", "patternTransform", "clipPathUnits", "maskUnits", "markerWidth", "markerHeight", "refX", "refY", "pathLength", "stdDeviation", "baseFrequency", "numOctaves", "tableValues", "attributeName", "repeatCount", "keyTimes", "keySplines", "calcMode"];
    static readonly Dictionary<string, string> names = new() { ["className"] = "class", ["htmlFor"] = "for", ["defaultValue"] = "value", ["defaultChecked"] = "checked", ["httpEquiv"] = "http-equiv", ["acceptCharset"] = "accept-charset", ["xlinkHref"] = "xlink:href" };
    static readonly HashSet<string> empty = ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"];
    static readonly string[] dashed = ["stroke", "fill", "clip", "font", "text", "stop", "color", "marker", "flood", "alignment", "baseline", "dominant", "vector", "pointer", "shape", "image", "letter", "word", "writing", "paint"];

    [ThreadStatic] static string? path;
    [ThreadStatic] static int position;

    internal static Action Detach()
    {
        (string? outer, int count) = (path, position);
        (path, position) = (null, 0);
        return () => (path, position) = (outer, count);
    }

    public static void Within(string level, Action body)
    {
        (string? outer, int count) = (path, position);
        (path, position) = (level, 0);
        try { body(); } finally { (path, position) = (outer, count); }
    }

    static string Next() => path + (char)++position;

    static bool IsLive(string name, object? value) => value is JsFunction or JsObject && (name == "ref" || (value is JsFunction && name.StartsWith("on", StringComparison.Ordinal)));

    public static void Value(RenderTreeBuilder builder, object? value, JsScope? scope)
    {
        switch (value)
        {
            case null or JsUndefined or bool: return;
            case string or double when JsScope.IsConcealing(scope): return;
            case string text: builder.AddContent(0, text); return;
            case double number: builder.AddContent(0, Js.Str(number)); return;
            case RenderFragment fragment:
                builder.OpenComponent<CascadingValue<JsScope?>>(1);
                builder.AddComponentParameter(2, "Value", scope);
                builder.AddComponentParameter(3, "ChildContent", fragment);
                builder.CloseComponent();
                return;
            case JsArray or JsMap: Items(builder, Js.Each(value), scope); return;
            case JsElement { Key: null } element when ReferenceEquals(element.Type, JsReact.Fragment): Value(builder, element.Props.Read("children"), scope); return;
            case JsElement { Key: null } element: builder.OpenRegion(100); Element(builder, element, scope); builder.CloseRegion(); return;
            case JsElement element: Element(builder, element, scope); return;
            default: throw Js.Error("Objects are not valid as a React child");
        }
    }

    [SuppressMessage("Usage", "ASP0006", Justification = "React identifies a child without a key by its position in the list.")]
    static void Items(RenderTreeBuilder builder, IEnumerable<object?> items, JsScope? scope)
    {
        HashSet<(object?, object?)> keys = [];
        foreach ((int index, object? item) in items.Index())
        {
            if (item is JsElement { Key: not null } keyed && (keyed.Type is string or JsFunction or JsContext || ReferenceEquals(keyed.Type, JsReact.Portal)) && keys.Add((keyed.Type, keyed.Key)))
            {
                Element(builder, keyed, scope);
                continue;
            }

            builder.OpenRegion(100 + index);
            if (item is JsElement element)
            {
                Element(builder, element, scope);
            }
            else
            {
                Value(builder, item, scope);
            }

            builder.CloseRegion();
        }
    }

    static void Element(RenderTreeBuilder builder, JsElement element, JsScope? scope)
    {
        object? children = element.Props.Read("children");
        if (ReferenceEquals(element.Type, JsReact.Fragment)) { builder.OpenRegion(3); Value(builder, children, scope); builder.CloseRegion(); return; }
        if (ReferenceEquals(element.Type, JsReact.Activity)) { builder.OpenRegion(4); Value(builder, children, new(JsReact.Visibility, element.Props.Read("mode") is "hidden" ? "hidden" : "visible", scope)); builder.CloseRegion(); return; }
        if (element.Type is JsContext context)
        {
            builder.OpenComponent<JsProvider>(29);
            builder.SetKey((element.Type, element.Key));
            builder.AddComponentParameter(30, "Context", context);
            builder.AddComponentParameter(31, "Value", element.Props.Read("value"));
            builder.AddComponentParameter(32, "Content", children);
            builder.AddComponentParameter(33, "Scope", scope);
            builder.AddComponentParameter(34, "Path", Next());
            builder.CloseComponent();
            return;
        }

        if (ReferenceEquals(element.Type, JsReact.Portal))
        {
            builder.OpenComponent<JsPortal>(24);
            builder.SetKey(element.Key);
            builder.AddComponentParameter(25, "Content", children);
            builder.AddComponentParameter(26, "Target", element.Props.Read("target"));
            builder.AddComponentParameter(27, "Scope", scope);
            builder.AddComponentParameter(28, "Path", Next());
            builder.CloseComponent();
            return;
        }

        if (element.Type is JsFunction)
        {
            builder.OpenComponent<JsNode>(5);
            builder.SetKey((element.Type, element.Key));
            builder.AddComponentParameter(6, "Type", element.Type);
            builder.AddComponentParameter(7, "Props", element.Props);
            builder.AddComponentParameter(8, "Scope", scope);
            builder.AddComponentParameter(9, "Path", Next());
            builder.CloseComponent();
            return;
        }
        if (element.Type is not string tag)
        {
            throw Js.Error($"Element type is invalid: {Js.Str(element.Type)}");
        }

        if (element.Props.Fields.Any(item => IsLive(item.Key, item.Value)))
        {
            builder.OpenComponent<JsTag>(20);
            if (element.Key is not null)
            {
                builder.SetKey((tag, element.Key));
            }

            builder.AddComponentParameter(21, "Element", element);
            builder.AddComponentParameter(22, "Scope", scope);
            builder.AddComponentParameter(23, "Path", Next());
            builder.CloseComponent();
            return;
        }

        Tag(builder, element, scope, null);
    }

    internal static void Tag(RenderTreeBuilder builder, JsElement element, JsScope? scope, JsTag? owner)
    {
        string tag = (string)element.Type!;
        object? children = element.Props.Read("children");
        builder.OpenElement(9, tag);
        if (element.Key is not null && owner is null)
        {
            builder.SetKey((tag, element.Key));
        }

        bool isConcealing = JsScope.IsConcealing(scope);
        if (isConcealing)
        {
            string css = Style(element.Props.Read("style"));
            builder.AddAttribute(12, "style", css + (css.Length > 0 ? ";" : "") + "display:none !important");
            scope = new(JsReact.Visibility, "concealed", scope);
        }

        object? markup = null;
        if (empty.Contains(tag) && !Js.Nullish(children))
        {
            throw Js.Error($"{tag} is a self-closing tag and must neither have `children` nor use `dangerouslySetInnerHTML`.");
        }

        foreach (string name in element.Props.Names())
        {
            object? value = element.Props.Read(name);
            if (value is JsNative native && name != "ref")
            {
                builder.AddAttribute(12, name, native.Value);
                if (native.Updates is not null)
                {
                    builder.SetUpdatesAttributeName(native.Updates);
                }

                continue;
            }

            if (name is "children" or "ref" or "key" or "suppressHydrationWarning" or "suppressContentEditableWarning")
            {
                continue;
            }

            if (name == "dangerouslySetInnerHTML") { if (!Js.Nullish(value)) { markup = Js.Get(value, "__html"); } continue; }
            if (tag == "textarea" && name is "value" or "defaultValue")
            {
                if (!Js.Nullish(value) && (name == "value" || Js.Nullish(element.Props.Read("value"))))
                {
                    children = value;
                }

                continue;
            }
            if (name.Length > 2 && name.StartsWith("on", StringComparison.Ordinal) && char.IsUpper(name[2])) { JsEvents.Add(builder, tag, element, owner, name, value); continue; }
            if (name == "style" && isConcealing) { continue; }
            if (name == "style") { string css = Style(value); if (css.Length > 0) { builder.AddAttribute(12, "style", css); } continue; }
            if ((name is "checked" or "defaultChecked") && tag != "input")
            {
                continue;
            }

            Attribute(builder, name, owner is null ? value : owner.Current(name, value));
        }
        if (element.Props.Read("ref") is JsNative { Value: Action<ElementReference> capture })
        {
            builder.AddElementReferenceCapture(14, capture);
        }
        else if (owner is not null)
        {
            builder.AddElementReferenceCapture(14, owner.Capture);
        }

        if (!Js.Nullish(markup))
        {
            builder.AddMarkupContent(11, Js.Str(markup));
        }
        else if (tag is "style" or "script")
        {
            builder.AddMarkupContent(11, Regex.Replace(RawText(children), $"(</?)(s)(?={tag[1..]})", match => match.Groups[1].Value + (tag == "style" ? "\\" : "\\u00") + (match.Groups[2].Value == "s" ? "73" : "53") + (tag == "style" ? " " : ""), RegexOptions.IgnoreCase));
        }
        else
        {
            Value(builder, children, scope);
        }

        builder.CloseElement();
    }

    static string RawText(object? value) => value switch
    {
        JsArray { Items.Count: 1 } list => RawText(list.Items[0]),
        string or double => Js.Str(value),
        _ => ""
    };

    static void Attribute(RenderTreeBuilder builder, string name, object? value)
    {
        if (Js.Nullish(value) || value is JsFunction or JsSymbol)
        {
            return;
        }

        string target = names.TryGetValue(name, out string? known) ? known : camel.Contains(name) ? name
            : dashed.Any(prefix => name.StartsWith(prefix, StringComparison.Ordinal) && name.Length > prefix.Length && char.IsUpper(name[prefix.Length])) ? Hyphen(name) : name.Contains('-') ? name : name.ToLowerInvariant();
        if (flags.Contains(name) || name == "defaultChecked") { if (Js.True(value)) { builder.AddAttribute(12, target, true); } return; }
        if (value is bool flag)
        {
            if (name.StartsWith("aria-", StringComparison.Ordinal) || name.StartsWith("data-", StringComparison.Ordinal) || name is "contentEditable" or "draggable" or "spellCheck" or "focusable")
            {
                builder.AddAttribute(12, target, flag ? "true" : "false");
            }
            else if (flag && name is "download" or "capture")
            {
                builder.AddAttribute(12, target, true);
            }

            return;
        }
        builder.AddAttribute(12, target, Js.Str(value));
    }

    static string Unprefixed(string name)
    {
        string? prefix = Array.Find(["Webkit", "Moz", "ms", "O"], item => name.StartsWith(item, StringComparison.Ordinal) && name.Length > item.Length && char.IsUpper(name[item.Length]));
        return prefix is null ? name : char.ToLowerInvariant(name[prefix.Length]) + name[(prefix.Length + 1)..];
    }

    static string Hyphen(string name) => string.Concat(name.Select(letter => char.IsUpper(letter) ? "-" + char.ToLowerInvariant(letter) : letter.ToString()));
    static string Style(object? value)
    {
        if (value is not JsObject)
        {
            return "";
        }

        StringBuilder css = new();
        foreach (string name in Js.Keys(value))
        {
            object? item = Js.Get(value, name);
            if (Js.Nullish(item) || item is bool || item is "")
            {
                continue;
            }

            bool isCustom = name.StartsWith("--", StringComparison.Ordinal);
            string text = item is double number && number != 0 && !isCustom && !unitless.Contains(Unprefixed(name)) ? Js.Str(item) + "px" : Js.Str(item).Trim();
            string property = isCustom ? name : Hyphen(name);
            css.Append(css.Length > 0 ? ";" : "").Append(property.StartsWith("ms-", StringComparison.Ordinal) ? "-" + property : property).Append(':').Append(text);
        }
        return css.ToString();
    }

    public static JsObject ParseStyle(string css)
    {
        JsObject style = new();
        foreach (Match item in Regex.Matches(css, """([\w-]+)\s*:\s*((?:"[^"]*"|'[^']*'|\([^)]*\)|[^;"'(])+)"""))
        {
            string name = item.Groups[1].Value;
            _ = style.P(name.StartsWith("--", StringComparison.Ordinal) ? name : Regex.Replace(name.StartsWith("-ms-", StringComparison.Ordinal) ? name[1..] : name, "-([a-z])", match => match.Groups[1].Value.ToUpperInvariant()), item.Groups[2].Value.Trim());
        }

        return style;
    }

    public static string PropertyName(string attribute) => properties.GetValueOrDefault(attribute, char.ToLowerInvariant(attribute[0]) + attribute[1..]);
    static readonly Dictionary<string, string> properties = CreateProperties();
    static Dictionary<string, string> CreateProperties()
    {
        Dictionary<string, string> found = new(StringComparer.OrdinalIgnoreCase) { ["tabindex"] = "tabIndex", ["maxlength"] = "maxLength", ["minlength"] = "minLength", ["autocomplete"] = "autoComplete", ["inputmode"] = "inputMode", ["defaultvalue"] = "defaultValue", ["defaultchecked"] = "defaultChecked" };
        foreach (string name in flags.Concat(camel).Concat(JsEvents.Names))
        {
            found[name] = name;
        }

        foreach ((string name, string attribute) in names.Where(item => !item.Key.StartsWith("default", StringComparison.Ordinal)))
        {
            found[attribute] = name;
        }

        found["ondblclick"] = "onDoubleClick";
        return found;
    }
}
