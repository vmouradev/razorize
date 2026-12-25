namespace Transpiler.Runtime;

public sealed class JsTypedArray(string type, List<object?> items, bool isPart = false) : JsArray(items)
{
    internal static readonly HashSet<string> Types = ["Int8Array", "Uint8Array", "Int16Array", "Int32Array", "Uint8ClampedArray", "Uint16Array", "Uint32Array", "Float32Array", "Float64Array"];

    public string Type { get; } = type;

    public static JsTypedArray Create(string type, object? source)
    {
        IEnumerable<object?> values = source is JsObject ? Js.Each(source is JsArray ? source : Js.Invoke(Js.Global("Array"), "from", [source])) : Enumerable.Repeat<object?>(0d, Js.Nullish(source) ? 0 : (int)Js.ToNumber(source));
        JsTypedArray list = new(type, []);
        list.Items.AddRange(values.Select(list.Keep));
        return list;
    }

    double Size => Type switch { "Float64Array" => 8, "Int32Array" or "Uint32Array" or "Float32Array" => 4, "Int16Array" or "Uint16Array" => 2, _ => 1 };

    public override object? Read(string key) => key switch
    {
        "BYTES_PER_ELEMENT" => Size,
        "byteLength" => Size * Items.Count,
        "byteOffset" => 0d,
        "buffer" => throw Js.Error("The buffer of this list is not available. Create the list from an ArrayBuffer to share it"),
        _ => base.Read(key)
    };

    public JsTypedArray Randomize()
    {
        for (int index = 0; index < Items.Count; index++)
        {
            Items[index] = Keep((double)System.Security.Cryptography.RandomNumberGenerator.GetInt32(int.MinValue, int.MaxValue));
        }

        return this;
    }

    public override object? Keep(object? value)
    {
        double number = (double)Js.Num(value)!;
        int whole = Js.Int(number);
        return Type switch
        {
            "Int8Array" => (double)unchecked((sbyte)whole),
            "Uint8Array" => (double)unchecked((byte)whole),
            "Int16Array" => (double)unchecked((short)whole),
            "Int32Array" => (double)whole,
            "Uint8ClampedArray" => double.IsNaN(number) ? 0d : Math.Round(Math.Clamp(number, 0, 255), MidpointRounding.ToEven),
            "Uint16Array" => (double)unchecked((ushort)whole),
            "Uint32Array" => (double)unchecked((uint)whole),
            "Float32Array" => (double)(float)number,
            _ => number
        };
    }

    public override void Write(string key, object? value)
    {
        if (isPart)
        {
            throw Js.Error("Writing to a part made by subarray is not supported");
        }

        if (key == "length")
        {
            return;
        }

        if (!int.TryParse(key, out int index))
        {
            base.Write(key, value);
        }
        else if (index >= 0 && index < Items.Count)
        {
            Items[index] = Keep(value);
        }
    }

    internal object? Run(string name, object?[] args)
    {
        switch (name)
        {
            case "set":
                object?[] values = [.. Js.Each(args[0])];
                int start = Js.Int(Js.Arg(args, 1));
                if (start < 0 || start + values.Length > Items.Count)
                {
                    throw new JsException(Js.NewError("RangeError", "offset is out of bounds"));
                }

                for (int index = 0; index < values.Length; index++)
                {
                    Write((start + index).ToString(System.Globalization.CultureInfo.InvariantCulture), values[index]);
                }

                return Js.Undefined;
            case "subarray":
                return new JsTypedArray(Type, ((JsArray)Js.ArrayMethod(this, "slice", args)!).Items, true);
            case "sort" when Js.Nullish(Js.Arg(args, 0)):
                return Js.ArrayMethod(this, name, [Js.Fn("compare", pair => Js.Sub(pair[0], pair[1]))]);
            case "map" or "filter" or "slice":
                return Create(Type, Js.ArrayMethod(this, name, args));
            default:
                return Js.ArrayMethod(this, name, args);
        }
    }
}
