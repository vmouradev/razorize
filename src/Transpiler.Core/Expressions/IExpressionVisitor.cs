namespace Transpiler.Core.Expressions;

public interface IExpressionVisitor<TResult>
{
    TResult Visit<T>(Literal<T> literal);
    TResult Visit<T>(Reference<T> reference);
    TResult Visit(NumberText number);
    TResult Visit(DataText data);
    TResult Visit<T>(ConditionalExpression<T> conditional);
    TResult Visit(TextEquals equality);
    TResult Visit(TextConcat concat);
}
