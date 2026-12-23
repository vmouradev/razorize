namespace Transpiler.Core.Components;

public enum ComponentParameterKind
{
    Text,
    Flag,
    Event,
    TextList,
    FlagEvent,
    Number,
    Data
}

public sealed record ComponentParameter
{
    public string Name { get; }
    public ComponentParameterKind Kind { get; }
    public bool IsRequired { get; }
    public AttributeValue DefaultValue { get; }
    public SourceSpan Span { get; }

    public ComponentParameter(
        string name,
        ComponentParameterKind kind,
        bool isRequired,
        AttributeValue defaultValue,
        SourceSpan span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        ArgumentNullException.ThrowIfNull(defaultValue);
        ArgumentNullException.ThrowIfNull(span);

        if (isRequired && defaultValue is not AttributeValue.Absent)
        {
            throw new UiModelException("incompatible-attribute", name);
        }

        if (!IsCompatibleDefault(kind, defaultValue))
        {
            throw new UiModelException("incompatible-attribute", name);
        }

        Name = name;
        Kind = kind;
        IsRequired = isRequired;
        DefaultValue = defaultValue;
        Span = span;
    }

    private static bool IsCompatibleDefault(ComponentParameterKind kind, AttributeValue value) =>
        kind switch
        {
            ComponentParameterKind.Event or ComponentParameterKind.FlagEvent or ComponentParameterKind.TextList
                or ComponentParameterKind.Number or ComponentParameterKind.Data => value is AttributeValue.Absent,
            ComponentParameterKind.Text => value is AttributeValue.Absent
                or AttributeValue.Empty
                or AttributeValue.LiteralText
                or AttributeValue.TextExpression
                or AttributeValue.Opaque,
            ComponentParameterKind.Flag => value is AttributeValue.Absent
                or AttributeValue.Flag
                or AttributeValue.FlagExpression
                or AttributeValue.Opaque,
            _ => false
        };
}

public sealed record UiAttributeBinding
{
    public string Name { get; }
    public UiAttributeKind Kind { get; }
    public AttributeValue Value { get; }
    public SourceSpan Span { get; }

    public UiAttributeBinding(string name, UiAttributeKind kind, AttributeValue value, SourceSpan span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        ArgumentNullException.ThrowIfNull(value);
        ArgumentNullException.ThrowIfNull(span);

        if (!IsCompatible(kind, value))
        {
            throw new UiModelException("incompatible-attribute", name);
        }

        Name = name;
        Kind = kind;
        Value = value;
        Span = span;
    }

    internal static bool IsCompatible(UiAttributeKind kind, AttributeValue value) =>
        kind switch
        {
            UiAttributeKind.Text => value is AttributeValue.Absent
                or AttributeValue.Empty
                or AttributeValue.LiteralText
                or AttributeValue.TextExpression
                or AttributeValue.Opaque,
            UiAttributeKind.Flag => value is AttributeValue.Absent
                or AttributeValue.Flag
                or AttributeValue.FlagExpression
                or AttributeValue.Opaque,
            _ => false
        };
}

public sealed record UiAnimation
{
    public string TargetElementId { get; }
    public string Keyframes { get; }
    public string Timing { get; }
    public bool IsMotionReducible { get; }
    public SourceSpan Span { get; }

    public UiAnimation(string targetElementId, string keyframes, string timing, bool isMotionReducible, SourceSpan span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(targetElementId);
        ArgumentException.ThrowIfNullOrWhiteSpace(keyframes);
        ArgumentException.ThrowIfNullOrWhiteSpace(timing);
        ArgumentNullException.ThrowIfNull(span);
        TargetElementId = targetElementId;
        Keyframes = keyframes;
        Timing = timing;
        IsMotionReducible = isMotionReducible;
        Span = span;
    }
}

public sealed record UiGesture
{
    public string Configuration { get; }
    public string? ContainerElementId { get; }
    public IReadOnlyList<UiEvent> Events { get; }
    public SourceSpan Span { get; }

    public UiGesture(string configuration, string? containerElementId, IEnumerable<UiEvent> events, SourceSpan span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(configuration);
        if (containerElementId is not null)
        {
            ArgumentException.ThrowIfNullOrWhiteSpace(containerElementId);
        }
        ArgumentNullException.ThrowIfNull(span);
        Configuration = configuration;
        ContainerElementId = containerElementId;
        Events = ComponentModel.CopyNonNull(events, nameof(events));
        Span = span;
        if (Events.Any(item => item.Name is not ("start" or "end") || item.Toggle is not null || item.Animations.Count > 0))
        {
            throw new UiModelException("incompatible-attribute", nameof(events));
        }
    }
}

public sealed record UiEvent
{
    public string Name { get; }
    public string HandlerParameter { get; }
    public SourceSpan Span { get; }

    public string? Toggle { get; }
    public IReadOnlyList<UiAnimation> Animations { get; }

    public UiEvent(string name, string handlerParameter, SourceSpan span, string? toggle = null,
        IEnumerable<UiAnimation>? animations = null)
    {
        Animations = ComponentModel.CopyNonNull(animations ?? [], nameof(animations));
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        if (toggle is not null)
        {
            ArgumentException.ThrowIfNullOrWhiteSpace(toggle);
        }
        if (toggle is null && Animations.Count == 0 || handlerParameter != "")
        {
            ArgumentException.ThrowIfNullOrWhiteSpace(handlerParameter);
        }
        Toggle = toggle;
        ArgumentNullException.ThrowIfNull(span);
        Name = name;
        HandlerParameter = handlerParameter;
        Span = span;
    }
}
