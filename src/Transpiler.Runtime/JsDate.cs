using System.Globalization;
using System.Text.RegularExpressions;

namespace Transpiler.Runtime;

public sealed partial class JsDate : JsObject
{
    const double limit = 8.64e15;
    static readonly string[] fields = ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds"];
    static readonly string[] weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    static readonly string[] months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    DateTime? local;

    public JsDate(double value)
    {
        Value = Clip(value);
        Parent = Js.DatePrototype;
    }

    public double Value
    {
        get
        {
            if (local is { } own)
            {
                field = JsZone.Current.ToMoment(own.Subtract(DateTime.UnixEpoch).TotalMilliseconds);
                local = null;
            }

            return field;
        }

        private set
        {
            local = null;
            field = value;
        }
    }

    public static double Now => (double)DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public static JsDate From(DateTimeOffset value) => new((value - DateTimeOffset.UnixEpoch).TotalMilliseconds);
    public static JsDate From(DateTime value) => value.Kind == DateTimeKind.Unspecified ? new(0) { local = value } : From(new DateTimeOffset(value));
    public object? ToClr() => Math.Abs(Value) <= 62135596800000d ? DateTimeOffset.FromUnixTimeMilliseconds((long)Value).ToOffset(TimeSpan.FromMinutes(Math.Round(JsZone.Current.Offset(Value) / 60000))) : null;

    public static JsDate Create(object?[] args) => args.Length switch
    {
        0 => new(Now),
        1 when args[0] is JsDate own => new(own.Value),
        1 when args[0] is not JsObject and not string => new(Js.ToNumber(args[0])),
        1 => new(Parse(Js.Str(args[0]))),
        _ => new(JsZone.Current.ToMoment(Join(args)))
    };

    public static double Utc(object?[] args) => Clip(Join(args));

    public static double Parse(string text)
    {
        if (IsoPattern().Match(text) is not { Success: true } match)
        {
            return JsHost.Compute("Date", [], "parse", [text]) is { } known ? Js.ToNumber(known)
                : DateTime.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeLocal, out DateTime value) ? From(value).Value : double.NaN;
        }

        double Part(int index, double missing = 0) => match.Groups[index].Success ? double.Parse(match.Groups[index].Value, CultureInfo.InvariantCulture) : missing;
        double month = Part(2, 1), day = Part(3, 1), hour = Part(4), minute = Part(5), second = Part(6);
        if (month is < 1 or > 12 || day is < 1 or > 31 || hour > 24 || minute > 59 || second > 59 || (hour == 24 && minute + second + Part(7) > 0) || match.Groups[1].Value == "-000000")
        {
            return double.NaN;
        }

