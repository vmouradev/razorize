using System.Text;
using Transpiler.Core.Analysis;
using Transpiler.Core.Components;
using Transpiler.Core.Expressions;

namespace Transpiler.Json.Tests;

public sealed class ComponentReaderTests
{
    private static string StructuredDocument() => $$$"""
        {
          "componentSchemaVersion":1,"expressionSchemaVersion":1,"diagnostics":[],
          "components":[{"id":"price","exportName":"Price","span":{{{SpanJson()}}},"diagnostics":[],
            "parameters":[
              {"name":"amount","kind":"number","isRequired":true,"defaultValue":{"kind":"absent"},"span":{{{SpanJson()}}}},
              {"name":"user","kind":"data","isRequired":true,"defaultValue":{"kind":"absent"},"span":{{{SpanJson()}}}}
            ],
            "content":[{"kind":"expression","id":"price","span":{{{SpanJson()}}},"expression":{
              "kind":"concat","left":{"kind":"number-text","name":"amount"},
              "right":{"kind":"data-text","name":"user","path":"profile.names.0"}
            }}]
          }]
        }
        """;

    [Fact]
    public void ReadsNumberAndDataAsText()
    {
        var component = Assert.Single(Read(StructuredDocument()).Module.Components);
        var concat = Assert.IsType<TextConcat>(Assert.IsType<ExpressionNode>(Assert.Single(component.Content)).Expression);
        Assert.Equal(new NumberText("amount"), concat.Left);
        Assert.Equal(new DataText("user", "profile.names.0"), concat.Right);
    }

    [Theory]
    [InlineData("profile.names.0", "profile..0", "structure", ".right.path")]
    [InlineData("\"number\"", "\"text\"", "type", ".left")]
    [InlineData("\"data\"", "\"number\"", "type", ".right")]
    [InlineData("\"user\",\"path\"", "\"missing\",\"path\"", "unknown-reference", ".right")]
    public void RejectsInvalidTypedText(string original, string replacement, string code, string suffix)
    {
        var error = Assert.Throws<ComponentReadException>(() => Read(StructuredDocument().Replace(original, replacement)));
        Assert.Equal(code, error.Code);
        Assert.EndsWith(suffix, error.Path);
    }

    private static string ToggleDocument() => $$$"""
        {
          "componentSchemaVersion":1,"expressionSchemaVersion":1,"diagnostics":[],
          "components":[{"id":"toggle","exportName":"Toggle","span":{{{SpanJson()}}},"diagnostics":[],
            "parameters":[
              {"name":"change","kind":"flag-event","isRequired":true,"defaultValue":{"kind":"absent"},"span":{{{SpanJson()}}}},
              {"name":"value","kind":"flag","isRequired":true,"defaultValue":{"kind":"absent"},"span":{{{SpanJson()}}}}
            ],
            "states":[{"name":"active","initial":{"kind":"reference","name":"value"},"span":{{{SpanJson()}}}}],
            "content":[{"kind":"conditional","id":"if","span":{{{SpanJson()}}},
              "condition":{"kind":"reference","name":"active"},"whenFalse":[],
              "whenTrue":[{"kind":"element","id":"button","tagName":"button","namespace":"html","attributes":[],
                "events":[{"name":"click","handlerParameter":"change","toggle":"value","span":{{{SpanJson()}}}}],
                "span":{{{SpanJson()}}},"children":[]}]
            }]
          }]
        }
        """;

    [Fact]
    public void ReadsFlagStateAndControlledAndLocalToggles()
    {
        var json = ToggleDocument();
        var component = Assert.Single(Read(json).Module.Components);
        Assert.Equal(["value", "change", "value"], new ComponentReferenceCollector().Collect(component));
        var local = json.Replace("\"change\",\"toggle\":\"value\"", "\"\",\"toggle\":\"active\"");
        Assert.Equal(["value"], new ComponentReferenceCollector().Collect(Read(local).Module.Components[0]));
        var notifying = json.Replace("\"toggle\":\"value\"", "\"toggle\":\"active\"");
        Assert.Equal(["value", "change"], new ComponentReferenceCollector().Collect(Read(notifying).Module.Components[0]));
    }

