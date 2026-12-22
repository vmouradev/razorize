using System.Text;
using Transpiler.Core.Analysis;
using Transpiler.Core.Expressions;

namespace Transpiler.Json.Tests;

public sealed class ExpressionReaderTests
{
    private static ExpressionDocument Read(string json) => ExpressionReader.Read(Encoding.UTF8.GetBytes(json));

    private static string Document(string node, string parameters = "{}", string type = "string") =>
        $$"""{"schemaVersion":1,"parameters":{{parameters}},"resultType":"{{type}}","expression":{{node}} }""";

    [Fact]
    public void ReadsNestedBranchesWithoutEvaluatingTheCondition()
    {
        var json = Document("""
            {
                "condition":{"kind":"reference","name":"ready"},
                "whenTrue":{"kind":"reference","name":"label"},
                "whenFalse":{
                    "kind":"conditional",
                    "condition":{"kind":"literal","value":false},
                    "whenTrue":{"kind":"reference","name":"label"},
                    "whenFalse":{"kind":"literal","value":"Ação"}
                },
                "kind":"conditional"
            }
            """, """{"ready":"boolean","label":"string","unused":"boolean"}""");

        var text = Assert.IsType<ExpressionDocument.Text>(Read(json));
        var expected = new ConditionalExpression<string>(
            new Reference<bool>("ready"),
            new Reference<string>("label"),
            new ConditionalExpression<string>(
                new Literal<bool>(false), new Reference<string>("label"), new Literal<string>("Ação")));

        Assert.Equal(expected, text.Root);
        Assert.Equal(["ready", "label", "label"], text.Root.Accept(new ReferenceCollector()));
    }

    [Fact]
    public void ReadsBooleanResultAndDoesNotShareDeclarations()
    {
        const string node = """{"kind":"reference","name":"isReady"}""";
        var first = Read(Document(node, """{"isReady":"boolean"}""", "boolean"));
        Assert.Equal(new Reference<bool>("isReady"), Assert.IsType<ExpressionDocument.Flag>(first).Root);
        AssertError(Document(node, type: "boolean"), "unknown-reference", "$.expression");
    }

    [Theory]
    [InlineData("""{"kind":"reference","name":"Label"}""", "unknown-reference", "$.expression")]
    [InlineData("""{"kind":"reference","name":"bad-name"}""", "structure", "$.expression.name")]
    [InlineData("""{"kind":"literal","value":true}""", "type", "$.expression")]
    [InlineData("""{"kind":"literal","value":5}""", "structure", "$.expression.value")]
    [InlineData("""{"kind":"literal","value":null}""", "structure", "$.expression.value")]
    [InlineData("""{"kind":"literal"}""", "structure", "$.expression.value")]
    [InlineData("""{"kind":"call"}""", "structure", "$.expression.kind")]
    [InlineData("""{"kind":"literal","value":"a","extra":1}""", "structure", "$.expression.extra")]
    [InlineData("""{"kind":"literal","value":"a","v\u0061lue":"b"}""", "duplicate", "$.expression.value")]
    [InlineData("[]", "structure", "$.expression")]
    public void RejectsInvalidNodes(string node, string code, string path) =>
        AssertError(Document(node, """{"label":"string"}"""), code, path);

    [Theory]
    [InlineData("label", "label", "label", "condition")]
    [InlineData("ready", "ready", "label", "whenTrue")]
    [InlineData("ready", "label", "ready", "whenFalse")]
    public void EnforcesTypesInEveryBranch(string condition, string whenTrue, string whenFalse, string field)
    {
        var node = $$"""
            {"kind":"conditional",
             "condition":{"kind":"reference","name":"{{condition}}"},
             "whenTrue":{"kind":"reference","name":"{{whenTrue}}"},
             "whenFalse":{"kind":"reference","name":"{{whenFalse}}"}
            }
            """;
        AssertError(Document(node, """{"label":"string","ready":"boolean"}"""), "type", "$.expression." + field);
    }

