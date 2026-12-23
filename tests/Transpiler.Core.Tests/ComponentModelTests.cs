using Transpiler.Core.Analysis;
using Transpiler.Core.Components;
using Transpiler.Core.Expressions;

namespace Transpiler.Core.Tests;

public sealed class ComponentModelTests
{
    [Fact]
    public void TypedTextCollectsParameterNamesAndComparesDataPaths()
    {
        var span = Span("Price.tsx");
        ComponentModule Build(Expression<string> expression) => new([new ComponentModel("price", "Price",
            [
                new ComponentParameter("amount", ComponentParameterKind.Number, true, AttributeValue.Absent.Instance, span),
                new ComponentParameter("user", ComponentParameterKind.Data, true, AttributeValue.Absent.Instance, span)
            ], [new ExpressionNode("value", expression, span)], [], span)], []);

        var module = Build(new TextConcat(new NumberText("amount"), new DataText("user", "profile.names.0")));
        Assert.Equal(["amount", "user"], new ComponentReferenceCollector().Collect(module.Components[0]));
        Assert.True(ComponentEquivalence.AreEquivalent(module,
            Build(new TextConcat(new NumberText("amount"), new DataText("user", "profile.names.0")))));
        Assert.False(ComponentEquivalence.AreEquivalent(module,
            Build(new TextConcat(new NumberText("amount"), new DataText("user", "profile.names.1")))));
        Assert.Throws<UiModelException>(() => Build(new NumberText("user")));
        Assert.Throws<UiModelException>(() => Build(new DataText("amount", "profile")));
        Assert.Throws<UiModelException>(() => Build(new DataText("missing", "profile")));
        Assert.Throws<UiModelException>(() => Build(new Reference<string>("amount")));
    }

    [Theory]
    [InlineData("")]
    [InlineData(".user")]
    [InlineData("user.")]
    [InlineData("profile..name")]
    [InlineData("profile.01")]
    [InlineData("profile.1000000")]
    [InlineData("profile.-1")]
    [InlineData("profile.é")]
    [InlineData("profile[0]")]
    public void DataTextRejectsInvalidSegments(string path) =>
        Assert.ThrowsAny<ArgumentException>(() => new DataText("user", path));

    [Fact]
    public void LocalToggleCapturesOnlyItsInitialParameterAndComparesStateAndTarget()
    {
        var span = Span("Toggle.tsx");
        ComponentModule Build(Expression<bool> initial, string target)
        {
            var button = new ElementNode("button", "button", ElementNamespace.Html, [],
                [new UiEvent("click", "", span, target)], [], span);
            return new ComponentModule([new ComponentModel("local", "Local",
                [new ComponentParameter("initial", ComponentParameterKind.Flag, true, AttributeValue.Absent.Instance, span)],
                [button], [], span, [new FlagState("active", initial, span), new FlagState("other", new Literal<bool>(false), span)])], []);
        }

        var initial = new Reference<bool>("initial");
        var module = Build(initial, "active");
        Assert.Equal(["initial"], new ComponentReferenceCollector().Collect(module.Components[0]));
        Assert.True(ComponentEquivalence.AreEquivalent(module, Build(initial, "active")));
        Assert.False(ComponentEquivalence.AreEquivalent(module, Build(initial, "other")));
        Assert.False(ComponentEquivalence.AreEquivalent(module, Build(new Literal<bool>(true), "active")));
        Assert.Throws<UiModelException>(() => Build(initial, "initial"));
        Assert.Throws<UiModelException>(() => Build(new Reference<bool>("other"), "active"));
    }