    [Theory]
    [InlineData("\"toggle\":\"value\",", "")]
    [InlineData("\"flag-event\"", "\"event\"")]
    [InlineData("\"active\"", "\"value\"")]
    [InlineData("\"handlerParameter\":\"change\"", "\"handlerParameter\":\"\"")]
    public void RejectsInvalidToggleBinding(string original, string replacement) =>
        Assert.Throws<ComponentReadException>(() => Read(ToggleDocument().Replace(original, replacement)));

    [Theory]
    [InlineData("event", true)]
    [InlineData("flag-event", false)]
    public void ComponentEventTogglesStateOnlyWithoutPayload(string kind, bool isAccepted)
    {
        var json = $$$"""
            {
              "componentSchemaVersion":1,"expressionSchemaVersion":1,"diagnostics":[],
              "components":[
                {"id":"child","exportName":"Child","span":{{{SpanJson()}}},"diagnostics":[],"content":[],
                  "parameters":[{"name":"onToggle","kind":"{{{kind}}}","isRequired":false,"defaultValue":{"kind":"absent"},"span":{{{SpanJson()}}}}]},
                {"id":"parent","exportName":"Parent","span":{{{SpanJson()}}},"diagnostics":[],"parameters":[],
                  "states":[{"name":"open","initial":{"kind":"literal","value":false},"span":{{{SpanJson()}}}}],
                  "content":[{"kind":"component","id":"ref","targetComponentId":"child","attributes":[],"children":[],"span":{{{SpanJson()}}},
                    "events":[{"name":"onToggle","handlerParameter":"","toggle":"open","span":{{{SpanJson()}}}}]}]}
              ]
            }
            """;
        if (isAccepted)
        {
            Assert.Equal(2, Read(json).Module.Components.Count);
        }
        else
        {
            Assert.Throws<ComponentReadException>(() => Read(json));
        }
    }

    private static string MotionDocument() => ToggleDocument().Replace("\"handlerParameter\":\"change\",\"toggle\":\"value\"",
        "\"handlerParameter\":\"\",\"animations\":[{\"targetElementId\":\"button\",\"keyframes\":[{\"opacity\":0}],"
        + "\"timing\":{\"duration\":200},\"isMotionReducible\":true,\"span\":" + SpanJson() + "}]");

    [Fact]
    public void ReadsAnimationOfAnElementWithoutStateOrCallback()
    {
        var component = Assert.Single(Read(MotionDocument()).Module.Components);
        Assert.Equal(["button"], component.AnimatedElements);
    }

    [Theory]
    [InlineData("\"targetElementId\":\"button\"", "\"targetElementId\":\"if\"")]
    [InlineData("\"targetElementId\":\"button\"", "\"targetElementId\":\"missing\"")]
    [InlineData("[{\"opacity\":0}]", "\"fade\"")]
    [InlineData("{\"duration\":200}", "200")]
    [InlineData("\"isMotionReducible\":true", "\"isMotionReducible\":1")]
    public void RejectsInvalidAnimation(string original, string replacement) =>
        Assert.Throws<ComponentReadException>(() => Read(MotionDocument().Replace(original, replacement)));

    [Fact]
    public void RejectsAnimationOfARepeatedElement()
    {
        var json = RowsDocument().Replace("\"attributes\":[],\"events\":[]",
            "\"attributes\":[],\"events\":[{\"name\":\"click\",\"handlerParameter\":\"\",\"span\":" + SpanJson()
            + ",\"animations\":[{\"targetElementId\":\"li\",\"keyframes\":[{\"opacity\":0}],\"timing\":{\"duration\":1},"
            + "\"isMotionReducible\":false,\"span\":" + SpanJson() + "}]}]");
        Assert.Equal("unknown-reference", Assert.Throws<ComponentReadException>(() => Read(json)).Code);
    }

    private static string GestureDocument() => $$$"""
        {
          "componentSchemaVersion":1,"expressionSchemaVersion":1,"diagnostics":[],
          "components":[{"id":"slider","exportName":"Slider","span":{{{SpanJson()}}},"diagnostics":[],
            "parameters":[{"name":"onDrop","kind":"event","isRequired":false,"defaultValue":{"kind":"absent"},"span":{{{SpanJson()}}}}],
            "content":[{"kind":"element","id":"track","tagName":"div","namespace":"html","attributes":[],"events":[],"span":{{{SpanJson()}}},
              "children":[{"kind":"element","id":"thumb","tagName":"span","namespace":"html","attributes":[],"events":[],"span":{{{SpanJson()}}},"children":[],
                "gesture":{"configuration":{"values":{},"style":{},"drag":{"elastic":0.2}},"containerElementId":"track",
                  "events":[{"name":"end","handlerParameter":"onDrop","span":{{{SpanJson()}}}}],"span":{{{SpanJson()}}}}}]}]
          }]
        }
        """;

