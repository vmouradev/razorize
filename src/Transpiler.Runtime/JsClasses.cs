namespace Transpiler.Runtime;

public sealed class JsPrivate(JsObject owner) : JsObject { internal override JsObject Self => owner; }

public static partial class Js
{
    public static object? Class(string name, object? parent, bool isDerived, Action<JsFunction> body)
    {
        JsFunction own = new(name, _ => throw new JsException(NewError("TypeError", $"Class constructor {name} cannot be invoked without 'new'")));
        if (isDerived)
        {
            JsFunction known = parent as JsFunction ?? throw new JsException(NewError("TypeError", $"Class extends value {Str(parent)} is not a constructor or null"));
            (own.Parent, own.Prototype.Parent) = (known, known.Read("prototype") as JsObject);
        }

        body(own);
        return own;
    }

    public static JsObject Own(object? target) => target is JsObject item ? item.Private ??= new JsPrivate(item)
        : throw new JsException(NewError("TypeError", $"Cannot read private member from {Str(target)}"));
    public static JsObject Instance(JsFunction target) => new() { Parent = target.Read("prototype") as JsObject };
    public static object? Result(object? value, object? self) => value is JsObject ? value : self;
    public static object? Create(object? type, object?[] args) => type is JsFunction function ? Build(function, args, function)
        : throw new JsException(NewError("TypeError", $"{Str(type)} is not a constructor"));
    public static object? Super(JsFunction own, object?[] args, JsFunction target) => Build(own.Parent as JsFunction, args, target);

    static object? Build(JsFunction? type, object?[] args, JsFunction target)
    {
        if (type?.Builder is { } builder)
        {
            return builder(args, target);
        }

        if (type is not null && IsNative(type))
        {
            object? made = New(Str(type.Read("name")), args);
            if (made is JsObject item && !ReferenceEquals(type, target))
            {
                item.Parent = target.Read("prototype") as JsObject;
            }

            return made;
        }

        JsObject self = Instance(target);
        return Result(type?.Run(self, args), self);
    }

    static bool IsNative(JsFunction type) => ReferenceEquals(globals.GetValueOrDefault(Str(type.Read("name"))), type);

    static bool Inherits(object? value, JsFunction type)
    {
        return IsAbove(type.Read("prototype"), value);
    }

    static bool IsAbove(object? prototype, object? value)
    {
        for (JsObject? item = (value as JsObject)?.Parent; item is not null; item = item.Parent)
        {
            if (ReferenceEquals(item, prototype))
            {
                return true;
            }
        }

        return false;
    }

    public static object? SuperGet(JsObject home, object? key, object? self) => home.Parent?.Read(Str(key), self) is { } value and not JsUndefined ? value : Method(self, Str(key));
    public static object? SuperSet(JsObject home, object? key, object? self, object? value)
    {
        if (home.Parent is { } parent && parent.TryFind(Str(key), out object? known) && known is JsAccessor own)
        {
            _ = own.Setter?.Run(self, [value]);
        }
        else
        {
            ((JsObject)self!).Define(Str(key), Obj().P("value", value).P("enumerable", true));
        }

        return value;
    }

    public static object? SuperCall(JsObject home, object? key, object? self, object?[] args) => home.Parent?.Read(Str(key), self) is JsFunction own ? own.Run(self, args)
        : IsMethod(self, Str(key)) ? Builtin(self, Str(key), args) : throw Error($"(intermediate value).{Str(key)} is not a function");
}
