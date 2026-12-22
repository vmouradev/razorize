using System.Text.Json;

namespace Transpiler.Json;

internal static class JsonInput
{
    private const int MaxExpressionDepth = 32;
    private const int MaxDocumentDepth = MaxExpressionDepth + 1;

    public static JsonDocument Parse(ReadOnlyMemory<byte> input) =>
        Parse(input, MaxDocumentDepth);

    internal static JsonDocument Parse(ReadOnlyMemory<byte> input, int maxDepth)
    {
        try
        {
            var reader = new Utf8JsonReader(input.Span, new JsonReaderOptions { MaxDepth = maxDepth + 1 });
            if (!reader.Read())
            {
                throw new ExpressionReadException("invalid-json", "$");
            }

            CheckValue(ref reader, "$", maxDepth);
            if (reader.Read())
            {
                throw new ExpressionReadException("invalid-json", "$");
            }

            return JsonDocument.Parse(input, new JsonDocumentOptions { MaxDepth = maxDepth });
        }
        catch (JsonException)
        {
            throw new ExpressionReadException("invalid-json", "$");
        }
        catch (InvalidOperationException)
        {
            throw new ExpressionReadException("invalid-json", "$");
        }
    }

    private static void CheckValue(ref Utf8JsonReader reader, string path, int maxDepth)
    {
        if (reader.CurrentDepth >= maxDepth &&
            reader.TokenType is JsonTokenType.StartObject or JsonTokenType.StartArray)
        {
            throw new ExpressionReadException("depth", path);
        }

        switch (reader.TokenType)
        {
            case JsonTokenType.StartObject:
                var names = new HashSet<string>(StringComparer.Ordinal);
                while (reader.Read() && reader.TokenType != JsonTokenType.EndObject)
                {
                    var name = reader.GetString()!;
                    var child = FieldPath(path, name);
                    if (!names.Add(name))
                    {
                        throw new ExpressionReadException("duplicate", child);
                    }

                    reader.Read();
                    CheckValue(ref reader, child, maxDepth);
                }
                break;
            case JsonTokenType.StartArray:
                var index = 0;
                while (reader.Read() && reader.TokenType != JsonTokenType.EndArray)
                {
                    CheckValue(ref reader, $"{path}[{index++}]", maxDepth);
                }
                break;
            case JsonTokenType.String:
                _ = reader.GetString();
                break;
        }
    }

    internal static string FieldPath(string path, string name) =>
        name.Length <= 64 && IsIdentifier(name) ? $"{path}.{name}" : path;

    internal static bool IsIdentifier(string name) =>
        name.Length > 0 && !char.IsAsciiDigit(name[0]) &&
        name.All(c => char.IsAsciiLetterOrDigit(c) || c == '_');
}
