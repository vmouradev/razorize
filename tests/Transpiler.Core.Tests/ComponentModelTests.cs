using Transpiler.Core.Analysis;
using Transpiler.Core.Components;
using Transpiler.Core.Expressions;

namespace Transpiler.Core.Tests;

public sealed class ComponentModelTests
{
    private static SourceSpan Span(string source, int line = 1) => new(source, line, 1, line, 20);

    private static ComponentModel BuildActionButton(string source)
    {
        var span = Span(source);
        var labelExpr = new ConditionalExpression<string>(
            new Reference<bool>("isActive"),
            new Reference<string>("label"),
            new Literal<string>("Inativo"));

        return new ComponentModel(
            "action-button",
            "ActionButton",
            [
                new ComponentParameter("label", ComponentParameterKind.Text, true, AttributeValue.Absent.Instance, span),
                new ComponentParameter("isActive", ComponentParameterKind.Flag, false, new AttributeValue.Flag(false), span),
                new ComponentParameter("hint", ComponentParameterKind.Text, false, AttributeValue.Empty.Instance, span),
                new ComponentParameter("onPress", ComponentParameterKind.Event, false, AttributeValue.Absent.Instance, span)
            ],
            [
                new ElementNode(
                    "root-button",
                    "button",
                    ElementNamespace.Html,
                    [
                        new UiAttributeBinding("type", UiAttributeKind.Text, new AttributeValue.LiteralText("button"), span),
                        new UiAttributeBinding("title", UiAttributeKind.Text, new AttributeValue.TextExpression(labelExpr), span),
                        new UiAttributeBinding("aria-description", UiAttributeKind.Text, AttributeValue.Empty.Instance, span),
                        new UiAttributeBinding("data-tag", UiAttributeKind.Text, AttributeValue.Absent.Instance, span),
                        new UiAttributeBinding("disabled", UiAttributeKind.Flag, new AttributeValue.Flag(false), span)
                    ],
                    [new UiEvent("click", "onPress", span)],
                    [
                        new TextNode("prefix", "Acao: ", span),
                        new ExpressionNode("label-node", labelExpr, span),
                        new SlotNode("default-slot", "default", [], span)
                    ],
                    span)
            ],
            [],
            span);
    }

    [Fact]
    public void EquivalentComponentsFromTwoOriginsNormalizeToSameSemanticModel()
    {
        var reactModule = new ComponentModule([BuildActionButton("src/Button.tsx")], []);
        var vueModule = new ComponentModule([BuildActionButton("src/Button.vue")], []);

        Assert.True(ComponentEquivalence.AreEquivalent(reactModule, vueModule));
        Assert.Equal("src/Button.tsx", reactModule.Components[0].Span.Source);
        Assert.Equal("src/Button.vue", vueModule.Components[0].Span.Source);
    }

    [Fact]
    public void DistinguishesLiteralComputedAbsentEmptyAndFalseValues()
    {
        var span = Span("src/Button.tsx");
        var absent = AttributeValue.Absent.Instance;
        var empty = AttributeValue.Empty.Instance;
        var emptyLiteral = new AttributeValue.LiteralText(string.Empty);
        var falseFlag = new AttributeValue.Flag(false);
        var computedText = new AttributeValue.TextExpression(new Literal<string>(string.Empty));
        var computedFlag = new AttributeValue.FlagExpression(new Literal<bool>(false));

        Assert.NotEqual<AttributeValue>(absent, empty);
        Assert.NotEqual<AttributeValue>(empty, emptyLiteral);
        Assert.NotEqual<AttributeValue>(absent, falseFlag);
        Assert.NotEqual<AttributeValue>(empty, falseFlag);
        Assert.NotEqual<AttributeValue>(emptyLiteral, computedText);
        Assert.NotEqual<AttributeValue>(falseFlag, computedFlag);

        var withAbsent = new ComponentModel(
            "c1",
            "Badge",
            [],
            [
                new ElementNode(
                    "el",
                    "span",
                    ElementNamespace.Html,
                    [new UiAttributeBinding("data-x", UiAttributeKind.Text, absent, span)],
                    [],
                    [],
                    span)
            ],
            [],
            span);

        var withEmpty = new ComponentModel(
            "c1",
            "Badge",
            [],
            [
                new ElementNode(
                    "el",
                    "span",
                    ElementNamespace.Html,
                    [new UiAttributeBinding("data-x", UiAttributeKind.Text, empty, span)],
                    [],
                    [],
                    span)
            ],
            [],
            span);

        var withEmptyLiteral = new ComponentModel(
            "c1",
            "Badge",
            [],
            [
                new ElementNode(
                    "el",
                    "span",
                    ElementNamespace.Html,
                    [new UiAttributeBinding("data-x", UiAttributeKind.Text, emptyLiteral, span)],
                    [],
                    [],
                    span)
            ],
            [],
            span);

        Assert.False(ComponentEquivalence.AreEquivalent(withAbsent, withEmpty));
        Assert.False(ComponentEquivalence.AreEquivalent(withEmpty, withEmptyLiteral));
    }

