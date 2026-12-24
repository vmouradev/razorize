using System.Text.Json;

namespace Transpiler.Runtime;

public sealed class JsZone(Func<double, double> offset)
{
    const double day = 86400000;
    static readonly JsZone server = new(moment => TimeZoneInfo.Local.GetUtcOffset(DateTimeOffset.FromUnixTimeMilliseconds((long)Math.Clamp(moment, -62135596800000d, 253402300799999d))).TotalMilliseconds);

    public static JsZone Current => (JsHost.Current ?? JsReact.Host)?.Zone ?? (JsReact.IsInteractive ? throw new JsPending() : server);

    public static JsZone Read(JsonElement table)
    {
        double[] starts = table[0].EnumerateArray().Select(item => item.GetDouble()).ToArray();
        double[] offsets = table[1].EnumerateArray().Select(item => item.GetDouble()).ToArray();
        return new(moment =>
        {
            int index = Array.BinarySearch(starts, moment);
            return offsets[Math.Max(0, index < 0 ? ~index - 1 : index)];
        });
    }

    public double Offset(double moment) => offset(Known(moment));

    public double ToMoment(double local)
    {
        double before = Offset(local - day), after = Offset(local + day);
        double early = local - before, late = local - after;
        return before == after || Offset(early) == before || Offset(late) != after ? early : late;
    }

    static double Known(double moment)
    {
        int year = JsCalendar.Read(moment).Year;
        if (year < 2100)
        {
            return moment;
        }

        double start = JsCalendar.Days(year, 0, 1), length = JsCalendar.Days(year + 1, 0, 1) - start;
        int similar = Enumerable.Range(2072, 28).First(item => (JsCalendar.Days(item, 0, 1) - start) % 7 == 0 && JsCalendar.Days(item + 1, 0, 1) - JsCalendar.Days(item, 0, 1) == length);
        return moment + ((JsCalendar.Days(similar, 0, 1) - start) * day);
    }
}

public readonly record struct JsCalendar(int Year, int Month, int Day, int Weekday, double Time)
{
    const double length = 86400000;

    public static double Days(double year, double month, double day)
    {
        double full = year + Math.Floor(month / 12);
        if (!(Math.Abs(full) < 400000))
        {
            return double.NaN;
        }

        int order = (int)(month - (Math.Floor(month / 12) * 12));
        long shifted = (long)full - (order < 2 ? 1 : 0), era = (long)Math.Floor(shifted / 400d), rest = shifted - (era * 400);
        return (era * 146097) + (rest * 365) + (rest / 4) - (rest / 100) + (((153 * ((order + 10) % 12)) + 2) / 5) - 719468 + day - 1;
    }

    public static JsCalendar Read(double moment)
    {
        double days = Math.Floor(moment / length);
        long count = (long)days + 719468, era = (long)Math.Floor(count / 146097d), rest = count - (era * 146097);
        long year = (rest - (rest / 1460) + (rest / 36524) - (rest / 146096)) / 365;
        long left = rest - ((365 * year) + (year / 4) - (year / 100)), order = ((5 * left) + 2) / 153;
        int month = (int)((order + 2) % 12);
        return new((int)(year + (era * 400) + (month < 2 ? 1 : 0)), month, (int)(left - (((153 * order) + 2) / 5) + 1), (int)(((((long)days + 4) % 7) + 7) % 7), moment - (days * length));
    }
}
