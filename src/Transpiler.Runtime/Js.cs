using System.Globalization;
using System.Numerics;

namespace Transpiler.Runtime;

public static partial class Js
{
    public static readonly object Undefined = new JsUndefined();
    public static object? Null => null;
    public static readonly object? T = true;
    public static readonly object? F = false;
    public static readonly object?[] None = [];

    public static JsObject Obj() => new();
    public static object? Arr(object?[] items) => new JsArray([.. items]);
    public static object? Fn(string name, Func<object?[], object?> body, int length = 0) => new JsFunction(name, body) { Length = length };
    public static object? Fn(string name, bool isPreventing, bool isStopping, Func<object?[], object?> body, int length = 0) => new JsFunction(name, body) { Length = length, IsPreventing = isPreventing, IsStopping = isStopping };
    public static object? Fn(string name, bool isPreventing, bool isStopping, Func<object?, object?[], object?> body, int length = 0) => new JsFunction(name, args => body(Undefined, args)) { Length = length, Receiver = body, IsPreventing = isPreventing, IsStopping = isStopping };
    public static object? Async(Func<JsPromise, Task> body)
    {
        JsPromise promise = new();
        _ = body(promise);
        return promise;
    }
    public static JsAwaiter Await(object? value) => new(value);
    public static object? Big(string text) => BigInteger.Parse(text, CultureInfo.InvariantCulture);
    public static object? Seq(params object?[] values) => values[^1];
    public static object? Regex(string source, string flags) => new JsRegex(source, flags);
    public static object? Spread(object? value) => new JsSpread(value);
    public static object?[] Args(object?[] values) => values.SelectMany(item => item is JsSpread spread ? Each(spread.Value) : [item]).ToArray();
    public static object? Arg(object?[] values, int index) => index < values.Length ? values[index] : Undefined;
    public static object? Rest(object? source, int index) => new JsArray((source is object?[] values ? values : Each(source)).Skip(index).ToList());
    public static object? Omit(object? source, object?[] names)
    {
        HashSet<string> excluded = names.Select(Str).ToHashSet();
        JsObject copy = new();
        foreach (string key in Keys(source).Concat((source as JsObject)?.Symbols() ?? []))
        {
            if (!excluded.Contains(key))
            {
                copy.Fields[key] = Get(source, key);
            }
        }

        return copy;
    }

    public static readonly object Unset = new();
    public static object? Ready(object? value, string name) => ReferenceEquals(value, Unset) ? Early(name) : value;
    public static JsException Wrong(string message) => new(NewError("TypeError", message));
    static object? Early(string name) => throw new JsException(NewError("ReferenceError", $"Cannot access '{name}' before initialization"));
    public static object? Constant(object? _) => throw Wrong("Assignment to constant variable.");
    public static object? Fail(string message) => throw new NotSupportedException(message);
    public static object? Missing(string name)
    {
        if (JsHost.Current is null && JsReact.IsInteractive)
        {
            throw new JsPending();
        }

        object? value = JsHost.Current is not null ? Get(Global("window"), name) : name == "global" ? ServerGlobal() : Undefined;
        return value is JsUndefined ? throw new JsException(NewError("ReferenceError", $"{name} is not defined")) : value;
    }

    public static Exception Error(string message) => new JsException(NewError("Error", message));
    public static JsObject NewError(string type, object? message) => new JsError(type).P("name", type).P("message", message);
    public static string Describe(object? error) => error is JsObject item && item.Read("stack") is string stack ? stack : Str(error);
    public static Exception Thrown(object? value) => new JsException(value);
    public static object? Caught(Exception error) => error is JsException own ? own.Value : NewError("Error", error.Message);

    public static bool Nullish(object? value) => value is null || ReferenceEquals(value, Undefined);
    public static bool True(object? value) => value switch
    {
        null or JsUndefined => false,
        bool flag => flag,
        string text => text.Length > 0,
        double number => number != 0 && !double.IsNaN(number),
        BigInteger big => !big.IsZero,
        _ => true
    };

