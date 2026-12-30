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
    int drawnVersion = -1;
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
        if (JsHost.Draft is { } own)
        {
            own.Postpone(Redraw);
        }
        else
        {
            Redraw();
        }
    }

    void Redraw() => JsHost.Outside(() => _ = InvokeAsync(() =>
    {
        try
        {
            StateHasChanged();
        }
        finally
        {
            host?.Redraw(-1);
        }
    }));

    public override Task SetParametersAsync(ParameterView parameters)
    {
        if (host is null || !ReferenceEquals(parameters.GetValueOrDefault<object>(nameof(Type)), Type) || !Equals(parameters.GetValueOrDefault<JsScope>(nameof(Scope)), Scope)
            || !IsKept(parameters.GetValueOrDefault<object>(nameof(Props))))
        {
            return base.SetParametersAsync(parameters);
        }

        Task spreading = JsCell.Spread(Scope, Path);
        string next = parameters.GetValueOrDefault<string>(nameof(Path))!;
        if (next != Path)
        {
            Path = next;
            StateHasChanged();
        }

        return spreading;
    }

    bool IsKept(object? next) => ReferenceEquals(next, Props) || (Type is JsMemo memo && memo.IsAlike(Props, next));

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
            if (!isComputing && drawnVersion != version)
            {
                if (readyVersion != version && IsConnected && host!.IsBusy)
                {
                    Continue(() => host.RunAsync(Prepare));
                }
                else if (readyVersion != version && (IsConnected ? host!.Compute(Prepare) : null) is { } paused)
                {
                    Continue(() => host!.RunAsync(() => paused));
                }
                else
                {
                    if (!IsConnected && readyVersion != version)
                    {
                        Prepare();
                    }

                    (output, drawnVersion) = (ready, readyVersion);
                    (ready, readyVersion) = (null, -1);
                }
            }
        }
        catch (JsPending)
        {
            Continue(() => host!.RunAsync(Prepare));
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
            _ = JsHost.Await();
        }

        position = 0;
        undo.Clear();
        int count = slots.Count;
        try
        {
            return JsReact.Run(this, () => JsMemo.Unwrap(Type) is var type && JsInstance.IsClass(type) ? JsInstance.Render(this, (JsFunction)type!, Props) : Js.Call(type, [Props]));
        }
        catch (JsPending)
        {
            undo.Reverse();
            undo.ForEach(restore => restore());
            slots.RemoveRange(count, slots.Count - count);
            throw;
        }
    }

    void Prepare()
    {
        int current = version;
        ready = Compute();
        readyVersion = current;
    }

    void Continue(Func<Task> compute)
    {
        isIncomplete = isComputing = true;
        _ = InvokeAsync(() => ComputeAsync(compute));
    }

    async Task ComputeAsync(Func<Task> compute)
    {
        try
        {
            await compute();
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
            StateHasChanged();
        }
    }

    internal void Fail(Exception error)
    {
        if (JsReact.IsCaught(Scope, error))
        {
            return;
        }

        if (IsDisposed)
        {
            host!.Report("Uncaught " + Js.Describe(Js.Caught(error)));
            return;
        }

        JsHost.Outside(() => _ = InvokeAsync(() => DispatchExceptionAsync(error)));
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        IsInteractive = true;
        if (host is not null && !isIncomplete)
        {
            host.Rendered(this);
            bool isHidden = JsScope.IsHidden(Scope);
            await Task.WhenAll(slots.OfType<JsEffect>().Where(item => item.IsPending != (isHidden && !item.IsInsertion)).Select(item => isHidden && !item.IsInsertion ? item.Pause(host, Path, Fail) : item.Start(host, Path, Fail, Find(JsReact.Page) as JsComponent)).ToArray());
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
            _ = Task.WhenAll(slots.OfType<JsEffect>().Select(item => item.Stop(host, Path, Fail, true, Find(JsReact.Page) as JsComponent)).ToArray());
        }
    }
}
