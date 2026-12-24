using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public sealed class JsCell(object? initial)
{
    readonly HashSet<JsNode> readers = [];
    readonly HashSet<JsNode> stale = [];
    object? value = initial;

    internal object? Read(JsNode node)
    {
        lock (readers)
        {
            _ = stale.Remove(node);
            if (!node.IsDisposed)
            {
                _ = readers.Add(node);
            }

            return value;
        }
    }

    internal void Write(object? next)
    {
        lock (readers)
        {
            if (!Js.IsSame(value, next))
            {
                value = next;
                foreach (JsNode node in readers)
                {
                    _ = stale.Add(node);
                }
            }
        }
    }

    internal void Forget(JsNode node)
    {
        lock (readers)
        {
            _ = readers.Remove(node);
            _ = stale.Remove(node);
        }
    }

    JsNode[] Pending(string path)
    {
        lock (readers)
        {
            return stale.Count == 0 ? [] : [.. stale.Where(node => node.Path.StartsWith(path, StringComparison.Ordinal))];
        }
    }

    internal static Task Spread(JsScope? scope, string path)
    {
        List<JsCell> cells = [];
        for (; scope is not null; scope = scope.Parent)
        {
            if (scope.Value is JsCell cell)
            {
                cells.Add(cell);
            }
        }

        string? above = null;
        foreach (JsNode node in cells.SelectMany(cell => cell.Pending(path)).Distinct().OrderBy(node => node.Path, StringComparer.Ordinal).ToArray())
        {
            if (above is null || !node.Path.StartsWith(above, StringComparison.Ordinal))
            {
                above = node.Path;
                node.Refresh();
            }
        }

        return Task.CompletedTask;
    }

    internal void Settle()
    {
        foreach (JsNode node in Pending(""))
        {
            lock (readers)
            {
                _ = stale.Remove(node);
            }

            node.Refresh();
        }
    }
}

public sealed class JsProvider : ComponentBase
{
    JsCell? cell;

    [Parameter] public JsContext Context { get; set; } = default!;
    [Parameter] public object? Value { get; set; }
    [Parameter] public object? Content { get; set; }
    [Parameter] public JsScope? Scope { get; set; }
    [Parameter] public string Path { get; set; } = "";

    public override Task SetParametersAsync(ParameterView parameters) => cell is not null && ReferenceEquals(parameters.GetValueOrDefault<object>(nameof(Content)), Content) && Js.IsSame(parameters.GetValueOrDefault<object>(nameof(Value)), Value)
        && Equals(parameters.GetValueOrDefault<JsScope>(nameof(Scope)), Scope) && parameters.GetValueOrDefault<string>(nameof(Path)) == Path ? JsCell.Spread(Scope, Path) : base.SetParametersAsync(parameters);

    protected override void OnParametersSet() => (cell ??= new(Value)).Write(Value);

    protected override void BuildRenderTree(RenderTreeBuilder builder) => JsRender.Within(Path, () => JsRender.Value(builder, Content, new(Context, cell, Scope)));

    protected override void OnAfterRender(bool firstRender) => cell!.Settle();
}
