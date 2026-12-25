using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace Transpiler.Runtime;

public sealed class JsNode : ComponentBase, IDisposable
{
    readonly List<JsObject> slots = [];
    readonly List<Action> undo = [];
    int position;
    [Parameter] public object? Type { get; set; }
    [Parameter] public object? Props { get; set; }
    [Parameter] public JsScope? Scope { get; set; }
    [Parameter] public string Path { get; set; } = "";
    internal bool IsDisposed { get; private set; }
    [Inject] private IServiceProvider Services { get; set; } = default!;
    JsHost? host;
    object? output;
    object? ready;
    int version;
    int readyVersion = -1;
    bool isComputing;
    bool isIncomplete;
    internal JsHost? Host => IsConnected ? host : null;
    internal bool IsConnected => host is not null && RendererInfo.IsInteractive;
    public bool IsInteractive { get; private set; }

    public JsObject Slot(Func<JsObject> create)
    {
        if (position == slots.Count)
        {
            slots.Add(create());
        }

        return slots[position++];
    }
    public void Undo(Action restore) => undo.Add(restore);
    public object? Find(JsContext context)
    {
        for (JsScope? scope = Scope; scope is not null; scope = scope.Parent)
        {
            if (ReferenceEquals(scope.Context, context))
            {
                return scope.Value is JsCell cell ? cell.Read(this) : scope.Value;
            }
        }

        return context.Initial;
    }
    public void Refresh()
    {
        version++;
        host?.Redraw(1);
        _ = InvokeAsync(() =>
        {
            try
            {
                Draw();
            }
            finally
            {
                host?.Redraw(-1);
            }
        });
    }

    void Draw()
    {
        if (host is null)
        {
            StateHasChanged();
            return;
        }

        host.Draw(StateHasChanged);
    }

    public override Task SetParametersAsync(ParameterView parameters) => host is not null && ReferenceEquals(parameters.GetValueOrDefault<object>(nameof(Type)), Type) && ReferenceEquals(parameters.GetValueOrDefault<object>(nameof(Props)), Props)
        && Equals(parameters.GetValueOrDefault<JsScope>(nameof(Scope)), Scope) && parameters.GetValueOrDefault<string>(nameof(Path)) == Path ? JsCell.Spread(Scope, Path) : base.SetParametersAsync(parameters);

    protected override void OnParametersSet() => version++;

    protected override void OnInitialized() => host = JsHost.For(Services);

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        if (IsConnected)
        {
            host!.Rendering(this);
        }

        try
        {
            isIncomplete = isComputing;
            if (!isComputing)
            {
                output = readyVersion == version ? ready : Compute();
                (ready, readyVersion) = (null, -1);
            }
        }
        catch (JsPending)
        {
            isIncomplete = isComputing = true;
            _ = InvokeAsync(ComputeAsync);
        }

        if (slots.FirstOrDefault() is JsInstance { IsBoundary: true } owner)
        {
            builder.OpenComponent<JsBoundary>(0);
            builder.AddComponentParameter(1, "Owner", owner);
            builder.AddComponentParameter(2, "Content", output);
            builder.AddComponentParameter(3, "Scope", Scope);
            builder.AddComponentParameter(4, "Path", Path + '\u0001');
            builder.CloseComponent();
            return;
        }

        JsRender.Within(Path, () => JsRender.Value(builder, output, Scope));
    }

    object? Compute()
    {
        if (JsHost.Current is null && host?.Loading > 0)
        {
            throw new JsPending();
        }

        position = 0;
        undo.Clear();
        int count = slots.Count;
        try
        {
            return JsReact.Run(this, () => JsInstance.IsClass(Type) ? JsInstance.Render(this, (JsFunction)Type!, Props) : Js.Call(Type, [Props]));
        }
        catch (JsPending)
        {
            undo.Reverse();
            undo.ForEach(restore => restore());
            slots.RemoveRange(count, slots.Count - count);
            throw;
        }
    }

    async Task ComputeAsync()
    {
        try
        {
            await host!.RunAsync(() =>
            {
                int current = version;
                ready = Compute();
                readyVersion = current;
            });
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            await DispatchExceptionAsync(error);
            return;
        }
        finally
        {
            isComputing = false;
        }

        if (!IsDisposed)
        {
            Draw();
        }
    }

    internal void Fail(Exception error)
    {
        if (IsDisposed)
        {
            host!.Report("Uncaught " + Js.Describe(Js.Caught(error)));
            return;
        }

        if (Find(JsReact.Boundary) is JsInstance owner)
        {
            owner.Catch(Js.Caught(error));
            return;
        }

        _ = InvokeAsync(() => DispatchExceptionAsync(error));
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        IsInteractive = true;
        if (host is not null && !isIncomplete)
        {
            host.Rendered(this);
            bool isHidden = JsScope.IsHidden(Scope);
            await Task.WhenAll(slots.OfType<JsEffect>().Where(item => item.IsPending != (isHidden && !item.IsInsertion)).Select(item => isHidden && !item.IsInsertion ? item.Pause(host, Path, Fail) : item.Start(host, Path, Fail)).ToArray());
            await host.LoadAsync();
        }
    }

    public void Dispose()
    {
        IsDisposed = true;
        for (JsScope? scope = Scope; scope is not null; scope = scope.Parent)
        {
            (scope.Value as JsCell)?.Forget(this);
        }

        if (host is not null)
        {
            host.Rendered(this);
            _ = Task.WhenAll(slots.OfType<JsEffect>().Select(item => item.Stop(host, Path, Fail, true)).ToArray());
        }
    }
}
