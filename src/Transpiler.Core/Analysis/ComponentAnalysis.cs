using Transpiler.Core.Components;

namespace Transpiler.Core.Analysis;

public sealed class ComponentReferenceCollector :
    IUiNodeVisitor<IEnumerable<string>>,
    IAttributeValueVisitor<IEnumerable<string>>
{
    private readonly ReferenceCollector _expressionCollector = new();

    public IEnumerable<string> Collect(ComponentModel component)
    {
        ArgumentNullException.ThrowIfNull(component);
        return component.Parameters
            .SelectMany(parameter => parameter.DefaultValue.Accept(this))
            .Concat(component.States.SelectMany(state => state.Initial.Accept(_expressionCollector)))
            .Concat(component.Content.SelectMany(node => node.Accept(this))
                .Where(name => !component.States.Any(state => state.Name == name)
                    && !component.Identifiers.Any(identifier => identifier.Name == name)));
    }

    private static IEnumerable<string> EventReferences(UiEvent item)
    {
        if (item.HandlerParameter.Length > 0)
        {
            yield return item.HandlerParameter;
        }
        if (item.Toggle is not null)
        {
            yield return item.Toggle;
        }
    }

    public IEnumerable<string> Visit(TextNode node) => [];

    public IEnumerable<string> Visit(ExpressionNode node) =>
        node.Expression.Accept(_expressionCollector);

    public IEnumerable<string> Visit(ConditionalNode node) =>
        node.Condition.Accept(_expressionCollector)
            .Concat(node.WhenTrue.Concat(node.WhenFalse).SelectMany(child => child.Accept(this)));

    public IEnumerable<string> Visit(KeyedListNode node) =>
        node.Content.SelectMany(child => child.Accept(this))
            .Where(name => name != node.Item)
            .Prepend(node.Items);

    public IEnumerable<string> Visit(ElementNode node) =>
        node.Attributes.SelectMany(attribute => attribute.Value.Accept(this))
            .Concat(node.Events.SelectMany(EventReferences))
            .Concat(node.Children.SelectMany(child => child.Accept(this)));

    public IEnumerable<string> Visit(ComponentReferenceNode node) =>
        node.Attributes.SelectMany(attribute => attribute.Value.Accept(this))
            .Concat(node.Events.SelectMany(EventReferences))
            .Concat(node.Children.SelectMany(child => child.Accept(this)));

    public IEnumerable<string> Visit(SlotNode node) =>
        node.FallbackContent.SelectMany(child => child.Accept(this));

    public IEnumerable<string> Visit(OpaqueNode node) => [];

    public IEnumerable<string> Visit(AttributeValue.Absent value) => [];

    public IEnumerable<string> Visit(AttributeValue.Empty value) => [];

    public IEnumerable<string> Visit(AttributeValue.LiteralText value) => [];

    public IEnumerable<string> Visit(AttributeValue.Flag value) => [];

    public IEnumerable<string> Visit(AttributeValue.TextExpression value) =>
        value.Expression.Accept(_expressionCollector);

    public IEnumerable<string> Visit(AttributeValue.FlagExpression value) =>
        value.Expression.Accept(_expressionCollector);

    public IEnumerable<string> Visit(AttributeValue.Opaque value) => [];
}

public sealed class ComponentDiagnosticCollector :
    IUiNodeVisitor<IEnumerable<UiDiagnostic>>,
    IAttributeValueVisitor<IEnumerable<UiDiagnostic>>
{
    public IEnumerable<UiDiagnostic> Collect(ComponentModule module)
    {
        ArgumentNullException.ThrowIfNull(module);
        return module.Diagnostics.Concat(module.Components.SelectMany(Collect));
    }

    public IEnumerable<UiDiagnostic> Collect(ComponentModel component)
    {
        ArgumentNullException.ThrowIfNull(component);
        return component.Diagnostics
            .Concat(component.Parameters.SelectMany(parameter => parameter.DefaultValue.Accept(this)))
            .Concat(component.Content.SelectMany(node => node.Accept(this)));
    }

    public IEnumerable<UiDiagnostic> Visit(TextNode node) => [];

    public IEnumerable<UiDiagnostic> Visit(ExpressionNode node) => [];

    public IEnumerable<UiDiagnostic> Visit(ConditionalNode node) =>
        node.WhenTrue.Concat(node.WhenFalse).SelectMany(child => child.Accept(this));

    public IEnumerable<UiDiagnostic> Visit(KeyedListNode node) =>
        node.Content.SelectMany(child => child.Accept(this));

    public IEnumerable<UiDiagnostic> Visit(ElementNode node) =>
        node.Attributes.SelectMany(attribute => attribute.Value.Accept(this))
            .Concat(node.Children.SelectMany(child => child.Accept(this)));

    public IEnumerable<UiDiagnostic> Visit(ComponentReferenceNode node) =>
        node.Attributes.SelectMany(attribute => attribute.Value.Accept(this))
            .Concat(node.Children.SelectMany(child => child.Accept(this)));

    public IEnumerable<UiDiagnostic> Visit(SlotNode node) =>
        node.FallbackContent.SelectMany(child => child.Accept(this));

    public IEnumerable<UiDiagnostic> Visit(OpaqueNode node) => [node.Diagnostic];

    public IEnumerable<UiDiagnostic> Visit(AttributeValue.Absent value) => [];

    public IEnumerable<UiDiagnostic> Visit(AttributeValue.Empty value) => [];

    public IEnumerable<UiDiagnostic> Visit(AttributeValue.LiteralText value) => [];

    public IEnumerable<UiDiagnostic> Visit(AttributeValue.Flag value) => [];

    public IEnumerable<UiDiagnostic> Visit(AttributeValue.TextExpression value) => [];

    public IEnumerable<UiDiagnostic> Visit(AttributeValue.FlagExpression value) => [];

    public IEnumerable<UiDiagnostic> Visit(AttributeValue.Opaque value) => [value.Diagnostic];
}

