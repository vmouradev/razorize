using System.Globalization;

namespace Transpiler.Runtime;

public sealed class JsUndefined { public override string ToString() => "undefined"; }

public sealed record JsAccessor(JsFunction? Getter, JsFunction? Setter);

public class JsError(string type) : JsObject { public string Type { get; } = type; }

public class JsObject
{
    public OrderedDictionary<string, object?> Fields { get; } = [];
    internal JsObject? Parent { get; set; }
    internal bool IsBare { get; private set; }
    internal JsObject? Private { get; set; }
    internal virtual JsObject Self => this;
    internal HashSet<string>? Hidden { get; private set; }

    public JsObject P(object? key, object? value) { Fields[Js.Str(key)] = value; return this; }

    public JsObject Above(object? parent)
    {
        if (parent is null or JsObject)
        {
            (Parent, IsBare) = (parent as JsObject, parent is null);
        }

        return this;
    }

    public JsObject Getter(object? key, object? body) => Accessor(Js.Str(key), known => new((JsFunction)body!, known?.Setter));
    public JsObject Setter(object? key, object? body) => Accessor(Js.Str(key), known => new(known?.Getter, (JsFunction)body!));
    JsObject Accessor(string key, Func<JsAccessor?, JsAccessor> change) => P(key, change(Fields.GetValueOrDefault(key) as JsAccessor));

    public JsObject S(object? source) => Copy(source, null);
    internal JsObject Copy(object? source, HashSet<string>? excluded)
    {
        if (source is JsObject { Hidden: not { Count: > 0 } } plain && plain.GetType() == typeof(JsObject))
        {
            _ = Fields.EnsureCapacity(Fields.Count + plain.Fields.Count);
            for (int index = 0; index < plain.Fields.Count; index++)
            {
                (string key, object? value) = plain.Fields.GetAt(index);
                if (excluded?.Contains(key) is not true)
                {
                    Fields[key] = value is JsAccessor ? plain.Read(key) : value;
                }
            }

            return this;
        }

        foreach (string key in Js.Keys(source).Concat((source as JsObject)?.Symbols() ?? []))
        {
            if (excluded?.Contains(key) is not true)
            {
                Fields[key] = Js.Get(source, key);
            }
        }

        return this;
    }

    public virtual object? Read(string key) => Read(key, Self);
    internal object? Read(string key, object? self) => !TryFind(key, out object? value) ? Js.Undefined
        : value is not JsAccessor own ? value : own.Getter is null ? Js.Undefined : own.Getter.Run(self, Js.None);
    internal bool TryFind(string key, out object? value)
    {
        for (JsObject? item = this; item is not null; item = item.Parent)
        {
            if (item.Fields.TryGetValue(key, out value))
            {
                return true;
            }
        }

        value = null;
        return false;
    }

    public virtual void Write(string key, object? value)
    {
        if (TryFind(key, out object? known) && known is JsAccessor own)
        {
            _ = own.Setter?.Run(Self, [value]);
        }
        else
        {
            if (Hidden is not null && !Fields.ContainsKey(key))
            {
                _ = Hidden.Remove(key);
            }

            Fields[key] = value;
        }
    }

    internal void Define(string key, JsObject descriptor)
    {
        bool isKnown = Fields.ContainsKey(key);
        JsFunction? getter = descriptor.Read("get") as JsFunction;
        JsFunction? setter = descriptor.Read("set") as JsFunction;
        if (getter is not null || setter is not null)
        {
            Fields[key] = new JsAccessor(getter, setter);
        }
        else if (descriptor.TryFind("value", out _) || (!isKnown && Read(key) is JsUndefined))
        {
            object? value = descriptor.Read("value");
            if (this is JsArray)
            {
                _ = Fields.Remove(key);
                Write(key, value);
            }
            else
            {
                Fields[key] = value;
            }
        }

        if (descriptor.TryFind("enumerable", out object? isShown) ? Js.True(isShown) : isKnown && Hidden?.Contains(key) is not true)
        {
            _ = Hidden?.Remove(key);
        }
        else
        {
            _ = (Hidden ??= []).Add(key);
        }
    }

    public virtual IEnumerable<string> Names() => Hidden is { Count: > 0 } hidden ? OwnNames().Where(key => !hidden.Contains(key)).ToList() : OwnNames();
    public virtual IEnumerable<string> Symbols() => Fields.Keys.Where(key => JsSymbol.IsKey(key) && Hidden?.Contains(key) is not true).ToList();
    internal IEnumerable<string> OwnNames()
    {
        List<string> shown = new(Fields.Count);
        bool hasIndex = false;
        foreach (string key in Fields.Keys)
        {
            if (!JsSymbol.IsKey(key))
            {
                shown.Add(key);
                hasIndex |= IsIndex(key);
            }
        }

        return hasIndex ? shown.Where(IsIndex).OrderBy(uint.Parse).Concat(shown.Where(key => !IsIndex(key))).ToList() : shown;
    }

    static bool IsIndex(string key) => key.Length is > 0 and < 10 && char.IsAsciiDigit(key[0]) && key.All(char.IsAsciiDigit) && (key.Length == 1 || key[0] != '0');
}

