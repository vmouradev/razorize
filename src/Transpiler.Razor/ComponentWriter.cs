using System.Text;
using System.Text.Json;
using Transpiler.Core.Components;
using Transpiler.Core.Expressions;

namespace Transpiler.Razor;

internal sealed class ComponentWriter(
    IReadOnlyDictionary<string, string> parameters,
    List<UiDiagnostic> issues,
    Func<string, CompiledComponent?> compile,
    string? styleScope,
    string? motionModule) : IUiNodeVisitor<string>, IExpressionVisitor<string>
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

    private static readonly HashSet<string> SerializedFlags = new(StringComparer.OrdinalIgnoreCase)
    {
        "contenteditable", "draggable", "spellcheck", "focusable", "preserveAlpha", "externalResourcesRequired", "autoReverse"
    };

    private static readonly HashSet<string> PresenceFlags = new(StringComparer.OrdinalIgnoreCase)
    {
        "allowfullscreen", "alpha", "async", "autofocus", "autoplay", "checked", "controls", "default", "defer", "disabled",
        "download", "formnovalidate", "hidden", "inert", "ismap", "itemscope", "loop", "multiple", "muted", "nomodule",
        "novalidate", "open", "playsinline", "readonly", "required", "reversed", "selected", "shadowrootclonable",
        "shadowrootdelegatesfocus", "shadowrootserializable"
    };

    private readonly Dictionary<string, string> references = new(StringComparer.Ordinal);
    private readonly HashSet<string> optionalFlags = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> animated = new(StringComparer.Ordinal);
    private int listCount;
    private int branchCount;
    public bool HasSlot { get; private set; }

    public List<RazorLocation> Locations { get; } = [];

    private readonly List<(string Kind, SourceSpan Original)> marks = [];

    private string Mark(string kind, SourceSpan original)
    {
        marks.Add((kind, original));
        return $"\u0001{marks.Count - 1}\u0002";
    }

    private void AppendMarked(StringBuilder output, string content)
    {
        var start = output.Length;
        for (var position = 0; position < content.Length;)
        {
            var open = content.IndexOf('\u0001', position);
            if (open < 0)
            {
                output.Append(content, position, content.Length - position);
                return;
            }
            output.Append(content, position, open - position);
            var close = content.IndexOf('\u0002', open);
            var (kind, original) = marks[int.Parse(content.AsSpan(open + 1, close - open - 1), System.Globalization.CultureInfo.InvariantCulture)];
            if (output.Length > start || kind is not ("element" or "expression"))
            {
                Locations.Add(new RazorLocation(kind, null, original, output.Length));
            }
            position = close + 1;
        }
    }

    public string Write(ComponentModel component, string ns)
    {
        var output = new StringBuilder("@namespace ").Append(ns)
            .Append("\n@using Microsoft.AspNetCore.Components.Web\n");
        foreach (var element in component.MovingElements)
        {
            if (motionModule is null)
            {
                Block("script-required", element.Gesture!.Span);
            }
        }
        foreach (var id in component.AnimatedElements.Concat(component.MovingElements.SelectMany(element =>
            new[] { element.Id, element.Gesture!.ContainerElementId }).OfType<string>()).Distinct(StringComparer.Ordinal))
        {
            animated.Add(id, $"__element{animated.Count}");
        }
        if (animated.Count > 0)
        {
            output.Append("@implements global::System.IAsyncDisposable\n")
                .Append("@inject global::Microsoft.JSInterop.IJSRuntime __Script\n");
        }
        foreach (var parameter in component.Parameters)
        {
            var name = parameters[parameter.Name];
            if (parameter is { Kind: ComponentParameterKind.Flag, IsRequired: false, DefaultValue: AttributeValue.Absent })
            {
                optionalFlags.Add(parameter.Name);
            }
            references.Add(parameter.Name, HasDefault(parameter) ? "__value" + name : name);
        }
        for (var i = 0; i < component.States.Count; i++)
        {
            references.Add(component.States[i].Name, $"__state{i}");
        }
        for (var i = 0; i < component.Identifiers.Count; i++)
        {
            references.Add(component.Identifiers[i].Name, $"__id{i}");
        }

        foreach (var node in component.Content)
        {
            var content = node.Accept(this);
            if (content.Length > 0)
            {
                Locations.Add(new RazorLocation("markup", null, node.Span, output.Length));
            }
            AppendMarked(output, content);
        }
        if (component.Parameters.Count > 0 || component.States.Count > 0
            || component.Identifiers.Count > 0 || HasSlot || animated.Count > 0)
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
            if (component.Parameters.Any(p => p.Kind == ComponentParameterKind.Data))
            {
                output.Append(ValueSupport.Data);
            }
            if (component.Parameters.Any(p => p.Kind is ComponentParameterKind.Number or ComponentParameterKind.Data))
            {
                output.Append(ValueSupport.Number);
            }
            foreach (var identifier in component.Identifiers)
            {
                output.Append("    private readonly string ");
                Locations.Add(new RazorLocation("identifier", null, identifier.Span, output.Length));
                output.Append(references[identifier.Name])
                    .Append(" = \"id-\" + global::System.Guid.NewGuid().ToString(\"n\");\n");
            }
            if (component.States.Count > 0)
            {
                WriteStates(output, component.States);
            }
            if (animated.Count > 0)
            {
                WriteMotion(output, component);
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

    private void WriteStates(StringBuilder output, IReadOnlyList<FlagState> states)
    {
        foreach (var state in states)
        {
            output.Append("    private bool ");
            Locations.Add(new RazorLocation("state", null, state.Span, output.Length));
            output.Append(references[state.Name]).Append(";\n");
        }
        output.Append("    protected override void OnInitialized()\n    {\n");
        foreach (var state in states)
        {
            output.Append("        ").Append(references[state.Name]).Append(" = ")
                .Append(state.Initial.Accept(this)).Append(";\n");
        }
        output.Append("    }\n");
    }

    private void WriteMotion(StringBuilder output, ComponentModel component)
    {
        foreach (var element in animated.Values)
        {
            output.Append("    private global::Microsoft.AspNetCore.Components.ElementReference ").Append(element).Append(";\n");
        }
        if (component.MovingElements.Count > 0)
        {
            WriteGestures(output, component.MovingElements);
        }
        else
        {
            output.Append("""

                    protected override void OnAfterRender(bool firstRender)
                    {
                        if (firstRender)
                            __motion = __Import();
                    }

                """);
        }
        output.Append(System.Globalization.CultureInfo.InvariantCulture, $$"""
                private global::System.Threading.Tasks.Task<global::Microsoft.JSInterop.IJSObjectReference?>? __motion;

                private async global::System.Threading.Tasks.Task<global::Microsoft.JSInterop.IJSObjectReference?> __Import()
                {
                    try
                    {
                        return await global::Microsoft.JSInterop.JSRuntimeExtensions.InvokeAsync<global::Microsoft.JSInterop.IJSObjectReference>(
                            __Script, "import", {{JsonSerializer.Serialize(motionModule)}});
                    }
                    catch (global::System.Exception error) when (error is global::Microsoft.JSInterop.JSDisconnectedException
                        or global::System.OperationCanceledException)
                    {
                        return null;
                    }
                }

            """);
        if (component.AnimatedElements.Count > 0)
        {
            output.Append("""
                    private async global::System.Threading.Tasks.Task __Animate(
                        global::Microsoft.AspNetCore.Components.ElementReference target, string keyframes, string timing, bool isMotionReducible)
                    {
                        if (__motion is null || await __motion is not { } module)
                            return;
                        try
                        {
                            await global::Microsoft.JSInterop.JSObjectReferenceExtensions.InvokeVoidAsync(
                                module, "animate", target, keyframes, timing, isMotionReducible);
                        }
                        catch (global::System.Exception error) when (error is global::Microsoft.JSInterop.JSDisconnectedException
                            or global::System.OperationCanceledException)
                        {
                        }
                    }

                """);
        }
        output.Append("""
                async global::System.Threading.Tasks.ValueTask global::System.IAsyncDisposable.DisposeAsync()
                {
                    if (__motion is null)
                        return;
                    try
                    {

            """);
        if (component.MovingElements.Count > 0)
        {
            output.Append("""
                            if (__attached is not null)
                                await __attached;
                            foreach (var gesture in __gestures)
                            {
                                await global::Microsoft.JSInterop.JSObjectReferenceExtensions.InvokeVoidAsync(gesture, "dispose");
                                await gesture.DisposeAsync();
                            }

                """);
        }
        output.Append("""
                        if (await __motion is { } module)
                            await module.DisposeAsync();
                    }
                    catch (global::System.Exception error) when (error is global::Microsoft.JSInterop.JSException
                        or global::Microsoft.JSInterop.JSDisconnectedException or global::System.OperationCanceledException)
                    {
                    }

            """);
        if (component.MovingElements.Any(element => element.Gesture!.Events.Count > 0))
        {
            output.Append("        __self?.Dispose();\n");
        }
        output.Append("    }\n");
    }

    private void WriteGestures(StringBuilder output, IReadOnlyList<ElementNode> elements)
    {
        var events = elements.SelectMany(element => element.Gesture!.Events).ToArray();
        output.Append("""
                private readonly global::System.Collections.Generic.List<global::Microsoft.JSInterop.IJSObjectReference> __gestures = [];
                private global::System.Threading.Tasks.Task? __attached;

                protected override global::System.Threading.Tasks.Task OnAfterRenderAsync(bool firstRender) =>
                    firstRender ? __attached = __Attach() : global::System.Threading.Tasks.Task.CompletedTask;

                private async global::System.Threading.Tasks.Task __Attach()
                {
                    __motion = __Import();
                    if (await __motion is not { } module)
                        return;
                    try
                    {

            """);
        if (events.Length > 0)
        {
            output.Append("            __self = global::Microsoft.JSInterop.DotNetObjectReference.Create(this);\n");
        }
        var index = 0;
        foreach (var element in elements)
        {
            var gesture = element.Gesture!;
            var calls = gesture.Events.ToDictionary(item => item.Name, _ => index++, StringComparer.Ordinal);
            output.Append("            __gestures.Add(await global::Microsoft.JSInterop.JSObjectReferenceExtensions")
                .Append(".InvokeAsync<global::Microsoft.JSInterop.IJSObjectReference>(\n                module, \"attach\", ")
                .Append(animated[element.Id]).Append(", ").Append(JsonSerializer.Serialize(gesture.Configuration)).Append(", ")
                .Append(gesture.ContainerElementId is { } container ? animated[container] : "null").Append(", ")
                .Append(calls.Count > 0 ? "__self" : "null").Append(", ")
                .Append(calls.Count > 0 ? JsonSerializer.Serialize(JsonSerializer.Serialize(calls)) : "null").Append("));\n");
        }
        output.Append("""
                    }
                    catch (global::System.Exception error) when (error is global::Microsoft.JSInterop.JSDisconnectedException
                        or global::System.OperationCanceledException)
                    {
                    }
                }

            """);
        if (events.Length == 0)
        {
            return;
        }
        output.Append("""
                private global::System.IDisposable? __self;

                [global::Microsoft.JSInterop.JSInvokable]
                public global::System.Threading.Tasks.Task __NotifyDrag(int index) => index switch
                {

            """);
        for (var i = 0; i < events.Length; i++)
        {
            output.Append("        ").Append(i.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(" => ")
                .Append(parameters[events[i].HandlerParameter]).Append(".InvokeAsync(),\n");
        }
        output.Append("        _ => global::System.Threading.Tasks.Task.CompletedTask\n    };\n\n");
    }

    private static bool HasDefault(ComponentParameter parameter) =>
        parameter.DefaultValue is not AttributeValue.Absent;

    private void WriteParameter(StringBuilder output, ComponentParameter parameter)
    {
        var name = parameters[parameter.Name];
        var type = parameter.Kind switch
        {
            ComponentParameterKind.Text => "string",
            ComponentParameterKind.Number => "double",
            ComponentParameterKind.Data => "global::System.Text.Json.JsonElement",
            ComponentParameterKind.Flag => "bool",
            ComponentParameterKind.Event => "global::Microsoft.AspNetCore.Components.EventCallback",
            ComponentParameterKind.FlagEvent => "global::Microsoft.AspNetCore.Components.EventCallback<bool>",
            ComponentParameterKind.TextList => "global::System.Collections.Generic.IReadOnlyList<string>",
            _ => throw new InvalidOperationException()
        };
        output.Append("    [global::Microsoft.AspNetCore.Components.Parameter]\n");
        if (parameter.IsRequired)
        {
            output.Append("    [global::Microsoft.AspNetCore.Components.EditorRequired]\n");
        }
        output.Append("    public ").Append(type);
        if (!parameter.IsRequired && parameter.Kind is ComponentParameterKind.Text or ComponentParameterKind.Flag
            or ComponentParameterKind.Number or ComponentParameterKind.Data)
        {
            output.Append('?');
        }
        output.Append(' ');
        Locations.Add(new RazorLocation("parameter", name, parameter.Span, output.Length));
        output.Append(name).Append(" { get; set; }");
        if (HasDefault(parameter))
        {
            output.Append("\n    private ").Append(type == "string" ? "string?" : type)
                .Append(' ').Append(references[parameter.Name]).Append(" => ").Append(name)
                .Append(" ?? ").Append(Value(parameter.DefaultValue)).Append(';');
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

    private static bool IsSerializedFlag(string name) => SerializedFlags.Contains(name)
        || name.StartsWith("aria-", StringComparison.OrdinalIgnoreCase)
        || name.StartsWith("data-", StringComparison.OrdinalIgnoreCase);

    private string SerializedValue(AttributeValue value) => value switch
    {
        AttributeValue.Flag flag => flag.Value ? "\"true\"" : "\"false\"",
        AttributeValue.FlagExpression flag => $"((bool?)({ForwardFlag(flag.Expression)}))?.ToString().ToLowerInvariant()",
        _ => Value(value)
    };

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

    public string Visit<T>(Reference<T> reference) => ReadReference(reference.Name);

    public string Visit(NumberText number) => $"__Number({references[number.Name]})";

    public string Visit(DataText data)
    {
        var segments = data.Path.Split('.').Select(segment => JsonSerializer.Serialize(segment));
        return $"__Data({references[data.Name]}, {string.Join(", ", segments)})";
    }

    private string ReadReference(string name) => optionalFlags.Contains(name)
        ? $"({references[name]} ?? false)"
        : references[name];

    private string EventHandler(UiEvent binding)
    {
        if (binding.Animations.Count > 0)
        {
            return AnimatedHandler(binding);
        }
        if (binding.Toggle is not { } toggle)
        {
            return parameters[binding.HandlerParameter];
        }
        var value = ReadReference(toggle);
        if (binding.HandlerParameter.Length == 0)
        {
            return $"() => {value} = !{value}";
        }
        var handler = parameters[binding.HandlerParameter];
        return parameters.ContainsKey(toggle)
            ? $"() => {handler}.InvokeAsync(!{value})"
            : $"() => {{ {value} = !{value}; return {handler}.InvokeAsync({value}); }}";
    }

    private string AnimatedHandler(UiEvent binding)
    {
        if (motionModule is null)
        {
            return Block("script-required", binding.Span);
        }
        var body = new StringBuilder("async () => { var __motions = new global::System.Threading.Tasks.Task[] { ")
            .AppendJoin(", ", binding.Animations.Select(item =>
                $"__Animate({animated[item.TargetElementId]}, {JsonSerializer.Serialize(item.Keyframes)}, "
                + $"{JsonSerializer.Serialize(item.Timing)}, {(item.IsMotionReducible ? "true" : "false")})"))
            .Append(" }; ");
        var argument = string.Empty;
        if (binding.Toggle is { } toggle)
        {
            var value = ReadReference(toggle);
            var isParameter = parameters.ContainsKey(toggle);
            argument = isParameter ? "!" + value : value;
            if (!isParameter)
            {
                body.Append(value).Append(" = !").Append(value).Append("; ");
            }
        }
        if (binding.HandlerParameter.Length > 0)
        {
            body.Append("await ").Append(parameters[binding.HandlerParameter]).Append(".InvokeAsync(").Append(argument).Append("); ");
        }
        return body.Append("await global::System.Threading.Tasks.Task.WhenAll(__motions); }").ToString();
    }

    public string Visit<T>(ConditionalExpression<T> conditional) =>
        $"({conditional.Condition.Accept(this)} ? {conditional.WhenTrue.Accept(this)} : {conditional.WhenFalse.Accept(this)})";

    public string Visit(TextEquals equality) =>
        $"({equality.Value.Accept(this)} == {JsonSerializer.Serialize(equality.Expected)})";

    public string Visit(TextConcat concat) => $"({concat.Left.Accept(this)} + {concat.Right.Accept(this)})";

    public string Visit(TextNode node) => $"@({JsonSerializer.Serialize(node.Text)})";

    public string Visit(ExpressionNode node) => $"{Mark("expression", node.Span)}@({node.Expression.Accept(this)})";

    private static bool IsName(string name) => char.IsAsciiLetter(name[0]) &&
        name.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    public string Visit(ElementNode node) => RenderElement(node, string.Empty);

    private string RenderElement(ElementNode node, string key, string? children = null)
    {
        var tag = node.TagName;
        if (!IsName(tag) || !char.IsAsciiLetterLower(tag[0]) || UnsafeElements.Contains(tag))
        {
            return Block("unsupported-element", node.Span);
        }

        var result = new StringBuilder(Mark("element", node.Span)).Append('<').Append(tag).Append(key);
        if (animated.TryGetValue(node.Id, out var reference))
        {
            result.Append(" @ref=\"").Append(reference).Append('"');
        }
        var attributes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (styleScope is not null)
        {
            attributes.Add("data-ui");
            result.Append(" data-ui=\"").Append(styleScope).Append('"');
        }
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
            if (IsSerializedFlag(name))
            {
                result.Append(' ').Append(Mark("attribute", attribute.Span)).Append(name).Append("=\"@(").Append(SerializedValue(attribute.Value)).Append(")\"");
                continue;
            }
            if (attribute.Value is AttributeValue.Flag or AttributeValue.FlagExpression && !PresenceFlags.Contains(name))
            {
                return Block("unsupported-attribute", attribute.Span);
            }
            result.Append(' ').Append(Mark("attribute", attribute.Span)).Append(name).Append("=\"@(").Append(Value(attribute.Value)).Append(")\"");
        }
        foreach (var binding in node.Events)
        {
            if (binding.Name is not ("click" or "change" or "input" or "focus" or "blur" or "keydown" or "keyup" or "submit")
                || !attributes.Add("on" + binding.Name))
            {
                return Block("unsupported-event", binding.Span);
            }
            result.Append(' ').Append(Mark("event", binding.Span)).Append("@on").Append(binding.Name).Append("=\"@(")
                .Append(EventHandler(binding)).Append(")\"");
        }

        if (node.Namespace == ElementNamespace.Html && VoidElements.Contains(tag))
        {
            return node.Children.Count == 0 ? result.Append(" />").ToString() : Block("void-content", node.Span);
        }

        result.Append('>').Append(children ?? Render(node.Children));
        return result.Append("</").Append(tag).Append('>').ToString();
    }

    public string Visit(ComponentReferenceNode node) => RenderComponent(node, string.Empty);

    private static bool IsForwardedSlot(ComponentReferenceNode node) =>
        node.Children is [SlotNode { Name: "default", FallbackContent.Count: 0 }];

    private string RenderComponent(ComponentReferenceNode node, string key,
        ComponentReferenceNode? alternate = null, string? children = null)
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
        var result = new StringBuilder(Mark("element", node.Span)).Append('<').Append(name).Append(key);
        foreach (var attribute in node.Attributes)
        {
            if (attribute.Value is not AttributeValue.Absent)
            {
                var value = attribute.Value is AttributeValue.FlagExpression flag
                    && target.Model.Parameters.Any(p => p.Name == attribute.Name && !p.IsRequired)
                    ? ForwardFlag(flag.Expression)
                    : Value(attribute.Value);
                result.Append(' ').Append(Mark("attribute", attribute.Span)).Append(target.Report.ParameterMap[attribute.Name])
                    .Append("=\"@(").Append(value).Append(")\"");
            }
        }
        foreach (var binding in node.Events)
        {
            result.Append(' ').Append(Mark("event", binding.Span)).Append(target.Report.ParameterMap[binding.Name])
                .Append("=\"@(").Append(EventHandler(binding)).Append(")\"");
        }
        if (alternate is not null)
        {
            ResetOmittedParameters(result, target, node, alternate);
        }
        if (node.Children.Count == 0)
        {
            return result.Append(" />").ToString();
        }
        if (!target.HasSlot)
        {
            return Block("missing-slot", node.Span);
        }
        if (IsForwardedSlot(node))
        {
            HasSlot = true;
            return result.Append(" ChildContent=\"@(ChildContent)\" />").ToString();
        }
        return result.Append('>').Append(children ?? Render(node.Children)).Append("</").Append(name).Append('>').ToString();
    }

    private string ForwardFlag(Expression<bool> expression) => expression switch
    {
        Reference<bool> flag => references[flag.Name],
        ConditionalExpression<bool> test =>
            $"({test.Condition.Accept(this)} ? {ForwardFlag(test.WhenTrue)} : {ForwardFlag(test.WhenFalse)})",
        _ => expression.Accept(this)
    };

    private static void ResetOmittedParameters(
        StringBuilder result, CompiledComponent target, ComponentReferenceNode node, ComponentReferenceNode alternate)
    {
        static IEnumerable<string> Supplied(ComponentReferenceNode component) =>
            component.Attributes.Where(a => a.Value is not AttributeValue.Absent).Select(a => a.Name)
                .Concat(component.Events.Select(e => e.Name));

        foreach (var omitted in Supplied(alternate).Except(Supplied(node), StringComparer.Ordinal))
        {
            var type = target.Model.Parameters.Single(p => p.Name == omitted).Kind switch
            {
                ComponentParameterKind.Event => "global::Microsoft.AspNetCore.Components.EventCallback",
                ComponentParameterKind.FlagEvent => "global::Microsoft.AspNetCore.Components.EventCallback<bool>",
                ComponentParameterKind.Flag => "bool?",
                ComponentParameterKind.Data => "global::System.Text.Json.JsonElement?",
                ComponentParameterKind.Number => "double?",
                _ => "string?"
            };
            result.Append(' ').Append(target.Report.ParameterMap[omitted])
                .Append("=\"@(default(").Append(type).Append("))\"");
        }
        if (node.Children.Count == 0 && alternate.Children.Count > 0 && target.HasSlot)
        {
            result.Append(" ChildContent=\"@(default(global::Microsoft.AspNetCore.Components.RenderFragment))\"");
        }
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
            : $"@if (ChildContent is null) {{ <text>{Render(node.FallbackContent)}</text> }} else {{ @(ChildContent) }}";
    }

    public string Visit(ConditionalNode node)
    {
        if (node.WhenTrue is [SlotNode { Name: "default", FallbackContent.Count: 0 } slot]
            && node.WhenFalse is [SlotNode { Name: "default", FallbackContent.Count: 0 }])
        {
            return Visit(slot);
        }
        var (yes, no) = RenderBranches(node.WhenTrue, node.WhenFalse);
        var branch = $"@if ({node.Condition.Accept(this)}) {{ <text>{yes}</text> }}";
        return node.WhenFalse.Count == 0 ? branch : branch + $" else {{ <text>{no}</text> }}";
    }

    private (string Yes, string No) RenderBranches(IReadOnlyList<UiNode> yes, IReadOnlyList<UiNode> no)
    {
        var whenTrue = new StringBuilder();
        var whenFalse = new StringBuilder();
        for (var i = 0; i < Math.Max(yes.Count, no.Count); i++)
        {
            var left = i < yes.Count ? yes[i] : null;
            var right = i < no.Count ? no[i] : null;
            switch (left, right)
            {
                case (ComponentReferenceNode a, ComponentReferenceNode b) when a.TargetComponentId == b.TargetComponentId:
                    var componentKey = NextBranchKey();
                    var projected = IsForwardedSlot(a) && IsForwardedSlot(b)
                        ? (Yes: string.Empty, No: string.Empty)
                        : RenderBranches(a.Children, b.Children);
                    whenTrue.Append(RenderComponent(a, componentKey, b, projected.Yes));
                    whenFalse.Append(RenderComponent(b, componentKey, a, projected.No));
                    break;
                case (KeyedListNode a, KeyedListNode b):
                    var listIndex = NextListIndex();
                    whenTrue.Append(RenderList(a, listIndex, b.Content[0] as ComponentReferenceNode));
                    whenFalse.Append(RenderList(b, listIndex, a.Content[0] as ComponentReferenceNode));
                    break;
                case (SlotNode slot, SlotNode):
                    Block("unsupported-slot-identity", slot.Span);
                    break;
                case (ElementNode a, ElementNode b) when a.TagName == b.TagName && a.Namespace == b.Namespace:
                    var elementKey = NextBranchKey();
                    var children = RenderBranches(a.Children, b.Children);
                    whenTrue.Append(RenderElement(a, elementKey, children.Yes));
                    whenFalse.Append(RenderElement(b, elementKey, children.No));
                    break;
                default:
                    whenTrue.Append(left?.Accept(this));
                    whenFalse.Append(right?.Accept(this));
                    break;
            }
        }
        return (whenTrue.ToString(), whenFalse.ToString());
    }

    private string NextBranchKey() =>
        $" @key=\"@({branchCount++.ToString(System.Globalization.CultureInfo.InvariantCulture)})\"";

    private string NextListIndex() =>
        listCount++.ToString(System.Globalization.CultureInfo.InvariantCulture);

    public string Visit(KeyedListNode node) => RenderList(node, NextListIndex(), null);

    private string RenderList(KeyedListNode node, string index, ComponentReferenceNode? alternate)
    {
        var item = "__item" + index;
        var key = $" @key=\"@(({index}, {item}))\"";
        references.Add(node.Item, item);
        var content = node.Content[0] switch
        {
            ElementNode element => RenderElement(element, key),
            ComponentReferenceNode child => RenderComponent(child, key,
                alternate?.TargetComponentId == child.TargetComponentId ? alternate : null),
            _ => Block("unsupported-list-content", node.Span)
        };
        references.Remove(node.Item);
        return $"@foreach (var {item} in __Keys({references[node.Items]})) {{ <text>{content}</text> }}";
    }

    public string Visit(OpaqueNode node) => Block(node.Diagnostic.Code, node.Span);

    private string Block(string code, SourceSpan span)
    {
        issues.Add(new UiDiagnostic(code, "Cannot emit this construct as Razor.", span));
        return string.Empty;
    }
}