    public static string Str(object? value) => value switch
    {
        null => "null",
        string text => text,
        bool flag => flag ? "true" : "false",
        double number => NumberText(number),
        JsUndefined => "undefined",
        JsArray list => string.Join(",", list.Items.Select(item => Nullish(item) ? "" : Str(item))),
        JsProxy { IsList: true } proxy => Str(proxy.Copy()),
        JsFunction => "function",
        JsRegex regex => $"/{regex.Source}/{regex.Flags}",
        JsError error => Str(error.Read("name")) + (Str(error.Read("message")) is { Length: > 0 } message ? ": " + message : ""),
        JsObject item and not JsRemote when item.TryFind("toString", out object? own) && own is JsFunction shown => Str(shown.Run(item, None)),
        JsObject => "[object Object]",
        _ => value.ToString() ?? ""
    };

    static string NumberText(double number)
    {
        if (double.IsNaN(number))
        {
            return "NaN";
        }

        if (double.IsInfinity(number))
        {
            return number > 0 ? "Infinity" : "-Infinity";
        }

        if (number == 0)
        {
            return "0";
        }

        string shortest = Math.Abs(number).ToString("R", CultureInfo.InvariantCulture);
        int marker = shortest.IndexOf('E');
        string mantissa = marker < 0 ? shortest : shortest[..marker];
        int point = mantissa.IndexOf('.');
        string digits = mantissa.Replace(".", "");
        int position = (point < 0 ? mantissa.Length : point) + (marker < 0 ? 0 : int.Parse(shortest[(marker + 1)..], NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture));
        int zeros = digits.Length - digits.TrimStart('0').Length;
        digits = digits[zeros..].TrimEnd('0');
        position -= zeros;
        string result = position is > 0 and <= 21 ? (digits.Length <= position ? digits.PadRight(position, '0') : digits[..position] + "." + digits[position..])
            : position is > -6 and <= 0 ? "0." + new string('0', -position) + digits
            : digits[..1] + (digits.Length > 1 ? "." + digits[1..] : "") + "e" + (position > 0 ? "+" : "-") + Math.Abs(position - 1);
        return number < 0 ? "-" + result : result;
    }