    [Fact]
    public void CollectsReferencesAndPreservesOpaqueDiagnosticsAcrossTree()
    {
        var span = Span("src/Card.tsx", 12);
        var attrDiag = new UiDiagnostic("opaque-spread", "Dynamic spread cannot be statically expanded.", span);
        var nodeDiag = new UiDiagnostic("opaque-portal", "Portal target is dynamic.", span);
        var compDiag = new UiDiagnostic("opaque-hook", "Custom effect requires review.", span);
        var modDiag = new UiDiagnostic("opaque-css", "Unresolved media query.", span);

        var card = new ComponentModel(
            "card",
            "Card",
            [
                new ComponentParameter("title", ComponentParameterKind.Text, true, AttributeValue.Absent.Instance, span),
                new ComponentParameter("isOpen", ComponentParameterKind.Flag, false, new AttributeValue.Flag(true), span),
                new ComponentParameter("onClose", ComponentParameterKind.Event, false, AttributeValue.Absent.Instance, span)
            ],
            [
                new ElementNode(
                    "wrapper",
                    "section",
                    ElementNamespace.Html,
                    [
                        new UiAttributeBinding("hidden", UiAttributeKind.Flag, new AttributeValue.FlagExpression(new Reference<bool>("isOpen")), span),
                        new UiAttributeBinding("data-extra", UiAttributeKind.Text, new AttributeValue.Opaque(attrDiag), span)
                    ],
                    [new UiEvent("close", "onClose", span)],
                    [
                        new ExpressionNode("heading", new Reference<string>("title"), span),
                        new OpaqueNode("portal", nodeDiag, span)
                    ],
                    span)
            ],
            [compDiag],
            span);

        var module = new ComponentModule([card], [modDiag]);

        var references = new ComponentReferenceCollector().Collect(card).ToArray();
        Assert.Equal(["isOpen", "onClose", "title"], references);

        var diagnostics = new ComponentDiagnosticCollector().Collect(module).ToArray();
        Assert.Equal([modDiag, compDiag, attrDiag, nodeDiag], diagnostics);
    }

    [Fact]
    public void ValidatesComponentCompositionAndRejectsBrokenInvariants()
    {
        var span = Span("src/Form.tsx");
        var button = BuildActionButton("src/Button.tsx");
        var form = new ComponentModel(
            "form",
            "Form",
            [
                new ComponentParameter("submitLabel", ComponentParameterKind.Text, true, AttributeValue.Absent.Instance, span),
                new ComponentParameter("onSubmit", ComponentParameterKind.Event, false, AttributeValue.Absent.Instance, span)
            ],
            [
                new ComponentReferenceNode(
                    "submit-btn",
                    "action-button",
                    [
                        new UiAttributeBinding("label", UiAttributeKind.Text, new AttributeValue.TextExpression(new Reference<string>("submitLabel")), span),
                        new UiAttributeBinding("isActive", UiAttributeKind.Flag, new AttributeValue.Flag(true), span)
                    ],
                    [new UiEvent("onPress", "onSubmit", span)],
                    [],
                    span)
            ],
            [],
            span);

        var module = new ComponentModule([button, form], []);
        Assert.Equal(2, module.Components.Count);

        var missingTarget = new ComponentModel(
            "broken",
            "Broken",
            [],
            [new ComponentReferenceNode("ref-1", "does-not-exist", [], [], [], span)],
            [],
            span);
        var targetError = Assert.Throws<UiModelException>(() => new ComponentModule([missingTarget], []));
        Assert.Equal("unknown-reference", targetError.Code);

        var wrongAttrKind = new ComponentModel(
            "wrong",
            "Wrong",
            [],
            [
                new ComponentReferenceNode(
                    "ref-2",
                    "action-button",
                    [new UiAttributeBinding("isActive", UiAttributeKind.Text, new AttributeValue.LiteralText("yes"), span)],
                    [],
                    [],
                    span)
            ],
            [],
            span);
        var attrError = Assert.Throws<UiModelException>(() => new ComponentModule([button, wrongAttrKind], []));
        Assert.Equal("incompatible-attribute", attrError.Code);

        var duplicateNode = new ComponentModel(
            "dup",
            "Dup",
            [],
            [new TextNode("same", "a", span), new TextNode("same", "b", span)],
            [],
            span);
        var dupError = Assert.Throws<UiModelException>(() => new ComponentModule([duplicateNode], []));
        Assert.Equal("duplicate-id", dupError.Code);

        var htmlBooleanAsText = new ComponentModel(
            "html-bad",
            "HtmlBad",
            [],
            [
                new ElementNode(
                    "btn",
                    "button",
                    ElementNamespace.Html,
                    [new UiAttributeBinding("disabled", UiAttributeKind.Text, new AttributeValue.LiteralText("disabled"), span)],
                    [],
                    [],
                    span)
            ],
            [],
            span);
        var htmlError = Assert.Throws<UiModelException>(() => new ComponentModule([htmlBooleanAsText], []));
        Assert.Equal("incompatible-attribute", htmlError.Code);
    }

    [Fact]
    public void CoreAssemblyHasNoDependencyOnRazorJsxOrJson()
    {
        var assembly = typeof(ComponentModel).Assembly;
        string[] forbidden =
        [
            "Microsoft.AspNetCore",
            "Microsoft.JSInterop",
            "System.Text.Json"
        ];

        var referenced = assembly.GetReferencedAssemblies()
            .Select(item => item.Name ?? string.Empty)
            .ToArray();

        foreach (var prefix in forbidden)
        {
            Assert.DoesNotContain(referenced, name => name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase));
        }
    }
}
