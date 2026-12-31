using System.Globalization;
using System.Numerics;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Transpiler.Runtime;

public static partial class Js
{
    static readonly HashSet<string> arrays = ["map", "filter", "forEach", "reduce", "some", "every", "find", "findIndex", "findLast", "indexOf", "lastIndexOf", "includes", "join", "slice", "splice", "concat", "push", "pop", "shift", "unshift", "reverse", "sort", "flat", "flatMap", "fill", "at", "keys", "entries", "values", "findLastIndex", "reduceRight", "toSorted", "toReversed", "toSpliced", "with", "copyWithin"];
    static readonly HashSet<string> texts = ["split", "replace", "replaceAll", "includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "slice", "substring", "trim", "trimStart", "trimEnd", "toLowerCase", "toUpperCase", "charAt", "charCodeAt", "codePointAt", "match", "matchAll", "padStart", "padEnd", "repeat", "normalize", "concat", "localeCompare", "at", "search", "substr", "toLocaleLowerCase", "toLocaleUpperCase", "trimLeft", "trimRight", "isWellFormed", "toWellFormed"];
    static readonly HashSet<string> maps = ["get", "set", "has", "delete", "add", "clear", "forEach", "keys", "values", "entries"];

    static bool IsMethod(object? target, string name) => target is not (JsModule or JsObject { IsBare: true }) && IsBuiltin(target, name);
    static bool IsBuiltin(object? target, string name) => name is "toString" or "valueOf" || (name == iteratorKey && target is string or JsArray or JsMap or JsGenerator) || (name == asyncIteratorKey && target is JsAsyncGenerator) || name is "hasOwnProperty" or "propertyIsEnumerable" or "isPrototypeOf" || target switch
    {
        JsTypedArray => name is "set" or "subarray" || (arrays.Contains(name) && name is not ("push" or "pop" or "shift" or "unshift" or "splice" or "concat" or "flat" or "flatMap")),
        JsArray => arrays.Contains(name),
        string => texts.Contains(name),
        JsMap => maps.Contains(name),
        JsRegex => name is "test" or "exec",
        double => name is "toFixed" or "toLocaleString" or "toPrecision" or "toExponential",
        JsGenerator or JsAsyncGenerator => name is "next" or "return" or "throw",
        JsPromise => name is "then" or "catch" or "finally",
        JsFunction => name is "call" or "apply" or "bind",
        _ => false
    };

    static int Clamp(object?[] args, int index, int length, int missing)
    {
        object? value = Arg(args, index);
        if (value is JsUndefined)
        {
            return missing;
        }

        double number = Math.Truncate(ToNumber(value));
        return double.IsNaN(number) ? 0 : (int)Math.Clamp(number < 0 ? length + number : number, 0, length);
    }

    static object? Builtin(object? target, string name, object?[] args)
    {
        if (name == "valueOf")
        {
            return target;
        }

        if (name == "toString")
        {
            return target is double number && args.Length > 0 && Base(args[0]) is var radix && radix != 10 ? Radix(number, radix) : target is BigInteger whole ? Radix(whole, Base(Arg(args, 0))) : target is JsSymbol symbol ? $"Symbol({symbol.Name})" : Str(target);
        }

        if (name == asyncIteratorKey)
        {
            return target;
        }

        if (name == iteratorKey)
        {
            return Iterator(target);
        }

        if (name == "isPrototypeOf")
        {
            return IsAbove(target, Arg(args, 0));
        }

        if (name is "hasOwnProperty" or "propertyIsEnumerable" && target is not JsObject)
        {
            return Keys(target).Contains(Str(args[0])) || (name == "hasOwnProperty" && target is string && args[0] is "length");
        }

        if (name is "hasOwnProperty" or "propertyIsEnumerable" && target is JsObject owner)
        {
            return owner.Names().Contains(Str(args[0])) || owner.Symbols().Contains(Str(args[0])) || (name == "hasOwnProperty" && (owner.Fields.ContainsKey(Str(args[0])) || (owner is JsArray && args[0] is "length")));
        }

        return target switch
        {
            JsTypedArray numbers => numbers.Run(name, args),
            JsArray list => ArrayMethod(list, name, args),
            string text => TextMethod(text, name, args),
            JsMap map => MapMethod(map, name, args),
            JsRegex regex => name == "test" ? regex.Exec(Str(Arg(args, 0))) is not null : MatchResult(regex, regex.Exec(Str(Arg(args, 0))), Str(Arg(args, 0))),
            double value => name is "toPrecision" or "toExponential" ? Digits(value, name, Arg(args, 0)) : name == "toFixed" ? Fixed(value, ToNumber(Arg(args, 0))) : Invoke(JsIntl.Create("NumberFormat", args), "format", [value]),
            JsGenerator generator => generator.Step(name, Arg(args, 0)),
            JsAsyncGenerator stream => stream.Step(name, Arg(args, 0)),
            JsPromise promise => name == "then" ? promise.Then(Arg(args, 0), Arg(args, 1)) : name == "catch" ? promise.Then(null, Arg(args, 0)) : promise.Finally(Arg(args, 0)),
            JsFunction function => name switch
            {
                "call" => function.Run(Arg(args, 0), args.Skip(1).ToArray()),
                "apply" => function.Run(Arg(args, 0), args.Length > 1 && !Nullish(args[1]) ? Each(args[1]).ToArray() : None),
                _ => new JsFunction("bound " + Str(function.Read("name")), rest => function.Run(Arg(args, 0), [.. args.Skip(1), .. rest])) { Length = Math.Max(0, function.Length - Math.Max(0, args.Length - 1)), Target = function, Builder = (rest, _) => Create(function, [.. args.Skip(1), .. rest]) }
            },
            _ => Fail(name)
        };
    }

    static JsFunction Detached(string name) => new(name, _ => throw Wrong($"Function.prototype.{name} was called on undefined")) { Method = name };

    static int Base(object? value) => value is JsUndefined ? 10 : Within(value, 2, 36, "toString() radix must be between 2 and 36");

    static int Within(object? value, int least, int most, string message)
    {
        double number = Math.Truncate(ToNumber(value));
        number = double.IsNaN(number) ? 0 : number;
        return number >= least && number <= most ? (int)number : throw Thrown(NewError("RangeError", message));
    }

    static string Radix(BigInteger number, int radix)
    {
        StringBuilder text = new();
        BigInteger value = BigInteger.Abs(number);
        do { text.Insert(0, "0123456789abcdefghijklmnopqrstuvwxyz"[(int)(value % radix)]); value /= radix; } while (!value.IsZero);
        return number.Sign < 0 ? "-" + text : text.ToString();
    }

    internal static string Radix(double number, int radix)
    {
        if (!double.IsFinite(number))
        {
            return Str(number);
        }

        const string letters = "0123456789abcdefghijklmnopqrstuvwxyz";
        double size = Math.Abs(number), whole = Math.Floor(size), fraction = size - whole;
        double delta = Math.Max(0.5 * (Math.BitIncrement(size) - size), double.Epsilon);
        List<int> digits = [];
        if (fraction >= delta)
        {
            do
            {
                (fraction, delta) = (fraction * radix, delta * radix);
                int digit = (int)fraction;
                digits.Add(digit);
                fraction -= digit;
                if ((fraction > 0.5 || (fraction == 0.5 && digit % 2 == 1)) && fraction + delta > 1)
                {
                    while (digits.Count > 0 && digits[^1] == radix - 1)
                    {
                        digits.RemoveAt(digits.Count - 1);
                    }

                    if (digits.Count == 0)
                    {
                        whole++;
                    }
                    else
                    {
                        digits[^1]++;
                    }

                    break;
                }
            } while (fraction >= delta);
        }

        return (number < 0 ? "-" : "") + Radix(new BigInteger(whole), radix) + (digits.Count > 0 ? "." + string.Concat(digits.Select(digit => letters[digit])) : "");
    }

    static string Digits(double value, string name, object? digits)
    {
        bool isPrecision = name == "toPrecision";
        if (!double.IsFinite(value) || (isPrecision && digits is JsUndefined))
        {
            return Str(value);
        }

        int size = digits is JsUndefined ? -1 : isPrecision ? Within(digits, 1, 100, "toPrecision() argument must be between 1 and 100") - 1 : Within(digits, 0, 100, "toExponential() argument must be between 0 and 100");
        string[] parts = (size < 0 ? Shortest(Math.Abs(value)) : Rounded(Math.Abs(value), size)).Split('e');
        int power = int.Parse(parts[1], NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture);
        string sign = value < 0 ? "-" : "", all = parts[0].Replace(".", "", StringComparison.Ordinal);
        return sign + (!isPrecision || power < -6 || power > size ? $"{parts[0]}e{(power < 0 ? "-" : "+")}{Math.Abs(power)}"
            : power < 0 ? "0." + new string('0', -power - 1) + all : power == size ? all : all.Insert(power + 1, "."));
    }

    static string Rounded(double value, int size)
    {
        string[] exact = value.ToString("e770", CultureInfo.InvariantCulture).Split('e');
        string all = exact[0].Replace(".", "", StringComparison.Ordinal);
        string kept = (BigInteger.Parse(all.AsSpan(0, size + 1), CultureInfo.InvariantCulture) + (all[size + 1] >= '5' ? 1 : 0)).ToString(CultureInfo.InvariantCulture).PadLeft(size + 1, '0');
        int power = int.Parse(exact[1], NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture) + kept.Length - size - 1;
        return $"{kept[0]}{(size > 0 ? "." : "")}{kept.AsSpan(1, size)}e{power}";
    }

    static string Shortest(double value)
    {
        int size = 0;
        while (size < 16 && double.Parse(value.ToString("e" + size, CultureInfo.InvariantCulture), CultureInfo.InvariantCulture) != value)
        {
            size++;
        }

        return value.ToString("e" + size, CultureInfo.InvariantCulture);
    }

    static string Fixed(double value, double precision)
    {
        double count = double.IsNaN(precision) ? 0 : Math.Truncate(precision);
        if (count is < 0 or > 100)
        {
            throw Thrown(NewError("RangeError", "toFixed() digits argument must be between 0 and 100"));
        }

        if (!double.IsFinite(value) || Math.Abs(value) >= 1e21)
        {
            return Str(value);
        }

        int digits = (int)count;
        int shift = value == 0 ? 0 : Math.Max(0, 52 - Math.ILogB(Math.Abs(value)));
        BigInteger scaled = new BigInteger(Math.ScaleB(Math.Abs(value), shift)) * BigInteger.Pow(10, digits);
        BigInteger rounded = shift == 0 ? scaled : (scaled + (BigInteger.One << (shift - 1))) >> shift;
        string result = rounded.ToString(CultureInfo.InvariantCulture).PadLeft(digits + 1, '0');
        return (value < 0 ? "-" : "") + (digits == 0 ? result : result.Insert(result.Length - digits, "."));
    }

    static int TextPosition(object?[] args, int length, int missing, bool useEndForNaN = false)
    {
        if (Arg(args, 1) is JsUndefined)
        {
            return missing;
        }

        double position = ToNumber(args[1]);
        return double.IsNaN(position) ? (useEndForNaN ? length : 0) : (int)Math.Clamp(position, 0, length);
    }

    static JsRegex Pattern(object? value) => value as JsRegex ?? new JsRegex(value is JsUndefined ? "" : Str(value), "");
    static object? GroupValue(Group group) => group.Success ? group.Value : Undefined;
    static object? GroupsOf(JsRegex regex, Match match) => regex.GroupNames.Count == 0 ? Undefined : regex.GroupNames.Aggregate(new JsObject(), (item, pair) => item.P(pair.Key, GroupValue(match.Groups[pair.Value])));
    static JsObject? MatchResult(JsRegex regex, Match? match, string text)
    {
        if (match is null)
        {
            return null;
        }

        return ((JsArray)Arr(match.Groups.Cast<Group>().Select(GroupValue).ToArray())!).P("index", (double)match.Index).P("input", text)
            .P("groups", GroupsOf(regex, match));
    }

    internal static object? ArrayMethod(JsArray list, string name, object?[] args)
    {
        List<object?> items = list.Items;
        object? first = Arg(args, 0);
        object? Run(object? item, int index) => Call(first, [item, (double)index, list]);
        switch (name)
        {
            case "map": return Arr(items.ToArray().Select(Run).ToArray());
            case "filter": return Arr(items.ToArray().Where((item, index) => True(Run(item, index))).ToArray());
            case "forEach": for (int index = 0, size = items.Count; index < Math.Min(size, items.Count); index++) { Run(items[index], index); } return Undefined;
            case "some": return items.ToArray().Where((item, index) => True(Run(item, index))).Any();
            case "every": return items.ToArray().Select(Run).All(True);
            case "find":
            case "findIndex":
                for (int index = 0; index < items.Count; index++)
                {
                    if (True(Run(items[index], index)))
                    {
                        return name == "find" ? items[index] : (double)index;
                    }
                }

                return name == "find" ? Undefined : -1d;
            case "findLast": for (int index = items.Count - 1; index >= 0; index--) { if (True(Run(items[index], index))) { return items[index]; } } return Undefined;
            case "reduce":
                if (items.Count == 0 && args.Length < 2)
                {
                    throw Wrong("Reduce of empty array with no initial value");
                }

                object? total = args.Length > 1 ? args[1] : items[0];
                for (int index = args.Length > 1 ? 0 : 1; index < items.Count; index++)
                {
                    total = Call(first, [total, items[index], (double)index, list]);
                }

                return total;
            case "findLastIndex": for (int index = items.Count - 1; index >= 0; index--) { if (True(Run(items[index], index))) { return (double)index; } } return -1d;
            case "reduceRight": return ArrayMethod(new JsArray([.. items.AsEnumerable().Reverse()]), "reduce", [Fn("reduce", input => Call(first, [input[0], input[1], items.Count - 1 - ToNumber(input[2]), list])), .. args.Skip(1)]);
            case "toSorted": return ArrayMethod(new JsArray([.. items]), "sort", args);
            case "toReversed": return ArrayMethod(new JsArray([.. items]), "reverse", args);
            case "toSpliced": { JsArray copy = new([.. items]); _ = ArrayMethod(copy, "splice", args); return copy; }
            case "with": { int index = (int)ToNumber(first); index = index < 0 ? items.Count + index : index; return index < 0 || index >= items.Count ? throw Thrown(NewError("RangeError", "Invalid index : " + Str(first))) : new JsArray([.. items]) { Items = { [index] = Arg(args, 1) } }; }
            case "copyWithin": { int target = Clamp(args, 0, items.Count, 0), start = Clamp(args, 1, items.Count, 0); object?[] moved = items.Skip(start).Take(Math.Min(Clamp(args, 2, items.Count, items.Count) - start, items.Count - target)).ToArray(); for (int index = 0; index < moved.Length; index++) { items[target + index] = moved[index]; } return list; }
            case "indexOf": { int start = Clamp(args, 1, items.Count, 0); return (double)items.FindIndex(start, item => IsSame(item, first)); }
            case "lastIndexOf": { double start = args.Length > 1 ? Math.Truncate(ToNumber(args[1])) : items.Count - 1; start = Math.Min(start < 0 ? items.Count + start : start, items.Count - 1); return start < 0 ? -1d : (double)items.FindLastIndex((int)start, item => IsSame(item, first)); }
            case "includes": return items.Skip(Clamp(args, 1, items.Count, 0)).Any(item => IsSame(item, first) || item is double.NaN && first is double.NaN);
            case "join": return string.Join(args.Length > 0 && first is not JsUndefined ? Str(first) : ",", items.Select(item => Nullish(item) ? "" : Str(item)));
            case "slice": { int start = Clamp(args, 0, items.Count, 0), end = Clamp(args, 1, items.Count, items.Count); return Arr(items.Skip(start).Take(Math.Max(0, end - start)).ToArray()); }
            case "splice":
                {
                    int start = Clamp(args, 0, items.Count, 0), count = args.Length == 0 ? 0 : args.Length < 2 ? items.Count - start : Math.Clamp((int)ToNumber(args[1]), 0, items.Count - start);
                    object? removed = Arr(items.GetRange(start, count).ToArray());
                    items.RemoveRange(start, count);
                    items.InsertRange(start, args.Skip(2));
                    return removed;
                }
            case "concat": return Arr([.. items, .. args.SelectMany(item => item is JsArray other ? other.Items : item is JsProxy { IsList: true } proxy ? proxy.Copy().Items : [item])]);
            case "push": items.AddRange(args); return (double)items.Count;
            case "unshift": items.InsertRange(0, args); return (double)items.Count;
            case "pop": { if (items.Count == 0) { return Undefined; } object? last = items[^1]; items.RemoveAt(items.Count - 1); return last; }
            case "shift": { if (items.Count == 0) { return Undefined; } object? head = items[0]; items.RemoveAt(0); return head; }
            case "reverse": items.Reverse(); return list;
            case "sort":
                List<object?> sorted = [.. items.Order(Comparer<object?>.Create((left, right) => left is JsUndefined || right is JsUndefined ? (left is JsUndefined ? 1 : 0) - (right is JsUndefined ? 1 : 0) : first is JsFunction ? ToNumber(Call(first, [left, right])) switch { > 0 => 1, < 0 => -1, _ => 0 } : string.CompareOrdinal(Str(left), Str(right))))];
                items.Clear(); items.AddRange(sorted); return list;
            case "flat": return Flat(items, args.Length > 0 ? (int)Math.Min(100, ToNumber(first)) : 1);
            case "flatMap": return Flat(items.ToArray().Select(Run), 1);
            case "fill": for (int index = Clamp(args, 1, items.Count, 0); index < Clamp(args, 2, items.Count, items.Count); index++) { items[index] = list.Keep(first); } return list;
            case "at": { int index = (int)ToNumber(first); index = index < 0 ? items.Count + index : index; return index >= 0 && index < items.Count ? items[index] : Undefined; }
            case "keys": return Walk(EachItem(list).Select((_, index) => (object?)(double)index));
            case "values": return Walk(EachItem(list));
            default: return Walk(EachItem(list).Select((item, index) => Arr([(double)index, item])));
        }
    }

    static object? Flat(IEnumerable<object?> items, int depth) => Arr(Flatten(items, depth).ToArray());
    static IEnumerable<object?> Flatten(IEnumerable<object?> items, int depth) => items.SelectMany(item => (item is JsProxy { IsList: true } proxy ? proxy.Copy() : item) is JsArray inner && depth > 0 ? Flatten(inner.Items, depth - 1) : [item]);

    static readonly char[] blanks = [.. Enumerable.Range(0, 0x3001).Select(code => (char)code).Where(code => code != '\u0085' && char.IsWhiteSpace(code)), '\ufeff'];

    static string Expand(string template, string text, Match match, object? named) => System.Text.RegularExpressions.Regex.Replace(template, @"\$(?:([$&`'])|(\d\d?)|<([^>]*)>)", token =>
    {
        if (token.Groups[1].Success)
        {
            return token.Value[1] switch { '$' => "$", '&' => match.Value, '`' => text[..match.Index], _ => text[(match.Index + match.Length)..] };
        }

        if (token.Groups[3].Success)
        {
            return named is JsUndefined ? token.Value : Get(named, token.Groups[3].Value) is string value ? value : "";
        }

        string digits = token.Groups[2].Value;
        int number = int.Parse(digits, CultureInfo.InvariantCulture), size = number > 0 && number < match.Groups.Count ? digits.Length : 1;
        number = size == digits.Length ? number : digits[0] - '0';
        return number > 0 && number < match.Groups.Count ? match.Groups[number].Value + digits[size..] : token.Value;
    });

    static object? TextMethod(string text, string name, object?[] args)
    {
        object? first = Arg(args, 0);
        switch (name)
        {
            case "split":
                if (first is JsUndefined)
                {
                    return Arr([text]);
                }

                object?[] parts = first is JsRegex pattern ? pattern.Split(text) : Str(first).Length == 0 ? text.Select(item => item.ToString()).ToArray() : text.Split(Str(first));
                return Arr(parts.Take(Arg(args, 1) is JsUndefined ? int.MaxValue : (int)Math.Min((uint)Int(args[1]), int.MaxValue)).Cast<object?>().ToArray());
            case "replace":
            case "replaceAll":
                object? other = Arg(args, 1);
                string Swap(Match match)
                {
                    object? named = first is JsRegex pattern ? GroupsOf(pattern, match) : Undefined;
                    return other is JsFunction ? Str(Call(other, [.. match.Groups.Cast<Group>().Select(GroupValue), (double)match.Index, text, .. named is JsUndefined ? None : [named]])) : Expand(Str(other), text, match, named);
                }

                Regex search = first is JsRegex own ? own.Value : new(System.Text.RegularExpressions.Regex.Escape(Str(first)));
                return search.Replace(text, Swap, first is JsRegex { IsGlobal: true } || name == "replaceAll" ? -1 : 1);
            case "includes": return text.AsSpan(TextPosition(args, text.Length, 0)).Contains(Str(first), StringComparison.Ordinal);
            case "startsWith": return text.AsSpan(TextPosition(args, text.Length, 0)).StartsWith(Str(first), StringComparison.Ordinal);
            case "substr": { int start = Clamp(args, 0, text.Length, 0); double size = Arg(args, 1) is JsUndefined ? text.Length : ToNumber(args[1]); return size > 0 ? text.Substring(start, (int)Math.Min(size, text.Length - start)) : ""; }
            case "isWellFormed": return !System.Text.RegularExpressions.Regex.IsMatch(text, lone);
            case "toWellFormed": return System.Text.RegularExpressions.Regex.Replace(text, lone, "\ufffd");
            case "endsWith": return text[..TextPosition(args, text.Length, text.Length)].EndsWith(Str(first), StringComparison.Ordinal);
            case "indexOf": return (double)text.IndexOf(Str(first), TextPosition(args, text.Length, 0), StringComparison.Ordinal);
            case "lastIndexOf":
                {
                    string needle = Str(first);
                    int position = TextPosition(args, text.Length, text.Length, true);
                    int end = position + Math.Min(needle.Length, text.Length - position);
                    return (double)text.AsSpan(0, end).LastIndexOf(needle, StringComparison.Ordinal);
                }
            case "slice": { int start = Clamp(args, 0, text.Length, 0), end = Clamp(args, 1, text.Length, text.Length); return end > start ? text[start..end] : ""; }
            case "substring": { int start = (int)Math.Clamp(ToNumber(first), 0, text.Length), end = args.Length > 1 && args[1] is not JsUndefined ? (int)Math.Clamp(ToNumber(args[1]), 0, text.Length) : text.Length; return text[Math.Min(start, end)..Math.Max(start, end)]; }
            case "trim": return text.Trim(blanks);
            case "trimStart" or "trimLeft": return text.TrimStart(blanks);
            case "trimEnd" or "trimRight": return text.TrimEnd(blanks);
            case "toLowerCase" or "toLocaleLowerCase": return text.ToLowerInvariant();
            case "toUpperCase" or "toLocaleUpperCase": return text.ToUpperInvariant().Replace("ß", "SS", StringComparison.Ordinal);
            case "charAt": { int index = (int)ToNumber(args.Length > 0 ? first : 0d); return index >= 0 && index < text.Length ? text[index].ToString() : ""; }
            case "charCodeAt": { int index = (int)ToNumber(args.Length > 0 ? first : 0d); return index >= 0 && index < text.Length ? (double)text[index] : double.NaN; }
            case "codePointAt": { int index = (int)ToNumber(args.Length > 0 ? first : 0d); return index >= 0 && index < text.Length ? char.IsSurrogatePair(text, Math.Min(index, text.Length - 1)) ? (double)char.ConvertToUtf32(text, index) : (double)text[index] : Undefined; }
            case "matchAll": { JsRegex regex = Pattern(first); return Walk(regex.Value.Matches(text, (int)regex.LastIndex).Select(match => MatchResult(regex, match, text))); }
            case "match": { JsRegex regex = Pattern(first); if (!regex.IsGlobal) { return MatchResult(regex, regex.Exec(text), text); } regex.LastIndex = 0; object?[] all = regex.Value.Matches(text).Select(match => (object?)match.Value).ToArray(); return all.Length > 0 ? Arr(all) : null; }
            case "search": return (double)(Pattern(first).Value.Match(text) is { Success: true } match ? match.Index : -1);
            case "padStart":
            case "padEnd":
                string fill = Arg(args, 1) is JsUndefined ? " " : Str(args[1]);
                int missing = (int)ToNumber(first) - text.Length;
                if (missing <= 0 || fill.Length == 0)
                {
                    return text;
                }

                string pad = string.Concat(Enumerable.Repeat(fill, missing / fill.Length + 1))[..missing];
                return name == "padStart" ? pad + text : text + pad;
            case "repeat": return string.Concat(Enumerable.Repeat(text, Within(first, 0, int.MaxValue, "Invalid count value: " + Str(first))));
            case "normalize" when OperatingSystem.IsBrowser(): return JsText.Normalize(text, first is JsUndefined ? "NFC" : Str(first));
            case "normalize": return text.Normalize(Str(first) switch { "NFD" => NormalizationForm.FormD, "NFKC" => NormalizationForm.FormKC, "NFKD" => NormalizationForm.FormKD, _ => NormalizationForm.FormC });
            case "concat": return text + string.Concat(args.Select(Str));
            case "localeCompare": return (double)Math.Sign(CultureInfo.CurrentCulture.CompareInfo.Compare(text, Str(first)));
            default: { int index = (int)ToNumber(first); index = index < 0 ? text.Length + index : index; return index >= 0 && index < text.Length ? text[index].ToString() : Undefined; }
        }
    }

    static object? MapMethod(JsMap map, string name, object?[] args)
    {
        int index = args.Length > 0 && name is not "forEach" ? map.Find(args[0]) : -1;
        switch (name)
        {
            case "get": return index < 0 ? Undefined : map.Entries[index].Value;
            case "has": return index >= 0;
            case "add":
            case "set":
                map.Set(index, args[0], name == "add" ? args[0] : args[1]);
                return map;
            case "delete": if (index >= 0) { map.Entries.RemoveAt(index); } return index >= 0;
            case "clear": map.Entries.Clear(); return Undefined;
            case "forEach": foreach ((object? key, object? value) in map.Live()) { Call(args[0], [value, key, map]); } return Undefined;
            case "keys": return Walk(map.Live().Select(item => item.Key));
            case "values": return Walk(map.Live().Select(item => item.Value));
            default: return Walk(map.Live().Select(item => Arr([item.Key, item.Value])));
        }
    }

    public static object? New(string type, object?[] args)
    {
        switch (type)
        {
            case "Array": case "Object": case "Boolean": case "Number": case "String": return Call(Global(type), args);
            case "Map": case "WeakMap": { JsMap map = new(false); if (args.Length > 0 && !Nullish(args[0])) { foreach (object? item in Each(args[0])) { MapMethod(map, "set", [Get(item, "0"), Get(item, "1")]); } } return map; }
            case "Set": case "WeakSet": { JsMap set = new(true); if (args.Length > 0 && !Nullish(args[0])) { foreach (object? item in Each(args[0])) { MapMethod(set, "add", [item]); } } return set; }
            case "RegExp": return Regex(args[0] is JsRegex own ? own.Source : Str(args[0]), !Nullish(Arg(args, 1)) ? Str(args[1]) : (args[0] as JsRegex)?.Flags ?? "");
            case "Promise": { JsPromise promise = new(); promise.Start((done, failed) => Call(args[0], [done, failed])); return promise; }
            case "Date": return JsDate.Create(args);
            case "Function": return Compile(args);
            case "WeakRef": return new JsObject { Parent = (JsObject)Get(Global(type), "prototype")! }.P("deref", Fn("deref", _ => args[0]));
            case "FinalizationRegistry": return new JsObject { Parent = (JsObject)Get(Global(type), "prototype")! }.P("register", Fn("register", _ => Undefined)).P("unregister", Fn("unregister", _ => F));
            case "Proxy": return args[0] is JsFunction target ? new JsProxyFunction(target, (JsObject)args[1]!) : new JsProxy((JsObject)args[0]!, (JsObject)args[1]!);
            case string when JsTypedArray.Types.Contains(type) && Arg(args, 0) is not JsRemote: return JsTypedArray.Create(type, Arg(args, 0));
            case string when type.StartsWith("Intl.", StringComparison.Ordinal): return JsIntl.Create(type[5..], args);
            case string when type.EndsWith("Error", StringComparison.Ordinal): return NewError(type, args.Length > 0 ? Str(args[0]) : "");
            default: return JsHost.Current is { } host ? host.New(type, args) : throw new JsException(NewError("ReferenceError", $"{type} is not defined"));
        }
    }

    static object? Describe(object? target, string key) => Nullish(target)
        ? Obj().P("set", Fn("set", false, false, (self, args) => Set(self, key, Arg(args, 0)))).P("get", Fn("get", false, false, (self, _) => Get(self, key)))
        : target is JsPrototype native && !native.Fields.ContainsKey(key) ? native.Describe(key) ?? Undefined
        : target is JsArray list && (key == "length" || (int.TryParse(key, out int index) && index >= 0 && index < list.Items.Count)) ? Obj().P("value", list.Read(key)).P("writable", true).P("enumerable", key != "length").P("configurable", key != "length")
        : target is not JsObject item || !item.Fields.TryGetValue(key, out object? value) ? Undefined
        : item is JsModule ? Obj().P("value", item.Read(key)).P("writable", !JsSymbol.IsKey(key)).P("enumerable", !JsSymbol.IsKey(key)).P("configurable", false)
        : value is JsAccessor own ? Obj().P("get", own.Getter ?? Undefined).P("set", own.Setter ?? Undefined) : Obj().P("value", value).P("writable", true).P("enumerable", item.Hidden?.Contains(key) is not true).P("configurable", true);

    static object?[] OwnSymbols(object? target) => target is not JsObject item ? [] : [.. (item is IJsProxy ? item.Symbols() : item.Fields.Keys.Where(JsSymbol.IsKey)).Select(JsSymbol.From)];
    static object?[] OwnKeys(object? target) => target is JsObject item ? (item is JsArray ? item.Names().Append("length") : item.OwnNames()).Cast<object?>().ToArray() : Keys(target).Cast<object?>().ToArray();

    static object? Define(object? target, string key, object? descriptor)
    {
        if (target is not JsObject item || descriptor is not JsObject source)
        {
            throw new JsException(NewError("TypeError", "Object.defineProperty called on non-object"));
        }

        if (item is JsModule)
        {
            throw new JsException(NewError("TypeError", $"Cannot define property {key}, object is not extensible"));
        }

        if (item is JsRemote)
        {
            item.Fields[key] = source.Read("get") is JsFunction getter ? getter.Run(item, None) : source.Read("value");
        }
        else
        {
            item.Define(key, source);
        }

        return target;
    }

    static object? DefineAll(object? target, object? descriptors)
    {
        foreach (string key in Nullish(descriptors) ? [] : Keys(descriptors).Concat((descriptors as JsObject)?.Symbols() ?? []))
        {
            _ = Define(target, key, Get(descriptors, key));
        }

        return target;
    }

    static double Round(double value) => Math.CopySign(Math.Floor(value) + (value - Math.Floor(value) >= 0.5 ? 1 : 0), value);
    internal static double Power(double value, double exponent) => double.IsNaN(exponent) || (Math.Abs(value) == 1 && double.IsInfinity(exponent)) ? double.NaN : Math.Pow(value, exponent);
    static double Exact(object? value) => ToNumber(WithoutBig(value));
    static int Whole32(object? value) => Int(WithoutBig(value));
    static JsObject Table(params (string Name, Func<object?[], object?> Body)[] functions)
    {
        JsObject table = new();
        foreach ((string name, Func<object?[], object?> body) in functions)
        {
            table.Fields[name] = Fn(name, body);
        }

        return table;
    }
    static string Label(object? value) => value switch
    {
        JsError => "Error",
        JsRemote remote => remote.Name,
        JsTypedArray list => list.Type,
        JsObject item when item.Read("Symbol(Symbol.toStringTag)") is string name => name,
        _ => Tag(value)
    };

    static string Tag(object? value) => value switch
    {
        null => "Null",
        JsUndefined => "Undefined",
        string => "String",
        double => "Number",
        bool => "Boolean",
        JsSymbol => "Symbol",
        JsArray or JsProxy { IsList: true } => "Array",
        JsFunction => "Function",
        JsRegex => "RegExp",
        JsMap map => map.IsSet ? "Set" : "Map",
        JsDate => "Date",
        _ => "Object"
    };

    internal static JsObject DatePrototype => (JsObject)((JsObject)globals["Date"]!).Read("prototype")!;
    static JsObject DateType()
    {
        JsObject type = Typed("Date", _ => Invoke(new JsDate(JsDate.Now), "toString", None), Table(("now", _ => JsDate.Now), ("UTC", args => JsDate.Utc(args)), ("parse", args => JsDate.Parse(Str(Arg(args, 0))))));
        _ = JsDate.Describe((JsObject)type.Read("prototype")!);
        return type;
    }

    static JsObject Numbers(string type) => Typed(type, _ => throw Wrong($"Constructor {type} requires 'new'"), Table(
        ("from", args => JsTypedArray.Create(type, Invoke(Global("Array"), "from", args))), ("of", args => JsTypedArray.Create(type, Arr(args)))));

    static JsObject Typed(string name, Func<object?[], object?> body, object? members)
    {
        JsObject function = (JsObject)Fn(name, body)!;
        if (members is not null)
        {
            function.S(members);
        }

        JsObject prototype = name == "Array" ? new JsArray([]) : new JsObject();
        foreach (string method in name is "Map" or "Set" ? maps.Where(item => item is not ("get" or "set" or "add") || item == "add" == (name == "Set")) : [])
        {
            prototype.Define(method, new JsObject().P("value", Detached(method)));
        }

        if (name == "Object")
        {
            _ = prototype.P("toString", ((JsObject)Fn("toString", _ => "[object Object]")!).P("call", Fn("call", args => $"[object {Label(Arg(args, 0))}]")));
        }

        if (name == "Object")
        {
            prototype.Define("isPrototypeOf", new JsObject().P("value", Fn("isPrototypeOf", false, false, (self, args) => IsAbove(self, Arg(args, 0)))));
        }

        return function.P("prototype", prototype.P("constructor", function));
    }
    static object? Above(object? value)
    {
        if (value is JsObject { Parent: { } parent })
        {
            return parent;
        }

        if (value is JsModule or JsObject { IsBare: true })
        {
            return Null;
        }

        object? found = Get(Global(value switch { JsTypedArray list => list.Type, JsArray => "Array", JsFunction => "Function", JsMap map => map.IsSet ? "Set" : "Map", JsRegex => "RegExp", JsPromise => "Promise", _ => "Object" }), "prototype");
        return !ReferenceEquals(found, value) ? found : value is JsArray ? Get(Global("Object"), "prototype") : Null;
    }
    static object? Whole(object?[] args)
    {
        string text = Str(Arg(args, 0)).TrimStart(blanks);
        bool isNegative = text.StartsWith('-');
        text = isNegative || text.StartsWith('+') ? text[1..] : text;
        int radix = Int(Arg(args, 1));
        if (radix is 0 or 16 && text.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
        {
            (radix, text) = (16, text[2..]);
        }

        radix = radix == 0 ? 10 : radix;
        int[] digits = radix is < 2 or > 36 ? [] : [.. text.Select(Digit).TakeWhile(digit => digit < radix)];
        if (digits.Length == 0)
        {
            return double.NaN;
        }

        double total = radix == 10 ? double.Parse(text.AsSpan(0, digits.Length), CultureInfo.InvariantCulture) : digits.Aggregate(0d, (sum, digit) => sum * radix + digit);
        return isNegative ? -total : total;
    }
    static int Digit(char item) => char.IsAsciiDigit(item) ? item - '0' : char.IsAsciiLetter(item) ? char.ToLowerInvariant(item) - 'a' + 10 : 99;
    static object? Decimal(object?[] args) => System.Text.RegularExpressions.Regex.Match(Str(Arg(args, 0)).TrimStart(blanks), @"^[+-]?(?:Infinity|(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)") is { Success: true } match ? ToNumber(match.Value) : double.NaN;

    static string Encode(string value, string kept) => string.Concat(value.EnumerateRunes().Select(rune => rune.IsAscii && (char.IsAsciiLetterOrDigit((char)rune.Value) || kept.Contains((char)rune.Value)) ? rune.ToString()
        : string.Concat(Encoding.UTF8.GetBytes(rune.ToString()).Select(item => "%" + item.ToString("X2", CultureInfo.InvariantCulture)))));

    static readonly object? console = Table(new[] { "error", "warn", "log", "info", "debug", "trace", "group", "groupCollapsed", "groupEnd" }.Select(name => (name, (Func<object?[], object?>)(args => { JsHost.Current?.Report(string.Join(" ", args.Select(Describe)), name); return Undefined; }))).ToArray());
    static readonly Dictionary<string, object?> globals = new()
    {
        ["Object"] = Typed("Object", args => args.Length > 0 && !Nullish(args[0]) ? args[0] : Obj(), Table(
            ("keys", args => Arr(Keys(args[0]).Cast<object?>().ToArray())), ("values", args => Arr(Keys(args[0]).Select(key => Get(args[0], key)).ToArray())),
            ("entries", args => Arr(Keys(args[0]).Select(key => Arr([key, Get(args[0], key)])).ToArray())),
            ("assign", args => { foreach (object? source in args.Skip(1)) { foreach (string key in Keys(source).Concat((source as JsObject)?.Symbols() ?? [])) { Set(args[0], key, Get(source, key)); } } return args[0]; }
        ),
            ("fromEntries", args => { JsObject result = new(); foreach (object? item in Each(args[0])) { result.P(Get(item, "0"), Get(item, "1")); } return result; }
        ),
            ("getOwnPropertyDescriptor", args => Describe(Arg(args, 0), Str(Arg(args, 1)))),
            ("hasOwn", args => Keys(args[0]).Contains(Str(args[1])) || (args[0] is JsObject own && own.Fields.ContainsKey(Str(args[1])))), ("freeze", args => args[0] is JsModule space && space.Names().Any() ? throw Wrong("Cannot assign to read only property of object '[object Module]'") : args[0]), ("seal", args => args[0]), ("preventExtensions", args => args[0]), ("isFrozen", args => args[0] is not JsObject), ("isSealed", args => args[0] is not JsObject or JsModule), ("isExtensible", args => args[0] is JsObject and not JsModule), ("getOwnPropertyDescriptors", args => OwnKeys(args[0]).Concat(OwnSymbols(args[0])).Aggregate(new JsObject(), (item, key) => item.P(key, Describe(args[0], Str(key))))),
            ("groupBy", args => { JsObject groups = new(); foreach ((object? item, int index) in Each(args[0]).Select((item, index) => (item, index))) { string key = Str(Call(args[1], [item, (double)index])); (groups.Fields.TryGetValue(key, out object? known) ? (JsArray)known! : (JsArray)(groups.Fields[key] = Arr([]))!).Items.Add(item); } return groups; }
        ), ("is", args => args[0] is double a && args[1] is double b ? a.Equals(b) && double.IsNegative(a) == double.IsNegative(b) | double.IsNaN(a) : IsSame(args[0], args[1])),
            ("getOwnPropertySymbols", args => Arr(OwnSymbols(args[0]))), ("create", args => DefineAll(new JsObject().Above(args[0]), Arg(args, 1))),
            ("defineProperty", args => Define(Arg(args, 0), Str(Arg(args, 1)), Arg(args, 2))), ("defineProperties", args => DefineAll(Arg(args, 0), Arg(args, 1))),
            ("getOwnPropertyNames", args => Arr(OwnKeys(args[0]))), ("setPrototypeOf", args => { if (args[0] is JsObject item) { item.Above(Arg(args, 1)); } return args[0]; }
        ),
            ("getPrototypeOf", args => Above(args[0])))),
        ["Array"] = Typed("Array", args => args.Length == 1 && args[0] is double size ? Arr(Enumerable.Repeat<object?>(Undefined, (int)size).ToArray()) : Arr(args), Table(
            ("isArray", args => Arg(args, 0) is JsArray and not JsTypedArray or JsProxy { IsList: true }), ("of", Arr),
            ("from", args =>
            {
                object?[] items = args[0] is JsObject source and not JsArray and not JsMap and not JsGenerator && IteratorOf(source) is null ? Enumerable.Range(0, Math.Max(0, (int)ToNumber(Get(source, "length")))).Select(index => Get(source, (double)index)).ToArray() : Each(args[0]).ToArray();
                return Arr(args.Length > 1 ? items.Select((item, index) => Call(args[1], [item, (double)index])).ToArray() : items);
            }
        ))),
        ["Function"] = ((JsObject)Fn("Function", args => Compile(args))!).P("prototype", new JsObject().P("toString", ((JsObject)Fn("toString", _ => Undefined)!).P("call", Fn("call", args => $"function {Get(args[0], "name")}() {{ [native code] }}"))).P("call", Detached("call")).P("apply", Detached("apply")).P("bind", Detached("bind"))),
        ["Reflect"] = Table(("construct", args => Build(args[0] as JsFunction, Each(args[1]).ToArray(), Arg(args, 2) as JsFunction ?? (JsFunction)args[0]!)), ("apply", args => args[0] is JsFunction own ? own.Run(args[1], Each(args[2]).ToArray()) : throw Wrong("Reflect.apply needs a function")),
            ("defineProperty", args => { if (args[0] is JsModule) { return F; } _ = Define(Arg(args, 0), Str(Arg(args, 1)), Arg(args, 2)); return T; }
        ), ("ownKeys", args => Arr([.. OwnKeys(args[0]), .. OwnSymbols(args[0])])), ("has", args => In(args[1], args[0])), ("get", args => Get(args[0], args[1])), ("set", args => { if (args[0] is JsModule) { return F; } _ = Set(args[0], args[1], Arg(args, 2)); return T; }
        ), ("deleteProperty", args => args[0] is JsModule space && space.Fields.ContainsKey(Str(args[1])) ? F : Delete(args[0], args[1])), ("getPrototypeOf", args => Invoke(Global("Object"), "getPrototypeOf", args))),
        ["Math"] = (Table(("abs", args => Math.Abs(Exact(args[0]))), ("floor", args => Math.Floor(Exact(args[0]))), ("ceil", args => Math.Ceiling(Exact(args[0]))),
            ("round", args => Round(Exact(args[0]))), ("trunc", args => Math.Truncate(Exact(args[0]))), ("sign", args => Exact(Arg(args, 0)) switch { > 0 => 1d, < 0 => -1d, double other => other }), ("sqrt", args => Math.Sqrt(Exact(args[0]))),
            ("pow", args => Power(Exact(args[0]), Exact(args[1]))), ("sin", args => Math.Sin(Exact(args[0]))), ("cos", args => Math.Cos(Exact(args[0]))), ("tan", args => Math.Tan(Exact(args[0]))), ("asin", args => Math.Asin(Exact(args[0]))), ("acos", args => Math.Acos(Exact(args[0]))), ("atan", args => Math.Atan(Exact(args[0]))),
            ("sinh", args => Math.Sinh(Exact(args[0]))), ("cosh", args => Math.Cosh(Exact(args[0]))), ("tanh", args => Math.Tanh(Exact(args[0]))), ("exp", args => Math.Exp(Exact(args[0]))), ("log", args => Math.Log(Exact(args[0]))), ("log2", args => Math.Log2(Exact(args[0]))), ("log10", args => Math.Log10(Exact(args[0]))), ("log1p", args => double.LogP1(Exact(args[0]))), ("expm1", args => double.ExpM1(Exact(args[0]))),
            ("cbrt", args => Math.Cbrt(Exact(args[0]))), ("fround", args => (double)(float)Exact(args[0])), ("imul", args => (double)unchecked(Whole32(args[0]) * Whole32(args[1]))), ("clz32", args => (double)System.Numerics.BitOperations.LeadingZeroCount((uint)Whole32(args[0]))), ("atan2", args => Math.Atan2(Exact(args[0]), Exact(args[1]))),
            ("hypot", args => Math.Sqrt(args.Sum(item => Exact(item) * Exact(item)))), ("random", _ => Random.Shared.NextDouble()), ("max", args => args.Select(Exact).Aggregate(double.NegativeInfinity, Math.Max)), ("min", args => args.Select(Exact).Aggregate(double.PositiveInfinity, Math.Min)))).P("PI", Math.PI).P("E", Math.E).P("LN2", Math.Log(2)).P("LN10", Math.Log(10)).P("LOG2E", 1 / Math.Log(2)).P("LOG10E", 1 / Math.Log(10)).P("SQRT2", Math.Sqrt(2)).P("SQRT1_2", Math.Sqrt(0.5)),
        ["Number"] = Typed("Number", args => args.Length > 0 ? ToNumber(args[0]) : 0d, (Table(("isNaN", args => args[0] is double.NaN), ("isFinite", args => args[0] is double value && double.IsFinite(value)),
            ("isInteger", args => args[0] is double value && double.IsInteger(value)), ("isSafeInteger", args => args[0] is double value && double.IsInteger(value) && Math.Abs(value) <= 9007199254740991d), ("parseFloat", Decimal), ("parseInt", Whole))).P("MAX_SAFE_INTEGER", 9007199254740991d).P("MIN_SAFE_INTEGER", -9007199254740991d).P("EPSILON", double.BitIncrement(1) - 1).P("MAX_VALUE", double.MaxValue).P("MIN_VALUE", double.Epsilon).P("POSITIVE_INFINITY", double.PositiveInfinity).P("NEGATIVE_INFINITY", double.NegativeInfinity).P("NaN", double.NaN)),
        ["String"] = Typed("String", args => args.Length == 0 ? "" : args[0] is JsSymbol symbol ? $"Symbol({symbol.Name})" : Str(args[0]), Table(("fromCharCode", args => string.Concat(args.Select(item => unchecked((char)Int(item))))), ("fromCodePoint", args => string.Concat(args.Select(item => char.ConvertFromUtf32((int)ToNumber(item))))), ("raw", args => string.Concat(Each(Get(args[0], "raw")).SelectMany((part, index) => (string[])[Str(part), index + 1 < args.Length && index + 1 < Each(Get(args[0], "raw")).Count() ? Str(args[index + 1]) : ""]))))),
        ["Boolean"] = Typed("Boolean", args => True(Arg(args, 0)), null),
        ["Symbol"] = Typed("Symbol", args => new JsSymbol(args.Length > 0 ? Str(args[0]) : ""), Table(("for", args => JsSymbol.For(Str(args[0]))))).P("iterator", new JsSymbol("Symbol.iterator")).P("asyncIterator", new JsSymbol("Symbol.asyncIterator")).P("toStringTag", new JsSymbol("Symbol.toStringTag")).P("toPrimitive", new JsSymbol("Symbol.toPrimitive")).P("hasInstance", new JsSymbol("Symbol.hasInstance")),
        ["JSON"] = Table(("stringify", Stringify), ("parse", args => Arg(args, 1) is JsFunction reviver ? Revive(new JsObject().P("", Parse(Str(Arg(args, 0)))), "", reviver) : Parse(Str(Arg(args, 0))))),
        ["parseInt"] = Fn("parseInt", Whole),
        ["parseFloat"] = Fn("parseFloat", Decimal),
        ["isNaN"] = Fn("isNaN", args => double.IsNaN(Exact(Arg(args, 0)))),
        ["isFinite"] = Fn("isFinite", args => double.IsFinite(Exact(Arg(args, 0)))),
        ["NaN"] = double.NaN,
        ["Infinity"] = double.PositiveInfinity,
        ["console"] = console,
        ["process"] = Obj().P("env", Obj().P("NODE_ENV", "production")),
        ["Map"] = Typed("Map", _ => Fail("Map"), null),
        ["Set"] = Typed("Set", _ => Fail("Set"), null),
        ["Promise"] = Typed("Promise", _ => throw Wrong("Promise constructor cannot be invoked without 'new'"), Table(("resolve", args => JsPromise.Of(Arg(args, 0))), ("reject", args => { JsPromise promise = new(); promise.Reject(Arg(args, 0)); return promise; }
        ),
            ("all", args => JsPromise.All(Each(args[0]).ToArray(), false)), ("allSettled", args => JsPromise.All(Each(args[0]).ToArray(), true)), ("race", args => JsPromise.Race(Each(args[0]).ToArray())))),
        ["Date"] = DateType(),
        ["Intl"] = Table(((string[])["NumberFormat", "DateTimeFormat", "RelativeTimeFormat", "ListFormat", "PluralRules", "Collator", "DisplayNames", "Segmenter"]).Select(name => (name, (Func<object?[], object?>)(args => JsIntl.Create(name, args)))).ToArray()),
        ["WeakRef"] = Typed("WeakRef", _ => throw Wrong("Constructor WeakRef requires 'new'"), null),
        ["FinalizationRegistry"] = Typed("FinalizationRegistry", _ => throw Wrong("Constructor FinalizationRegistry requires 'new'"), null),
        ["Int8Array"] = Numbers("Int8Array"),
        ["Uint8Array"] = Numbers("Uint8Array"),
        ["Int16Array"] = Numbers("Int16Array"),
        ["Int32Array"] = Numbers("Int32Array"),
        ["Uint8ClampedArray"] = Numbers("Uint8ClampedArray"),
        ["Uint16Array"] = Numbers("Uint16Array"),
        ["Uint32Array"] = Numbers("Uint32Array"),
        ["Float32Array"] = Numbers("Float32Array"),
        ["Float64Array"] = Numbers("Float64Array"),
        ["BigInt"] = Typed("BigInt", args => Primitive(Arg(args, 0)) switch
        {
            double number when double.IsInteger(number) => new BigInteger(number),
            double number => throw new JsException(NewError("RangeError", $"The number {Str(number)} cannot be converted to a BigInt because it is not an integer")),
            var other => Whole(other)
        }, Table(("asUintN", args => Whole(args[1]) & Mask(args[0])), ("asIntN", args =>
            {
                BigInteger mask = Mask(args[0]), value = Whole(args[1]) & mask;
                return value > mask >> 1 ? value - mask - 1 : value;
            }
        ))),
        ["ArrayBuffer"] = Typed("ArrayBuffer", _ => throw Wrong("Constructor ArrayBuffer requires 'new'"), Table(("isView", args => args[0] is JsTypedArray || (args[0] is JsRemote view && view.Read("buffer") is JsRemote)))),
        ["queueMicrotask"] = Fn("queueMicrotask", args => { JsTasks.Add(() => Call(args[0], None)); return Undefined; }),
        ["encodeURIComponent"] = Fn("encodeURIComponent", args => Encode(Str(Arg(args, 0)), "-_.!~*'()")),
        ["decodeURIComponent"] = Fn("decodeURIComponent", args => Uri.UnescapeDataString(Str(Arg(args, 0)))),
        ["decodeURI"] = Fn("decodeURI", args => Uri.UnescapeDataString(System.Text.RegularExpressions.Regex.Replace(Str(Arg(args, 0)), "%(?=2[3-6BCF]|3[ABDF]|40)", "%25", System.Text.RegularExpressions.RegexOptions.IgnoreCase))),
        ["encodeURI"] = Fn("encodeURI", args => Encode(Str(Arg(args, 0)), "-_.!~*'();/?:@&=+$,#")),
        ["TypeError"] = Typed("TypeError", args => New("TypeError", args), null),
        ["RangeError"] = Typed("RangeError", args => New("RangeError", args), null),
        ["ReferenceError"] = Typed("ReferenceError", args => New("ReferenceError", args), null),
        ["SyntaxError"] = Typed("SyntaxError", args => New("SyntaxError", args), null),
        ["RegExp"] = Typed("RegExp", args => New("RegExp", args), null),
        ["Error"] = Typed("Error", args => New("Error", args), null)
    };
    static BigInteger Mask(object? size) => (BigInteger.One << Int(size)) - 1;
    static BigInteger Whole(object? value) => Primitive(value) switch
    {
        BigInteger big => big,
        bool flag => flag ? BigInteger.One : BigInteger.Zero,
        string text => Integer(text, out BigInteger read) ? read : throw new JsException(NewError("SyntaxError", $"Cannot convert {text} to a BigInt")),
        _ => throw Wrong($"Cannot convert {Str(value)} to a BigInt")
    };
    internal static bool IsOwnGlobal(string name) => name != "process" && globals.ContainsKey(name);

    static JsObject ServerGlobal() => globals.Aggregate(new JsObject(), (item, pair) => item.P(pair.Key, pair.Value));

    static object? Compile(object?[] args) => args.Length == 1 && Str(args[0]).Trim().TrimEnd(';') == "return this"
        ? Fn("anonymous", _ => JsHost.Current is { } host ? host.Global("globalThis") : ServerGlobal())
        : throw new JsException(NewError("EvalError", "Code generation from strings is not supported"));

    public static object? Global(string name) => globals.TryGetValue(name, out object? value) ? value : JsHost.Browser is { } host ? host.Global(name)
        : name is "setTimeout" or "clearTimeout" or "setInterval" or "clearInterval" or "requestAnimationFrame" or "cancelAnimationFrame" ? Fn(name, _ => 0d) : Undefined;

    public static object? Self(Func<object?[], object?> create)
    {
        object?[] own = [Undefined];
        return own[0] = create(own);
    }

    public static object? TypeOfGlobal(string name) => !globals.ContainsKey(name) && JsHost.Current is null && JsReact.IsInteractive
        ? name is "window" or "document" or "globalThis" or "navigator" or "localStorage" or "performance" ? "object" : "function" : TypeOf(Global(name));

    const string lone = @"[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]";
    static string Quote(string text) => $"\"{System.Text.RegularExpressions.Regex.Replace(text, @"[""\\\x00-\x1f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]", match => match.Value[0] switch
    {
        '"' => "\\\"",
        '\\' => @"\\",
        '\b' => @"\b",
        '\f' => @"\f",
        '\n' => @"\n",
        '\r' => @"\r",
        '\t' => @"\t",
        char letter => "\\u" + ((int)letter).ToString("x4", CultureInfo.InvariantCulture)
    })}\"";
    static object? Stringify(object?[] args)
    {
        JsFunction? replacer = Arg(args, 1) as JsFunction;
        HashSet<string>? allowed = Arg(args, 1) is JsArray list ? [.. list.Items.Select(Str)] : null;
        HashSet<object> open = new(ReferenceEqualityComparer.Instance);
        string indent = Arg(args, 2) switch { double size => new(' ', (int)Math.Clamp(size, 0, 10)), string text => text[..Math.Min(10, text.Length)], _ => "" };
        return Write(new JsObject().P("", Arg(args, 0)), "", Arg(args, 0), "") ?? Undefined;

