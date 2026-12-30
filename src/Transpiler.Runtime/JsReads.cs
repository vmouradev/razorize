using System.Text.Json;

namespace Transpiler.Runtime;

public sealed class JsReads
{
    const int keyLimit = 80;
    const int nodeLimit = 12;
    static readonly HashSet<string> pure = ["getBoundingClientRect", "getClientRects", "matches", "closest", "contains", "hasAttribute", "getAttribute", "getRootNode", "compareDocumentPosition", "checkVisibility", "querySelector", "querySelectorAll", "getElementById", "toString"];
    static readonly HashSet<string> stable = ["documentElement", "body", "head", "document", "parent", "top", "self", "window", "visualViewport", "shadowRoot", "tagName", "nodeName", "nodeType", "localName", "namespaceURI", "userAgent", "userAgentData", "platform", "maxTouchPoints"];
    static readonly string[] sizes = ["offset", "client", "scroll"];
    static readonly HashSet<string> harmless = ["addEventListener", "removeEventListener", "observe", "unobserve", "disconnect", "createElement", "createElementNS", "createTextNode", "createComment", "error"];

    readonly Dictionary<string, List<string>> keys = [];
    readonly List<string> nodes = [];
    int epoch;

    public static bool IsAttribute(string key) => key.StartsWith("call\0getAttribute\0", StringComparison.Ordinal) || key.StartsWith("call\0hasAttribute\0", StringComparison.Ordinal);
    public static bool IsPure(string name) => pure.Contains(name);

    public void Forget() => epoch++;

    public void Track(string kind, string name)
    {
        if (kind is not ("event" or "scan") && !harmless.Contains(name))
        {
            epoch++;
        }
    }

    public bool TryGet(JsRemote target, string key, out object? value) =>
        target.Stable.TryGetValue(key, out value) || (target.Epoch == epoch && target.Fresh.TryGetValue(key, out value));

    public object Plan(JsRemote target, string key)
    {
        if (!key.StartsWith("call", StringComparison.Ordinal) || !key.Contains("\"h\"") && !key.Contains("query"))
        {
            Remember(keys.TryGetValue(target.Group, out List<string>? known) ? known : keys[target.Group] = [], key, keyLimit);
        }

        if (target.Group is not ("window" or "document" or ""))
        {
            Remember(nodes, target.Id.Split('/')[0], nodeLimit);
        }

        return new { groups = keys, nodes };
    }

    public object? Near(JsRemote target, string key)
    {
        if (target.Group != "Element" || Family(key) is not { } family)
        {
            return null;
        }

        List<string> known = keys.TryGetValue(family, out List<string>? own) ? own : keys[family] = [];
        Remember(known, key, keyLimit);
        return new { near = known.ToArray() };
    }

    static string? Family(string key) => key.Split('\0') switch
    {
        ["style", ..] or ["call", "matches", ..] => "style",
        ["get", "parentNode" or "assignedSlot"] => "parent",
        ["get", var name] when sizes.Any(size => name.StartsWith(size, StringComparison.Ordinal)) => "size",
        _ => null
    };

    static void Remember(List<string> items, string item, int limit)
    {
        _ = items.Remove(item);
        items.Add(item);
        if (items.Count > limit)
        {
            items.RemoveAt(0);
        }
    }

    public void Store(JsRemote target, string key, object? value)
    {
        string[] parts = key.Split('\0');
        if (value is JsFunction || parts[0] == "has" || IsKind(target, parts, value) || (target.IsSheet && IsAttribute(key)) || (parts[0] == "get" && stable.Contains(parts[1]) && !Js.Nullish(value)) || (parts[0] == "get" && (parts[1] == "shadowRoot" || target.IsPrivate(parts[1]) || (target.Id == "window" && value is JsUndefined && parts[1] != "event"))))
        {
            target.Stable[key] = value;
            return;
        }

        if (target.Epoch != epoch)
        {
            target.Fresh.Clear();
            target.Epoch = epoch;
        }

        target.Fresh[key] = value;
    }

    static bool IsKind(JsRemote target, string[] parts, object? value) =>
        (parts[1] == "toString" && value is string text && text.StartsWith("[object ", StringComparison.Ordinal)) || (parts[1] == "brands" && !target.IsKind("Node"));

    public static string CallKey(string name, object?[] args) => $"call\0{name}\0{JsonSerializer.Serialize(args)}";
}

public sealed class JsStyle(JsHost host, JsRemote element, string pseudo) : JsObject
{
    public override object? Read(string key) => key == "getPropertyValue" ? Js.Fn(key, args => host.Fetch(element, $"style\0{Js.Str(args[0])}\0{pseudo}")) : host.Fetch(element, $"style\0{key}\0{pseudo}");
}