    [Fact]
    public void ReadsGestureWithContainerAndDropEvent()
    {
        var element = Assert.Single(Assert.Single(Read(GestureDocument()).Module.Components).MovingElements);
        Assert.Equal(("thumb", "track", "end"),
            (element.Id, element.Gesture!.ContainerElementId, Assert.Single(element.Gesture.Events).Name));
        Assert.Contains("\"elastic\":0.2", element.Gesture.Configuration);
    }

    [Theory]
    [InlineData("\"containerElementId\":\"track\"", "\"containerElementId\":\"missing\"")]
    [InlineData("\"name\":\"end\"", "\"name\":\"move\"")]
    [InlineData("\"handlerParameter\":\"onDrop\"", "\"handlerParameter\":\"missing\"")]
    [InlineData("{\"values\":{},\"style\":{},\"drag\":{\"elastic\":0.2}}", "\"drag\"")]
    [InlineData("\"containerElementId\"", "\"container\"")]
    public void RejectsInvalidGesture(string original, string replacement) =>
        Assert.Throws<ComponentReadException>(() => Read(GestureDocument().Replace(original, replacement)));

    [Theory]
    [InlineData("\"attributes\":[],\"events\":[]", "\"attributes\":[],\"events\":[],")]
    [InlineData("\"id\":\"button\",", "\"id\":\"button\",")]
    public void RejectsGestureOfAnElementThatCanLeaveThePage(string original, string replacement)
    {
        var gesture = "\"gesture\":{\"configuration\":{},\"events\":[],\"span\":" + SpanJson() + "}";
        var isRepeated = replacement.EndsWith("],", StringComparison.Ordinal);
        var json = isRepeated ? RowsDocument().Replace(original, replacement + gesture) : ToggleDocument().Replace(original, replacement + gesture + ",");
        Assert.Equal("unknown-reference", Assert.Throws<ComponentReadException>(() => Read(json)).Code);
    }

    private static string RowsDocument() => $$$"""
        {
          "componentSchemaVersion":1,"expressionSchemaVersion":1,"diagnostics":[],
          "components":[{"id":"rows","exportName":"Rows","span":{{{SpanJson()}}},"diagnostics":[],
            "parameters":[
              {"name":"rows","kind":"text-list","isRequired":true,"defaultValue":{"kind":"absent"},"span":{{{SpanJson()}}}},
              {"name":"show","kind":"flag","isRequired":true,"defaultValue":{"kind":"absent"},"span":{{{SpanJson()}}}}
            ],
            "content":[{"kind":"conditional","id":"if","span":{{{SpanJson()}}},
              "condition":{"kind":"reference","name":"show"},"whenFalse":[],
              "whenTrue":[{"kind":"keyed-list","id":"list","items":"rows","item":"row","span":{{{SpanJson()}}},
                "content":[{"kind":"element","id":"li","tagName":"li","namespace":"html","attributes":[],"events":[],
                  "span":{{{SpanJson()}}},"children":[
                    {"kind":"expression","id":"value","expression":{"kind":"reference","name":"row"},"span":{{{SpanJson()}}}}
                  ]}]
              }]
            }]
          }]
        }
        """;

    [Fact]
    public void ReadsScopedListInsideConditional()
    {
        var component = Assert.Single(Read(RowsDocument()).Module.Components);
        Assert.Equal(["show", "rows"], new ComponentReferenceCollector().Collect(component));
    }