        string? Write(object? holder, string key, object? value, string level)
        {
            if (value is JsObject own and not JsRemote && own.TryFind("toJSON", out object? written) && written is JsFunction body)
            {
                value = body.Run(own, [key]);
            }

            value = replacer is null ? value : replacer.Run(holder, [key, value]);
            string next = level + indent;
            if (value is not JsObject or JsFunction)
            {
                return Text(value, next, level);
            }

            if (!open.Add(value))
            {
                throw Wrong("Converting circular structure to JSON");
            }

            string? text = Text(value, next, level);
            _ = open.Remove(value);
            return text;
        }

        string? Text(object? value, string next, string level)
        {
            return (value is JsProxy { IsList: true } proxy ? proxy.Copy() : value) switch
            {
                null => "null",
                string text => Quote(text),
                bool => Str(value),
                double number => double.IsFinite(number) ? Str(value) : "null",
                BigInteger => throw Wrong("Do not know how to serialize a BigInt"),
                JsUndefined or JsFunction or JsSymbol => null,
                JsArray items => Wrap('[', ']', items.Items.Select((item, index) => Write(items, Str((double)index), item, next) ?? "null"), level),
                JsObject item => Wrap('{', '}', item.Names().Where(name => allowed is null || allowed.Contains(name)).Select(name => (name, text: Write(item, name, item.Read(name), next))).Where(pair => pair.text is not null).Select(pair => Quote(pair.name) + (indent.Length > 0 ? ": " : ":") + pair.text), level),
                _ => "null"
            };
        }