public sealed class JsModule : JsObject
{
    public JsModule(OrderedDictionary<string, Func<object?>> members)
    {
        foreach ((string name, Func<object?> read) in members)
        {
            Fields[name] = new JsAccessor(new JsFunction(name, _ => read()), null);
        }

        Fields["Symbol(Symbol.toStringTag)"] = "Module";
    }

    public override IEnumerable<string> Symbols() => [];
    public override void Write(string key, object? value) => throw Js.Wrong(Fields.ContainsKey(key) ? $"Cannot assign to read only property '{key}' of object '[object Module]'" : $"Cannot add property {key}, object is not extensible");
    internal void Refuse(string key)
    {
        if (Fields.ContainsKey(key))
        {
            throw Js.Wrong($"Cannot delete property '{key}' of [object Module]");
        }
    }
}

public sealed class JsList(List<object?> items) : JsArray(items)
{
    public override object? Read(string key) => key == "item"
        ? Js.Fn("item", args => Js.ToNumber(Js.Arg(args, 0)) is >= 0 and double index && index < Items.Count ? Items[(int)index] : Js.Null)
        : base.Read(key);
}

public class JsArray(List<object?> items) : JsObject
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
    public virtual object? Keep(object? value) => value;
    public override IEnumerable<string> Names() => Enumerable.Range(0, Items.Count).Select(index => index.ToString(CultureInfo.InvariantCulture)).Concat(base.Names());
}

public class JsFunction(string name, Func<object?[], object?> body) : JsObject
{
    public Func<object?[], object?> Body { get; } = body;
    public Func<object?, object?[], object?>? Receiver { get; init; }
    public Func<object?[], JsFunction, object?>? Builder { get; set; }
    internal JsHost? Owner { get; set; }
    internal JsFunction? Target { get; init; }
    public JsObject Prototype
    {
        get
        {
            if (field is null)
            {
                field = new JsObject();
                field.Define("constructor", new JsObject().P("value", this));
            }

            return field;
        }
    }
    public object? Run(object? self, object?[] args) => Method is not null && !Js.Nullish(self) ? Js.Native(this, self, args) : Receiver is null ? Body(args) : Receiver(self, args);
    public string? Method { get; init; }
    public int Length { get; init; }
    public override IEnumerable<string> Names() => base.Names().Where(key => key != "prototype");
    public bool IsPreventing { get; init; }
    public bool IsStopping { get; init; }
    public override object? Read(string key) => Fields.ContainsKey(key) ? base.Read(key) : key switch { "name" => name, "length" => (double)Length, "prototype" => Prototype, _ => base.Read(key) };
}

public sealed class JsMap(bool isSet) : JsObject
{
    public bool IsSet { get; } = isSet;
    long last;
    public List<(object? Key, object? Value, long Order)> Entries { get; } = [];
    public void Set(int index, object? key, object? value)
    {
        if (index < 0)
        {
            key = key is 0d ? 0d : key;
            Entries.Add((key, IsSet ? key : value, ++last));
            return;
        }

        Entries[index] = (Entries[index].Key, value, Entries[index].Order);
    }
    public IEnumerable<(object? Key, object? Value)> Live()
    {
        long seen = 0;
        for (int index = 0; ; index++)
        {
            index = Math.Min(index, Entries.Count);
            while (index > 0 && Entries[index - 1].Order > seen)
            {
                index--;
            }

            if (index == Entries.Count)
            {
                yield break;
            }

            (object? key, object? value, seen) = Entries[index];
            yield return (key, value);
        }
    }
    public int Find(object? key) => Entries.FindIndex(key is double.NaN ? item => item.Key is double.NaN : item => Js.IsSame(item.Key, key));
    public override object? Read(string key) => key == "size" ? (double)Entries.Count : base.Read(key);
}

public sealed class JsSpread(object? value) { public object? Value { get; } = value; }

public sealed class JsException(object? value) : Exception(value is JsObject error && error.Read("message") is string text ? text : Js.Str(value))
{
    public object? Value { get; } = value;
}

public sealed class JsSymbol : IEquatable<JsSymbol>
{
    static long last;

    JsSymbol(string name, string key) => (Name, Key) = (name, key);
    public JsSymbol(string name) : this(name, name.StartsWith("Symbol.", StringComparison.Ordinal) ? $"Symbol({name})" : $"Symbol(#{Interlocked.Increment(ref last)}:{name})") { }

    public string Name { get; }
    public string Key { get; }

    public static JsSymbol For(string name) => new(name, $"Symbol(@:{name})");
    public static bool IsKey(string key) => key.StartsWith("Symbol(", StringComparison.Ordinal);
    public static object From(string key) => !IsKey(key) ? key : new JsSymbol(key[(key.IndexOf(key[7] is '#' or '@' ? ':' : '(') + 1)..^1], key);

    public bool Equals(JsSymbol? other) => other?.Key == Key;
    public override bool Equals(object? obj) => Equals(obj as JsSymbol);
    public override int GetHashCode() => Key.GetHashCode(StringComparison.Ordinal);
    public override string ToString() => Key;
}