    [Theory]
    [InlineData("\"items\":\"rows\"", "\"items\":\"show\"", ".items")]
    [InlineData("\"item\":\"row\"", "\"item\":\"show\"", ".item")]
    [InlineData("\"name\":\"row\"", "\"name\":\"rows\"", ".expression")]
    [InlineData("\"id\":\"li\"", "\"id\":\"if\"", ".id")]
    [InlineData("\"whenFalse\":[]", "\"whenFalse\":[{\"kind\":\"expression\",\"id\":\"x\",\"expression\":{\"kind\":\"reference\",\"name\":\"row\"},\"span\":SPAN}]", ".expression")]
    public void RejectsInvalidComposition(string original, string replacement, string suffix)
    {
        var json = RowsDocument().Replace(original, replacement.Replace("SPAN", SpanJson()));
        Assert.EndsWith(suffix, Assert.Throws<ComponentReadException>(() => Read(json)).Path);
    }

    private static ComponentDocument Read(string json) =>
        ComponentReader.Read(Encoding.UTF8.GetBytes(json));

    private static string SpanJson(string source = "src/Button.tsx", int line = 1) =>
        $$"""{"source":"{{source}}","startLine":{{line}},"startColumn":1,"endLine":{{line}},"endColumn":24}""";

    private static string ValidButtonDocument(string source = "src/Button.tsx", string idPrefix = "tsx") => $$$"""
        {
          "componentSchemaVersion": 1,
          "expressionSchemaVersion": 1,
          "diagnostics": [
            {"code":"opaque-theme","message":"CSS custom media query kept opaque.","span":{{{SpanJson(source, 1)}}}}
          ],
          "components": [
            {
              "id": "{{{idPrefix}}}-icon",
              "exportName": "Icon",
              "parameters": [
                {"name":"name","kind":"text","isRequired":true,"defaultValue":{"kind":"absent"},"span":{{{SpanJson(source, 2)}}}}
              ],
              "content": [
                {
                  "kind": "element",
                  "id": "{{{idPrefix}}}-svg-root",
                  "tagName": "svg",
                  "namespace": "svg",
                  "attributes": [
                    {"name":"data-icon","kind":"text","value":{"kind":"text-expression","expression":{"kind":"reference","name":"name"}},"span":{{{SpanJson(source, 3)}}}}
                  ],
                  "events": [],
                  "children": [],
                  "span": {{{SpanJson(source, 3)}}}
                }
              ],
              "diagnostics": [],
              "span": {{{SpanJson(source, 2)}}}
            },
            {
              "id": "{{{idPrefix}}}-action-button",
              "exportName": "ActionButton",
              "parameters": [
                {"name":"label","kind":"text","isRequired":true,"defaultValue":{"kind":"absent"},"span":{{{SpanJson(source, 5)}}}},
                {"name":"isDisabled","kind":"flag","isRequired":false,"defaultValue":{"kind":"literal-flag","value":false},"span":{{{SpanJson(source, 6)}}}},
                {"name":"onPress","kind":"event","isRequired":false,"defaultValue":{"kind":"absent"},"span":{{{SpanJson(source, 7)}}}}
              ],
              "content": [
                {
                  "kind": "element",
                  "id": "{{{idPrefix}}}-btn",
                  "tagName": "button",
                  "namespace": "html",
                  "attributes": [
                    {"name":"type","kind":"text","value":{"kind":"literal-text","value":"button"},"span":{{{SpanJson(source, 8)}}}},
                    {"name":"title","kind":"text","value":{"kind":"empty"},"span":{{{SpanJson(source, 8)}}}},
                    {"name":"data-extra","kind":"text","value":{"kind":"absent"},"span":{{{SpanJson(source, 8)}}}},
                    {"name":"disabled","kind":"flag","value":{"kind":"flag-expression","expression":{"kind":"reference","name":"isDisabled"}},"span":{{{SpanJson(source, 8)}}}},
                    {"name":"data-raw","kind":"text","value":{"kind":"opaque","diagnostic":{"code":"opaque-spread","message":"Spread kept opaque.","span":{{{SpanJson(source, 8)}}}}},"span":{{{SpanJson(source, 8)}}}}
                  ],
                  "events": [
                    {"name":"click","handlerParameter":"onPress","span":{{{SpanJson(source, 9)}}}}
                  ],
                  "children": [
                    {"kind":"component","id":"{{{idPrefix}}}-icon-ref","targetComponentId":"{{{idPrefix}}}-icon","attributes":[{"name":"name","kind":"text","value":{"kind":"literal-text","value":"check"},"span":{{{SpanJson(source, 10)}}}},{"name":"rest","kind":"text","value":{"kind":"opaque","diagnostic":{"code":"opaque-comp-spread","message":"Component spread kept opaque.","span":{{{SpanJson(source, 10)}}}}},"span":{{{SpanJson(source, 10)}}}}],"events":[],"children":[],"span":{{{SpanJson(source, 10)}}}},
                    {"kind":"text","id":"{{{idPrefix}}}-txt-prefix","text":"Enviar: ","span":{{{SpanJson(source, 11)}}}},
                    {"kind":"expression","id":"{{{idPrefix}}}-txt-label","expression":{"kind":"conditional","condition":{"kind":"reference","name":"isDisabled"},"whenTrue":{"kind":"literal","value":"Bloqueado"},"whenFalse":{"kind":"reference","name":"label"}},"span":{{{SpanJson(source, 12)}}}},
                    {"kind":"slot","id":"{{{idPrefix}}}-slot-default","name":"default","fallback":[],"span":{{{SpanJson(source, 13)}}}},
                    {"kind":"opaque","id":"{{{idPrefix}}}-opaque-child","diagnostic":{"code":"opaque-hook","message":"Unknown hook call.","span":{{{SpanJson(source, 14)}}}},"span":{{{SpanJson(source, 14)}}}}
                  ],
                  "span": {{{SpanJson(source, 8)}}}
                }
              ],
              "diagnostics": [],
              "span": {{{SpanJson(source, 5)}}}
            }
          ]
        }
        """;

