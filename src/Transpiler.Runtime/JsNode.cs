using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public sealed class JsNode : ComponentBase
{
    readonly List<JsObject> slots = [];
    int position;
    [Parameter] public object? Type { get; set; }
    [Parameter] public object? Props { get; set; }
    [Parameter] public JsScope? Scope { get; set; }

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

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        position = 0;
        JsRender.Value(builder, JsReact.Run(this, () => Js.Call(Type, [Props])), Scope);
    }
}