        string Wrap(char first, char last, IEnumerable<string> parts, string level)
        {
            string[] all = [.. parts];
            return all.Length == 0 || indent.Length == 0 ? first + string.Join(",", all) + last : $"{first}\n{level}{indent}{string.Join(",\n" + level + indent, all)}\n{level}{last}";
        }
    }
    static object? Revive(JsObject holder, string key, JsFunction reviver)
    {
        object? value = holder.Read(key);
        if (value is JsObject item)
        {
            foreach (string name in item.Names().ToArray())
            {
                object? made = Revive(item, name, reviver);
                _ = made is JsUndefined ? Delete(item, name) : Set(item, name, made);
            }
        }

        return reviver.Run(holder, [key, value]);
    }
    static object? Parse(string text)
    {
        try
        {
            return Read(JsonElement.Parse(text));
        }
        catch (JsonException error)
        {
            throw Thrown(NewError("SyntaxError", error.Message));
        }
    }
    public static object? Read(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.String => value.GetString(),
        JsonValueKind.Number => value.GetDouble(),
        JsonValueKind.True => T,
        JsonValueKind.False => F,
        JsonValueKind.Null => null,
        JsonValueKind.Array => Arr(value.EnumerateArray().Select(Read).ToArray()),
        _ => value.EnumerateObject().Aggregate(new JsObject(), (item, field) => item.P(field.Name, Read(field.Value)))
    };
}
