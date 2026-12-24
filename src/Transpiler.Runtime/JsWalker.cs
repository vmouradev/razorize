namespace Transpiler.Runtime;

public sealed class JsWalker : JsObject
{
    readonly JsHost host;
    readonly JsRemote root;
    readonly object? filter;

    public JsWalker(JsHost host, JsRemote root, object? shown, object? filter)
    {
        if (shown is not double mask || mask != 1)
        {
            throw new NotSupportedException("This tree walker only visits elements.");
        }

        (this.host, this.root, this.filter) = (host, root, filter);
        _ = P("root", root).P("currentNode", root).P("nextNode", Js.Fn("nextNode", _ => Move(1))).P("previousNode", Js.Fn("previousNode", _ => Move(-1)));
    }

    object? Move(int step)
    {
        List<object?> nodes = [root, .. Js.Each(host.Call(root, "querySelectorAll", ["*"]))];
        JsRemote? rejected = null;
        for (int index = nodes.IndexOf(Read("currentNode")) + step; index > 0 && index < nodes.Count; index += step)
        {
            if (rejected is not null && Js.True(host.Call(rejected, "contains", [nodes[index]])))
            {
                continue;
            }

            double verdict = filter is JsFunction own ? Js.ToNumber(own.Body([nodes[index]])) : filter is JsObject item && item.Read("acceptNode") is JsFunction accept ? Js.ToNumber(accept.Run(item, [nodes[index]])) : 1;
            if (verdict == 1)
            {
                _ = P("currentNode", nodes[index]);
                return nodes[index];
            }

            rejected = verdict == 2 ? nodes[index] as JsRemote : null;
        }

        return null;
    }
}