    [Fact]
    public void ReadsVersionedComponentDocumentAndMatchesEquivalentOrigin()
    {
        var reactDoc = Read(ValidButtonDocument("src/Button.tsx", "tsx"));
        var vueDoc = Read(ValidButtonDocument("src/Button.vue", "vue"));

        Assert.Equal(1, reactDoc.ComponentSchemaVersion);
        Assert.Equal(1, reactDoc.ExpressionSchemaVersion);
        Assert.Equal(2, reactDoc.Module.Components.Count);
        Assert.True(ComponentEquivalence.AreEquivalent(reactDoc.Module, vueDoc.Module));

        var button = reactDoc.Module.Components[1];
        var element = Assert.IsType<ElementNode>(button.Content[0]);
        Assert.Equal(
            ["type", "title", "data-extra", "disabled", "data-raw"],
            element.Attributes.Select(item => item.Name));
        Assert.IsType<AttributeValue.LiteralText>(element.Attributes[0].Value);
        Assert.IsType<AttributeValue.Empty>(element.Attributes[1].Value);
        Assert.IsType<AttributeValue.Absent>(element.Attributes[2].Value);
        Assert.IsType<AttributeValue.FlagExpression>(element.Attributes[3].Value);
        Assert.IsType<AttributeValue.Opaque>(element.Attributes[4].Value);

        var diagnostics = new ComponentDiagnosticCollector().Collect(reactDoc.Module).Select(item => item.Code).ToArray();
        Assert.Equal(["opaque-theme", "opaque-spread", "opaque-comp-spread", "opaque-hook"], diagnostics);
    }

    [Fact]
    public void ExpressionV1ContractRemainsAcceptedAlongsideComponentContract()
    {
        var exprJson = """{"schemaVersion":1,"parameters":{"ready":"boolean"},"resultType":"boolean","expression":{"kind":"reference","name":"ready"}}""";
        var doc = ExpressionReader.Read(Encoding.UTF8.GetBytes(exprJson));
        Assert.Equal(new Reference<bool>("ready"), Assert.IsType<ExpressionDocument.Flag>(doc).Root);
    }

    [Theory]
    [InlineData(2, 1, "$.componentSchemaVersion")]
    [InlineData(0, 1, "$.componentSchemaVersion")]
    [InlineData(1, 2, "$.expressionSchemaVersion")]
    public void RejectsUnrecognizedSchemaVersions(int componentVersion, int expressionVersion, string expectedPath)
    {
        var json = $$"""
            {
              "componentSchemaVersion": {{componentVersion}},
              "expressionSchemaVersion": {{expressionVersion}},
              "diagnostics": [],
              "components": []
            }
            """;

        AssertError(json, "unsupported-version", expectedPath);
    }

