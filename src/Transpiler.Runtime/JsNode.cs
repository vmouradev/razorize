using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public sealed class JsNode : ComponentBase, IDisposable
{
    readonly List<JsObject> slots = [];
    int position;
    [Parameter] public object? Type { get; set; }
    [Parameter] public object? Props { get; set; }
    [Parameter] public JsScope? Scope { get; set; }
    [Parameter] public string Path { get; set; } = "";
    [Inject] private IServiceProvider Services { get; set; } = default!;
    JsHost? host;
    public bool IsInteractive { get; private set; }

    public JsObject Slot(Func<JsObject> create)
    {
        if (position == slots.Count)
        {
            slots.Add(create());
        }

        return slots[position++];
    }
    public object? Find(JsContext context)
    {
        for (JsScope? scope = Scope; scope is not null; scope = scope.Parent)
        {
            if (ReferenceEquals(scope.Context, context))
            {
                return scope.Value;
            }
        }

        return context.Initial;
    }
    public void Refresh() => _ = InvokeAsync(StateHasChanged);

    protected override void OnInitialized() => host = JsHost.For(Services);

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        position = 0;
        JsRender.Within(Path, () => JsRender.Value(builder, JsReact.Run(this, () => Js.Call(Type, [Props])), Scope));
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        IsInteractive = true;
        if (host is not null)
        {
            bool isHidden = JsScope.IsHidden(Scope);
            await Task.WhenAll(slots.OfType<JsEffect>().Where(item => item.IsPending != (isHidden && !item.IsInsertion)).Select(item => isHidden && !item.IsInsertion ? item.Pause(host, Path) : item.Start(host, Path)).ToArray());
        }
    }

    public void Dispose()
    {
        if (host is not null)
        {
            _ = Task.WhenAll(slots.OfType<JsEffect>().Select(item => item.Stop(host, Path)).ToArray());
        }
    }
}