public static class ComponentEquivalence
{
    public static bool AreEquivalent(ComponentModule left, ComponentModule right)
    {
        ArgumentNullException.ThrowIfNull(left);
        ArgumentNullException.ThrowIfNull(right);

        if (left.Components.Count != right.Components.Count
            || !AreDiagnosticListsEqual(left.Diagnostics, right.Diagnostics))
        {
            return false;
        }

        var leftTargets = left.Components.ToDictionary(item => item.Id, item => item.ExportName, StringComparer.Ordinal);
        var rightTargets = right.Components.ToDictionary(item => item.Id, item => item.ExportName, StringComparer.Ordinal);
        var rightByExport = right.Components.ToDictionary(item => item.ExportName, StringComparer.Ordinal);

        foreach (var leftComponent in left.Components)
        {
            if (!rightByExport.TryGetValue(leftComponent.ExportName, out var rightComponent)
                || !AreComponentsEquivalent(leftComponent, rightComponent, leftTargets, rightTargets))
            {
                return false;
            }
        }

        return true;
    }

    private static bool AreComponentsEquivalent(
        ComponentModel left,
        ComponentModel right,
        IReadOnlyDictionary<string, string> leftTargets,
        IReadOnlyDictionary<string, string> rightTargets) =>
        string.Equals(left.ExportName, right.ExportName, StringComparison.Ordinal)
        && AreParameterListsEqual(left.Parameters, right.Parameters)
        && left.States.Select(s => (s.Name, s.Initial)).SequenceEqual(right.States.Select(s => (s.Name, s.Initial)))
        && left.Identifiers.Select(i => i.Name).SequenceEqual(right.Identifiers.Select(i => i.Name))
        && AreNodeListsEqual(left.Content, right.Content, leftTargets, rightTargets)
        && AreDiagnosticListsEqual(left.Diagnostics, right.Diagnostics);

    private static bool AreParameterListsEqual(
        IReadOnlyList<ComponentParameter> left,
        IReadOnlyList<ComponentParameter> right)
    {
        if (left.Count != right.Count)
        {
            return false;
        }

        var rightByName = right.ToDictionary(item => item.Name, StringComparer.Ordinal);
        foreach (var a in left)
        {
            if (!rightByName.TryGetValue(a.Name, out var b)
                || a.Kind != b.Kind
                || a.IsRequired != b.IsRequired
                || !AreAttributeValuesEqual(a.DefaultValue, b.DefaultValue))
            {
                return false;
            }
        }

        return true;
    }

    private static bool AreNodeListsEqual(
        IReadOnlyList<UiNode> left,
        IReadOnlyList<UiNode> right,
        IReadOnlyDictionary<string, string> leftTargets,
        IReadOnlyDictionary<string, string> rightTargets)
    {
        if (left.Count != right.Count)
        {
            return false;
        }

        for (var i = 0; i < left.Count; i++)
        {
            if (!AreNodesEqual(left[i], right[i], leftTargets, rightTargets))
            {
                return false;
            }
        }

        return true;
    }