    [Fact]
    public void RejectsDuplicateIdentities()
    {
        var duplicateNodeJson = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "diagnostics": [],
              "components": [
                {
                  "id": "c1",
                  "exportName": "Card",
                  "parameters": [],
                  "content": [
                    {"kind":"text","id":"n1","text":"a","span":{{{SpanJson()}}}},
                    {"kind":"text","id":"n1","text":"b","span":{{{SpanJson()}}}}
                  ],
                  "diagnostics": [],
                  "span": {{{SpanJson()}}}
                }
              ]
            }
            """;
        AssertError(duplicateNodeJson, "duplicate-id", "$.components[0].content[1].id");

        var duplicateComponentJson = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "diagnostics": [],
              "components": [
                {"id":"same","exportName":"A","parameters":[],"content":[],"diagnostics":[],"span":{{{SpanJson()}}}},
                {"id":"same","exportName":"B","parameters":[],"content":[],"diagnostics":[],"span":{{{SpanJson()}}}}
              ]
            }
            """;
        AssertError(duplicateComponentJson, "duplicate-id", "$.components[1].id");
    }

    [Fact]
    public void RejectsReferencesWithoutTarget()
    {
        var missingComponentJson = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "diagnostics": [],
              "components": [
                {
                  "id": "c1",
                  "exportName": "Card",
                  "parameters": [],
                  "content": [
                    {"kind":"component","id":"ref1","targetComponentId":"missing","attributes":[],"events":[],"children":[],"span":{{{SpanJson()}}}}
                  ],
                  "diagnostics": [],
                  "span": {{{SpanJson()}}}
                }
              ]
            }
            """;
        AssertError(missingComponentJson, "unknown-reference", "$.components[0].content[0].targetComponentId");

        var missingEventHandlerJson = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "diagnostics": [],
              "components": [
                {
                  "id": "c1",
                  "exportName": "Card",
                  "parameters": [],
                  "content": [
                    {
                      "kind": "element",
                      "id": "el1",
                      "tagName": "button",
                      "namespace": "html",
                      "attributes": [],
                      "events": [{"name":"click","handlerParameter":"onMissing","span":{{{SpanJson()}}}}],
                      "children": [],
                      "span": {{{SpanJson()}}}
                    }
                  ],
                  "diagnostics": [],
                  "span": {{{SpanJson()}}}
                }
              ]
            }
            """;
        AssertError(missingEventHandlerJson, "unknown-reference", "$.components[0].content[0].events[0].handlerParameter");

        var missingExpressionParamJson = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "diagnostics": [],
              "components": [
                {
                  "id": "c1",
                  "exportName": "Card",
                  "parameters": [],
                  "content": [
                    {"kind":"expression","id":"e1","expression":{"kind":"reference","name":"missing"},"span":{{{SpanJson()}}}}
                  ],
                  "diagnostics": [],
                  "span": {{{SpanJson()}}}
                }
              ]
            }
            """;
        AssertError(missingExpressionParamJson, "unknown-reference", "$.components[0].content[0].expression");
    }

    [Fact]
    public void RejectsIncompatibleAttributesAndNeverEchoesSensitiveLiterals()
    {
        var wrongKindValueJson = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "diagnostics": [],
              "components": [
                {
                  "id": "c1",
                  "exportName": "Card",
                  "parameters": [],
                  "content": [
                    {
                      "kind": "element",
                      "id": "el1",
                      "tagName": "button",
                      "namespace": "html",
                      "attributes": [
                        {"name":"disabled","kind":"flag","value":{"kind":"literal-text","value":"secret-token-value"},"span":{{{SpanJson()}}}}
                      ],
                      "events": [],
                      "children": [],
                      "span": {{{SpanJson()}}}
                    }
                  ],
                  "diagnostics": [],
                  "span": {{{SpanJson()}}}
                }
              ]
            }
            """;

        var error = Assert.Throws<ComponentReadException>(() => Read(wrongKindValueJson));
        Assert.Equal("incompatible-attribute", error.Code);
        Assert.Equal("$.components[0].content[0].attributes[0]", error.Path);
        Assert.DoesNotContain("secret-token-value", error.ToString(), StringComparison.Ordinal);

        var htmlBooleanAsTextJson = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "diagnostics": [],
              "components": [
                {
                  "id": "c1",
                  "exportName": "Card",
                  "parameters": [],
                  "content": [
                    {
                      "kind": "element",
                      "id": "el1",
                      "tagName": "button",
                      "namespace": "html",
                      "attributes": [
                        {"name":"disabled","kind":"text","value":{"kind":"literal-text","value":"true"},"span":{{{SpanJson()}}}}
                      ],
                      "events": [],
                      "children": [],
                      "span": {{{SpanJson()}}}
                    }
                  ],
                  "diagnostics": [],
                  "span": {{{SpanJson()}}}
                }
              ]
            }
            """;
        AssertError(htmlBooleanAsTextJson, "incompatible-attribute", "$.components[0].content[0].attributes[0]");
    }

    [Fact]
    public void RejectsDuplicateJsonKeysInvalidSpansAndExtraFields()
    {
        AssertError("""{"componentSchemaVersion":1,"componentSchemaVersion":1}""", "duplicate", "$.componentSchemaVersion");
        AssertError("""{"componentSchemaVersion":1,"expressionSchemaVersion":1,"diagnostics":[],"components":[],"extra":true}""", "structure", "$.extra");

        var invertedSpanJson = """
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "diagnostics": [],
              "components": [
                {
                  "id": "c1",
                  "exportName": "Card",
                  "parameters": [],
                  "content": [],
                  "diagnostics": [],
                  "span": {"source":"a.tsx","startLine":5,"startColumn":10,"endLine":5,"endColumn":4}
                }
              ]
            }
            """;
        AssertError(invertedSpanJson, "structure", "$.components[0].span");
    }

    [Fact]
    public void EnforcesMaximumJsonDepthOnNestedElements()
    {
        var inner = $$$"""{"kind":"text","id":"leaf","text":"ok","span":{{{SpanJson()}}}}""";
        for (var i = 0; i < 50; i++)
        {
            inner = $$$"""{"kind":"element","id":"n{{{i}}}","tagName":"div","namespace":"html","attributes":[],"events":[],"children":[{{{inner}}}],"span":{{{SpanJson()}}}}""";
        }

        var deepJson = $$$"""{"componentSchemaVersion":1,"expressionSchemaVersion":1,"diagnostics":[],"components":[{"id":"c1","exportName":"Deep","parameters":[],"content":[{{{inner}}}],"diagnostics":[],"span":{{{SpanJson()}}}}]}""";
        var error = Assert.Throws<ComponentReadException>(() => Read(deepJson));
        Assert.Equal("depth", error.Code);
    }

    [Fact]
    public void ReadsImportedSymbolsAndRejectsDuplicateLocalImportNames()
    {
        var withImports = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "imports": [
                {"localName":"Icon","importedName":"default","specifier":"./icon","kind":"default","isTypeOnly":false,"span":{{{SpanJson()}}}},
                {"localName":"Pill","importedName":"Badge","specifier":"./ui","kind":"named","isTypeOnly":false,"span":{{{SpanJson()}}}},
                {"localName":"$","importedName":"default","specifier":"jquery","kind":"default","isTypeOnly":false,"span":{{{SpanJson()}}}}
              ],
              "diagnostics": [],
              "components": []
            }
            """;

        var document = Read(withImports);
        Assert.Equal(3, document.Module.Imports.Count);
        Assert.Equal(ImportBindingKind.Default, document.Module.Imports[0].Kind);
        Assert.Equal("Badge", document.Module.Imports[1].ImportedName);
        Assert.Equal("$", document.Module.Imports[2].LocalName);

        var duplicateImports = $$$"""
            {
              "componentSchemaVersion": 1,
              "expressionSchemaVersion": 1,
              "imports": [
                {"localName":"Icon","importedName":"default","specifier":"./icon","kind":"default","isTypeOnly":false,"span":{{{SpanJson()}}}},
                {"localName":"Icon","importedName":"Icon","specifier":"./other","kind":"named","isTypeOnly":false,"span":{{{SpanJson()}}}}
              ],
              "diagnostics": [],
              "components": []
            }
            """;
        AssertError(duplicateImports, "duplicate-id", "$.imports[1].localName");
    }

    private static void AssertError(string json, string code, string path)
    {
        var error = Assert.Throws<ComponentReadException>(() => Read(json));
        Assert.Equal(code, error.Code);
        Assert.Equal(path, error.Path);
    }
}
