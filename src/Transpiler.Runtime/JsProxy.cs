namespace Transpiler.Runtime;

public interface IJsProxy
{
    object? Has(string key);
}

static class JsTraps
{
    public static object? Get(object owner, JsObject target, JsObject handler, string key) => handler.Read("get") is JsFunction trap ? trap.Run(handler, [target, JsSymbol.From(key), owner]) : Js.Get(target, key);
    public static object? Has(JsObject target, JsObject handler, string key) => handler.Read("has") is JsFunction trap ? Js.True(trap.Run(handler, [target, JsSymbol.From(key)])) : Js.In(key, target);
    public static IEnumerable<string> Names(JsObject target, JsObject handler) => handler.Read("ownKeys") is JsFunction trap ? Js.Each(trap.Run(handler, [target])).Select(Js.Str).Where(key => !JsSymbol.IsKey(key)).ToList() : target.Names();
    public static IEnumerable<string> Symbols(JsObject target, JsObject handler) => handler.Read("ownKeys") is JsFunction trap ? Js.Each(trap.Run(handler, [target])).Select(Js.Str).Where(JsSymbol.IsKey).ToList() : target.Symbols();

    public static void Set(object owner, JsObject target, JsObject handler, string key, object? value)
    {
        if (handler.Read("set") is JsFunction trap)
        {
            _ = trap.Run(handler, [target, JsSymbol.From(key), value, owner]);
        }
        else
        {
            target.Write(key, value);
        }
    }
}

public sealed class JsProxy(JsObject target, JsObject handler) : JsObject, IJsProxy
{
    public bool IsList => target is JsArray and not JsTypedArray or JsProxy { IsList: true };

    public JsArray Copy()
    {
        JsArray items = new([]);
        for (int index = 0; index < Js.ToNumber(Read("length")); index++)
        {
            items.Items.Add(Read(Js.Str((double)index)));
        }

        return items;
    }

    public override object? Read(string key) => JsTraps.Get(this, target, handler, key);
    public override void Write(string key, object? value) => JsTraps.Set(this, target, handler, key, value);
    public override IEnumerable<string> Names() => JsTraps.Names(target, handler);
    public override IEnumerable<string> Symbols() => JsTraps.Symbols(target, handler);
    public object? Has(string key) => JsTraps.Has(target, handler, key);
}

public sealed class JsProxyFunction : JsFunction, IJsProxy
{
    readonly JsFunction target;
    readonly JsObject handler;

    public JsProxyFunction(JsFunction target, JsObject handler) : base(Js.Str(target.Read("name")), args => Apply(target, handler, Js.Undefined, args))
    {
        (this.target, this.handler) = (target, handler);
        Receiver = (self, args) => Apply(target, handler, self, args);
    }

    static object? Apply(JsFunction target, JsObject handler, object? self, object?[] args) => handler.Read("apply") is JsFunction trap ? trap.Run(handler, [target, self, Js.Arr(args)]) : target.Run(self, args);
    public override object? Read(string key) => JsTraps.Get(this, target, handler, key);
    public override void Write(string key, object? value) => JsTraps.Set(this, target, handler, key, value);
    public override IEnumerable<string> Names() => JsTraps.Names(target, handler);
    public override IEnumerable<string> Symbols() => JsTraps.Symbols(target, handler);
    public object? Has(string key) => JsTraps.Has(target, handler, key);
}
