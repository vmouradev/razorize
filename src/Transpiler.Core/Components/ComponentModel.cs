using Transpiler.Core.Expressions;

namespace Transpiler.Core.Components;

public sealed record FlagState(string Name, Expression<bool> Initial, SourceSpan Span);

public sealed record InstanceIdentifier(string Name, SourceSpan Span);

public sealed record ComponentModel
{
    public string Id { get; }
    public string ExportName { get; }
    public IReadOnlyList<ComponentParameter> Parameters { get; }
    public IReadOnlyList<FlagState> States { get; }
    public IReadOnlyList<InstanceIdentifier> Identifiers { get; }
    public IReadOnlyList<UiNode> Content { get; }
    public IReadOnlyList<UiDiagnostic> Diagnostics { get; }
    public IReadOnlyList<string> AnimatedElements { get; }
    public IReadOnlyList<ElementNode> MovingElements { get; }
    public SourceSpan Span { get; }

    public ComponentModel(
        string id,
        string exportName,
        IEnumerable<ComponentParameter> parameters,
        IEnumerable<UiNode> content,
        IEnumerable<UiDiagnostic> diagnostics,
        SourceSpan span,
        IEnumerable<FlagState>? states = null,
        IEnumerable<InstanceIdentifier>? identifiers = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(id);
        ArgumentException.ThrowIfNullOrWhiteSpace(exportName);
        ArgumentNullException.ThrowIfNull(parameters);
        ArgumentNullException.ThrowIfNull(content);
        ArgumentNullException.ThrowIfNull(diagnostics);
        ArgumentNullException.ThrowIfNull(span);

        Id = id;
        ExportName = exportName;
        Parameters = CopyNonNull(parameters, nameof(parameters));
        States = CopyNonNull(states ?? [], nameof(states));
        Identifiers = CopyNonNull(identifiers ?? [], nameof(identifiers));
        Content = CopyNonNull(content, nameof(content));
        AnimatedElements = CopyNonNull(ComponentValidator.Flatten(Content, true).SelectMany(node => node switch
        {
            ElementNode element => element.Events,
            ComponentReferenceNode component => component.Events,
            _ => (IEnumerable<UiEvent>)[]
        }).SelectMany(item => item.Animations).Select(item => item.TargetElementId).Distinct(StringComparer.Ordinal), nameof(content));
        MovingElements = CopyNonNull(ComponentValidator.Flatten(Content, true).OfType<ElementNode>()
            .Where(element => element.Gesture is not null), nameof(content));
        Diagnostics = CopyNonNull(diagnostics, nameof(diagnostics));
        Span = span;
    }

    internal static IReadOnlyList<T> CopyNonNull<T>(IEnumerable<T> items, string paramName) where T : class
    {
        ArgumentNullException.ThrowIfNull(items, paramName);
        var array = items.ToArray();
        for (var i = 0; i < array.Length; i++)
        {
            ArgumentNullException.ThrowIfNull(array[i], paramName);
        }

        return Array.AsReadOnly(array);
    }
}

public sealed record ComponentModule
{
    public IReadOnlyList<ComponentModel> Components { get; }
    public IReadOnlyList<UiDiagnostic> Diagnostics { get; }
    public IReadOnlyList<ImportedSymbol> Imports { get; }

    public ComponentModule(IEnumerable<ComponentModel> components, IEnumerable<UiDiagnostic> diagnostics)
        : this(components, diagnostics, [])
    {
    }

    public ComponentModule(
        IEnumerable<ComponentModel> components,
        IEnumerable<UiDiagnostic> diagnostics,
        IEnumerable<ImportedSymbol> imports)
    {
        Components = ComponentModel.CopyNonNull(components, nameof(components));
        Diagnostics = ComponentModel.CopyNonNull(diagnostics, nameof(diagnostics));
        Imports = ComponentModel.CopyNonNull(imports, nameof(imports));

        ComponentValidator.Validate(this);
    }
}

