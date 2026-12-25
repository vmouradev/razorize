using System.Globalization;
using System.Numerics;
using System.Text.RegularExpressions;

namespace Transpiler.Runtime;

public sealed partial class JsNumberFormat : JsObject
{
    static readonly HashSet<string> known = ["useGrouping", "minimumFractionDigits", "maximumFractionDigits"];
    readonly string pattern;
    readonly int maximum;

    public static bool IsKnown(object?[] args) => Js.Arg(args, 0) is "en-US" && Js.Keys(Js.Arg(args, 1)).All(known.Contains);

    public JsNumberFormat(object?[] args)
    {
        object? options = Js.Arg(args, 1);
        object? Option(string name) => Js.Nullish(options) ? Js.Undefined : Js.Get(options, name);
        int minimum = Option("minimumFractionDigits") is double least ? (int)least : 0;
        maximum = Option("maximumFractionDigits") is double most ? (int)most : Math.Max(minimum, 3);
        pattern = (Option("useGrouping") is false ? "0" : "#,0") + "." + new string('0', minimum) + new string('#', maximum - minimum);
        _ = P("format", Js.Fn("format", input => Format(Js.ToNumber(Js.Arg(input, 0)))))
            .P("formatToParts", Js.Fn("formatToParts", input => Js.Arr(Parts(Format(Js.ToNumber(Js.Arg(input, 0)))).ToArray())))
            .P("resolvedOptions", Js.Fn("resolvedOptions", _ => new JsObject().P("locale", "en-US").P("numberingSystem", "latn").P("style", "decimal")
                .P("minimumIntegerDigits", 1d).P("minimumFractionDigits", (double)minimum).P("maximumFractionDigits", (double)maximum)
                .P("useGrouping", Option("useGrouping") switch { false => false, true => "always", _ => "auto" }).P("notation", "standard").P("signDisplay", "auto")
                .P("roundingIncrement", 1d).P("roundingMode", "halfExpand").P("roundingPriority", "auto").P("trailingZeroDisplay", "auto")));
    }

    static IEnumerable<object?> Parts(string text)
    {
        bool isFraction = false;
        foreach (Match part in PartPattern().Matches(text))
        {
            string type = part.Value switch { "-" => "minusSign", "," => "group", "." => "decimal", "NaN" => "nan", "∞" => "infinity", _ => isFraction ? "fraction" : "integer" };
            isFraction |= type == "decimal";
            yield return new JsObject().P("type", type).P("value", part.Value);
        }
    }

    [GeneratedRegex(@"\d+|NaN|.")]
    private static partial Regex PartPattern();

    string Format(double number)
    {
        if (!double.IsFinite(number))
        {
            return double.IsNaN(number) ? "NaN" : number > 0 ? "∞" : "-∞";
        }

        string text = Math.Abs(number) < 1e28 ? Math.Round(decimal.Parse(Math.Abs(number).ToString("R", CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture), Math.Min(maximum, 28), MidpointRounding.AwayFromZero).ToString(pattern, CultureInfo.InvariantCulture)
            : BigInteger.Parse(Math.Abs(number).ToString("R", CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture).ToString(pattern, CultureInfo.InvariantCulture);
        return double.IsNegative(number) ? "-" + text : text;
    }
}
