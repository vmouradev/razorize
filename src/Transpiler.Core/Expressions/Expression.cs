namespace Transpiler.Core.Expressions;

public abstract record Expression<T>
{
    public abstract TResult Accept<TResult>(IExpressionVisitor<TResult> visitor);
}

public sealed record Literal<T>(T Value) : Expression<T>
{
    public override TResult Accept<TResult>(IExpressionVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record Reference<T> : Expression<T>
{
    public string Name { get; }

    public Reference(string name)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        Name = name;
    }

    public override TResult Accept<TResult>(IExpressionVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record TextEquals(Expression<string> Value, string Expected) : Expression<bool>
{
    public override TResult Accept<TResult>(IExpressionVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record TextConcat(Expression<string> Left, Expression<string> Right) : Expression<string>
{
    public override TResult Accept<TResult>(IExpressionVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record ConditionalExpression<T>(
    Expression<bool> Condition,
    Expression<T> WhenTrue,
    Expression<T> WhenFalse) : Expression<T>
{
    public override TResult Accept<TResult>(IExpressionVisitor<TResult> visitor) => visitor.Visit(this);
}
