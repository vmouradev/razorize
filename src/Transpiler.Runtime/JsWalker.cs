namespace Transpiler.Runtime;

public sealed class JsWalker : JsObject
{
    readonly JsHost host;
    readonly JsRemote root;
    readonly object? filter;
    readonly uint shown;

    public JsWalker(JsHost host, JsRemote root, object? shown, object? filter)
    {
        (this.host, this.root, this.filter) = (host, root, filter);
        this.shown = Js.Nullish(shown) ? uint.MaxValue : unchecked((uint)(long)Js.ToNumber(shown));
        _ = P("root", root).P("currentNode", root).P("nextNode", Js.Fn("nextNode", _ => this.shown == 1 ? NextElement() : Next())).P("previousNode", Js.Fn("previousNode", _ => Previous()))
            .P("firstChild", Js.Fn("firstChild", _ => Child("firstChild", "nextSibling"))).P("lastChild", Js.Fn("lastChild", _ => Child("lastChild", "previousSibling")))
            .P("nextSibling", Js.Fn("nextSibling", _ => Sibling("nextSibling", "firstChild"))).P("previousSibling", Js.Fn("previousSibling", _ => Sibling("previousSibling", "lastChild")))
            .P("parentNode", Js.Fn("parentNode", _ => Above()));
    }

    static JsRemote? Step(JsRemote node, string name) => Js.Get(node, name) as JsRemote;
    double Judge(object? node) => filter is JsFunction own ? Js.ToNumber(own.Body([node])) : filter is JsObject item && item.Read("acceptNode") is JsFunction accept ? Js.ToNumber(accept.Run(item, [node])) : 1;
    double Verdict(JsRemote node) => (shown >> ((int)Js.ToNumber(Js.Get(node, "nodeType")) - 1) & 1) == 0 ? 3 : Judge(node);
    JsRemote Accept(JsRemote node)
    {
        _ = P("currentNode", node);
        return node;
    }

    JsRemote? Child(string first, string beside)
    {
        JsRemote current = (JsRemote)Read("currentNode")!;
        JsRemote? node = Step(current, first);
        while (node is not null)
        {
            double verdict = Verdict(node);
            if (verdict == 1)
            {
                return Accept(node);
            }

            if (verdict == 3 && Step(node, first) is { } inner)
            {
                node = inner;
                continue;
            }

            while (Step(node, beside) is null)
            {
                if (Step(node, "parentNode") is not { } parent || parent == root || parent == current)
                {
                    return null;
                }

                node = parent;
            }

            node = Step(node, beside);
        }

        return null;
    }

    JsRemote? Sibling(string beside, string first)
    {
        JsRemote? node = (JsRemote)Read("currentNode")!;
        while (node is not null && node != root)
        {
            JsRemote? sibling = Step(node, beside);
            while (sibling is not null)
            {
                node = sibling;
                double verdict = Verdict(node);
                if (verdict == 1)
                {
                    return Accept(node);
                }

                sibling = (verdict == 2 ? null : Step(node, first)) ?? Step(node, beside);
            }

            node = Step(node, "parentNode");
            if (node is null || node == root || Verdict(node) == 1)
            {
                return null;
            }
        }

        return null;
    }

    JsRemote? Above()
    {
        JsRemote? node = (JsRemote)Read("currentNode")!;
        while (node is not null && node != root)
        {
            node = Step(node, "parentNode");
            if (node is not null && Verdict(node) == 1)
            {
                return Accept(node);
            }
        }

        return null;
    }

    JsRemote? Next()
    {
        JsRemote node = (JsRemote)Read("currentNode")!;
        double verdict = 1;
        while (true)
        {
            JsRemote? following = verdict == 2 ? null : Step(node, "firstChild");
            for (JsRemote? from = node; following is null; from = Step(from, "parentNode"))
            {
                if (from is null || from == root)
                {
                    return null;
                }

                following = Step(from, "nextSibling");
            }

            node = following;
            verdict = Verdict(node);
            if (verdict == 1)
            {
                return Accept(node);
            }
        }
    }

    JsRemote? Previous()
    {
        JsRemote node = (JsRemote)Read("currentNode")!;
        while (node != root)
        {
            for (JsRemote? sibling = Step(node, "previousSibling"); sibling is not null; sibling = Step(node, "previousSibling"))
            {
                node = sibling;
                double verdict = Verdict(node);
                while (verdict != 2 && Step(node, "lastChild") is { } last)
                {
                    node = last;
                    verdict = Verdict(node);
                }

                if (verdict == 1)
                {
                    return Accept(node);
                }
            }

            if (node == root || Step(node, "parentNode") is not { } parent)
            {
                return null;
            }

            node = parent;
            if (Verdict(node) == 1)
            {
                return Accept(node);
            }
        }

        return null;
    }

    object? NextElement()
    {
        List<object?> nodes = [root, .. Js.Each(host.Call(root, "querySelectorAll", ["*"]))];
        JsRemote? rejected = null;
        for (int index = nodes.IndexOf(Read("currentNode")) + 1; index > 0 && index < nodes.Count; index++)
        {
            if (rejected is not null && Js.True(host.Call(rejected, "contains", [nodes[index]])))
            {
                continue;
            }

            double verdict = Judge(nodes[index]);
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