    private static bool AreNodesEqual(
        UiNode left,
        UiNode right,
        IReadOnlyDictionary<string, string> leftTargets,
        IReadOnlyDictionary<string, string> rightTargets) =>
        (left, right) switch
        {
            (TextNode a, TextNode b) => string.Equals(a.Text, b.Text, StringComparison.Ordinal),
            (ExpressionNode a, ExpressionNode b) => a.Expression.Equals(b.Expression),
            (ConditionalNode a, ConditionalNode b) =>
                a.Condition.Equals(b.Condition)
                && AreNodeListsEqual(a.WhenTrue, b.WhenTrue, leftTargets, rightTargets)
                && AreNodeListsEqual(a.WhenFalse, b.WhenFalse, leftTargets, rightTargets),
            (KeyedListNode a, KeyedListNode b) =>
                a.Items == b.Items && a.Item == b.Item
                && AreNodeListsEqual(a.Content, b.Content, leftTargets, rightTargets),
            (ElementNode a, ElementNode b) =>
                string.Equals(a.TagName, b.TagName, StringComparison.Ordinal)
                && a.Namespace == b.Namespace
                && AreAttributesEqual(a.Attributes, b.Attributes, a.Namespace == ElementNamespace.Html)
                && AreEventsEqual(a.Events, b.Events)
                && AreNodeListsEqual(a.Children, b.Children, leftTargets, rightTargets),
            (ComponentReferenceNode a, ComponentReferenceNode b) =>
                string.Equals(
                    ResolveTarget(a.TargetComponentId, leftTargets),
                    ResolveTarget(b.TargetComponentId, rightTargets),
                    StringComparison.Ordinal)
                && AreAttributesEqual(a.Attributes, b.Attributes, false)
                && AreEventsEqual(a.Events, b.Events)
                && AreNodeListsEqual(a.Children, b.Children, leftTargets, rightTargets),
            (SlotNode a, SlotNode b) =>
                string.Equals(a.Name, b.Name, StringComparison.Ordinal)
                && AreNodeListsEqual(a.FallbackContent, b.FallbackContent, leftTargets, rightTargets),
            (OpaqueNode a, OpaqueNode b) => AreDiagnosticsEqual(a.Diagnostic, b.Diagnostic),
            _ => false
        };

    private static string ResolveTarget(string targetId, IReadOnlyDictionary<string, string> targets) =>
        targets.TryGetValue(targetId, out var exportName) ? exportName : targetId;

    private static bool AreAttributesEqual(
        IReadOnlyList<UiAttributeBinding> left,
        IReadOnlyList<UiAttributeBinding> right,
        bool isCaseInsensitiveName)
    {
        if (left.Count != right.Count)
        {
            return false;
        }

        var comparer = isCaseInsensitiveName ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
        var hasOpaque = left.Any(item => item.Value is AttributeValue.Opaque)
            || right.Any(item => item.Value is AttributeValue.Opaque);

        if (hasOpaque)
        {
            for (var i = 0; i < left.Count; i++)
            {
                var a = left[i];
                var b = right[i];
                if (!comparer.Equals(a.Name, b.Name)
                    || a.Kind != b.Kind
                    || !AreAttributeValuesEqual(a.Value, b.Value))
                {
                    return false;
                }
            }

            return true;
        }

        var rightByName = right.ToDictionary(item => item.Name, comparer);
        foreach (var a in left)
        {
            if (!rightByName.TryGetValue(a.Name, out var b)
                || a.Kind != b.Kind
                || !AreAttributeValuesEqual(a.Value, b.Value))
            {
                return false;
            }
        }

        return true;
    }

    private static bool AreEventsEqual(IReadOnlyList<UiEvent> left, IReadOnlyList<UiEvent> right)
    {
        if (left.Count != right.Count)
        {
            return false;
        }

        var rightByName = right.ToDictionary(item => item.Name, StringComparer.Ordinal);
        foreach (var a in left)
        {
            if (!rightByName.TryGetValue(a.Name, out var b)
                || a.Toggle != b.Toggle
                || !a.Animations.SequenceEqual(b.Animations)
                || !string.Equals(a.HandlerParameter, b.HandlerParameter, StringComparison.Ordinal))
            {
                return false;
            }
        }

        return true;
    }

    private static bool AreAttributeValuesEqual(AttributeValue left, AttributeValue right) =>
        (left, right) switch
        {
            (AttributeValue.Absent, AttributeValue.Absent) => true,
            (AttributeValue.Empty, AttributeValue.Empty) => true,
            (AttributeValue.LiteralText a, AttributeValue.LiteralText b) =>
                string.Equals(a.Value, b.Value, StringComparison.Ordinal),
            (AttributeValue.Flag a, AttributeValue.Flag b) => a.Value == b.Value,
            (AttributeValue.TextExpression a, AttributeValue.TextExpression b) => a.Expression.Equals(b.Expression),
            (AttributeValue.FlagExpression a, AttributeValue.FlagExpression b) => a.Expression.Equals(b.Expression),
            (AttributeValue.Opaque a, AttributeValue.Opaque b) => AreDiagnosticsEqual(a.Diagnostic, b.Diagnostic),
            _ => false
        };

    private static bool AreDiagnosticListsEqual(
        IReadOnlyList<UiDiagnostic> left,
        IReadOnlyList<UiDiagnostic> right)
    {
        if (left.Count != right.Count)
        {
            return false;
        }

        for (var i = 0; i < left.Count; i++)
        {
            if (!AreDiagnosticsEqual(left[i], right[i]))
            {
                return false;
            }
        }

        return true;
    }

    private static bool AreDiagnosticsEqual(UiDiagnostic left, UiDiagnostic right) =>
        string.Equals(left.Code, right.Code, StringComparison.Ordinal)
        && string.Equals(left.Message, right.Message, StringComparison.Ordinal);
}
