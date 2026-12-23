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

public sealed class DataValue
{
    private DataValue() { }
}

public sealed record NumberText : Expression<string>
{
    public string Name { get; }

    public NumberText(string name)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        Name = name;
    }

    public override TResult Accept<TResult>(IExpressionVisitor<TResult> visitor) => visitor.Visit(this);
}

public sealed record DataText : Expression<string>
{
    public string Name { get; }
    public string Path { get; }

    public DataText(string name, string path)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        ArgumentException.ThrowIfNullOrWhiteSpace(path);
        if (!path.Split('.').All(IsValidSegment))
        {
            throw new ArgumentException("Expected a property name or decimal index in each path segment.", nameof(path));
        }
        Name = name;
        Path = path;
    }

    private static bool IsValidSegment(string segment)
    {
        if (segment.Length == 0)
        {
            return false;
        }
        if (char.IsAsciiDigit(segment[0]))
        {
            return segment.Length <= 6 && (segment.Length == 1 || segment[0] != '0') && segment.All(char.IsAsciiDigit);
        }
        return segment.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '$');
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
