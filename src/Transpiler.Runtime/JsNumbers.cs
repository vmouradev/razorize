using System.Globalization;
using System.Numerics;

namespace Transpiler.Runtime;

public sealed class JsNumberFormat : JsObject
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
        _ = P("format", Js.Fn("format", input => Format(Js.ToNumber(Js.Arg(input, 0)))));
    }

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