    [Fact]
    public void CompositionCollectsFreeReferencesAndDiagnosticsAndComparesBothBranches()
    {
        var span = Span("Rows.tsx");
        ComponentModule Build(string id, string fallback)
        {
            var row = new ElementNode("row", "li", ElementNamespace.Html, [], [],
                [
                    new ExpressionNode("value", new Reference<string>("item"), span),
                    new OpaqueNode("opaque", new UiDiagnostic("row", "Row", span), span)
                ], span);
            var list = new KeyedListNode(id, "rows", "item", [row], span);
            var condition = new ConditionalNode("if", new Reference<bool>("show"), [list],
                [new TextNode("empty", fallback, span)], span);
            return new ComponentModule([new ComponentModel("rows", "Rows",
                [
                    new ComponentParameter("show", ComponentParameterKind.Flag, true, AttributeValue.Absent.Instance, span),
                    new ComponentParameter("rows", ComponentParameterKind.TextList, true, AttributeValue.Absent.Instance, span)
                ], [condition], [], span)], []);
        }

        var module = Build("a", "Empty");
        Assert.Equal(["show", "rows"], new ComponentReferenceCollector().Collect(module.Components[0]));
        Assert.Equal("row", Assert.Single(new ComponentDiagnosticCollector().Collect(module)).Code);
        Assert.True(ComponentEquivalence.AreEquivalent(module, Build("b", "Empty")));
        Assert.False(ComponentEquivalence.AreEquivalent(module, Build("b", "None")));
    }

    [Fact]
    public void TextListCannotHaveScalarDefaultOrBeUsedAsText()
    {
        var span = Span("Rows.tsx");
        Assert.Throws<UiModelException>(() => new ComponentParameter("rows", ComponentParameterKind.TextList,
            false, AttributeValue.Empty.Instance, span));
        var rows = new ComponentParameter("rows", ComponentParameterKind.TextList, true, AttributeValue.Absent.Instance, span);
        var component = new ComponentModel("rows", "Rows", [rows],
            [new ExpressionNode("value", new Reference<string>("rows"), span)], [], span);
        Assert.Throws<UiModelException>(() => new ComponentModule([component], []));
    }

    [Fact]
    public void KeyedListRequiresOneElementOrComponent()
    {
        var span = Span("Rows.tsx");
        var root = new ComponentReferenceNode("row", "target", [], [], [], span);
        Assert.Single(new KeyedListNode("list", "rows", "row", [root], span).Content);
        Assert.Throws<UiModelException>(() => new KeyedListNode("list", "rows", "row", [], span));
        Assert.Throws<UiModelException>(() => new KeyedListNode("list", "rows", "row", [root, root], span));
        Assert.Throws<UiModelException>(() => new KeyedListNode("list", "rows", "row",
            [new TextNode("text", "value", span)], span));
    }

    private static SourceSpan Span(string source, int line = 1) => new(source, line, 1, line, 20);