    public static double ToNumber(object? value)
    {
        switch (value)
        {
            case double number: return number;
            case BigInteger big: return (double)big;
            case JsDate date: return date.Value;
            case null: return 0;
            case bool flag: return flag ? 1 : 0;
            case JsUndefined: return double.NaN;
            case string text:
                text = text.Trim();
                if (text.Length == 0)
                {
                    return 0;
                }

                if (text.Length > 1 && text[0] == '0' && char.IsAsciiLetter(text[1]) && text[1] is not ('e' or 'E'))
                {
                    return Integer(text, out BigInteger whole) ? (double)whole : double.NaN;
                }

                if (text is "Infinity" or "+Infinity")
                {
                    return double.PositiveInfinity;
                }

                if (text == "-Infinity")
                {
                    return double.NegativeInfinity;
                }

                return char.IsAsciiLetter(text[^1]) || !double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out double parsed) ? double.NaN : parsed;
            case JsObject item: return ToNumber(Primitive(item));
            default: return double.NaN;
        }
    }

    internal static int Int(object? value)
    {
        double number = ToNumber(value);
        return double.IsFinite(number) ? unchecked((int)(long)(Math.Truncate(number) % 4294967296)) : 0;
    }

    static object? Primitive(object? value) => value is not JsObject item ? value : Plain(item) is { } own and not JsUndefined ? own : Str(value);
    static object? Plain(JsObject item) => item is not (JsRemote or JsDate) && item.TryFind("valueOf", out object? body) && body is JsFunction own && own.Run(item, None) is { } value and not JsObject ? value : Undefined;
    static readonly System.Collections.Concurrent.ConcurrentDictionary<string, JsObject> templates = new();
    public static object? Strings(string id, object?[] cooked, object?[] raw) => templates.GetOrAdd(id, _ => ((JsObject)Arr(cooked)!).P("raw", Arr(raw)));
    public static object? Interop(object? module, object? space) => module is JsObject own && True(own.Read("__esModule")) ? module : space;
    public static object? Namespace(object? module) => new JsObject { Parent = module as JsObject }.P("default", module);
    public static object? Default(object? module) => module is JsObject item && True(item.Read("__esModule")) && item.TryFind("default", out _) ? Get(item, "default") : module;
    public static object? Text(object?[] parts) => string.Concat(parts.Select(Str));
    public static object? Add(object? left, object? right)
    {
        (left, right) = (Primitive(left), Primitive(right));
        return left is string || right is string ? Str(left) + Str(right) : Compute(left, right, (a, b) => a + b, (a, b) => a + b);
    }
    static object? Compute(object? left, object? right, Func<double, double, double> numbers, Func<BigInteger, BigInteger, BigInteger> bigs) => IsBig(ref left) | IsBig(ref right) && left is BigInteger first && right is BigInteger second ? bigs(first, second)
        : left is BigInteger || right is BigInteger ? throw new JsException(NewError("TypeError", "Cannot mix BigInt and other types, use explicit conversions")) : numbers(ToNumber(left), ToNumber(right));
    public static object? Sub(object? left, object? right) => Compute(left, right, (a, b) => a - b, (a, b) => a - b);
    public static object? Mul(object? left, object? right) => Compute(left, right, (a, b) => a * b, (a, b) => a * b);
    public static object? Div(object? left, object? right) => Compute(left, right, (a, b) => a / b, (a, b) => BigInteger.Divide(a, Divisor(b)));
    public static object? Mod(object? left, object? right) => Compute(left, right, (a, b) => a % b, (a, b) => BigInteger.Remainder(a, Divisor(b)));
    static BigInteger Divisor(BigInteger value) => value.IsZero ? throw new JsException(NewError("RangeError", "Division by zero")) : value;
    public static object? Pow(object? left, object? right) => Compute(left, right, Math.Pow, Power);
    static BigInteger Power(BigInteger value, BigInteger exponent) => exponent.Sign < 0 ? throw new JsException(NewError("RangeError", "Exponent must be non-negative"))
        : exponent.IsZero || value.IsOne ? BigInteger.One : value.IsZero ? value : value == BigInteger.MinusOne ? exponent.IsEven ? BigInteger.One : value
        : BigInteger.Pow(value, Limited((value.GetBitLength() - 1) * exponent, exponent));
    static BigInteger Shift(BigInteger value, BigInteger count) => value.IsZero ? value : count.Sign >= 0 ? value << Limited(value.GetBitLength() + count, count)
        : -count > value.GetBitLength() ? value.Sign < 0 ? BigInteger.MinusOne : BigInteger.Zero : value >> (int)-count;
    static int Limited(BigInteger size, BigInteger count) => size > 1 << 30 ? throw new JsException(NewError("RangeError", "Maximum BigInt size exceeded")) : (int)count;
    static object? Bits(object? left, object? right, Func<int, int, double> numbers, Func<BigInteger, BigInteger, BigInteger> bigs) => IsBig(ref left) | IsBig(ref right)
        ? Compute(left, right, (_, _) => 0, bigs) : numbers(Int(left), Int(right));
    static bool IsBig(ref object? value) => (value = value is JsObject and not JsDate ? Primitive(value) : value) is BigInteger;
    public static object? BitAnd(object? left, object? right) => Bits(left, right, (a, b) => a & b, (a, b) => a & b);
    public static object? BitOr(object? left, object? right) => Bits(left, right, (a, b) => a | b, (a, b) => a | b);
    public static object? BitXor(object? left, object? right) => Bits(left, right, (a, b) => a ^ b, (a, b) => a ^ b);
    public static object? Shl(object? left, object? right) => Bits(left, right, (a, b) => a << (b & 31), Shift);
    public static object? Shr(object? left, object? right) => Bits(left, right, (a, b) => a >> (b & 31), (a, b) => Shift(a, -b));
    public static object? UShr(object? left, object? right) => Bits(left, right, (a, b) => (uint)a >> (b & 31), (_, _) => throw Wrong("BigInts have no unsigned right shift, use >> instead"));
    public static object? BitNot(object? value) => IsBig(ref value) ? -(BigInteger)value! - 1 : (double)~Int(value);
    public static object? Not(object? value) => !True(value);
    public static object? Neg(object? value) => IsBig(ref value) ? -(BigInteger)value! : -ToNumber(value);
    public static object? Num(object? value) => ToNumber(WithoutBig(value));
    public static object? Numeric(object? value) => IsBig(ref value) ? value : ToNumber(value);
    static object? WithoutBig(object? value) => IsBig(ref value) ? throw Wrong("Cannot convert a BigInt value to a number") : value;
    public static object? Inc(object? value) => IsBig(ref value) ? (BigInteger)value! + 1 : ToNumber(value) + 1;
    public static object? Dec(object? value) => IsBig(ref value) ? (BigInteger)value! - 1 : ToNumber(value) - 1;

    static bool Order(object? left, object? right, Func<double, double, bool> numbers, Func<int, bool> texts)
    {
        (left, right) = (left is JsDate start ? start.Value : Primitive(left), right is JsDate end ? end.Value : Primitive(right));
        return left is string first && right is string second ? texts(string.CompareOrdinal(first, second))
            : left is BigInteger || right is BigInteger ? numbers(Distance(left, right), 0) : numbers(ToNumber(left), ToNumber(right));
    }

    static double Distance(object? left, object? right)
    {
        if (left is not BigInteger big)
        {
            return -Distance(right, left);
        }

        if (right is BigInteger other || (right is string text && Integer(text, out other)))
        {
            return big.CompareTo(other);
        }

        double number = right is string ? double.NaN : ToNumber(right);
        if (!double.IsFinite(number))
        {
            return -number;
        }

        int order = big.CompareTo(new BigInteger(number));
        return order != 0 ? order : Math.Truncate(number) - number;
    }

    static bool Integer(string text, out BigInteger value)
    {
        value = BigInteger.Zero;
        text = text.Trim();
        int radix = text.Length > 1 && text[0] == '0' ? char.ToLowerInvariant(text[1]) switch { 'x' => 16, 'o' => 8, 'b' => 2, _ => 0 } : 0;
        if (radix == 0)
        {
            return text.Length == 0 || BigInteger.TryParse(text, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out value);
        }

        foreach (char letter in text.AsSpan(2))
        {
            int digit = char.IsAsciiHexDigit(letter) ? Convert.ToInt32(letter.ToString(), 16) : radix;
            if (digit >= radix)
            {
                return false;
            }

            value = value * radix + digit;
        }

        return text.Length > 2;
    }


    public static object? Lt(object? left, object? right) => Order(left, right, (a, b) => a < b, order => order < 0);
    public static object? Gt(object? left, object? right) => Order(left, right, (a, b) => a > b, order => order > 0);
    public static object? Le(object? left, object? right) => Order(left, right, (a, b) => a <= b, order => order <= 0);
    public static object? Ge(object? left, object? right) => Order(left, right, (a, b) => a >= b, order => order >= 0);

    public static bool IsSame(object? left, object? right) => (left, right) switch
    {
        (double a, double b) => a == b,
        (string a, string b) => a == b,
        (bool a, bool b) => a == b,
        (BigInteger a, BigInteger b) => a == b,
        (JsSymbol a, JsSymbol b) => a.Equals(b),
        _ => ReferenceEquals(left, right)
    };
    static bool IsEqual(object? left, object? right)
    {
        if (Nullish(left) || Nullish(right))
        {
            return Nullish(left) && Nullish(right);
        }

        if (left is JsObject && right is JsObject || left!.GetType() == right!.GetType())
        {
            return IsSame(left, right);
        }

        (left, right) = (Primitive(left), Primitive(right));
        return left is string && right is string ? IsSame(left, right) : left is BigInteger || right is BigInteger ? Distance(left, right) == 0 : ToNumber(left) == ToNumber(right);
    }
    public static object? Same(object? left, object? right) => IsSame(left, right);
    public static object? NotSame(object? left, object? right) => !IsSame(left, right);
    public static object? Equal(object? left, object? right) => IsEqual(left, right);
    public static object? NotEqual(object? left, object? right) => !IsEqual(left, right);
    public static object? In(object? key, object? target) => target is JsRemote remote ? remote.Has(Str(key)) : target is IJsProxy proxy ? proxy.Has(Str(key)) : target is JsObject item ? item.Names().Contains(Str(key)) || item.TryFind(Str(key), out _) || IsMethod(item, Str(key)) || (Str(key) == "length" && item is JsArray or JsFunction) : throw Wrong($"Cannot use 'in' operator to search for '{Str(key)}' in {Str(target)}");
    static bool IsKnown(JsFunction type, string name) => globals.TryGetValue(name, out object? own) ? ReferenceEquals(own, type) : (JsHost.Current ?? type.Owner)?.IsGlobal(name, type) is true;
    public static object? InstanceOf(object? value, object? type) => type is JsObject and not JsRemote && ((JsObject)type).Read("Symbol(Symbol.hasInstance)") is JsFunction check ? True(check.Run(type, [value]))
        : type is JsFunction { Target: { } bound } ? InstanceOf(value, bound)
        : type is not null and not JsUndefined and (not JsObject or not (JsFunction or JsRemote or IJsProxy)) ? throw Wrong("Right-hand side of 'instanceof' is not callable")
        : type is JsFunction function && (Inherits(value, function) || IsKnown(function, Str(function.Read("name"))) && IsKind(value, function));
    static bool IsKind(object? value, JsFunction type) => value is JsRemote remote && remote.IsKind(Str(type.Read("name"))) || type.Builder is null && Str(type.Read("name")) switch
    {
        "Array" => value is JsArray and not JsTypedArray or JsProxy { IsList: true },
        string name when JsTypedArray.Types.Contains(name) => value is JsTypedArray numbers && numbers.Type == name,
        "Error" => value is JsError,
        string name when name.EndsWith("Error", StringComparison.Ordinal) => value is JsError error && error.Type == name,
        "Promise" => value is JsPromise,
        "Map" => value is JsMap { IsSet: false },
        "Set" => value is JsMap { IsSet: true },
        "RegExp" => value is JsRegex,
        "Object" => value is JsObject and not JsModule and not { IsBare: true },
        "Function" => value is JsFunction,
        _ => false
    };
    public static object? TypeOf(object? value) => value switch
    {
        JsUndefined => "undefined",
        string => "string",
        double => "number",
        BigInteger => "bigint",
        bool => "boolean",
        JsFunction => "function",
        JsSymbol => "symbol",
        _ => "object"
    };

    public static object? Get(object? target, object? key)
    {
        if (Nullish(target))
        {
            throw Wrong($"Cannot read properties of {Str(target)} (reading '{Str(key)}')");
        }

        if (target is JsObject item)
        {
            object? value = item.Read(Str(key));
            return ReferenceEquals(value, Undefined) && !item.Fields.ContainsKey(Str(key)) ? Method(target, Str(key)) : value;
        }
        if (target is JsSymbol symbol && key is "description")
        {
            return symbol.Name;
        }

        if (target is string text)
        {
            if (Str(key) == "length")
            {
                return (double)text.Length;
            }

            if (int.TryParse(Str(key), NumberStyles.None, CultureInfo.InvariantCulture, out int index))
            {
                return index < text.Length ? text[index].ToString() : Undefined;
            }
        }
        return Method(target, Str(key));
    }

    static object? Method(object? target, string name) => target is JsObject { IsBare: true } or JsModule ? Undefined : name == "toString" && target is JsObject && Tag(target) == "Object" ? Get(Get(globals["Object"], "prototype"), name) : IsMethod(target, name) ? new JsFunction(name, args => Builtin(target, name, args)) { Method = name }
        : name == "constructor" && target is not (JsRemote or JsSymbol or JsDate) && target is not JsObject { Parent: not null } && globals.TryGetValue(target is JsTypedArray list ? list.Type : Tag(target), out object? type) ? type : Undefined;
    public static object? Set(object? target, object? key, object? value)
    {
        if (target is not JsObject item)
        {
            throw Wrong($"Cannot set properties of {Str(target)} (setting '{Str(key)}')");
        }

        item.Write(Str(key), value);
        return value;
    }
    public static object? Delete(object? target, object? key) { if (target is JsModule module) { module.Refuse(Str(key)); } else if (target is JsObject item) { item.Fields.Remove(Str(key)); } return T; }

    public static object? Call(object? function, object?[] args) => function is JsFunction own ? own.Body(args) : throw Wrong($"{Str(function)} is not a function");
    public static object? Invoke(object? target, object? key, object?[] args)
    {
        if (target is JsRemote remote)
        {
            return remote.Call(Str(key), args);
        }

        if (target is JsObject item && item.Read(Str(key)) is JsFunction own)
        {
            return own.Run(item.Self, args);
        }

        if (Nullish(target))
        {
            throw Wrong($"Cannot read properties of {Str(target)} (reading '{Str(key)}')");
        }

        return IsMethod(target, Str(key)) ? Builtin(target, Str(key), args) : throw Wrong($"{Str(key)} is not a function");
    }

    internal static object? Native(JsFunction method, object? self, object?[] args)
    {
        string name = method.Method!;
        if (self is not JsRemote && IsBuiltin(self, name))
        {
            return Builtin(self, name, args);
        }

        if (self is not JsObject like || self is JsRemote || !arrays.Contains(name))
        {
            return self is JsObject item and not JsRemote && (item.Read(name) as JsFunction)?.Method == name ? throw Wrong($"Method {name} called on incompatible receiver {Str(self)}") : Invoke(self, name, args);
        }

        JsArray copy = new(Enumerable.Range(0, (int)ToNumber(like.Read("length"))).Select(index => like.Read(Str((double)index))).ToList());
        object?[] before = [.. copy.Items];
        object? result = ArrayMethod(copy, name, args);
        for (int index = 0; index < copy.Items.Count; index++)
        {
            if (index >= before.Length || !IsSame(before[index], copy.Items[index]))
            {
                like.Write(Str((double)index), copy.Items[index]);
            }
        }

        if (copy.Items.Count != before.Length)
        {
            like.Write("length", (double)copy.Items.Count);
        }

        return ReferenceEquals(result, copy) ? self : result;
    }

    public static IEnumerable<string> Keys(object? target) => target is JsObject item ? item.Names()
        : target is string text ? Enumerable.Range(0, text.Length).Select(index => index.ToString(CultureInfo.InvariantCulture)).ToList() : [];

    public static IEnumerable<object?> Each(object? target) => target switch
    {
        JsGenerator => Steps(target),
        JsProxy { IsList: true } proxy => EachItem(proxy),
        JsObject when IteratorOf(target) is { } own => Steps(own.Run(target, None)),
        JsArray list => EachItem(list),
        string text => text.EnumerateRunes().Select(rune => (object?)rune.ToString()),
        JsMap { IsSet: true } set => set.Live().Select(item => item.Key),
        JsMap map => map.Live().Select(item => Arr([item.Key, item.Value])),
        _ => throw Wrong($"{Str(target)} is not iterable")
    };
    static IEnumerable<object?> EachItem(JsProxy list)
    {
        for (int index = 0; index < ToNumber(list.Read("length")); index++)
        {
            yield return list.Read(Str((double)index));
        }
    }
    static IEnumerable<object?> EachItem(JsArray list)
    {
        for (int index = 0; index < list.Items.Count; index++)
        {
            yield return list.Items[index];
        }
    }
}
