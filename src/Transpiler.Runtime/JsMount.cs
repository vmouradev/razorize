using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public sealed class JsMount : ComponentBase, IAsyncDisposable
{
    ElementReference place;
    JsHost? host;
    JsFunction? clean;

    [Inject] private IServiceProvider Services { get; set; } = default!;
    [Parameter, EditorRequired] public Func<IServiceProvider, object?> Script { get; set; } = default!;
    [Parameter(CaptureUnmatchedValues = true)] public IReadOnlyDictionary<string, object>? AdditionalAttributes { get; set; }

    protected override bool ShouldRender() => false;

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        builder.OpenElement(0, "div");
        builder.AddMultipleAttributes(1, AdditionalAttributes);
        builder.AddElementReferenceCapture(2, value => place = value);
        builder.CloseElement();
    }

    protected override Task OnAfterRenderAsync(bool firstRender)
    {
        if (!firstRender || JsHost.For(Services) is not { } own)
        {
            return Task.CompletedTask;
        }

        host = own;
        return own.RunAsync(() =>
        {
            object? mount = Script(Services);
            own.RunLoads();
            clean = Js.Call(mount, [own.Remote("b" + place.Id, JsKinds.Of("div"))]) as JsFunction;
        });
    }

    public async ValueTask DisposeAsync()
    {
        if (host is not null && clean is not null)
        {
            await host.RunAsync(() => _ = clean.Body(Js.None));
        }
    }
}
