using Transpiler.Core.Expressions;

namespace Transpiler.Json;

public abstract record ExpressionDocument
{
    private ExpressionDocument() { }

    public sealed record Text(Expression<string> Root) : ExpressionDocument;

    public sealed record Flag(Expression<bool> Root) : ExpressionDocument;
}
