using Transpiler.Core.Analysis;
using Transpiler.Core.Expressions;

namespace Transpiler.Core.Tests;

public class ConditionalExpressionTests
{
    [Fact]
    public void ButtonColorDependsOnlyOnActiveFlag()
    {
        var color = new ConditionalExpression<string>(
            new Reference<bool>("ativo"),
            new Literal<string>("green"),
            new Literal<string>("red"));

        Assert.Equal(["ativo"], color.Accept(new ReferenceCollector()));
    }

    [Fact]
    public void CollectsOccurrencesInBothBranchesIncludingNestedConditions()
    {
        var color = new ConditionalExpression<string>(
            new Reference<bool>("ativo"),
            new Reference<string>("padrao"),
            new ConditionalExpression<string>(
                new Reference<bool>("erro"),
                new Reference<string>("alerta"),
                new Reference<string>("padrao")));

        Assert.Equal(["ativo", "padrao", "erro", "alerta", "padrao"],
            color.Accept(new ReferenceCollector()));
    }

    [Fact]
    public void LiteralHasNoReferences()
    {
        Assert.Empty(new Literal<bool>(true).Accept(new ReferenceCollector()));
    }

    [Fact]
    public void RejectsBlankReferenceNames()
    {
        Assert.Throws<ArgumentException>(() => new Reference<string>(" "));
    }
}
