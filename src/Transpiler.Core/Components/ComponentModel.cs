using Transpiler.Core.Expressions;

namespace Transpiler.Core.Components;

public sealed record ComponentModel
{
    public string Id { get; }
    public string ExportName { get; }
    public IReadOnlyList<ComponentParameter> Parameters { get; }
    public IReadOnlyList<UiNode> Content { get; }
    public IReadOnlyList<UiDiagnostic> Diagnostics { get; }
    public SourceSpan Span { get; }

    public ComponentModel(
        string id,
        string exportName,
        IEnumerable<ComponentParameter> parameters,
        IEnumerable<UiNode> content,
        IEnumerable<UiDiagnostic> diagnostics,
        SourceSpan span)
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
        Content = CopyNonNull(content, nameof(content));
        Diagnostics = CopyNonNull(diagnostics, nameof(diagnostics));
        Span = span;
    }

    internal static T[] CopyNonNull<T>(IEnumerable<T> items, string paramName) where T : class
    {
        ArgumentNullException.ThrowIfNull(items, paramName);
        var array = items.ToArray();
        for (var i = 0; i < array.Length; i++)
        {
            ArgumentNullException.ThrowIfNull(array[i], paramName);
        }

        return array;
    }
}

public sealed record ComponentModule
{
    public IReadOnlyList<ComponentModel> Components { get; }
    public IReadOnlyList<UiDiagnostic> Diagnostics { get; }

    public ComponentModule(IEnumerable<ComponentModel> components, IEnumerable<UiDiagnostic> diagnostics)
    {
        Components = ComponentModel.CopyNonNull(components, nameof(components));
        Diagnostics = ComponentModel.CopyNonNull(diagnostics, nameof(diagnostics));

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
        "hidden",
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

            var nodeIds = new HashSet<string>(StringComparer.Ordinal);
            ValidateNodes(
                component.Content,
                $"{basePath}.content",
                nodeIds,
                parameters,
                componentsById,
                parametersByComponent);
        }
    }

    private static void ValidateNodes(
        IReadOnlyList<UiNode> nodes,
        string path,
        HashSet<string> nodeIds,
        Dictionary<string, ComponentParameter> parameters,
        Dictionary<string, ComponentModel> componentsById,
        Dictionary<string, Dictionary<string, ComponentParameter>> parametersByComponent)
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

                case ElementNode elementNode:
                    ValidateElementAttributes(elementNode, parameters, $"{nodePath}.attributes");
                    ValidateEvents(elementNode.Events, parameters, null, $"{nodePath}.events");
                    ValidateNodes(
                        elementNode.Children,
                        $"{nodePath}.children",
                        nodeIds,
                        parameters,
                        componentsById,
                        parametersByComponent);
                    break;

                case ComponentReferenceNode componentNode:
                    if (!componentsById.ContainsKey(componentNode.TargetComponentId))
                    {
                        throw new UiModelException("unknown-reference", $"{nodePath}.targetComponentId");
                    }

                    var targetParameters = parametersByComponent[componentNode.TargetComponentId];
                    ValidateComponentAttributes(componentNode.Attributes, parameters, targetParameters, $"{nodePath}.attributes");
                    ValidateEvents(componentNode.Events, parameters, targetParameters, $"{nodePath}.events");
                    ValidateNodes(
                        componentNode.Children,
                        $"{nodePath}.children",
                        nodeIds,
                        parameters,
                        componentsById,
                        parametersByComponent);
                    break;

                case SlotNode slotNode:
                    ValidateNodes(
                        slotNode.FallbackContent,
                        $"{nodePath}.fallback",
                        nodeIds,
                        parameters,
                        componentsById,
                        parametersByComponent);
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
                BooleanHtmlAttributes.Contains(attribute.Name) &&
                attribute.Kind != UiAttributeKind.Flag &&
                attribute.Value is not AttributeValue.Opaque)
            {
                throw new UiModelException("incompatible-attribute", attrPath);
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

            ValidateAttributeValue(attribute.Value, callerParameters, $"{attrPath}.value");
        }
    }

    private static void ValidateEvents(
        IReadOnlyList<UiEvent> events,
        Dictionary<string, ComponentParameter> callerParameters,
        Dictionary<string, ComponentParameter>? targetParameters,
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

            if (!callerParameters.TryGetValue(item.HandlerParameter, out var handler))
            {
                throw new UiModelException("unknown-reference", $"{eventPath}.handlerParameter");
            }

            if (handler.Kind != ComponentParameterKind.Event)
            {
                throw new UiModelException("incompatible-attribute", $"{eventPath}.handlerParameter");
            }

            if (targetParameters is not null)
            {
                if (!targetParameters.TryGetValue(item.Name, out var targetEvent))
                {
                    throw new UiModelException("unknown-reference", $"{eventPath}.name");
                }

                if (targetEvent.Kind != ComponentParameterKind.Event)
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
        var visiting = new HashSet<string>(StringComparer.Ordinal);
        var visited = new HashSet<string>(StringComparer.Ordinal);

        void Visit(string name)
        {
            if (visited.Contains(name))
            {
                return;
            }

            var entry = dependencies[name];
            if (!visiting.Add(name))
            {
                throw new UiModelException("incompatible-attribute", entry.Path);
            }

            foreach (var dependency in entry.References)
            {
                if (visiting.Contains(dependency))
                {
                    throw new UiModelException("incompatible-attribute", entry.Path);
                }

                if (dependencies.ContainsKey(dependency))
                {
                    Visit(dependency);
                }
            }

            visiting.Remove(name);
            visited.Add(name);
        }

        foreach (var parameter in parameters)
        {
            Visit(parameter.Name);
        }
    }

    private sealed class ExpressionTypeChecker : IExpressionVisitor<IEnumerable<(string Name, Type ExpectedType)>>
    {
        public IEnumerable<(string Name, Type ExpectedType)> Visit<T>(Literal<T> literal) => [];

        public IEnumerable<(string Name, Type ExpectedType)> Visit<T>(Reference<T> reference) =>
            [(reference.Name, typeof(T))];

        public IEnumerable<(string Name, Type ExpectedType)> Visit<T>(ConditionalExpression<T> conditional) =>
            conditional.Condition.Accept(this)
                .Concat(conditional.WhenTrue.Accept(this))
                .Concat(conditional.WhenFalse.Accept(this));
    }
}
