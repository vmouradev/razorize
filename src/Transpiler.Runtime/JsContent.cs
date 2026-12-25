using System.Net;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.RenderTree;

namespace Transpiler.Runtime;

public sealed record JsNative(object? Value, string? Updates);

public static partial class JsContent
{
    static readonly HashSet<string> empty = ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"];
    static readonly object? passthrough = Js.Fn("Content", args => Js.Get(args[0], "children"));

    public static readonly JsObject Module = new JsObject().P("attributes", Js.Fn("attributes", args => Attributes((JsElement)args[0]!)));

    static object? Attributes(JsElement element)
    {
        JsObject plain = new();
        foreach (string name in element.Props.Names().Where(name => name != "children"))
        {
            object? value = element.Props.Read(name);
            if (name == "ref" || value is JsNative { Updates: not null } or JsNative { Value: EventCallback } || (value is JsNative { Value: Delegate raw } && raw.Method.GetParameters().Length > 0))
            {
                return Js.Undefined;
            }

            _ = value is JsNative { Value: { } own } ? plain.P(JsRender.PropertyName(name), own is MulticastDelegate action ? JsEvents.Handler(new EventCallback(action.Target as IHandleEvent, action)) : own is string or bool ? own : Js.Str(own)) : plain.P(name == "className" ? "class" : name, value);
        }

        return plain;
    }

    public static object? Read(RenderFragment fragment, IServiceProvider services)
    {
        using RenderTreeBuilder builder = new();
        builder.AddContent(0, fragment);
        ArrayRange<RenderTreeFrame> frames = builder.GetFrames();
        return Combine(ReadRange(frames.Array, 0, frames.Count, services));
    }

    static object? Combine(List<object?> items) => items.Count switch { 0 => Js.Undefined, 1 => items[0], _ => Js.Arr(items.ToArray()) };
    static JsElement Opaque(RenderFragment fragment, object? key = null) => new(passthrough, key, new JsObject().P("children", fragment));
    static bool IsLayout(string text) => text.Contains('\n') && string.IsNullOrWhiteSpace(text);

    static List<object?> ReadRange(RenderTreeFrame[] frames, int start, int end, IServiceProvider services)
    {
        List<object?> items = [];
        for (int index = start; index < end;)
        {
            RenderTreeFrame frame = frames[index];
            int length = 1;
            switch (frame.FrameType)
            {
                case RenderTreeFrameType.Text when !IsLayout(frame.TextContent):
                    items.Add(frame.TextContent);
                    break;
                case RenderTreeFrameType.Markup when !IsLayout(frame.MarkupContent):
                    string markup = frame.MarkupContent;
                    items.AddRange(ReadMarkup(markup) ?? [Opaque(content => content.AddMarkupContent(0, markup))]);
                    break;
                case RenderTreeFrameType.Region:
                    length = frame.RegionSubtreeLength;
                    items.AddRange(ReadRange(frames, index + 1, index + length, services));
                    break;
                case RenderTreeFrameType.Element:
                    length = frame.ElementSubtreeLength;
                    items.Add(ReadElement(frames, index, index + length, services));
                    break;
                case RenderTreeFrameType.Component:
                    length = frame.ComponentSubtreeLength;
                    items.Add(ReadComponent(frames, index, index + length, services));
                    break;
                default:
                    break;
            }

            index += length;
        }

        return items;
    }

    static JsElement ReadElement(RenderTreeFrame[] frames, int start, int end, IServiceProvider services)
    {
        JsObject props = new();
        int index = start + 1;
        for (; index < end; index++)
        {
            RenderTreeFrame frame = frames[index];
            if (frame.FrameType == RenderTreeFrameType.Attribute)
            {
                AddAttribute(props, frame.AttributeName, frame.AttributeValue, frame.AttributeEventUpdatesAttributeName);
            }
            else if (frame.FrameType == RenderTreeFrameType.ElementReferenceCapture)
            {
                _ = props.P("ref", new JsNative(frame.ElementReferenceCaptureAction, null));
            }
            else
            {
                break;
            }
        }

        return Host(frames[start].ElementName, frames[start].ElementKey, props, ReadRange(frames, index, end, services));
    }

