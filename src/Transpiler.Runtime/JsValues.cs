using System.Globalization;
using System.Text.RegularExpressions;

namespace Transpiler.Runtime;

public sealed class JsUndefined { public override string ToString() => "undefined"; }

public sealed record JsAccessor(JsFunction? Getter, JsFunction? Setter);

public class JsError(string type) : JsObject { public string Type { get; } = type; }

public class JsObject
{
    public OrderedDictionary<string, object?> Fields { get; } = [];

    public JsObject P(object? key, object? value) { Fields[Js.Str(key)] = value; return this; }

    public JsObject Getter(object? key, object? body) => Accessor(Js.Str(key), known => new((JsFunction)body!, known?.Setter));
    public JsObject Setter(object? key, object? body) => Accessor(Js.Str(key), known => new(known?.Getter, (JsFunction)body!));
    JsObject Accessor(string key, Func<JsAccessor?, JsAccessor> change) => P(key, change(Fields.GetValueOrDefault(key) as JsAccessor));

    public JsObject S(object? source)
    {
        foreach (string key in Js.Keys(source))
        {
            Fields[key] = Js.Get(source, key);
        }

        return this;
    }

    public virtual object? Read(string key) => !Fields.TryGetValue(key, out object? value) ? Js.Undefined
        : value is not JsAccessor own ? value : own.Getter is null ? Js.Undefined : own.Getter.Run(this, Js.None);
    public virtual void Write(string key, object? value)
    {
        if (Fields.TryGetValue(key, out object? known) && known is JsAccessor own)
        {
            _ = own.Setter?.Run(this, [value]);
        }
        else
        {
            Fields[key] = value;
        }
    }

    public virtual IEnumerable<string> Names()
    {
        List<string> numeric = Fields.Keys.Where(IsIndex).ToList();
        if (numeric.Count == 0)
        {
            return Fields.Keys.ToList();
        }

        return numeric.OrderBy(uint.Parse).Concat(Fields.Keys.Where(key => !IsIndex(key))).ToList();
    }

    static bool IsIndex(string key) => key.Length is > 0 and < 10 && key.All(char.IsAsciiDigit) && (key.Length == 1 || key[0] != '0');
}

public sealed class JsArray(List<object?> items) : JsObject
{
    public List<object?> Items { get; } = items;
    public override object? Read(string key) => key == "length" ? (double)Items.Count
        : int.TryParse(key, NumberStyles.None, CultureInfo.InvariantCulture, out int index) ? (index < Items.Count ? Items[index] : Js.Undefined) : base.Read(key);
    public override void Write(string key, object? value)
    {
        if (key == "length") { int size = (int)Js.ToNumber(value); while (Items.Count > size) { Items.RemoveAt(Items.Count - 1); } while (Items.Count < size) { Items.Add(Js.Undefined); } return; }
        if (!int.TryParse(key, NumberStyles.None, CultureInfo.InvariantCulture, out int index)) { base.Write(key, value); return; }
        while (Items.Count <= index)
        {
            Items.Add(Js.Undefined);
        }

        Items[index] = value;
    }
    public override IEnumerable<string> Names() => Enumerable.Range(0, Items.Count).Select(index => index.ToString(CultureInfo.InvariantCulture)).Concat(base.Names());
}

public sealed class JsFunction(string name, Func<object?[], object?> body) : JsObject
{
    public Func<object?[], object?> Body { get; } = body;
    public Func<object?, object?[], object?>? Receiver { get; init; }
    public object? Run(object? self, object?[] args) => Receiver is null ? Body(args) : Receiver(self, args);
    public string? Method { get; init; }
    public bool IsPreventing { get; init; }
    public bool IsStopping { get; init; }
    public override object? Read(string key) => key == "name" && !Fields.ContainsKey(key) ? name : base.Read(key);
}

public sealed class JsRegex(string source, string flags) : JsObject
{
    public string Source { get; } = source;
    public bool IsGlobal { get; } = flags.Contains('g');
    public Regex Value { get; } = new(source, RegexOptions.ECMAScript | (flags.Contains('i') ? RegexOptions.IgnoreCase : 0) | (flags.Contains('m') ? RegexOptions.Multiline : 0));
}

public sealed class JsMap(bool isSet) : JsObject
{
    public bool IsSet { get; } = isSet;
    public List<(object? Key, object? Value)> Entries { get; } = [];
    public int Find(object? key) => Entries.FindIndex(item => Js.IsSame(item.Key, key));
    public override object? Read(string key) => key == "size" ? (double)Entries.Count : base.Read(key);
}

public sealed class JsSpread(object? value) { public object? Value { get; } = value; }

public sealed class JsException(object? value) : Exception(value is JsObject error && error.Read("message") is string text ? text : Js.Str(value))
{
    public object? Value { get; } = value;
}

public sealed class JsSymbol(string name) { public override string ToString() => $"Symbol({name})"; }