        double time = (JsCalendar.Days(Part(1), month - 1, day) * 86400000) + (hour * 3600000) + (minute * 60000) + (second * 1000) + Math.Truncate(Part(7) * 1000);
        string zone = match.Groups[8].Value;
        return Clip(zone.Length > 1 ? time - ((zone[0] == '-' ? -1 : 1) * ((int.Parse(zone.AsSpan(1, 2), CultureInfo.InvariantCulture) * 60) + int.Parse(zone.AsSpan(zone.Length - 2), CultureInfo.InvariantCulture)) * 60000)
            : zone == "Z" || !match.Groups[4].Success ? time : JsZone.Current.ToMoment(time));
    }

    internal static JsObject Describe(JsObject prototype)
    {
        foreach (string prefix in (string[])["", "UTC"])
        {
            bool isUtc = prefix.Length > 0;
            foreach ((string name, int index) in fields.Select((name, index) => (name, index)))
            {
                Add("get" + prefix + name, (date, _) => date.Get(isUtc, index));
                Add("set" + prefix + name, (date, args) => date.Set(isUtc, index, args));
            }

            Add("get" + prefix + "Day", (date, _) => double.IsNaN(date.Value) ? double.NaN : (double)JsCalendar.Read(date.Shown(isUtc)).Weekday);
        }

        Add("getTime", (date, _) => date.Value);
        Add("valueOf", (date, _) => date.Value);
        Add("setTime", (date, args) => date.Value = Clip(Js.ToNumber(Js.Arg(args, 0))));
        Add("getTimezoneOffset", (date, _) => double.IsNaN(date.Value) ? double.NaN : 0 - (JsZone.Current.Offset(date.Value) / 60000));
        Add("toISOString", (date, _) => double.IsNaN(date.Value) ? throw Js.Thrown(Js.NewError("RangeError", "Invalid time value")) : date.Iso());
        Add("toJSON", (date, _) => double.IsNaN(date.Value) ? null : Js.Invoke(date, "toISOString", Js.None));
        Add("toString", (date, _) => date.Text(date.DayText, date.TimeText));
        Add("toDateString", (date, _) => date.Text(date.DayText));
        Add("toTimeString", (date, _) => date.Text(date.TimeText));
        Add("toUTCString", (date, _) => date.Text(date.UtcText));
        Add("toLocaleString", (date, args) => date.Local("toLocaleString", args));
        Add("toLocaleDateString", (date, args) => date.Local("toLocaleDateString", args));
        Add("toLocaleTimeString", (date, args) => date.Local("toLocaleTimeString", args));
        return prototype;

        void Add(string name, Func<JsDate, object?[], object?> body) => prototype.Define(name, new JsObject().P("value", Js.Fn(name, false, false,
            (self, args) => self is JsDate date ? body(date, args) : throw Js.Thrown(Js.NewError("TypeError", "this is not a Date object.")))));
    }

    static double Clip(double value) => Math.Abs(value) <= limit ? Math.Truncate(value) + 0 : double.NaN;

    static double Join(object?[] args)
    {
        double[] parts = args.Take(7).Select(item => Math.Truncate(Js.ToNumber(item))).ToArray();
        double Part(int index, double missing = 0) => index < parts.Length ? parts[index] : missing;
        return Join([Part(0) is >= 0 and <= 99 ? 1900 + Part(0) : Part(0), Part(1), Part(2, 1), Part(3), Part(4), Part(5), Part(6)]);
    }

    static double Join(double[] parts) => Array.TrueForAll(parts, double.IsFinite)
        ? (JsCalendar.Days(parts[0], parts[1], parts[2]) * 86400000) + (parts[3] * 3600000) + (parts[4] * 60000) + (parts[5] * 1000) + parts[6] : double.NaN;

    double Shown(bool isUtc) => isUtc ? Value : Value + JsZone.Current.Offset(Value);

    static double[] Split(double moment)
    {
        JsCalendar own = JsCalendar.Read(moment);
        return [own.Year, own.Month, own.Day, Math.Floor(own.Time / 3600000), Math.Floor(own.Time / 60000) % 60, Math.Floor(own.Time / 1000) % 60, own.Time % 1000];
    }

    double Get(bool isUtc, int index) => double.IsNaN(Value) ? double.NaN : Split(Shown(isUtc))[index];

    double Set(bool isUtc, int index, object?[] args)
    {
        double[] given = (args.Length == 0 ? [double.NaN] : args.Select(item => Math.Truncate(Js.ToNumber(item)))).Take(index < 3 ? 3 - index : 7 - index).ToArray();
        if (double.IsNaN(Value) && index > 0)
        {
            return double.NaN;
        }

        double[] parts = double.IsNaN(Value) ? [0, 0, 1, 0, 0, 0, 0] : Split(Shown(isUtc));
        given.CopyTo(parts, index);
        double moment = Join(parts);
        return Value = Clip(isUtc || double.IsNaN(moment) ? moment : JsZone.Current.ToMoment(moment));
    }

    string Text(params Func<string>[] parts) => double.IsNaN(Value) ? "Invalid Date" : string.Join(' ', parts.Select(part => part()));
    static string Pad(double value, int size = 2) => ((long)value).ToString(new string('0', size), CultureInfo.InvariantCulture);

    string DayText()
    {
        JsCalendar own = JsCalendar.Read(Shown(false));
        return $"{weekdays[own.Weekday]} {months[own.Month]} {Pad(own.Day)} {YearText(own.Year)}";
    }

    string TimeText()
    {
        if (JsHost.Compute("Date", [], "toTimeString", [], Value) is string known)
        {
            return known;
        }

        double[] parts = Split(Shown(false));
        double offset = Math.Truncate(JsZone.Current.Offset(Value) / 60000);
        return $"{Pad(parts[3])}:{Pad(parts[4])}:{Pad(parts[5])} GMT{(offset < 0 ? "-" : "+")}{Pad(Math.Floor(Math.Abs(offset) / 60))}{Pad(Math.Abs(offset) % 60)} ({TimeZoneInfo.Local.StandardName})";
    }

    string UtcText()
    {
        JsCalendar own = JsCalendar.Read(Value);
        double[] parts = Split(Value);
        return $"{weekdays[own.Weekday]}, {Pad(own.Day)} {months[own.Month]} {YearText(own.Year)} {Pad(parts[3])}:{Pad(parts[4])}:{Pad(parts[5])} GMT";
    }

    static string YearText(int year) => year < 0 ? "-" + Pad(-year, 6) : Pad(year, 4);

    string Iso()
    {
        double[] parts = Split(Value);
        string year = parts[0] is >= 0 and <= 9999 ? Pad(parts[0], 4) : (parts[0] < 0 ? "-" : "+") + Pad(Math.Abs(parts[0]), 6);
        return $"{year}-{Pad(parts[1] + 1)}-{Pad(parts[2])}T{Pad(parts[3])}:{Pad(parts[4])}:{Pad(parts[5])}.{Pad(parts[6], 3)}Z";
    }

    string Local(string name, object?[] args) => double.IsNaN(Value) ? "Invalid Date" : JsHost.Compute("Date", [], name, args, Value) as string ?? "";

    [GeneratedRegex(@"^([+-]\d{6}|\d{4})(?:-(\d\d)(?:-(\d\d))?)?(?:[T ](\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$")]
    private static partial Regex IsoPattern();
}