    static void AddAttribute(JsObject props, string name, object? value, string? updates) => _ = name switch
    {
        "class" => props.P("className", value as string),
        "style" when value is string css => props.P("style", JsRender.ParseStyle(css)),
        _ => props.P(name, new JsNative(value, updates))
    };

    static JsElement Host(string tag, object? key, JsObject props, List<object?> children)
    {
        if (children.Count > 0)
        {
            _ = props.P("children", Combine(children));
        }

        return new JsElement(tag, key, props);
    }

    static JsElement ReadComponent(RenderTreeFrame[] frames, int start, int end, IServiceProvider services)
    {
        RenderTreeFrame owner = frames[start];
        RenderTreeFrame[] details = frames[(start + 1)..end];
        if (typeof(JsComponent).IsAssignableFrom(owner.ComponentType) && details.All(item => item.FrameType == RenderTreeFrameType.Attribute))
        {
            JsComponent component = (JsComponent)Activator.CreateInstance(owner.ComponentType)!;
            ParameterView.FromDictionary(details.ToDictionary(item => item.AttributeName, item => (object?)item.AttributeValue)).SetParameterProperties(component);
            component.ScriptServices = services;
            return component.ToElement(owner.ComponentKey);
        }

        return Opaque(builder =>
        {
            builder.OpenComponent(0, owner.ComponentType);
            builder.SetKey(owner.ComponentKey);
            foreach (RenderTreeFrame item in details)
            {
                switch (item.FrameType)
                {
                    case RenderTreeFrameType.Attribute: builder.AddComponentParameter(1, item.AttributeName, item.AttributeValue); break;
                    case RenderTreeFrameType.ComponentReferenceCapture: builder.AddComponentReferenceCapture(2, item.ComponentReferenceCaptureAction); break;
                    case RenderTreeFrameType.ComponentRenderMode: builder.AddComponentRenderMode(item.ComponentRenderMode); break;
                    default: break;
                }
            }

            builder.CloseComponent();
        }, owner.ComponentKey);
    }

    static List<object?>? ReadMarkup(string markup)
    {
        Stack<(string Tag, JsObject Props, List<object?> Children)> open = new();
        List<object?> items = [];
        int position = 0;
        foreach (Match match in Token().Matches(markup))
        {
            if (match.Index != position)
            {
                return null;
            }

            position += match.Length;
            string tag = match.Groups["tag"].Value;
            if (match.Groups["text"].Success)
            {
                string text = WebUtility.HtmlDecode(match.Value);
                if (!IsLayout(text))
                {
                    items.Add(text);
                }

                continue;
            }

            if (match.Value.StartsWith("</", StringComparison.Ordinal))
            {
                if (open.Count == 0 || open.Peek().Tag != tag)
                {
                    return null;
                }

                (string name, JsObject props, List<object?> parent) = open.Pop();
                parent.Add(Host(name, null, props, items));
                items = parent;
                continue;
            }

            if (tag is "script" or "style" or "pre" or "textarea" or "svg")
            {
                return null;
            }

            JsObject attributes = new();
            foreach (Match item in Pair().Matches(match.Groups["attributes"].Value))
            {
                AddAttribute(attributes, item.Groups["name"].Value, item.Groups["value"].Success ? WebUtility.HtmlDecode(item.Groups["value"].Value) : true, null);
            }

            if (empty.Contains(tag))
            {
                items.Add(Host(tag, null, attributes, []));
            }
            else if (match.Value.EndsWith("/>", StringComparison.Ordinal))
            {
                return null;
            }
            else
            {
                open.Push((tag, attributes, items));
                items = [];
            }
        }

        return open.Count == 0 && position == markup.Length ? items : null;
    }

    [GeneratedRegex("""(?<text>[^<]+)|</(?<tag>[a-zA-Z][\w-]*)>|<(?<tag>[a-zA-Z][\w-]*)(?<attributes>(?:\s+[^\s=<>"'/]+(?:="[^"]*")?)*)\s*/?>""")]
    private static partial Regex Token();
    [GeneratedRegex("""(?<name>[^\s=<>"'/]+)(?:="(?<value>[^"]*)")?""")]
    private static partial Regex Pair();
}
