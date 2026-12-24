using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public sealed class JsPortal : ComponentBase, IDisposable
{
    ElementReference slot;
    JsRemote? opened;
    JsHost? host;

    [Inject] private IServiceProvider Services { get; set; } = default!;
    [Parameter] public object? Content { get; set; }
    [Parameter] public JsRemote Target { get; set; } = default!;
    [Parameter] public JsScope? Scope { get; set; }
    [Parameter] public string Path { get; set; } = "";

    public override Task SetParametersAsync(ParameterView parameters) => host is not null && ReferenceEquals(parameters.GetValueOrDefault<object>(nameof(Content)), Content) && ReferenceEquals(parameters.GetValueOrDefault<object>(nameof(Target)), Target)
        && Equals(parameters.GetValueOrDefault<JsScope>(nameof(Scope)), Scope) && parameters.GetValueOrDefault<string>(nameof(Path)) == Path ? JsCell.Spread(Scope, Path) : base.SetParametersAsync(parameters);

    protected override void OnInitialized() => host = JsHost.For(Services);

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        builder.OpenElement(0, "script-portal");
        builder.AddAttribute(1, "hidden", true);
        builder.OpenElement(2, "foreignObject");
        builder.AddElementReferenceCapture(3, value => slot = value);
        JsRender.Within(Path, () => JsRender.Value(builder, Content, Scope));
        builder.CloseElement();
        builder.CloseElement();
    }

    protected override Task OnAfterRenderAsync(bool firstRender)
    {
        if (host is null || ReferenceEquals(opened, Target))
        {
            return Task.CompletedTask;
        }

        opened = Target;
        return host.Schedule(2, Path, () => host.Open(slot.Id, Target));
    }

    public void Dispose()
    {
        if (host is not null && opened is not null)
        {
            _ = host.Schedule(3, Path, () => host.Close(slot.Id));
        }
    }
}
