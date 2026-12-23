using Transpiler.Core.Expressions;

namespace Transpiler.Core.Components;

public enum ElementNamespace
{
    Html,
    Svg
}

public interface IUiNodeVisitor<TResult>
{
    TResult Visit(TextNode node);
    TResult Visit(ExpressionNode node);
    TResult Visit(ConditionalNode node);
    TResult Visit(KeyedListNode node);
    TResult Visit(ElementNode node);
    TResult Visit(ComponentReferenceNode node);
    TResult Visit(SlotNode node);
    TResult Visit(OpaqueNode node);
}

public abstract record UiNode
{
    public string Id { get; }
    public SourceSpan Span { get; }

    private protected UiNode(string id, SourceSpan span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(id);
        ArgumentNullException.ThrowIfNull(span);
        Id = id;
        Span = span;
    }

    public abstract TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor);
}

public sealed record TextNode : UiNode
{
    public string Text { get; }

    public TextNode(string id, string text, SourceSpan span)
        : base(id, span)
    {
        ArgumentNullException.ThrowIfNull(text);
        Text = text;
    }

    public override TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record ExpressionNode : UiNode
{
    public Expression<string> Expression { get; }

    public ExpressionNode(string id, Expression<string> expression, SourceSpan span)
        : base(id, span)
    {
        ArgumentNullException.ThrowIfNull(expression);
        Expression = expression;
    }

    public override TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record ConditionalNode : UiNode
{
    public Expression<bool> Condition { get; }
    public IReadOnlyList<UiNode> WhenTrue { get; }
    public IReadOnlyList<UiNode> WhenFalse { get; }

    public ConditionalNode(
        string id,
        Expression<bool> condition,
        IEnumerable<UiNode> whenTrue,
        IEnumerable<UiNode> whenFalse,
        SourceSpan span)
        : base(id, span)
    {
        ArgumentNullException.ThrowIfNull(condition);
        Condition = condition;
        WhenTrue = ComponentModel.CopyNonNull(whenTrue, nameof(whenTrue));
        WhenFalse = ComponentModel.CopyNonNull(whenFalse, nameof(whenFalse));
    }

    public override TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record KeyedListNode : UiNode
{
    public string Items { get; }
    public string Item { get; }
    public IReadOnlyList<UiNode> Content { get; }

    public KeyedListNode(string id, string items, string item, IEnumerable<UiNode> content, SourceSpan span)
        : base(id, span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(items);
        ArgumentException.ThrowIfNullOrWhiteSpace(item);
        Items = items;
        Item = item;
        Content = ComponentModel.CopyNonNull(content, nameof(content));
        if (Content.Count != 1 || Content[0] is not (ElementNode or ComponentReferenceNode))
        {
            throw new UiModelException("invalid-content", nameof(content));
        }
    }

    public override TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record ElementNode : UiNode
{
    public string TagName { get; }
    public ElementNamespace Namespace { get; }
    public IReadOnlyList<UiAttributeBinding> Attributes { get; }
    public IReadOnlyList<UiEvent> Events { get; }
    public IReadOnlyList<UiNode> Children { get; }
    public UiGesture? Gesture { get; }

    public ElementNode(
        string id,
        string tagName,
        ElementNamespace elementNamespace,
        IEnumerable<UiAttributeBinding> attributes,
        IEnumerable<UiEvent> events,
        IEnumerable<UiNode> children,
        SourceSpan span,
        UiGesture? gesture = null)
        : base(id, span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tagName);
        Gesture = gesture;
        ArgumentNullException.ThrowIfNull(attributes);
        ArgumentNullException.ThrowIfNull(events);
        ArgumentNullException.ThrowIfNull(children);
        TagName = tagName;
        Namespace = elementNamespace;
        Attributes = ComponentModel.CopyNonNull(attributes, nameof(attributes));
        Events = ComponentModel.CopyNonNull(events, nameof(events));
        Children = ComponentModel.CopyNonNull(children, nameof(children));
    }

    public override TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record ComponentReferenceNode : UiNode
{
    public string TargetComponentId { get; }
    public IReadOnlyList<UiAttributeBinding> Attributes { get; }
    public IReadOnlyList<UiEvent> Events { get; }
    public IReadOnlyList<UiNode> Children { get; }

    public ComponentReferenceNode(
        string id,
        string targetComponentId,
        IEnumerable<UiAttributeBinding> attributes,
        IEnumerable<UiEvent> events,
        IEnumerable<UiNode> children,
        SourceSpan span)
        : base(id, span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(targetComponentId);
        ArgumentNullException.ThrowIfNull(attributes);
        ArgumentNullException.ThrowIfNull(events);
        ArgumentNullException.ThrowIfNull(children);
        TargetComponentId = targetComponentId;
        Attributes = ComponentModel.CopyNonNull(attributes, nameof(attributes));
        Events = ComponentModel.CopyNonNull(events, nameof(events));
        Children = ComponentModel.CopyNonNull(children, nameof(children));
    }

    public override TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record SlotNode : UiNode
{
    public string Name { get; }
    public IReadOnlyList<UiNode> FallbackContent { get; }

    public SlotNode(string id, string name, IEnumerable<UiNode> fallbackContent, SourceSpan span)
        : base(id, span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        ArgumentNullException.ThrowIfNull(fallbackContent);
        Name = name;
        FallbackContent = ComponentModel.CopyNonNull(fallbackContent, nameof(fallbackContent));
    }

    public override TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record OpaqueNode : UiNode
{
    public UiDiagnostic Diagnostic { get; }

    public OpaqueNode(string id, UiDiagnostic diagnostic, SourceSpan span)
        : base(id, span)
    {
        ArgumentNullException.ThrowIfNull(diagnostic);
        Diagnostic = diagnostic;
    }

    public override TResult Accept<TResult>(IUiNodeVisitor<TResult> visitor) => visitor.Visit(this);
}