public sealed partial class JsIntl(string type, object?[] settings) : JsObject
{
    static readonly HashSet<string> known = ["format", "formatToParts", "formatRange", "formatRangeToParts", "resolvedOptions", "compare", "select", "of", "segment"];

    public static JsObject Create(string type, object?[] args) => type == "NumberFormat" && JsNumberFormat.IsKnown(args) ? new JsNumberFormat(args) : new JsIntl(type, args);

    public override object? Read(string key) => Fields.ContainsKey(key) || !known.Contains(key) ? base.Read(key) : Js.Fn(key, args => Run(key, args));

    object? Segments(string text)
    {
        string kind = Js.Arg(settings, 1) is JsObject options && options.Read("granularity") is string own ? own : "grapheme";
        IEnumerable<(string Value, int Index)> parts = kind == "grapheme" ? StringInfo.ParseCombiningCharacters(text).Select(index => (StringInfo.GetNextTextElement(text, index), index))
            : (kind == "word" ? WordPattern() : SentencePattern()).Matches(text).Select(item => (item.Value, item.Index));
        return Js.Arr([.. parts.Select(part =>
        {
            JsObject segment = new JsObject().P("segment", part.Value).P("index", (double)part.Index).P("input", text);
            return kind == "word" ? segment.P("isWordLike", part.Value.Any(char.IsLetterOrDigit)) : segment;
        })]);
    }

    [GeneratedRegex(@"[\p{L}\p{M}\p{N}_]+(?:['.’][\p{L}\p{N}]+)*|\s+|.", RegexOptions.Singleline)]
    private static partial Regex WordPattern();
    [GeneratedRegex(@"[^.!?]+[.!?]*\s*|[.!?]+\s*")]
    private static partial Regex SentencePattern();

    object? Run(string name, object?[] args)
    {
        if (type == "Segmenter" && name == "segment")
        {
            return Segments(Js.Str(Js.Arg(args, 0)));
        }

        bool isMoment = type == "DateTimeFormat" && name is "format" or "formatToParts";
        double? moment = !isMoment ? null : Js.Arg(args, 0) is JsUndefined ? JsDate.Now : Js.ToNumber(args[0]);
        return moment is { } value && !double.IsFinite(value) ? throw Js.Thrown(Js.NewError("RangeError", "Invalid time value"))
            : JsHost.Compute(type, settings, name, isMoment ? [] : args, moment) ?? (name is "formatToParts" or "formatRangeToParts" ? Js.Arr([]) : name == "resolvedOptions" ? new JsObject() : name == "compare" ? 0d : Js.Str(Js.Arg(args, 0)));
    }
}
