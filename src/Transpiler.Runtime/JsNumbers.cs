using System.Globalization;
using System.Numerics;

namespace Transpiler.Runtime;

public sealed class JsDate(double value) : JsObject
{
    static readonly HashSet<string> methods = ["getTime", "toISOString", "toJSON"];

    public double Value { get; } = value;

    public static double Now => (double)DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public static bool IsMethod(string name) => methods.Contains(name);
    public static JsDate From(DateTimeOffset value) => new(Math.Truncate((value - DateTimeOffset.UnixEpoch).TotalMilliseconds));

    public static JsDate Create(object?[] args)
    {
        if (args.Length > 1)
        {
            throw new NotSupportedException("Dates with separate fields need the time zone of the browser.");
        }

        return args.Length == 0 ? new(Now) : args[0] is JsDate own ? new(own.Value) : args[0] is string text ? new(Parse(text)) : new(Math.Truncate(Js.ToNumber(args[0])));
    }

    static double Parse(string text)
    {
        bool isLocal = text.Contains(':') && !text.EndsWith('Z') && text.LastIndexOfAny(['+', '-']) <= text.IndexOf(':');
        if (isLocal && JsHost.Current is { } host)
        {
            return Js.ToNumber(Js.Invoke(host.New("Date", [text]), "getTime", []));
        }

        return DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, isLocal ? DateTimeStyles.AssumeLocal : DateTimeStyles.AssumeUniversal, out DateTimeOffset value) ? From(value).Value : double.NaN;
    }

    public object? Call(string name) => name switch
    {
        "getTime" => Value,
        _ when double.IsFinite(Value) => DateTimeOffset.FromUnixTimeMilliseconds((long)Value).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture),
        "toJSON" => null,
        _ => throw Js.Thrown(Js.NewError("RangeError", "Invalid time value"))
    };
}

public sealed class JsNumberFormat : JsObject
{
    static readonly HashSet<string> known = ["useGrouping", "minimumFractionDigits", "maximumFractionDigits"];
    readonly string pattern;
    readonly int maximum;

    public JsNumberFormat(object?[] args)
    {
        object? options = Js.Arg(args, 1);
        if (Js.Arg(args, 0) is not (JsUndefined or "en-US") || Js.Keys(options).Any(name => !known.Contains(name)))
        {
            throw new NotSupportedException("This number format is not available.");
        }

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