internal static class ComponentValidator
{
    private static readonly HashSet<string> BooleanHtmlAttributes = new(StringComparer.OrdinalIgnoreCase)
    {
        "allowfullscreen",
        "alpha",
        "async",
        "autofocus",
        "autoplay",
        "checked",
        "controls",
        "default",
        "defer",
        "disabled",
        "formnovalidate",
        "inert",
        "ismap",
        "itemscope",
        "loop",
        "multiple",
        "muted",
        "nomodule",
        "novalidate",
        "open",
        "playsinline",
        "readonly",
        "required",
        "reversed",
        "selected",
        "shadowrootclonable",
        "shadowrootdelegatesfocus",
        "shadowrootserializable"
    };

    private static readonly ExpressionTypeChecker ExpressionChecker = new();

    public static void Validate(ComponentModule module)
    {
        var seenImports = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < module.Imports.Count; i++)
        {
            if (!seenImports.Add(module.Imports[i].LocalName))
            {
                throw new UiModelException("duplicate-id", $"$.imports[{i}].localName");
            }
        }

        var componentsById = new Dictionary<string, ComponentModel>(StringComparer.Ordinal);
        var exportNames = new HashSet<string>(StringComparer.Ordinal);

        for (var i = 0; i < module.Components.Count; i++)
        {
            var component = module.Components[i];
            if (!componentsById.TryAdd(component.Id, component))
            {
                throw new UiModelException("duplicate-id", $"$.components[{i}].id");
            }

            if (!exportNames.Add(component.ExportName))
            {
                throw new UiModelException("duplicate-id", $"$.components[{i}].exportName");
            }
        }

        var parametersByComponent = new Dictionary<string, Dictionary<string, ComponentParameter>>(StringComparer.Ordinal);
        for (var i = 0; i < module.Components.Count; i++)
        {
            var component = module.Components[i];
            var map = new Dictionary<string, ComponentParameter>(StringComparer.Ordinal);
            for (var j = 0; j < component.Parameters.Count; j++)
            {
                var parameter = component.Parameters[j];
                if (!map.TryAdd(parameter.Name, parameter))
                {
                    throw new UiModelException("duplicate-id", $"$.components[{i}].parameters[{j}].name");
                }
            }

            parametersByComponent.Add(component.Id, map);
        }

