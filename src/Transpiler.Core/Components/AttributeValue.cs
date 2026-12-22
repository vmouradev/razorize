using Transpiler.Core.Expressions;

namespace Transpiler.Core.Components;

public enum UiAttributeKind
{
    Text,
    Flag
}

public interface IAttributeValueVisitor<TResult>
{
    TResult Visit(AttributeValue.Absent value);
    TResult Visit(AttributeValue.Empty value);
    TResult Visit(AttributeValue.LiteralText value);
    TResult Visit(AttributeValue.Flag value);
    TResult Visit(AttributeValue.TextExpression value);
    TResult Visit(AttributeValue.FlagExpression value);
    TResult Visit(AttributeValue.Opaque value);
}

public abstract record AttributeValue
{
    private AttributeValue() { }

    public abstract TResult Accept<TResult>(IAttributeValueVisitor<TResult> visitor);

    public sealed record Absent : AttributeValue
    {
        public static Absent Instance { get; } = new();

        public override TResult Accept<TResult>(IAttributeValueVisitor<TResult> visitor) => visitor.Visit(this);
    }

    public sealed record Empty : AttributeValue
    {
        public static Empty Instance { get; } = new();

        public override TResult Accept<TResult>(IAttributeValueVisitor<TResult> visitor) => visitor.Visit(this);
    }

    public sealed record LiteralText : AttributeValue
    {
        public string Value { get; }

        public LiteralText(string value)
        {
            ArgumentNullException.ThrowIfNull(value);
            Value = value;
        }

        public override TResult Accept<TResult>(IAttributeValueVisitor<TResult> visitor) => visitor.Visit(this);
    }

    public sealed record Flag(bool Value) : AttributeValue
    {
        public override TResult Accept<TResult>(IAttributeValueVisitor<TResult> visitor) => visitor.Visit(this);
    }

    public sealed record TextExpression : AttributeValue
    {
        public Expression<string> Expression { get; }

        public TextExpression(Expression<string> expression)
        {
            ArgumentNullException.ThrowIfNull(expression);
            Expression = expression;
        }

        public override TResult Accept<TResult>(IAttributeValueVisitor<TResult> visitor) => visitor.Visit(this);
    }

    public sealed record FlagExpression : AttributeValue
    {
        public Expression<bool> Expression { get; }

        public FlagExpression(Expression<bool> expression)
        {
            ArgumentNullException.ThrowIfNull(expression);
            Expression = expression;
        }

        public override TResult Accept<TResult>(IAttributeValueVisitor<TResult> visitor) => visitor.Visit(this);
    }

    public sealed record Opaque : AttributeValue
    {
        public UiDiagnostic Diagnostic { get; }

        public Opaque(UiDiagnostic diagnostic)
        {
            ArgumentNullException.ThrowIfNull(diagnostic);
            Diagnostic = diagnostic;
        }

        public override TResult Accept<TResult>(IAttributeValueVisitor<TResult> visitor) => visitor.Visit(this);
    }
}
