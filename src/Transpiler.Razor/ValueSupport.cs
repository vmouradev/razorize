namespace Transpiler.Razor;

internal static class ValueSupport
{
    public const string Data = """
            private static string? __Data(global::System.Text.Json.JsonElement? source, params string[] path)
            {
                if (source is not { } value) return null;
                foreach (var key in path)
                {
                    if (value.ValueKind == global::System.Text.Json.JsonValueKind.Object &&
                        value.TryGetProperty(key, out var member))
                        value = member;
                    else if (value.ValueKind == global::System.Text.Json.JsonValueKind.Array &&
                        int.TryParse(key, out var index) && index >= 0 && index < value.GetArrayLength())
                        value = value[index];
                    else
                        return null;
                }
                return value.ValueKind switch
                {
                    global::System.Text.Json.JsonValueKind.String => value.GetString(),
                    global::System.Text.Json.JsonValueKind.Number => __Number(value.GetDouble()),
                    _ => null
                };
            }

        """;

    public const string Number = """
            private static string? __Number(double? value)
            {
                if (value is not double number) return null;
                if (number == 0) return "0";
                var culture = global::System.Globalization.CultureInfo.InvariantCulture;
                var text = number.ToString("R", culture);
                var marker = text.IndexOf('E');
                if (marker < 0) return text;
                var exponent = int.Parse(text[(marker + 1)..], culture);
                if (exponent < -6 || exponent >= 21)
                    return text[..marker] + "e" + (exponent > 0 ? "+" : "") + exponent.ToString(culture);
                var digits = text[..marker].TrimStart('-').Replace(".", "");
                var sign = number < 0 ? "-" : "";
                if (exponent < 0) return sign + "0." + new string('0', -1 - exponent) + digits;
                return sign + (digits.Length > exponent + 1
                    ? digits.Insert(exponent + 1, ".")
                    : digits.PadRight(exponent + 1, '0'));
            }

        """;
}
