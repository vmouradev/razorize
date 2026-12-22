using System.Text;
using System.Text.Json;
using Transpiler.Core.Components;
using Transpiler.Core.Expressions;

namespace Transpiler.Razor;

internal sealed class ComponentWriter(
    IReadOnlyDictionary<string, string> parameters,
    List<UiDiagnostic> issues,
    Func<string, CompiledComponent?> compile) : IUiNodeVisitor<string>, IExpressionVisitor<string>
{
    private static readonly HashSet<string> VoidElements = new(StringComparer.OrdinalIgnoreCase)
    {
        "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
        "param", "source", "track", "wbr"
    };

    private static readonly HashSet<string> UnsafeElements = new(StringComparer.OrdinalIgnoreCase)
    {
        "script", "style", "iframe", "object", "embed", "base", "plaintext", "xmp", "noembed", "noframes"
    };

    private readonly Dictionary<string, string> references = new(StringComparer.Ordinal);
    private int listCount;
    public bool HasSlot { get; private set; }

    public string Write(ComponentModel component, string ns)
    {
        var output = new StringBuilder("@namespace ").Append(ns)
            .Append("\n@using Microsoft.AspNetCore.Components.Web\n");
        foreach (var parameter in component.Parameters)
        {
            var name = parameters[parameter.Name];
            references.Add(parameter.Name, HasComputedDefault(parameter) ? "__value" + name : name);
        }

        foreach (var node in component.Content)
        {
            output.Append(node.Accept(this));
        }
        if (component.Parameters.Count > 0 || HasSlot)
        {
            output.Append("\n@code {\n");
            if (HasSlot)
            {
                output.Append("    [global::Microsoft.AspNetCore.Components.Parameter]\n")
                    .Append("    public global::Microsoft.AspNetCore.Components.RenderFragment? ChildContent { get; set; }\n");
            }
            foreach (var parameter in component.Parameters)
            {
                WriteParameter(output, parameter);
            }
            if (listCount > 0)
            {
                output.Append("""

                        private static global::System.Collections.Generic.IEnumerable<string> __Keys(
                            global::System.Collections.Generic.IReadOnlyList<string> items)
                        {
                            var seen = new global::System.Collections.Generic.HashSet<string>(global::System.StringComparer.Ordinal);
                            foreach (var item in items)
                            {
                                if (item is null || !seen.Add(item))
                                    throw new global::System.InvalidOperationException("duplicate-key");
                                yield return item;
                            }
                        }

                    """);
            }
            output.Append("}\n");
        }
        return output.ToString();
    }

    private static bool HasComputedDefault(ComponentParameter parameter) =>
        parameter.DefaultValue is AttributeValue.TextExpression or AttributeValue.FlagExpression;

    private void WriteParameter(StringBuilder output, ComponentParameter parameter)
    {
        var name = parameters[parameter.Name];
        var type = parameter.Kind switch
        {
            ComponentParameterKind.Text => "string",
            ComponentParameterKind.Flag => "bool",
            ComponentParameterKind.Event => "global::Microsoft.AspNetCore.Components.EventCallback",
            ComponentParameterKind.TextList => "global::System.Collections.Generic.IReadOnlyList<string>",
            _ => throw new InvalidOperationException()
        };
        var computed = HasComputedDefault(parameter);
        var optionalText = parameter is { Kind: ComponentParameterKind.Text, IsRequired: false, DefaultValue: AttributeValue.Absent };
        output.Append("    [global::Microsoft.AspNetCore.Components.Parameter]\n");
        if (parameter.IsRequired)
        {
            output.Append("    [global::Microsoft.AspNetCore.Components.EditorRequired]\n");
        }
        output.Append("    public ").Append(type);
        if (computed || optionalText)
        {
            output.Append('?');
        }
        output.Append(' ').Append(name).Append(" { get; set; }");
        if (computed)
        {
            output.Append("\n    private ").Append(type == "string" ? "string?" : type)
                .Append(' ').Append(references[parameter.Name]).Append(" => ").Append(name)
                .Append(" ?? ").Append(Value(parameter.DefaultValue)).Append(';');
        }
        else if (parameter.DefaultValue is not AttributeValue.Absent)
        {
            output.Append(" = ").Append(Value(parameter.DefaultValue)).Append(';');
        }
        else if (parameter.IsRequired && parameter.Kind == ComponentParameterKind.Text)
        {
            output.Append(" = string.Empty;");
        }
        else if (parameter.Kind == ComponentParameterKind.TextList)
        {
            output.Append(" = global::System.Array.Empty<string>();");
        }
        output.Append('\n');
    }

    private string Value(AttributeValue value) => value switch
    {
        AttributeValue.Empty => "\"\"",
        AttributeValue.LiteralText text => JsonSerializer.Serialize(text.Value),
        AttributeValue.Flag flag => flag.Value ? "true" : "false",
        AttributeValue.TextExpression text => text.Expression.Accept(this),
        AttributeValue.FlagExpression flag => flag.Expression.Accept(this),
        _ => throw new InvalidOperationException()
    };

    public string Visit<T>(Literal<T> literal) => JsonSerializer.Serialize(literal.Value);

    public string Visit<T>(Reference<T> reference) => references[reference.Name];

    public string Visit<T>(ConditionalExpression<T> conditional) =>
        $"({conditional.Condition.Accept(this)} ? {conditional.WhenTrue.Accept(this)} : {conditional.WhenFalse.Accept(this)})";

    public string Visit(TextNode node) => $"@({JsonSerializer.Serialize(node.Text)})";

    public string Visit(ExpressionNode node) => $"@({node.Expression.Accept(this)})";

    private static bool IsName(string name) => char.IsAsciiLetter(name[0]) &&
        name.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    public string Visit(ElementNode node) => RenderElement(node, string.Empty);

    private string RenderElement(ElementNode node, string key)
    {
        var tag = node.TagName;
        if (!IsName(tag) || !char.IsAsciiLetterLower(tag[0]) || UnsafeElements.Contains(tag))
        {
            return Block("unsupported-element", node.Span);
        }

        var result = new StringBuilder("<").Append(tag).Append(key);
        var attributes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var attribute in node.Attributes)
        {
            if (attribute.Value is AttributeValue.Absent)
            {
                continue;
            }
            var name = attribute.Name;
            if (!IsName(name) || name.StartsWith("on", StringComparison.OrdinalIgnoreCase)
                || name.Equals("srcdoc", StringComparison.OrdinalIgnoreCase) || !attributes.Add(name))
            {
                return Block("unsupported-attribute", attribute.Span);
            }
            result.Append(' ').Append(name).Append("=\"@(").Append(Value(attribute.Value)).Append(")\"");
        }
        foreach (var binding in node.Events)
        {
            if (binding.Name is not ("click" or "change" or "input" or "focus" or "blur" or "keydown" or "keyup" or "submit")
                || !attributes.Add("on" + binding.Name))
            {
                return Block("unsupported-event", binding.Span);
            }
            result.Append(" @on").Append(binding.Name).Append("=\"@(")
                .Append(parameters[binding.HandlerParameter]).Append(")\"");
        }

        if (node.Namespace == ElementNamespace.Html && VoidElements.Contains(tag))
        {
            return node.Children.Count == 0 ? result.Append(" />").ToString() : Block("void-content", node.Span);
        }

        result.Append('>');
        foreach (var child in node.Children)
        {
            result.Append(child.Accept(this));
        }
        return result.Append("</").Append(tag).Append('>').ToString();
    }

    public string Visit(ComponentReferenceNode node) => RenderComponent(node, string.Empty);

    private string RenderComponent(ComponentReferenceNode node, string key)
    {
        var target = compile(node.TargetComponentId);
        if (target is null)
        {
            return Block("component-cycle", node.Span);
        }
        if (target.File is null)
        {
            return Block("blocked-component", node.Span);
        }

        var name = target.Report.RazorTypeName;
        var result = new StringBuilder("<").Append(name).Append(key);
        foreach (var attribute in node.Attributes)
        {
            if (attribute.Value is not AttributeValue.Absent)
            {
                result.Append(' ').Append(target.Report.ParameterMap[attribute.Name])
                    .Append("=\"@(").Append(Value(attribute.Value)).Append(")\"");
            }
        }
        foreach (var binding in node.Events)
        {
            result.Append(' ').Append(target.Report.ParameterMap[binding.Name])
                .Append("=\"@(").Append(parameters[binding.HandlerParameter]).Append(")\"");
        }
        if (node.Children.Count == 0)
        {
            return result.Append(" />").ToString();
        }
        if (!target.HasSlot)
        {
            return Block("missing-slot", node.Span);
        }
        return result.Append('>').Append(Render(node.Children)).Append("</").Append(name).Append('>').ToString();
    }

    private string Render(IEnumerable<UiNode> nodes) => string.Concat(nodes.Select(node => node.Accept(this)));

    public string Visit(SlotNode node)
    {
        if (node.Name != "default")
        {
            return Block("unknown-slot-context", node.Span);
        }
        HasSlot = true;
        return node.FallbackContent.Count == 0
            ? "@(ChildContent)"
            : $"@if (ChildContent is null) {{ {Render(node.FallbackContent)} }} else {{ @(ChildContent) }}";
    }

    public string Visit(ConditionalNode node)
    {
        var branch = $"@if ({node.Condition.Accept(this)}) {{ {Render(node.WhenTrue)} }}";
        return node.WhenFalse.Count == 0 ? branch : branch + $" else {{ {Render(node.WhenFalse)} }}";
    }

    public string Visit(KeyedListNode node)
    {
        var index = listCount++.ToString(System.Globalization.CultureInfo.InvariantCulture);
        var item = "__item" + index;
        var key = $" @key=\"@(({index}, {item}))\"";
        references.Add(node.Item, item);
        var content = node.Content[0] switch
        {
            ElementNode element => RenderElement(element, key),
            ComponentReferenceNode child => RenderComponent(child, key),
            _ => Block("unsupported-list-content", node.Span)
        };
        references.Remove(node.Item);
        return $"@foreach (var {item} in __Keys({references[node.Items]})) {{ {content} }}";
    }

    public string Visit(OpaqueNode node) => Block(node.Diagnostic.Code, node.Span);

    private string Block(string code, SourceSpan span)
    {
        issues.Add(new UiDiagnostic(code, "Cannot emit this construct as Razor.", span));
        return string.Empty;
    }
}
