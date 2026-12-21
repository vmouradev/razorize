using System.Text.Json;

namespace Transpiler.Json;

internal static class JsonInput
{
    private const int MaxExpressionDepth = 32;
    private const int MaxDocumentDepth = MaxExpressionDepth + 1;

    public static JsonDocument Parse(ReadOnlyMemory<byte> input)
    {
        try
        {
            var reader = new Utf8JsonReader(input.Span, new JsonReaderOptions { MaxDepth = MaxDocumentDepth + 1 });
            if (!reader.Read())
            {
                throw new ExpressionReadException("invalid-json", "$");
            }

            CheckValue(ref reader, "$");
            if (reader.Read())
            {
                throw new ExpressionReadException("invalid-json", "$");
            }

            return JsonDocument.Parse(input, new JsonDocumentOptions { MaxDepth = MaxDocumentDepth });
        }
        catch (JsonException)
        {
            throw new ExpressionReadException("invalid-json", "$");
        }
        catch (InvalidOperationException)
        {
            // GetString rejects malformed UTF-8 and unpaired escaped surrogates.
            throw new ExpressionReadException("invalid-json", "$");
        }
    }

    private static void CheckValue(ref Utf8JsonReader reader, string path)
    {
        if (reader.CurrentDepth >= MaxDocumentDepth &&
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
                    CheckValue(ref reader, child);
                }
                break;
            case JsonTokenType.StartArray:
                var index = 0;
                while (reader.Read() && reader.TokenType != JsonTokenType.EndArray)
                {
                    CheckValue(ref reader, $"{path}[{index++}]");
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
