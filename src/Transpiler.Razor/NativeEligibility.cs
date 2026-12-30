using Transpiler.Core.Components;

namespace Transpiler.Razor;

public sealed record NativeEligibilityReport(string ComponentId, bool IsEligible, IReadOnlyList<UiDiagnostic> Reasons);

public static class NativeEligibility
{
    private static readonly HashSet<string> ProvenTags = new(StringComparer.Ordinal)
    {
        "article", "aside", "button", "code", "div", "em", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header",
        "li", "main", "nav", "ol", "p", "section", "small", "span", "strong", "ul"
    };

    private static readonly HashSet<string> ProvenAttributes = new(StringComparer.OrdinalIgnoreCase)
    {
        "class", "disabled", "hidden", "id", "role", "tabindex", "title", "type"
    };

    public static IReadOnlyList<NativeEligibilityReport> Evaluate(ComponentModule module, RazorEmitResult result)
    {
        ArgumentNullException.ThrowIfNull(module);
        ArgumentNullException.ThrowIfNull(result);
        var components = module.Components.ToDictionary(component => component.Id, StringComparer.Ordinal);
        var reports = result.Components.ToDictionary(report => report.ComponentId, StringComparer.Ordinal);
        var known = components.Values.ToDictionary(component => component.Id, component => Inspect(component).ToList(), StringComparer.Ordinal);

        var isChanged = true;
        while (isChanged)
        {
            isChanged = false;
            foreach (var component in components.Values.Where(component => known[component.Id].Count == 0))
            {
                var doubtful = References(component.Content).FirstOrDefault(reference =>
                    known[reference.TargetComponentId].Count > 0 || reports[reference.TargetComponentId].Status == RazorConversionStatus.Blocked);
                if (doubtful is not null)
                {
                    known[component.Id].Add(Doubt("child-not-proven", doubtful.Span));
                    isChanged = true;
                }
            }
        }

        return result.Components.Select(report =>
        {
            var reasons = report.Diagnostics.Concat(known[report.ComponentId]).ToArray();
            return new NativeEligibilityReport(report.ComponentId, report.Status == RazorConversionStatus.Complete && reasons.Length == 0, reasons);
        }).ToArray();
    }

    private static UiDiagnostic Doubt(string code, SourceSpan span) =>
        new(code, "This construct has no proof of equivalence in native Razor.", span);

    private static IEnumerable<UiDiagnostic> Inspect(ComponentModel component) =>
        component.Parameters
            .Where(parameter => parameter.Kind is not (ComponentParameterKind.Text or ComponentParameterKind.Flag or ComponentParameterKind.Event))
            .Select(parameter => Doubt("parameter-not-proven", parameter.Span))
            .Concat(component.Identifiers.Select(identifier => Doubt("identifier-not-proven", identifier.Span)))
            .Concat(component.Content.SelectMany(InspectNode));

    private static IEnumerable<UiDiagnostic> InspectNode(UiNode node) => node switch
    {
        TextNode or ExpressionNode => [],
        ConditionalNode conditional => conditional.WhenTrue.Concat(conditional.WhenFalse).SelectMany(InspectNode),
        SlotNode slot => slot.Name == "default" && slot.FallbackContent.Count == 0 ? [] : [Doubt("slot-not-proven", slot.Span)],
        ElementNode element => InspectElement(element),
        ComponentReferenceNode reference => InspectEvents(reference.Events).Concat(reference.Children.SelectMany(InspectNode)),
        KeyedListNode list => [Doubt("list-not-proven", list.Span)],
        _ => [Doubt("construct-not-proven", node.Span)]
    };

    private static IEnumerable<UiDiagnostic> InspectElement(ElementNode element)
    {
        if (element.Namespace != ElementNamespace.Html || !ProvenTags.Contains(element.TagName))
        {
            yield return Doubt("element-not-proven", element.Span);
        }

        if (element.Gesture is not null)
        {
            yield return Doubt("gesture-not-proven", element.Gesture.Span);
        }

        foreach (var attribute in element.Attributes.Where(attribute => !IsProven(attribute.Name)))
        {
            yield return Doubt("attribute-not-proven", attribute.Span);
        }

        foreach (var item in element.Events.Where(item => item.Name != "click"))
        {
            yield return Doubt("event-not-proven", item.Span);
        }

        foreach (var reason in InspectEvents(element.Events).Concat(element.Children.SelectMany(InspectNode)))
        {
            yield return reason;
        }
    }

    private static bool IsProven(string attribute) =>
        ProvenAttributes.Contains(attribute)
        || attribute.StartsWith("aria-", StringComparison.Ordinal)
        || attribute.StartsWith("data-", StringComparison.Ordinal);

    private static IEnumerable<UiDiagnostic> InspectEvents(IEnumerable<UiEvent> events) =>
        events.Where(item => item.Animations.Count > 0).Select(item => Doubt("animation-not-proven", item.Span));

    private static IEnumerable<ComponentReferenceNode> References(IEnumerable<UiNode> nodes) => nodes.SelectMany(node => node switch
    {
        ComponentReferenceNode reference => References(reference.Children).Prepend(reference),
        ElementNode element => References(element.Children),
        ConditionalNode conditional => References(conditional.WhenTrue.Concat(conditional.WhenFalse)),
        KeyedListNode list => References(list.Content),
        SlotNode slot => References(slot.FallbackContent),
        _ => []
    });
}