    private static ComponentModel BuildActionButton(string source, string idPrefix = "btn")
    {
        var span = Span(source);
        var labelExpr = new ConditionalExpression<string>(
            new Reference<bool>("isActive"),
            new Reference<string>("label"),
            new Literal<string>("Inativo"));

        return new ComponentModel(
            $"{idPrefix}-action-button",
            "ActionButton",
            [
                new ComponentParameter("label", ComponentParameterKind.Text, true, AttributeValue.Absent.Instance, span),
                new ComponentParameter("isActive", ComponentParameterKind.Flag, false, new AttributeValue.Flag(false), span),
                new ComponentParameter("hint", ComponentParameterKind.Text, false, AttributeValue.Empty.Instance, span),
                new ComponentParameter("onPress", ComponentParameterKind.Event, false, AttributeValue.Absent.Instance, span)
            ],
            [
                new ElementNode(
                    $"{idPrefix}-root-button",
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
                        new TextNode($"{idPrefix}-prefix", "Acao: ", span),
                        new ExpressionNode($"{idPrefix}-label-node", labelExpr, span),
                        new SlotNode($"{idPrefix}-default-slot", "default", [], span)
                    ],
                    span)
            ],
            [],
            span);
    }

    [Fact]
    public void EquivalentComponentsFromTwoOriginsNormalizeToSameSemanticModel()
    {
        var reactSpan = Span("src/Form.tsx");
        var vueSpan = Span("src/Form.vue");

        var reactButton = BuildActionButton("src/Button.tsx", "tsx");
        var vueButton = BuildActionButton("src/Button.vue", "vue");

        var reactHost = new ComponentModel(
            "tsx-host",
            "Host",
            [],
            [
                new ComponentReferenceNode(
                    "tsx-ref",
                    reactButton.Id,
                    [new UiAttributeBinding("label", UiAttributeKind.Text, new AttributeValue.LiteralText("Salvar"), reactSpan)],
                    [],
                    [],
                    reactSpan)
            ],
            [],
            reactSpan);

        var vueHost = new ComponentModel(
            "vue-host",
            "Host",
            [],
            [
                new ComponentReferenceNode(
                    "vue-ref",
                    vueButton.Id,
                    [new UiAttributeBinding("label", UiAttributeKind.Text, new AttributeValue.LiteralText("Salvar"), vueSpan)],
                    [],
                    [],
                    vueSpan)
            ],
            [],
            vueSpan);

        var reactModule = new ComponentModule([reactButton, reactHost], []);
        var vueModule = new ComponentModule([vueButton, vueHost], []);

        Assert.True(ComponentEquivalence.AreEquivalent(reactModule, vueModule));
        Assert.Equal("src/Button.tsx", reactModule.Components[0].Span.Source);
        Assert.Equal("src/Button.vue", vueModule.Components[0].Span.Source);
    }

    [Fact]
    public void EquivalenceDistinguishesSwappedComponentReferenceTargets()
    {
        var span = Span("src/Panel.tsx");
        var leftA = new ComponentModel("a", "First", [], [], [], span);
        var leftB = new ComponentModel("b", "Second", [], [], [], span);
        var leftHost = new ComponentModel("c", "Host", [], [new ComponentReferenceNode("ref", "a", [], [], [], span)], [], span);

        var rightA = new ComponentModel("b", "First", [], [], [], span);
        var rightB = new ComponentModel("a", "Second", [], [], [], span);
        var rightHost = new ComponentModel("c", "Host", [], [new ComponentReferenceNode("ref", "a", [], [], [], span)], [], span);

        var leftModule = new ComponentModule([leftA, leftB, leftHost], []);
        var rightModule = new ComponentModule([rightA, rightB, rightHost], []);

        Assert.False(ComponentEquivalence.AreEquivalent(leftModule, rightModule));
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

        Assert.False(ComponentEquivalence.AreEquivalent(
            new ComponentModule([withAbsent], []),
            new ComponentModule([withEmpty], [])));
        Assert.False(ComponentEquivalence.AreEquivalent(
            new ComponentModule([withEmpty], []),
            new ComponentModule([withEmptyLiteral], [])));
    }

    [Fact]
    public void EquivalenceIgnoresOrderOfNamedParametersEventsAndNonOpaqueAttributes()
    {
        var span = Span("src/Order.tsx");
        var first = new ComponentModel(
            "a",
            "Control",
            [
                new ComponentParameter("title", ComponentParameterKind.Text, false, AttributeValue.Absent.Instance, span),
                new ComponentParameter("onClick", ComponentParameterKind.Event, false, AttributeValue.Absent.Instance, span),
                new ComponentParameter("onFocus", ComponentParameterKind.Event, false, AttributeValue.Absent.Instance, span)
            ],
            [
                new ElementNode(
                    "el-a",
                    "button",
                    ElementNamespace.Html,
                    [
                        new UiAttributeBinding("type", UiAttributeKind.Text, new AttributeValue.LiteralText("button"), span),
                        new UiAttributeBinding("title", UiAttributeKind.Text, new AttributeValue.TextExpression(new Reference<string>("title")), span),
                        new UiAttributeBinding("hidden", UiAttributeKind.Text, new AttributeValue.LiteralText("until-found"), span)
                    ],
                    [
                        new UiEvent("click", "onClick", span),
                        new UiEvent("focus", "onFocus", span)
                    ],
                    [],
                    span)
            ],
            [],
            span);

        var second = new ComponentModel(
            "b",
            "Control",
            [
                new ComponentParameter("onFocus", ComponentParameterKind.Event, false, AttributeValue.Absent.Instance, span),
                new ComponentParameter("title", ComponentParameterKind.Text, false, AttributeValue.Absent.Instance, span),
                new ComponentParameter("onClick", ComponentParameterKind.Event, false, AttributeValue.Absent.Instance, span)
            ],
            [
                new ElementNode(
                    "el-b",
                    "button",
                    ElementNamespace.Html,
                    [
                        new UiAttributeBinding("hidden", UiAttributeKind.Text, new AttributeValue.LiteralText("until-found"), span),
                        new UiAttributeBinding("title", UiAttributeKind.Text, new AttributeValue.TextExpression(new Reference<string>("title")), span),
                        new UiAttributeBinding("type", UiAttributeKind.Text, new AttributeValue.LiteralText("button"), span)
                    ],
                    [
                        new UiEvent("focus", "onFocus", span),
                        new UiEvent("click", "onClick", span)
                    ],
                    [],
                    span)
            ],
            [],
            span);

        Assert.True(ComponentEquivalence.AreEquivalent(
            new ComponentModule([first], []),
            new ComponentModule([second], [])));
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
                    button.Id,
                    [
                        new UiAttributeBinding("label", UiAttributeKind.Text, new AttributeValue.TextExpression(new Reference<string>("submitLabel")), span),
                        new UiAttributeBinding("isActive", UiAttributeKind.Flag, new AttributeValue.Flag(true), span),
                        new UiAttributeBinding("rest", UiAttributeKind.Text, new AttributeValue.Opaque(new UiDiagnostic("opaque-spread", "Dynamic spread.", span)), span),
                        new UiAttributeBinding("onPress", UiAttributeKind.Text, new AttributeValue.Opaque(new UiDiagnostic("opaque-handler", "Inline handler.", span)), span)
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
                    button.Id,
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

        var controlsAsText = new ComponentModel(
            "video-bad",
            "VideoBad",
            [],
            [
                new ElementNode(
                    "vid",
                    "video",
                    ElementNamespace.Html,
                    [new UiAttributeBinding("controls", UiAttributeKind.Text, new AttributeValue.LiteralText("false"), span)],
                    [],
                    [],
                    span)
            ],
            [],
            span);
        Assert.Equal("incompatible-attribute", Assert.Throws<UiModelException>(() => new ComponentModule([controlsAsText], [])).Code);

        var caseDuplicateHtmlAttr = new ComponentModel(
            "html-dup",
            "HtmlDup",
            [],
            [
                new ElementNode(
                    "btn",
                    "button",
                    ElementNamespace.Html,
                    [
                        new UiAttributeBinding("disabled", UiAttributeKind.Flag, new AttributeValue.Flag(true), span),
                        new UiAttributeBinding("Disabled", UiAttributeKind.Flag, new AttributeValue.Flag(false), span)
                    ],
                    [],
                    [],
                    span)
            ],
            [],
            span);
        Assert.Equal("duplicate-id", Assert.Throws<UiModelException>(() => new ComponentModule([caseDuplicateHtmlAttr], [])).Code);

        var cyclicDefaults = new ComponentModel(
            "cyclic",
            "Cyclic",
            [
                new ComponentParameter("a", ComponentParameterKind.Text, false, new AttributeValue.TextExpression(new Reference<string>("b")), span),
                new ComponentParameter("b", ComponentParameterKind.Text, false, new AttributeValue.TextExpression(new Reference<string>("a")), span)
            ],
            [],
            [],
            span);
        Assert.Equal("incompatible-attribute", Assert.Throws<UiModelException>(() => new ComponentModule([cyclicDefaults], [])).Code);

        var missingRequiredProp = new ComponentModel(
            "missing-req",
            "MissingReq",
            [],
            [
                new ComponentReferenceNode(
                    "ref-req",
                    button.Id,
                    [new UiAttributeBinding("label", UiAttributeKind.Text, AttributeValue.Absent.Instance, span)],
                    [],
                    [],
                    span)
            ],
            [],
            span);
        Assert.Equal("incompatible-attribute", Assert.Throws<UiModelException>(() => new ComponentModule([button, missingRequiredProp], [])).Code);

        Assert.Throws<InvalidCastException>(() => ((ComponentModel[])module.Components)[0] = form);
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