    [Theory]
    [InlineData("{", "invalid-json", "$")]
    [InlineData("[", "invalid-json", "$")]
    [InlineData("{} {}", "invalid-json", "$")]
    [InlineData("""{"schemaVersion":1,"schemaVersion":1}""", "duplicate", "$.schemaVersion")]
    [InlineData("""{"parameters":{"a":"string","a":"boolean"}}""", "duplicate", "$.parameters.a")]
    [InlineData("""{"schemaVersion":2}""", "structure", "$.schemaVersion")]
    [InlineData("""{"schemaVersion":1,"parameters":{},"resultType":"number"}""", "structure", "$.resultType")]
    [InlineData("""{"schemaVersion":1,"parameters":{"9id":"string"}}""", "structure", "$.parameters")]
    [InlineData("""{"schemaVersion":1,"unexpected":true}""", "structure", "$.unexpected")]
    [InlineData("""{"schemaVersion":1,"parameters":{},"resultType":"string","expression":{"kind":"conditional"}}""", "structure", "$.expression.condition")]
    [InlineData("""{"schemaVersion":1,"parameters":{},"resultType":"string","expression":{"kind":"equals","value":{"kind":"literal","value":"a"},"expected":"a"}}""", "type", "$.expression")]
    [InlineData("""{"schemaVersion":1,"parameters":{},"resultType":"boolean","expression":{"kind":"equals","value":{"kind":"literal","value":true},"expected":"a"}}""", "type", "$.expression.value")]
    [InlineData("""{"schemaVersion":1,"parameters":{},"resultType":"boolean","expression":{"kind":"equals","value":{"kind":"literal","value":"a"},"expected":1}}""", "structure", "$.expression.expected")]
    [InlineData("""{"schemaVersion":1,"parameters":{},"resultType":"boolean","expression":{"kind":"concat","left":{"kind":"literal","value":"a"},"right":{"kind":"literal","value":"b"}}}""", "type", "$.expression")]
    [InlineData("""{"schemaVersion":1,"parameters":{},"resultType":"string","expression":{"kind":"concat","left":{"kind":"literal","value":"a"}}}""", "structure", "$.expression.right")]
    [InlineData("""{"schemaVersion":1,"parameters":{"id":"number"}}""", "structure", "$.parameters.id")]
    public void RejectsInvalidDocuments(string json, string code, string path) => AssertError(json, code, path);

    [Fact]
    public void DiagnosticsDoNotEchoLiteralValues()
    {
        var json = Document("""{"kind":"literal","value":"private text"}""", type: "boolean");
        var error = Assert.Throws<ExpressionReadException>(() => Read(json));
        Assert.Equal("type", error.Code);
        Assert.DoesNotContain("private text", error.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public void RejectsMalformedUtf8()
    {
        var error = Assert.Throws<ExpressionReadException>(() => ExpressionReader.Read(new byte[] { 34, 255, 34 }));
        Assert.Equal("invalid-json", error.Code);
    }

    [Fact]
    public void CountsTheRootAsLevelOne()
    {
        var node = """{"kind":"literal","value":"end"}""";
        for (var i = 1; i <= 32; i++)
        {
            node = """{"kind":"conditional","condition":{"kind":"literal","value":true},"whenTrue":"""
                + node + ""","whenFalse":{"kind":"literal","value":"other"}}""";
            if (i == 31)
            {
                Assert.IsType<ExpressionDocument.Text>(Read(Document(node)));
            }
        }

        var error = Assert.Throws<ExpressionReadException>(() => Read(Document(node)));
        Assert.Equal("depth", error.Code);
    }

    private static void AssertError(string json, string code, string path)
    {
        var error = Assert.Throws<ExpressionReadException>(() => Read(json));
        Assert.Equal(code, error.Code);
        Assert.Equal(path, error.Path);
    }
}