        for (var i = 0; i < module.Components.Count; i++)
        {
            var component = module.Components[i];
            var basePath = $"$.components[{i}]";
            var parameters = parametersByComponent[component.Id];

            var defaultDependencies = new Dictionary<string, (List<string> References, string Path)>(StringComparer.Ordinal);
            for (var j = 0; j < component.Parameters.Count; j++)
            {
                var paramPath = $"{basePath}.parameters[{j}].defaultValue";
                var referenced = ValidateAttributeValue(
                    component.Parameters[j].DefaultValue,
                    parameters,
                    paramPath);
                defaultDependencies.Add(component.Parameters[j].Name, (referenced, paramPath));
            }

            ValidateDefaultCycles(component.Parameters, defaultDependencies);

            var scope = new Dictionary<string, ComponentParameter>(parameters, StringComparer.Ordinal);
            var states = new HashSet<string>(StringComparer.Ordinal);
            for (var j = 0; j < component.States.Count; j++)
            {
                var state = component.States[j];
                var statePath = $"{basePath}.states[{j}]";
                if (state.Initial is not (Literal<bool> or Reference<bool>))
                {
                    throw new UiModelException("incompatible-attribute", $"{statePath}.initial");
                }

                ValidateExpression(state.Initial, parameters, $"{statePath}.initial");
                if (!scope.TryAdd(state.Name, new ComponentParameter(state.Name, ComponentParameterKind.Flag,
                    true, AttributeValue.Absent.Instance, state.Span)))
                {
                    throw new UiModelException("duplicate-id", $"{statePath}.name");
                }
                states.Add(state.Name);
            }

            for (var j = 0; j < component.Identifiers.Count; j++)
            {
                var identifier = component.Identifiers[j];
                if (!scope.TryAdd(identifier.Name, new ComponentParameter(identifier.Name, ComponentParameterKind.Text,
                    true, AttributeValue.Absent.Instance, identifier.Span)))
                {
                    throw new UiModelException("duplicate-id", $"{basePath}.identifiers[{j}].name");
                }
            }

            var nodeIds = new HashSet<string>(StringComparer.Ordinal);
            ValidateNodes(
                component.Content,
                $"{basePath}.content",
                nodeIds,
                scope,
                componentsById,
                parametersByComponent, states);

            var elements = Flatten(component.Content, false).OfType<ElementNode>()
                .Select(element => element.Id).ToHashSet(StringComparer.Ordinal);
            if (component.AnimatedElements.Any(id => !elements.Contains(id)))
            {
                throw new UiModelException("unknown-reference", $"{basePath}.content.targetElementId");
            }

            var steady = SteadyElements(component.Content).ToHashSet(StringComparer.Ordinal);
            if (component.MovingElements.Any(element => !steady.Contains(element.Id)
                || element.Gesture!.ContainerElementId is { } container && !steady.Contains(container)))
            {
                throw new UiModelException("unknown-reference", $"{basePath}.content.gesture");
            }
        }
    }

    private static IEnumerable<string> SteadyElements(IEnumerable<UiNode> nodes) =>
        nodes.OfType<ElementNode>().SelectMany(element => SteadyElements(element.Children).Prepend(element.Id));

    internal static IEnumerable<UiNode> Flatten(IEnumerable<UiNode> nodes, bool includesLists) =>
        nodes.SelectMany(node => Flatten(node switch
        {
            ConditionalNode conditional => conditional.WhenTrue.Concat(conditional.WhenFalse),
            KeyedListNode list when includesLists => list.Content,
            ElementNode element => element.Children,
            ComponentReferenceNode component => component.Children,
            SlotNode slot => slot.FallbackContent,
            _ => []
        }, includesLists).Prepend(node));

    private static void ValidateNodes(
        IReadOnlyList<UiNode> nodes,
        string path,
        HashSet<string> nodeIds,
        Dictionary<string, ComponentParameter> parameters,
        Dictionary<string, ComponentModel> componentsById,
        Dictionary<string, Dictionary<string, ComponentParameter>> parametersByComponent,
        HashSet<string> states)
    {
        for (var i = 0; i < nodes.Count; i++)
        {
            var node = nodes[i];
            var nodePath = $"{path}[{i}]";

            if (!nodeIds.Add(node.Id))
            {
                throw new UiModelException("duplicate-id", $"{nodePath}.id");
            }

            switch (node)
            {
                case ExpressionNode expressionNode:
                    ValidateExpression(expressionNode.Expression, parameters, $"{nodePath}.expression");
                    break;

                case ConditionalNode conditional:
                    ValidateExpression(conditional.Condition, parameters, $"{nodePath}.condition");
                    ValidateNodes(conditional.WhenTrue, $"{nodePath}.whenTrue", nodeIds, parameters,
                        componentsById, parametersByComponent, states);
                    ValidateNodes(conditional.WhenFalse, $"{nodePath}.whenFalse", nodeIds, parameters,
                        componentsById, parametersByComponent, states);
                    break;

                case KeyedListNode list:
                    if (!parameters.TryGetValue(list.Items, out var items))
                    {
                        throw new UiModelException("unknown-reference", $"{nodePath}.items");
                    }

                    if (items.Kind != ComponentParameterKind.TextList)
                    {
                        throw new UiModelException("incompatible-attribute", $"{nodePath}.items");
                    }

                    if (parameters.ContainsKey(list.Item))
                    {
                        throw new UiModelException("duplicate-id", $"{nodePath}.item");
                    }

                    var scope = new Dictionary<string, ComponentParameter>(parameters, StringComparer.Ordinal)
                    {
                        [list.Item] = new ComponentParameter(list.Item, ComponentParameterKind.Text, true,
                            AttributeValue.Absent.Instance, list.Span)
                    };
                    ValidateNodes(list.Content, $"{nodePath}.content", nodeIds, scope,
                        componentsById, parametersByComponent, states);
                    break;

                case ElementNode elementNode:
                    ValidateElementAttributes(elementNode, parameters, $"{nodePath}.attributes");
                    ValidateEvents(elementNode.Events, parameters, null, states, $"{nodePath}.events");
                    if (elementNode.Gesture is { } gesture)
                    {
                        ValidateEvents(gesture.Events, parameters, null, states, $"{nodePath}.gesture.events");
                    }
                    ValidateNodes(
                        elementNode.Children,
                        $"{nodePath}.children",
                        nodeIds,
                        parameters,
                        componentsById,
                        parametersByComponent, states);
                    break;

                case ComponentReferenceNode componentNode:
                    if (!componentsById.ContainsKey(componentNode.TargetComponentId))
                    {
                        throw new UiModelException("unknown-reference", $"{nodePath}.targetComponentId");
                    }

                    var targetParameters = parametersByComponent[componentNode.TargetComponentId];
                    ValidateComponentAttributes(componentNode.Attributes, parameters, targetParameters, $"{nodePath}.attributes");
                    ValidateEvents(componentNode.Events, parameters, targetParameters, states, $"{nodePath}.events");
                    ValidateNodes(
                        componentNode.Children,
                        $"{nodePath}.children",
                        nodeIds,
                        parameters,
                        componentsById,
                        parametersByComponent, states);
                    break;

                case SlotNode slotNode:
                    ValidateNodes(
                        slotNode.FallbackContent,
                        $"{nodePath}.fallback",
                        nodeIds,
                        parameters,
                        componentsById,
                        parametersByComponent, states);
                    break;
            }
        }
    }

    private static void ValidateElementAttributes(
        ElementNode element,
        Dictionary<string, ComponentParameter> parameters,
        string path)
    {
        var comparer = element.Namespace == ElementNamespace.Html
            ? StringComparer.OrdinalIgnoreCase
            : StringComparer.Ordinal;
        var seen = new HashSet<string>(comparer);
        for (var i = 0; i < element.Attributes.Count; i++)
        {
            var attribute = element.Attributes[i];
            var attrPath = $"{path}[{i}]";
            if (!seen.Add(attribute.Name))
            {
                throw new UiModelException("duplicate-id", $"{attrPath}.name");
            }

            if (element.Namespace == ElementNamespace.Html &&
                attribute.Value is not AttributeValue.Opaque)
            {
                if (BooleanHtmlAttributes.Contains(attribute.Name) && attribute.Kind != UiAttributeKind.Flag)
                {
                    throw new UiModelException("incompatible-attribute", attrPath);
                }

                if (string.Equals(attribute.Name, "hidden", StringComparison.OrdinalIgnoreCase) &&
                    attribute.Kind == UiAttributeKind.Text &&
                    attribute.Value is AttributeValue.LiteralText hiddenText &&
                    !string.Equals(hiddenText.Value, "until-found", StringComparison.OrdinalIgnoreCase))
                {
                    throw new UiModelException("incompatible-attribute", attrPath);
                }
            }

            ValidateAttributeValue(attribute.Value, parameters, $"{attrPath}.value");
        }
    }

    private static void ValidateComponentAttributes(
        IReadOnlyList<UiAttributeBinding> attributes,
        Dictionary<string, ComponentParameter> callerParameters,
        Dictionary<string, ComponentParameter> targetParameters,
        string path)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var providedPresent = new HashSet<string>(StringComparer.Ordinal);
        var hasOpaqueAttribute = false;

        for (var i = 0; i < attributes.Count; i++)
        {
            var attribute = attributes[i];
            var attrPath = $"{path}[{i}]";
            if (!seen.Add(attribute.Name))
            {
                throw new UiModelException("duplicate-id", $"{attrPath}.name");
            }

            if (attribute.Value is AttributeValue.Opaque)
            {
                hasOpaqueAttribute = true;
                continue;
            }

            if (!targetParameters.TryGetValue(attribute.Name, out var declared))
            {
                throw new UiModelException("unknown-reference", $"{attrPath}.name");
            }

            var isCompatible = declared.Kind switch
            {
                ComponentParameterKind.Text => attribute.Kind == UiAttributeKind.Text,
                ComponentParameterKind.Flag => attribute.Kind == UiAttributeKind.Flag,
                _ => false
            };

            if (!isCompatible)
            {
                throw new UiModelException("incompatible-attribute", attrPath);
            }

            if (attribute.Value is not AttributeValue.Absent)
            {
                providedPresent.Add(attribute.Name);
            }

            ValidateAttributeValue(attribute.Value, callerParameters, $"{attrPath}.value");
        }

        if (!hasOpaqueAttribute)
        {
            foreach (var parameter in targetParameters.Values)
            {
                if (parameter.IsRequired &&
                    parameter.Kind is not (ComponentParameterKind.Event or ComponentParameterKind.FlagEvent) &&
                    !providedPresent.Contains(parameter.Name))
                {
                    throw new UiModelException("incompatible-attribute", path);
                }
            }
        }
    }

    private static void ValidateEvents(
        IReadOnlyList<UiEvent> events,
        Dictionary<string, ComponentParameter> callerParameters,
        Dictionary<string, ComponentParameter>? targetParameters,
        HashSet<string> states,
        string path)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < events.Count; i++)
        {
            var item = events[i];
            var eventPath = $"{path}[{i}]";
            if (!seen.Add(item.Name))
            {
                throw new UiModelException("duplicate-id", $"{eventPath}.name");
            }

            if (item.Toggle is { } toggle)
            {
                if (!callerParameters.TryGetValue(toggle, out var source))
                {
                    throw new UiModelException("unknown-reference", $"{eventPath}.toggle");
                }
                var isTargetValid = targetParameters is null
                    ? item.Name == "click"
                    : targetParameters.TryGetValue(item.Name, out var received) && received.Kind == ComponentParameterKind.Event;
                if (!isTargetValid || source.Kind != ComponentParameterKind.Flag
                    || item.HandlerParameter == "" && !states.Contains(toggle))
                {
                    throw new UiModelException("incompatible-attribute", $"{eventPath}.toggle");
                }
            }

            if (item.HandlerParameter == "")
            {
                if (targetParameters is not null
                    && (!targetParameters.TryGetValue(item.Name, out var target) || target.Kind != ComponentParameterKind.Event))
                {
                    throw new UiModelException("unknown-reference", $"{eventPath}.name");
                }
                continue;
            }

            if (!callerParameters.TryGetValue(item.HandlerParameter, out var handler))
            {
                throw new UiModelException("unknown-reference", $"{eventPath}.handlerParameter");
            }

            var expected = item.Toggle is null ? ComponentParameterKind.Event : ComponentParameterKind.FlagEvent;
            if (handler.Kind != expected && !(targetParameters is not null && handler.Kind == ComponentParameterKind.FlagEvent))
            {
                throw new UiModelException("incompatible-attribute", $"{eventPath}.handlerParameter");
            }

            if (targetParameters is not null && item.Toggle is null)
            {
                if (!targetParameters.TryGetValue(item.Name, out var targetEvent))
                {
                    throw new UiModelException("unknown-reference", $"{eventPath}.name");
                }

                if (targetEvent.Kind != handler.Kind)
                {
                    throw new UiModelException("incompatible-attribute", $"{eventPath}.name");
                }
            }
        }
    }

    private static List<string> ValidateAttributeValue(
        AttributeValue value,
        Dictionary<string, ComponentParameter> parameters,
        string path) =>
        value switch
        {
            AttributeValue.TextExpression textExpression => ValidateExpression(textExpression.Expression, parameters, path),
            AttributeValue.FlagExpression flagExpression => ValidateExpression(flagExpression.Expression, parameters, path),
            _ => []
        };

    private static List<string> ValidateExpression<T>(
        Expression<T> expression,
        Dictionary<string, ComponentParameter> parameters,
        string path)
    {
        var referenced = new List<string>();
        foreach (var (name, expectedType) in expression.Accept(ExpressionChecker))
        {
            if (!parameters.TryGetValue(name, out var parameter))
            {
                throw new UiModelException("unknown-reference", path);
            }

            var isCompatible = parameter.Kind switch
            {
                ComponentParameterKind.Text => expectedType == typeof(string),
                ComponentParameterKind.Flag => expectedType == typeof(bool),
                ComponentParameterKind.Number => expectedType == typeof(double),
                ComponentParameterKind.Data => expectedType == typeof(DataValue),
                _ => false
            };

            if (!isCompatible)
            {
                throw new UiModelException("incompatible-attribute", path);
            }

            referenced.Add(name);
        }

        return referenced;
    }

    private static void ValidateDefaultCycles(
        IReadOnlyList<ComponentParameter> parameters,
        Dictionary<string, (List<string> References, string Path)> dependencies)
    {
        var state = new Dictionary<string, byte>(StringComparer.Ordinal);

        foreach (var parameter in parameters)
        {
            if (state.ContainsKey(parameter.Name))
            {
                continue;
            }

            var stack = new Stack<(string Name, int Index)>();
            state[parameter.Name] = 1;
            stack.Push((parameter.Name, 0));

            while (stack.Count > 0)
            {
                var (current, index) = stack.Pop();
                var entry = dependencies[current];

                if (index >= entry.References.Count)
                {
                    state[current] = 2;
                    continue;
                }

                stack.Push((current, index + 1));
                var dependency = entry.References[index];
                if (!dependencies.ContainsKey(dependency))
                {
                    continue;
                }

                if (state.TryGetValue(dependency, out var depState))
                {
                    if (depState == 1)
                    {
                        throw new UiModelException("incompatible-attribute", entry.Path);
                    }

                    continue;
                }

                state[dependency] = 1;
                stack.Push((dependency, 0));
            }
        }
    }

    private sealed class ExpressionTypeChecker : IExpressionVisitor<IEnumerable<(string Name, Type ExpectedType)>>
    {
        public IEnumerable<(string Name, Type ExpectedType)> Visit<T>(Literal<T> literal) => [];

        public IEnumerable<(string Name, Type ExpectedType)> Visit<T>(Reference<T> reference) =>
            [(reference.Name, typeof(T))];

        public IEnumerable<(string Name, Type ExpectedType)> Visit(NumberText number) => [(number.Name, typeof(double))];

        public IEnumerable<(string Name, Type ExpectedType)> Visit(DataText data) => [(data.Name, typeof(DataValue))];

        public IEnumerable<(string Name, Type ExpectedType)> Visit<T>(ConditionalExpression<T> conditional) =>
            conditional.Condition.Accept(this)
                .Concat(conditional.WhenTrue.Accept(this))
                .Concat(conditional.WhenFalse.Accept(this));

        public IEnumerable<(string Name, Type ExpectedType)> Visit(TextEquals equality) => equality.Value.Accept(this);

        public IEnumerable<(string Name, Type ExpectedType)> Visit(TextConcat concat) =>
            concat.Left.Accept(this).Concat(concat.Right.Accept(this));
    }
}
