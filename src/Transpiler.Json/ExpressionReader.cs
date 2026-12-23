using System.Text.Json;
using Transpiler.Core.Expressions;

namespace Transpiler.Json;

public static class ExpressionReader
{
    public static ExpressionDocument Read(ReadOnlyMemory<byte> utf8)
    {
        using var document = JsonInput.Parse(utf8);
        var root = document.RootElement;
        CheckFields(root, "$", "schemaVersion", "parameters", "resultType", "expression");
        var version = Required(root, "schemaVersion", "$");
        if (version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out var number) || number != 1)
        {
            throw Structure("$.schemaVersion");
        }

        var parameters = ReadParameters(Required(root, "parameters", "$"));
        var type = ReadType(Required(root, "resultType", "$"), "$.resultType");
        var node = Required(root, "expression", "$");
        return type == typeof(string)
            ? new ExpressionDocument.Text(ReadNode<string>(node, parameters, "$.expression"))
            : new ExpressionDocument.Flag(ReadNode<bool>(node, parameters, "$.expression"));
    }

    private static Dictionary<string, Type> ReadParameters(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.Object)
        {
            throw Structure("$.parameters");
        }

        var parameters = new Dictionary<string, Type>(StringComparer.Ordinal);
        foreach (var item in element.EnumerateObject())
        {
            if (!JsonInput.IsIdentifier(item.Name))
            {
                throw Structure("$.parameters");
            }

            parameters.Add(item.Name, ReadType(item.Value, JsonInput.FieldPath("$.parameters", item.Name)));
        }

        return parameters;
    }

    private static Type ReadType(JsonElement element, string path) =>
        element.ValueKind == JsonValueKind.String ? element.GetString() switch
        {
            "string" => typeof(string),
            "boolean" => typeof(bool),
            _ => throw Structure(path)
        } : throw Structure(path);

    internal static Expression<T> ReadNode<T>(JsonElement node, Dictionary<string, Type> parameters, string path)
    {
        var kind = Required(node, "kind", path);
        switch (kind.ValueKind == JsonValueKind.String ? kind.GetString() : null)
        {
            case "literal":
                CheckFields(node, path, "kind", "value");
                var value = Required(node, "value", path);
                object literal = value.ValueKind switch
                {
                    JsonValueKind.String => value.GetString()!,
                    JsonValueKind.True or JsonValueKind.False => value.GetBoolean(),
                    _ => throw Structure(path + ".value")
                };
                return literal is T typed ? new Literal<T>(typed) : throw new ExpressionReadException("type", path);

            case "reference":
                CheckFields(node, path, "kind", "name");
                return new Reference<T>(ReadReference(node, parameters, typeof(T), path));

            case "number-text":
                CheckFields(node, path, "kind", "name");
                var number = new NumberText(ReadReference(node, parameters, typeof(double), path));
                return number is Expression<T> numberText ? numberText : throw new ExpressionReadException("type", path);

            case "data-text":
                CheckFields(node, path, "kind", "name", "path");
                var name = ReadReference(node, parameters, typeof(DataValue), path);
                var memberPath = Required(node, "path", path);
                if (memberPath.ValueKind != JsonValueKind.String)
                {
                    throw Structure(path + ".path");
                }
                try
                {
                    var data = new DataText(name, memberPath.GetString()!);
                    return data is Expression<T> dataText ? dataText : throw new ExpressionReadException("type", path);
                }
                catch (ArgumentException)
                {
                    throw Structure(path + ".path");
                }

            case "conditional":
                CheckFields(node, path, "kind", "condition", "whenTrue", "whenFalse");
                return new ConditionalExpression<T>(
                    ReadNode<bool>(Required(node, "condition", path), parameters, path + ".condition"),
                    ReadNode<T>(Required(node, "whenTrue", path), parameters, path + ".whenTrue"),
                    ReadNode<T>(Required(node, "whenFalse", path), parameters, path + ".whenFalse"));

            case "equals":
                CheckFields(node, path, "kind", "value", "expected");
                var expected = Required(node, "expected", path);
                if (expected.ValueKind != JsonValueKind.String)
                {
                    throw Structure(path + ".expected");
                }

                var equality = new TextEquals(
                    ReadNode<string>(Required(node, "value", path), parameters, path + ".value"), expected.GetString()!);
                return equality is Expression<T> comparison ? comparison : throw new ExpressionReadException("type", path);

            case "concat":
                CheckFields(node, path, "kind", "left", "right");
                var concat = new TextConcat(
                    ReadNode<string>(Required(node, "left", path), parameters, path + ".left"),
                    ReadNode<string>(Required(node, "right", path), parameters, path + ".right"));
                return concat is Expression<T> text ? text : throw new ExpressionReadException("type", path);

            default:
                throw Structure(path + ".kind");
        }
    }

    private static string ReadReference(JsonElement node, Dictionary<string, Type> parameters, Type expected, string path)
    {
        var field = Required(node, "name", path);
        if (field.ValueKind != JsonValueKind.String || !JsonInput.IsIdentifier(field.GetString()!))
        {
            throw Structure(path + ".name");
        }

        var name = field.GetString()!;
        if (!parameters.TryGetValue(name, out var declared))
        {
            throw new ExpressionReadException("unknown-reference", path);
        }

        return declared == expected ? name : throw new ExpressionReadException("type", path);
    }

    private static void CheckFields(JsonElement node, string path, params ReadOnlySpan<string> allowed)
    {
        if (node.ValueKind != JsonValueKind.Object)
        {
            throw Structure(path);
        }

        foreach (var field in node.EnumerateObject())
        {
            if (!allowed.Contains(field.Name))
            {
                throw Structure(JsonInput.FieldPath(path, field.Name));
            }
        }
    }

    private static JsonElement Required(JsonElement node, string name, string path)
    {
        if (node.ValueKind != JsonValueKind.Object)
        {
            throw Structure(path);
        }

        return node.TryGetProperty(name, out var value) ? value : throw Structure($"{path}.{name}");
    }

    private static ExpressionReadException Structure(string path) => new("structure", path);
}
