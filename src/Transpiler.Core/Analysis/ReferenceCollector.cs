using Transpiler.Core.Expressions;

namespace Transpiler.Core.Analysis;

public sealed class ReferenceCollector : IExpressionVisitor<IEnumerable<string>>
{
    public IEnumerable<string> Visit<T>(Literal<T> literal) => [];

    public IEnumerable<string> Visit<T>(Reference<T> reference) => [reference.Name];

    public IEnumerable<string> Visit(NumberText number) => [number.Name];

    public IEnumerable<string> Visit(DataText data) => [data.Name];

    public IEnumerable<string> Visit<T>(ConditionalExpression<T> conditional) =>
        conditional.Condition.Accept(this)
            .Concat(conditional.WhenTrue.Accept(this))
            .Concat(conditional.WhenFalse.Accept(this));

    public IEnumerable<string> Visit(TextEquals equality) => equality.Value.Accept(this);

    public IEnumerable<string> Visit(TextConcat concat) =>
        concat.Left.Accept(this).Concat(concat.Right.Accept(this));
}
