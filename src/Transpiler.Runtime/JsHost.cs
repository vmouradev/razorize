using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.ExceptionServices;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;

namespace Transpiler.Runtime;

public sealed record JsOperation(string Kind, string Id, string Name, object?[] Args, bool IsRead);

public sealed class JsHost
{
    static readonly DiagnosticListener scheduling = new("Razorize.Runtime.Scheduling");
    const string bridgePath = "./_content/Transpiler.Runtime/script-bridge.js";
    static readonly ConditionalWeakTable<IJSRuntime, JsHost> hosts = [];
    static readonly HashSet<string> silent = ["addEventListener", "removeEventListener", "setAttribute", "removeAttribute", "focus", "blur", "click", "select", "scrollTo", "scroll", "scrollBy", "scrollIntoView", "setProperty", "removeProperty",
        "add", "remove", "setSelectionRange", "setPointerCapture", "releasePointerCapture", "observe", "unobserve", "disconnect", "preventDefault", "stopPropagation", "stopImmediatePropagation", "setItem", "removeItem", "append", "prepend", "appendChild", "insertBefore"];
    [ThreadStatic] static JsHost? current;
    [ThreadStatic] static JsWorker? drafting;
    [ThreadStatic] static JsHost? draft;

    internal static readonly bool IsDirect = OperatingSystem.IsBrowser();
    readonly List<Action> later = [];
    readonly List<Action> postponed = [];
    const int pausedLimit = 8;
    int paused;

    readonly IJSRuntime runtime;
    readonly ConcurrentDictionary<string, WeakReference<JsRemote>> remotes = new();
    readonly ConcurrentDictionary<int, JsFunction> functions = new();
    readonly ConditionalWeakTable<JsFunction, object> functionIds = [];
    readonly Dictionary<string, object?> globals = [];
    readonly Dictionary<string, JsRemote> shapes = [];
    readonly Dictionary<(string Tag, string Name), bool> members = [];
    readonly HashSet<string> written = [];
    readonly List<JsRemote> lasting = [];
    readonly string family = $"n{Guid.NewGuid():N}-";
    int born;
    List<JsTurn> turnsOpen = [];
    readonly List<JsPrototype> prototypes = [];
    readonly ConcurrentQueue<Func<object?>> loads = new();
    readonly List<JsComponent> outlets = [];
    readonly ConcurrentDictionary<int, JsElement> roots = new();
    int rootSerial;
    int clientId;
    readonly JsReads reads = new();
    readonly Dictionary<(int Id, string Type, string Target), int> removed = [];
    readonly Dictionary<(string Type, string Target), List<Listener>> listeners = [];
    object? since;
    JsOrigin? origin;
    int originSerial;
    int scheduleSequence;
    int activeScheduleEvent;
    int scheduleObserverFailures;
    int turns;
    (int Turn, string Text) given;
    (int Turn, double? Start) heard;
    (string Type, string Path, string Args, bool IsStopped)? settled;
    readonly HashSet<JsNode> rendering = [];
    int requested;
    int handled;
    int redrawVersion;
    TaskCompletionSource rendered = new();
    readonly List<(double Order, double Arrival, int Serial, TaskCompletionSource Turn)> waiting = [];
    bool isClicking;
    readonly Dictionary<double, (double Due, Action Fire, JsOrigin? Origin, double? Time)> planned = [];
    double instant;
    bool isHandling;
    bool isFocusMoved;
    readonly HashSet<JsTag> radios = [];
    readonly ConcurrentDictionary<JsTag, bool> focusable = new();
    readonly Dictionary<double, CancellationTokenSource> timers = [];
    readonly ConcurrentDictionary<double, double> repeating = new();
    readonly SynchronizationContext? context = SynchronizationContext.Current;
    readonly DotNetObjectReference<JsHost> self;
    List<(int Phase, string Path, Action Body)> queue = [];
    List<JsOperation> operations = [];
    List<Func<Task>> deferred = [];
    IJSObjectReference? bridge;
    readonly Dictionary<int, StringBuilder> parcels = [];
    const int parcelLimit = 8_000_000;
    JsWorker? worker;
    Task tail = Task.CompletedTask;
    int serial;
    bool isClosed;

    readonly ConcurrentDictionary<string, JsonElement> results = new();
    const int resultLimit = 5000;
    const double shortDelay = 5;
    static readonly HashSet<string> gestures = ["keydown", "pointerdown"];
    const double frameTime = 16;
    const long stillLimit = 1000;
    const long renderLimit = 30000;
    long moved;
    double? frameOrigin;
    Task framed = Task.CompletedTask;

    JsHost(IJSRuntime runtime)
    {
        this.runtime = runtime;
        self = DotNetObjectReference.Create(this);
    }

    public static JsHost? Current => current;
    public int Loading { get; set; }
    internal static JsHost? Draft => draft;
    internal static JsHost? Browser => current ?? (JsReact.IsInteractive ? Await() : null);
    public JsZone? Zone => field ??= Browser == this ? JsZone.Read(Ask(new("zone", "", "", [], true))) : null;
    public static JsHost? For(IServiceProvider services) => services.GetService(typeof(IJSRuntime)) is IJSRuntime runtime ? hosts.GetValue(runtime, key => new JsHost(key)) : null;

    internal static void Outside(Action action)
    {
        if (current is { } own)
        {
            own.later.Add(action);
        }
        else
        {
            action();
        }
    }

    internal static void Flush()
    {
        if (!IsDirect)
        {
            current?.Between();
        }
    }

    void Between()
    {
        while (later.Count > 0)
        {
            List<Action> items = [.. later];
            later.Clear();
            items.ForEach(item => item());
        }
    }

    JsonElement Pause()
    {
        if (!IsDirect)
        {
            return worker!.Pause();
        }

        (JsHost? own, JsHost? other) = (current, draft);
        (List<JsOperation> batch, List<Func<Task>> callbacks) = (operations, deferred);
        (current, draft) = (null, null);
        Action[] restore = [JsTasks.Detach(), JsReact.Detach(), JsRender.Detach(), JsEvents.Detach()];
        try
        {
            moved = Environment.TickCount64;
            (operations, deferred) = ([], []);
            JsonElement response = ((IJSInProcessObjectReference)bridge!).Invoke<JsonElement>("run", batch, turns, true, (since as JsRemote)?.Id, given.Turn == turns ? given.Text : null, origin?.Pack(), heard.Turn == turns ? heard.Start : null);
            Between();
            return response;
        }
        finally
        {
            (operations, deferred) = ([], callbacks);
            foreach (Action item in restore)
            {
                item();
            }

            (current, draft) = (own, other);
        }
    }

    internal static JsHost Await()
    {
        if (IsDirect)
        {
            if (draft is not { IsReady: true } ready)
            {
                throw new JsPending();
            }

            if (!ready.isHandling)
            {
                ready.turns++;
            }

            return Take(ready);
        }

        if (draft is not { } own || (own.Loading > 0 && !own.tail.IsCompleted))
        {
            throw new JsPending();
        }

        _ = drafting!.Pause();
        _ = Interlocked.Decrement(ref own.paused);
        return Take(own);
    }

    static JsHost Take(JsHost own)
    {
        (current, draft) = (own, null);
        own.reads.Forget();
        _ = JsReact.Run(null, () =>
        {
            own.RunLoads();
            return null;
        });
        return own;
    }

    internal void Postpone(Action action) => postponed.Add(action);

    bool IsReady => bridge is not null && Loading == 0 && tail.IsCompleted;

    internal bool IsBusy => Volatile.Read(ref paused) >= pausedLimit || (IsDirect && !IsReady);

    internal JsWorker? Compute(Action body)
    {
        JsWorker own = null!;
        own = JsWorker.Start(() =>
        {
            (draft, drafting) = (this, own);
            try { JsTasks.Run(body); } finally { (draft, drafting, current) = (null, null, null); }
        });
        bool isPaused = own.Step();
        if (IsDirect)
        {
            if (operations.Count > 0)
            {
                _ = Pause();
            }

            Between();
            List<Func<Task>> callbacks = deferred;
            deferred = [];
            callbacks.ForEach(callback => _ = callback());
        }

        List<Action> actions = [.. postponed];
        postponed.Clear();
        try
        {
            if (isPaused)
            {
                _ = Interlocked.Increment(ref paused);
                return own;
            }

            using (own)
            {
                own.Error?.Throw();
            }

            return null;
        }
        finally
        {
            actions.ForEach(action => action());
        }
    }

    internal int NextClientId() => Interlocked.Increment(ref clientId) - 1;

    internal void Load(IEnumerable<Func<object?>> effects)
    {
        foreach (Func<object?> effect in effects)
        {
            loads.Enqueue(effect);
        }
    }

    internal Task LoadAsync() => loads.IsEmpty ? Task.CompletedTask : RunAsync(() => { });

    internal void RunLoads()
    {
        while (loads.TryDequeue(out Func<object?>? effect))
        {
            Guard(() => _ = effect());
        }
    }

    public Task Schedule(int phase, string path, Action body, Action<Exception>? failed = null, bool isLeaving = false)
    {
        queue.Add((phase, isLeaving ? path : "\uffff" + path + "\uffff", failed is null ? body : () =>
        {
            try
            {
                body();
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                failed(error);
            }
        }
        ));
        return queue.Count == 1 ? FlushAsync() : Task.CompletedTask;
    }

    async Task FlushAsync()
    {
        await Task.Yield();
        for (long start = moved = Environment.TickCount64; rendering.Count > 0 && Environment.TickCount64 < Math.Min(moved + stillLimit, start + renderLimit);)
        {
            await rendered.Task.WaitAsync(TimeSpan.FromSeconds(1)).ConfigureAwait(ConfigureAwaitOptions.ContinueOnCapturedContext | ConfigureAwaitOptions.SuppressThrowing);
        }

        List<(int Phase, string Path, Action Body)> items = queue;
        queue = [];
        Action? resume = null;
        List<JsTurn> open = [];
        await RunAsync(() =>
        {
            int start = Volatile.Read(ref redrawVersion);
            foreach (IGrouping<bool, (int Phase, string Path, Action Body)> group in items.OrderBy(item => item.Phase).ThenBy(item => item.Path, StringComparer.Ordinal).GroupBy(item => item.Phase > 4))
            {
                group.ToList().ForEach(item => item.Body());
                if (Volatile.Read(ref redrawVersion) == start)
                {
                    JsTasks.Drain();
                    EndTurns();
                }
            }

            resume = Volatile.Read(ref redrawVersion) != start ? JsTasks.Suspend() : null;
            if (resume is null)
            {
                EndTurns();
                return;
            }

            (open, turnsOpen) = (turnsOpen, open);
        });

        if (resume is not null)
        {
            await Schedule(7, "", () =>
            {
                turnsOpen.AddRange(open);
                resume();
            });
        }
    }

    internal JsTurn OpenTurn()
    {
        if (turnsOpen.Count == 0)
        {
            turnsOpen.Add(new());
        }

        return turnsOpen[^1];
    }

    public void Defer(Func<Task> callback) => deferred.Add(callback);

    void EndTurns()
    {
        List<Func<Task>> callbacks = [.. turnsOpen.SelectMany(item => item.End())];
        turnsOpen = [];
        if (callbacks.Count > 0)
        {
            Defer(() => Task.WhenAll([.. callbacks.Select(callback => callback())]));
        }
    }

    internal Task Leave(JsComponent? page, int phase, string path, Action body, Action<Exception>? failed = null) => Schedule(phase, path, () =>
    {
        if (page?.Unsettled(this) is { } turn)
        {
            turn.Then(() => Leave(page, phase, path, body, failed));
            return;
        }

        body();
    }, failed, true);

    public Task RunAsync(Action body) => RunAsync(Script(body));

    Func<JsWorker> Script(Action body) => () => JsWorker.Start(() => { current = this; reads.Forget(); try { JsTasks.Run(() => { RunLoads(); body(); }); } finally { current = null; } });

    IJSInProcessObjectReference? Direct => IsDirect ? bridge as IJSInProcessObjectReference : null;
    internal void Prevent() => Direct?.InvokeVoid("prevent", handled);
    void Decide(string type, string code, JsRemote target, string listener, bool isPrevented) => Direct?.InvokeVoid("decide", type, code, target.Id, listener, isPrevented);
    internal ElementReference Reference(JsRemote? element) => element?.Id is ['b', .. string id] ? new(id, new WebElementReferenceContext(runtime)) : default;

    internal async Task RunAsync(Func<JsWorker> start, bool isEvent = false)
    {
        bool isPrompt = isEvent && IsDirect && IsReady && current is null;
        List<Func<Task>> callbacks;
        Task previous = tail;
        TaskCompletionSource turn = new(TaskCreationOptions.RunContinuationsAsynchronously);
        tail = turn.Task;
        await previous;
        if (IsDirect && !isPrompt)
        {
            await Task.Yield();
        }

        try
        {
            using JsWorker own = start();
            if (isClosed)
            {
                return;
            }

            if (!isHandling)
            {
                turns++;
            }

            await ConnectAsync();
            worker = own;
            while (own.Step())
            {
                moved = Environment.TickCount64;
                own.Response = await SendAsync();
            }

            Task sending = operations.Count > 0 ? SendAsync() : Task.CompletedTask;
            if (!IsDirect)
            {
                Between();
            }

            await sending;
            own.Error?.Throw();
        }
        catch (Exception error) when (isClosed || error is ObjectDisposedException)
        {
            isClosed = true;
        }
        finally
        {
            worker = null;
            operations = [];
            callbacks = deferred;
            deferred = [];
            turn.SetResult();
            Between();
        }

        foreach (Func<Task> callback in callbacks)
        {
            await callback();
        }
    }

    internal Task SendAsync(string type, EventArgs args, Action body)
    {
        bool isOwn = isClicking && isHandling && type == "click" && args is MouseEventArgs { Detail: 0 };
        JsOrigin source = new(++originSerial, null, type, null, FactsOf(args));
        return HandleAsync(args is not ChangeEventArgs { Value: string text } ? body : () => { given = (turns, text); body(); }, type, isOwn ? double.NegativeInfinity : double.PositiveInfinity, isOwn, source);
    }

    static object?[] FactsOf(EventArgs args) => args switch
    {
        KeyboardEventArgs item => ["key", item.Key, "code", item.Code],
        MouseEventArgs item => ["clientX", item.ClientX, "clientY", item.ClientY, "button", (double)item.Button],
        _ => []
    };

    JsOrigin? OriginFor(object? moment, int serial, JsOrigin? inherited)
    {
        if (moment is JsRemote remote)
        {
            return new(++originSerial, remote.Cache.GetValueOrDefault("arrival") as double?, null, null, []);
        }

        if (serial != 0)
        {
            if (inherited is not null)
            {
                inherited.Arrival ??= serial;
                return inherited;
            }

            return new(++originSerial, serial, null, null, []);
        }

        return inherited;
    }

    static double Clock => Stopwatch.GetElapsedTime(0).TotalMilliseconds;

    void TraceSchedule(string stage, double? timer = null, double? due = null, int? eventId = null)
    {
        try
        {
            if (!scheduling.IsEnabled(stage))
            {
                return;
            }

            scheduling.Write(stage, new
            {
                Host = family,
                Stage = stage,
                Time = Clock,
                Turn = turns,
                Event = eventId ?? activeScheduleEvent,
                Origin = stage is "EventArrived" or "EventQueued" ? null : origin?.Id,
                Arrival = stage is "EventArrived" or "EventQueued" ? null : origin?.Arrival,
                Timer = timer,
                Due = due,
                Waiting = waiting.Count,
                Version = Volatile.Read(ref redrawVersion),
                Requested = Volatile.Read(ref requested),
                Rendering = rendering.Count,
                ObserverFailures = Volatile.Read(ref scheduleObserverFailures)
            });
        }
        catch (Exception error) when (error is not OutOfMemoryException and not StackOverflowException)
        {
            _ = Interlocked.Increment(ref scheduleObserverFailures);
        }
    }

    (Action Fire, JsOrigin? Origin)? TakeDue((double Order, (double Due, double Time, double Id) Limit, int Serial)? next)
    {
        lock (timers)
        {
            if (next is not { } following || double.IsNegativeInfinity(following.Order) || (handled != 0 && following.Serial == handled))
            {
                return null;
            }

            bool isTimer = following.Order == double.MinValue;
            double shortest = framed.IsCompleted ? 0 : shortDelay;
            List<(double Due, double Time, double Id)> ready = planned
                .Where(item => !isTimer || item.Value.Time >= shortest)
                .Select(item => (item.Value.Due, item.Value.Time ?? 0, item.Key))
                .Where(item => item.CompareTo(following.Limit) <= 0)
                .ToList();
            if (ready.Count == 0)
            {
                return null;
            }

            (double due, _, double id) = ready.Min();
            (_, Action fire, JsOrigin? sourceOrigin, _) = planned[id];

            _ = planned.Remove(id);
            instant = double.IsFinite(due) ? due : instant;
            TraceSchedule("TimerSelected", id, instant);
            return (fire, sourceOrigin);
        }
    }

    async Task CatchUpAsync(Func<(double Order, (double Due, double Time, double Id) Limit, int Serial)?> next, bool isPrompt = false)
    {
        while (TakeDue(next()) is { } due)
        {
            (since, isFocusMoved, origin) = (null, false, due.Origin);
            turns++;
            if (isPrompt)
            {
                await RunAsync(Script(() => Guard(due.Fire)), true);
                continue;
            }

            handled = 0;
            await RunAsync(Script(() => Guard(due.Fire)));
            await SettleAsync();
        }
    }

    public Task HandleAsync(Action body, object? moment = null, double order = double.PositiveInfinity, bool isAhead = false) => HandleAsync(body, moment, order, isAhead, null);

    async Task HandleAsync(Action body, object? moment, double order, bool isAhead, JsOrigin? inherited, (double Due, double Time, double Id)? timer = null)
    {
        double reached = Clock;
        string? type = moment as string ?? (moment as JsRemote)?.Cache.GetValueOrDefault("type") as string;
        double arrival = type is not null && gestures.Contains(type) ? reached + shortDelay : reached;
        int serial = moment is null ? 0 : Direct?.Invoke<int>("moment") ?? 0;
        int scheduleEvent = Interlocked.Increment(ref scheduleSequence);
        TraceSchedule("EventArrived", eventId: scheduleEvent);
        if (isHandling && serial != 0 && serial == handled && IsReady && current is null)
        {
            (object? outerSince, JsOrigin? outerOrigin) = (since, origin);
            int outerScheduleEvent = activeScheduleEvent;
            activeScheduleEvent = scheduleEvent;
            (since, origin) = (moment, OriginFor(moment, serial, inherited));
            TraceSchedule("EventStarted");
            try
            {
                await RunAsync(Script(() => Guard(body)), true);
            }
            finally
            {
                TraceSchedule("EventCompleted");
                activeScheduleEvent = outerScheduleEvent;
                (since, origin) = (outerSince, outerOrigin);
            }

            return;
        }

        if (isHandling)
        {
            if (serial != 0)
            {
                Direct?.InvokeVoid("recall");
            }

            TaskCompletionSource turn = new(TaskCreationOptions.RunContinuationsAsynchronously);
            int index = isAhead ? waiting.FindIndex(item => item.Order > order) : -1;
            waiting.Insert(index < 0 ? waiting.Count : index, (order, arrival, serial, turn));
            TraceSchedule("EventQueued", eventId: scheduleEvent);
            await turn.Task;
        }

        isHandling = true;
        activeScheduleEvent = scheduleEvent;
        try
        {
            if (timer is not null || moment is not null)
            {
                bool isPrompt = IsDirect && moment is not null;
                handled = isPrompt ? handled : 0;
                await CatchUpAsync(() => (order, timer ?? (arrival, double.PositiveInfinity, 0), serial), isPrompt);
            }

            instant = reached;
            isClicking &= isAhead;
            handled = serial;
            turns++;
            since = moment;
            origin = OriginFor(moment, serial, inherited);
            TraceSchedule("EventStarted");
            isFocusMoved = false;
            await RunAsync(Script(() => Guard(body)), moment is not null);
            await SettleAsync();
            await CatchUpAsync(() => waiting.Count == 0 ? null : (waiting[0].Order, (waiting[0].Arrival, double.PositiveInfinity, 0), waiting[0].Serial));
        }
        finally
        {
            TraceSchedule("EventCompleted");
            since = null;
            origin = null;
            if (waiting.Count == 0)
            {
                isHandling = false;
            }
            else
            {
                TaskCompletionSource next = waiting[0].Turn;
                waiting.RemoveAt(0);
                next.SetResult();
            }
        }
    }

    async Task SettleAsync()
    {
        long start = moved = Environment.TickCount64;
        while (!isClosed)
        {
            await Task.Yield();
            if (Environment.TickCount64 > Math.Min(moved + (5 * stillLimit), start + renderLimit))
            {
                TraceSchedule("SettleTimedOut");
                rendering.Clear();
                return;
            }

            if (queue.Count > 0 || !tail.IsCompleted)
            {
                await tail;
            }
            else if (Volatile.Read(ref requested) > 0)
            {
                continue;
            }
            else if (rendering.Count == 0)
            {
                TraceSchedule("Settled");
                return;
            }
            else
            {
                await rendered.Task.WaitAsync(TimeSpan.FromSeconds(1)).ConfigureAwait(ConfigureAwaitOptions.ContinueOnCapturedContext | ConfigureAwaitOptions.SuppressThrowing);
            }
        }
    }

    internal void Redraw(int change)
    {
        if (change > 0)
        {
            _ = Interlocked.Increment(ref redrawVersion);
        }

        _ = Interlocked.Add(ref requested, change);
    }

    public void Rendering(JsNode node)
    {
        if (rendering.Count == 0)
        {
            rendered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        }

        moved = Environment.TickCount64;
        _ = rendering.Add(node);
    }

    public void Rendered(JsNode node)
    {
        moved = Environment.TickCount64;
        if (rendering.Remove(node) && rendering.Count == 0)
        {
            TraceSchedule("RenderCompleted");
            _ = rendered.TrySetResult();
        }
    }

    async Task ConnectAsync()
    {
        if (bridge is not null)
        {
            return;
        }

        try
        {
            await using IJSObjectReference module = await runtime.InvokeAsync<IJSObjectReference>("import", bridgePath);
            bridge = await module.InvokeAsync<IJSObjectReference>("connect", self, JsEvents.Names.Select(name => name[2..].ToLowerInvariant()).Append("dblclick").ToArray());
        }
        catch (JSDisconnectedException error)
        {
            isClosed = true;
            throw new OperationCanceledException("The browser is disconnected.", error);
        }
    }

    async Task<JsonElement> SendAsync()
    {
        List<JsOperation> batch = operations;
        operations = [];
        try
        {
            return Unwrap(await bridge!.InvokeAsync<JsonElement>("run", batch, turns, false, (since as JsRemote)?.Id, given.Turn == turns ? given.Text : null, origin?.Pack(), heard.Turn == turns ? heard.Start : null));
        }
        catch (JSDisconnectedException error)
        {
            isClosed = true;
            throw new OperationCanceledException("The browser is disconnected.", error);
        }
    }

    public Task RestoreAsync(string group) => RunAsync(() =>
    {
        foreach (JsTag tag in radios.Where(tag => Js.Str(tag.Element!.Props.Read("name")) == group))
        {
            Write(tag.Node!, "checked", tag.Element!.Props.Read("checked"));
        }
    });

    internal void Attach(JsComponent outlet) => outlets.Add(outlet);
    internal void Detach(JsComponent outlet)
    {
        bool isFirst = outlets.FirstOrDefault() == outlet;
        _ = outlets.Remove(outlet);
        if (isFirst && !roots.IsEmpty)
        {
            outlets.FirstOrDefault()?.Refresh();
        }
    }

    internal void RenderRoots(JsComponent outlet, RenderTreeBuilder builder)
    {
        if (outlets.FirstOrDefault() == outlet)
        {
            JsRender.Within("\ufffe", () => JsRender.Value(builder, Js.Arr(roots.OrderBy(item => item.Key).Select(item => (object?)item.Value).ToArray()), null));
        }
    }

    internal JsObject CreateRoot(JsRemote container)
    {
        int id = Interlocked.Increment(ref rootSerial);
        return new JsObject().P("render", Js.Fn("render", args =>
        {
            roots[id] = new JsElement(JsReact.Portal, Js.Str((double)id), new JsObject().P("children", args[0]).P("target", container));
            outlets.FirstOrDefault()?.Refresh();
            return Js.Undefined;
        })).P("unmount", Js.Fn("unmount", _ =>
        {
            if (roots.TryRemove(id, out JsElement? _))
            {
                outlets.FirstOrDefault()?.Refresh();
            }

            return Js.Undefined;
        }));
    }

    public void Track(JsTag radio) => radios.Add(radio);
    public void Forget(JsTag tag)
    {
        _ = radios.Remove(tag);
        _ = focusable.TryRemove(tag, out _);
    }

    public void TrackFocus(JsTag tag) => focusable[tag] = true;

    object? Request(JsOperation operation)
    {
        reads.Track(operation.Kind, operation.Name);
        operations.Add(operation);
        JsonElement response = Pause();
        return response.ValueKind == JsonValueKind.Object && response.TryGetProperty("e", out JsonElement message) ? throw Js.Error(message.GetString()!) : Unpack(response, operation);
    }

    void Queue(JsOperation operation)
    {
        reads.Track(operation.Kind, operation.Name);
        operations.Add(operation);
    }

    JsonElement Ask(JsOperation operation)
    {
        operations.Add(operation);
        JsonElement response = Pause();
        return response.ValueKind == JsonValueKind.Object && response.TryGetProperty("e", out JsonElement message) ? throw Js.Thrown(Js.NewError("RangeError", message.GetString()!)) : response;
    }

    public static object? Compute(string type, object?[] settings, string name, object?[] args, double? moment = null)
    {
        if ((current ?? JsReact.Host) is not { } host)
        {
            return JsReact.IsInteractive ? throw new JsPending() : null;
        }

        object?[] packed = [PackAll(host, settings), PackAll(host, args), moment];
        string group = string.Join('\0', type, name, JsonSerializer.Serialize(packed[..2]));
        string Key(double? value) => $"{group}\0{value}";
        if (host.results.TryGetValue(Key(moment), out JsonElement known))
        {
            return host.Unpack(known, null);
        }

        if (Browser is null)
        {
            return null;
        }

        JsonElement response = host.Ask(new("compute", type, name, packed, true));
        if (host.results.Count > resultLimit)
        {
            host.results.Clear();
        }

        foreach (JsonElement item in response.EnumerateArray().Skip(1))
        {
            host.results[Key(item[0].GetDouble())] = item[1];
        }

        host.results[Key(moment)] = response[0];
        return host.Unpack(response[0], null);
    }

    public object? Fetch(JsRemote target, string key)
    {
        if (reads.TryGet(target, key, out object? known))
        {
            return known;
        }

        if (Browser is null)
        {
            return Js.Undefined;
        }

        operations.Add(new("scan", target.Id, key, [IsDirect ? reads.Near(target, key) : reads.Plan(target, key)], true));
        JsonElement response = Pause();
        if (response.TryGetProperty("e", out JsonElement message))
        {
            throw Js.Error(message.GetString()!);
        }

        foreach (JsonElement item in response.GetProperty("s").EnumerateArray())
        {
            JsRemote owner = Remote(item[0].GetString()!, item[1].EnumerateArray().Select(kind => kind.GetString()!).ToArray());
            foreach (JsonProperty field in item[2].EnumerateObject())
            {
                Save(owner, field.Name, field.Value);
            }
        }

        return Save(target, key, response.GetProperty("r"));
    }

    object? Save(JsRemote target, string key, JsonElement value)
    {
        object? result = Unpack(value, new("get", target.Id, key.Split('\0')[1], [], true));
        reads.Store(target, key, result);
        return result;
    }
    static object?[] PackAll(JsHost host, object?[] args) => args.Select(host.Pack).ToArray();

    public object? Read(JsRemote target, string name) => name is "style" or "classList" or "dataset" && target.IsKind("Element")
        ? Remote($"{target.Id}/{name}", []) : (target.Id, name) switch
        {
            ("window", "window" or "self") or ("document", "defaultView") => Remote("window", []),
            ("window", "ownerDocument") => Js.Undefined,
            ("window", "document") => Remote("document", []),
            ("document", "activeElement") when EventFocus() is { } focused => focused,
            (_, "ownerDocument") when target.IsKind("Element") => Remote("document", []),
            (_, ['_', ..]) when PlainTag(target) is not null && !written.Contains(name) => Js.Undefined,
            (not "document", "ownerDocument") when !target.IsKind("Node") => Js.Undefined,
            _ => Fetch(target, "get\0" + name)
        };
    JsRemote? EventFocus() => current is null || isFocusMoved ? null : since switch
    {
        "blur" => LastEvent("blur")?.Cache.GetValueOrDefault("activeAtBlur") as JsRemote,
        "keydown" => LastEvent("keydown")?.Read("target") as JsRemote,
        JsRemote source when source.Cache.GetValueOrDefault("type") is "keydown" => source.Cache.GetValueOrDefault("target") as JsRemote,
        _ => null
    };
    public object? Has(JsRemote target, string name)
    {
        if (PlainTag(target) is not { } tag)
        {
            return Fetch(target, "has\0" + name);
        }

        if (!members.TryGetValue((tag, name), out bool isMember))
        {
            members[(tag, name)] = isMember = Fetch(target, "member\0" + name) is true;
        }

        return isMember || (written.Contains(name) && Fetch(target, "has\0" + name) is true);
    }

    void Loosen(JsRemote target)
    {
        if (target.Id.Split('/') is [string id, _] ? remotes.TryGetValue(id, out WeakReference<JsRemote>? known) && known.TryGetTarget(out target!) : true)
        {
            foreach (string key in target.IsSheet ? target.Stable.Keys.Where(JsReads.IsAttribute).ToArray() : [])
            {
                _ = target.Stable.Remove(key);
            }
        }
    }

    internal static string? PlainTag(JsRemote target) => target.Cache.GetValueOrDefault("tagName") is string tag && !tag.Contains('-') ? target.Name + tag : null;

    JsRemote? Make(string name, object?[] args)
    {
        int size = name == "createElementNS" ? 2 : 1;
        string key = string.Join('\0', args.Take(name.StartsWith("createElement", StringComparison.Ordinal) ? size : 0).Select(Js.Str).Prepend(name));
        if (args.Length < size || key.Contains('-') || !args.Skip(size).All(Js.Nullish))
        {
            return null;
        }

        if (!shapes.TryGetValue(key, out JsRemote? shape))
        {
            JsRemote? first = Request(new("call", "document", name, PackAll(this, args), true)) as JsRemote;
            if (first is not null)
            {
                shapes[key] = first.Copy(first.Id);
            }

            return first;
        }

        JsRemote made = shape.Copy($"{family}{++born}");
        remotes[made.Id] = new(made);
        Queue(new("make", made.Id, name, PackAll(this, args), false));
        return made;
    }

    public void Write(JsRemote target, string name, object? value)
    {
        _ = written.Add(name);
        Loosen(target);
        Queue(new("set", target.Id, name, name == "value" && since is JsRemote ? [Pack(value), Pack(since)] : [Pack(value)], false));
    }

    public void Open(string slot, JsRemote target) => Queue(new("open", target.Id, slot, [], false));
    public void ManageText(JsRemote field) => Queue(new("manage", field.Id, "", [], false));
    public void TrackTyping(JsRemote field) => Queue(new("track", field.Id, "", [], false));
    public void EnterTyping(JsRemote field, string type) => Queue(new("enter", field.Id, type, [], false));
    public void SettleTyping(JsRemote field, string value) => Queue(new("settle", field.Id, "", [value], false));
    public void Close(string slot) => Queue(new("close", "", slot, [], false));
    public void Report(string message, string level = "error") => Queue(new("call", "window/console", level, [message], false));
    public object? New(string type, object?[] args)
    {
        object? made = Request(new("new", "", type, PackAll(this, args), true));
        if (type == "CustomEvent" && made is JsRemote item && Js.Arg(args, 1) is JsObject settings)
        {
            item.Fields["detail"] = settings.Read("detail") is var detail && detail is JsUndefined ? null : detail;
        }

        return made;
    }

    bool Emit(JsRemote target, JsRemote source)
    {
        foreach (object? entry in Js.Each(Request(new("emit", target.Id, "dispatchEvent", [Pack(source)], true))))
        {
            Hear(source, [.. Js.Each(Js.Get(entry, "before")), .. Js.Each(Js.Get(entry, "after"))]);
        }

        _ = source.Fields.Remove("$stopped");
        return source.Read("defaultPrevented") is not true;
    }

    void Hear(JsRemote source, IEnumerable<object?> calls)
    {
        foreach (object? call in calls)
        {
            JsRemote owner = (JsRemote)Js.Get(call, 0d)!;
            int id = (int)Js.ToNumber(Js.Get(call, 1d));
            if (source.Fields.GetValueOrDefault("$stopped") is string stopped && (stopped.Length == 0 || stopped != owner.Id))
            {
                break;
            }

            source.Fields["currentTarget"] = owner;
            foreach (JsFunction receiver in functions.TryGetValue(id, out JsFunction? function) ? Receivers(id, function, source, owner) : [])
            {
                Guard(() => _ = receiver.Run(owner, [source]));
            }
        }

        _ = source.Fields.Remove("currentTarget");
    }

    void Guard(Action body)
    {
        try
        {
            body();
        }
        catch (JsException error)
        {
            Report("Uncaught " + Js.Describe(error.Value));
        }
    }

    public void Dispatch(string type, string path, JsFunction handler, JsEvent item)
    {
        if (origin is { Arrival: null, Target: null } && item.Read("currentTarget") is JsRemote owner)
        {
            origin.Target = owner.Id;
        }

        string args = JsonSerializer.Serialize(item.Args, item.Args.GetType());
        if (settled is { } last && last.Type == type && last.Args == args && last.Path.Length > path.Length && last.Path.StartsWith(path, StringComparison.Ordinal))
        {
            if (last.IsStopped)
            {
                settled = last with { Path = path };
                return;
            }

            _ = item.P("defaultPrevented", true);
        }

        _ = handler.Body([item]);
        if (item.Args is KeyboardEventArgs key && item.Read("currentTarget") is JsRemote target)
        {
            Decide(type, key.Code, target, path, item.Read("defaultPrevented") is true);
        }

        bool isStopped = item.Fields.ContainsKey("cancelBubble");
        settled = !handler.IsStopping && (isStopped || item.Read("defaultPrevented") is true) ? (type, path, args, isStopped) : null;
    }

    public JsRemote? LastEvent(string type, JsRemote? owner = null, params object?[] facts)
    {
        JsRemote? found = Request(new("event", owner?.Id ?? "", type, facts, true)) as JsRemote;
        if (origin is { Arrival: null } && origin.Type == type && found?.Cache.GetValueOrDefault("arrival") is double arrived)
        {
            origin.Arrival = arrived;
        }

        return found;
    }

    public object? Call(JsRemote target, string name, object?[] args)
    {
        if (name == "getRandomValues" && Js.Arg(args, 0) is JsTypedArray numbers)
        {
            return numbers.Randomize();
        }

        if (target.IsKind("Event") && name is "preventDefault" or "stopPropagation" or "stopImmediatePropagation" or "persist")
        {
            if (name == "preventDefault" && target.Cache.GetValueOrDefault("cancelable") is true)
            {
                target.Cache["defaultPrevented"] = true;
                Prevent();
            }
            else if (name.StartsWith("stop", StringComparison.Ordinal) && target.Fields.GetValueOrDefault("currentTarget") is JsRemote stop)
            {
                target.Fields["$stopped"] = name == "stopPropagation" ? stop.Id : "";
            }

            return Js.Undefined;
        }

        if (target.Id == "window" && name == "getComputedStyle" && args[0] is JsRemote element)
        {
            return new JsStyle(this, element, Js.Nullish(Js.Arg(args, 1)) ? "" : Js.Str(args[1]));
        }

        if (name == "dispatchEvent" && Js.Arg(args, 0) is JsRemote emitted)
        {
            return Emit(target, emitted);
        }

        if (name == "createTreeWalker" && args[0] is JsRemote root)
        {
            return new JsWalker(this, root, Js.Arg(args, 1), Js.Arg(args, 2));
        }

        if (JsReads.IsPure(name))
        {
            return Fetch(target, JsReads.CallKey(name, PackAll(this, args)));
        }

        if (target.Id == "document" && name is "createElement" or "createElementNS" or "createTextNode" or "createComment" && Make(name, args) is { } made)
        {
            return made;
        }

        Loosen(target);
        isFocusMoved |= name is "focus" or "blur" or "click";
        isClicking |= name is "click";
        if (name is "addEventListener" or "removeEventListener" && Js.Arg(args, 1) is JsFunction listener)
        {
            object?[] packed = PackAll(this, args);
            (int Id, string Type, string Target) key = (IdOf(listener), Js.Str(args[0]), target.Id);
            List<Listener> known = listeners.TryGetValue((key.Type, key.Target), out List<Listener>? own) ? own : listeners[(key.Type, key.Target)] = [];
            if (name == "removeEventListener")
            {
                _ = known.RemoveAll(item => item.Id == key.Id);
                removed[key] = ++serial;
            }
            else if (known.TrueForAll(item => item.Id != key.Id))
            {
                _ = removed.Remove(key);
                known.Add(new(key.Id, ++serial, listener, Js.Arg(args, 2) is JsObject options && options.Read("once") is true, []));
            }

            Queue(name == "addEventListener" ? new("listen", target.Id, name, [since is JsRemote ? Pack(since) : since, .. packed], false) : new("call", target.Id, name, packed, false));
            return Js.Undefined;
        }

        if (name is "focus" or "blur" && focusable.Keys.Where(tag => tag.Node is not null).ToDictionary(tag => tag.Node!.Id) is var tags && (tags.Count > 0 || listeners.Any(item => item.Value.Count > 0 && item.Key.Type is "focus" or "blur" or "focusin" or "focusout")))
        {
            MoveFocus(target, name, args, tags);
            return Js.Undefined;
        }

        if (!silent.Contains(name))
        {
            return Request(new("call", target.Id, name, PackAll(this, args), true));
        }

        Queue(new("call", target.Id, name, PackAll(this, args), false));
        return name is "appendChild" or "insertBefore" ? args[0] : Js.Undefined;
    }

    void MoveFocus(JsRemote target, string name, object?[] args, Dictionary<string, JsTag> tags)
    {
        foreach (object? entry in Js.Each(Request(new("focus", target.Id, name, [tags.Keys.ToArray(), .. PackAll(this, args)], true))))
        {
            JsRemote source = (JsRemote)Js.Get(entry, "event")!;
            string type = Js.Get(entry, "type") is "focusin" ? "focus" : "blur";
            Hear(source, Js.Each(Js.Get(entry, "before")));
            foreach (JsTag tag in source.Fields.ContainsKey("$stopped") ? [] : Js.Each(Js.Get(entry, "path")).Select(id => tags[Js.Str(id)]))
            {
                if (tag.Element?.Props.Read(type == "focus" ? "onFocus" : "onBlur") is not JsFunction handler)
                {
                    continue;
                }

                JsEvent item = new(type, new FocusEventArgs { Type = type == "focus" ? "focusin" : "focusout" }, tag.Element.Props, tag.Node);
                Guard(() =>
                {
                    tag.Enter(type);
                    _ = handler.Body([item]);
                });

                if (handler.IsStopping || item.Fields.ContainsKey("cancelBubble"))
                {
                    break;
                }
            }

            Hear(source, Js.Each(Js.Get(entry, "after")));
        }
    }

    public JsRemote Remote(string id, string[] kinds)
    {
        if (remotes.TryGetValue(id, out WeakReference<JsRemote>? known) && known.TryGetTarget(out JsRemote? remote))
        {
            return remote;
        }

        JsRemote created = new(this, id, kinds);
        remotes[id] = new(created);
        if (id is "window" or "document")
        {
            lasting.Add(created);
        }

        return created;
    }

    public object? Global(string name)
    {
        if (globals.TryGetValue(name, out object? known))
        {
            return known;
        }

        object? made = globals[name] = name switch
        {
            "window" or "globalThis" or "self" => Remote("window", ["Window", "EventTarget"]),
            "document" => Remote("document", ["HTMLDocument", "Document", "Node", "EventTarget"]),
            "setTimeout" => Js.Fn(name, args => Delay(Js.Arg(args, 0), Js.Arg(args, 1) is double time ? time : 0, args.Skip(2).ToArray())),
            "requestAnimationFrame" => Js.Fn(name, args => Delay(args[0], null, [])),
            "setInterval" => Js.Fn(name, args => Repeat(Js.Arg(args, 0), Js.Arg(args, 1) is double time ? time : 0, args.Skip(2).ToArray())),
            "clearTimeout" or "clearInterval" or "cancelAnimationFrame" => Js.Fn(name, args => Cancel(Js.Arg(args, 0))),
            "Node" => Constants(name, ("ELEMENT_NODE", 1), ("TEXT_NODE", 3), ("COMMENT_NODE", 8), ("DOCUMENT_NODE", 9), ("DOCUMENT_FRAGMENT_NODE", 11), ("DOCUMENT_POSITION_DISCONNECTED", 1), ("DOCUMENT_POSITION_PRECEDING", 2), ("DOCUMENT_POSITION_FOLLOWING", 4), ("DOCUMENT_POSITION_CONTAINS", 8), ("DOCUMENT_POSITION_CONTAINED_BY", 16)),
            "NodeFilter" => Constants(name, ("FILTER_ACCEPT", 1), ("FILTER_REJECT", 2), ("FILTER_SKIP", 3), ("SHOW_ELEMENT", 1), ("SHOW_TEXT", 4), ("SHOW_COMMENT", 128), ("SHOW_ALL", 4294967295)),
            _ when char.IsUpper(name[0]) && name is not ("CSS" or "URL") => new JsFunction(name, _ => throw Js.Wrong($"Class constructor {name} cannot be invoked without 'new'")) { Builder = (args, _) => New(name, args) },
            "URL" => Remote("window/URL", []),
            "CSS" => new JsObject().P("escape", Js.Fn("escape", args => Escape(Js.Str(Js.Arg(args, 0))))).P("supports", Js.Fn("supports", args => Remote("window/CSS", []).Call("supports", args))),
            _ => Fetch(Remote("window", []), "get\0" + name)
        };
        if (made is JsFunction type && char.IsUpper(name[0]))
        {
            type.Owner = this;
            JsPrototype own = new(this, name);
            prototypes.Add(own);
            _ = type.P("prototype", own.P("constructor", type));
        }

        return made;
    }

    internal bool IsGlobal(string name, JsFunction type) => globals.TryGetValue(name, out object? own) && ReferenceEquals(own, type);

    static string Escape(string text) => string.Concat(text.Select((letter, index) => letter switch
    {
        '\0' => "\ufffd",
        < ' ' or '\u007f' => $"\\{(int)letter:x} ",
        >= '0' and <= '9' when index == 0 || (index == 1 && text[0] == '-') => $"\\{(int)letter:x} ",
        '-' when text.Length > 1 => "-",
        '_' or >= '\u0080' => letter.ToString(),
        _ => char.IsAsciiLetterOrDigit(letter) ? letter.ToString() : "\\" + letter
    }));

    public JsFunction? Patched(JsRemote target, string name) => prototypes.Find(item => item.Fields.ContainsKey(name) && target.IsKind(item.Name))?.Fields[name] as JsFunction;
    static JsObject Constants(string name, params (string Name, double Value)[] values) => values.Aggregate((JsObject)Js.Fn(name, _ => throw Js.Wrong("Illegal constructor"))!, (item, value) => item.P(value.Name, value.Value));

    double Repeat(object? body, double time, object?[] args)
    {
        double id = ++serial;
        Next();
        return id;

        object? Tick(object?[] none)
        {
            if (repeating.ContainsKey(id))
            {
                Next();
                _ = Js.Call(body, args);
            }

            return Js.Undefined;
        }

        void Next() => repeating[id] = Delay(Js.Fn("tick", Tick), Math.Max(4, time), []);
    }

    double Delay(object? body, double? time, object?[] args)
    {
        double id = ++serial;
        JsOrigin? sourceOrigin = origin;
        double? frameStamp = null;
        double? frameStart = heard.Turn == turns ? heard.Start : null;
        int? asking = turns;
        JsOrigin? cause = since is null ? null : origin;
        TaskCompletionSource drawn = new(TaskCreationOptions.RunContinuationsAsynchronously);
        double due = time is null && since is not null ? double.NegativeInfinity : (isHandling ? instant : Clock) + Math.Max(shortDelay, time ?? frameTime);
        if (time is null)
        {
            framed = drawn.Task;
        }

        double Stamp()
        {
            frameOrigin ??= Js.Invoke(Global("performance"), "now", []) is double now ? now - Clock : 0;
            return Math.Max(due, instant) + frameOrigin.Value;
        }

        void Fire()
        {
            if (Cancel(id) is true)
            {
                TraceSchedule(time is null ? "FrameFired" : "TimerFired", id);
                heard = (turns, frameStart);
                _ = Js.Call(body, time is null ? [frameStamp ?? Stamp()] : args);
            }
        }

        (double, double, double)? place = time is null ? null : (due, time.Value, id);
        CancellationTokenSource source = new();
        lock (timers)
        {
            timers[id] = source;
            planned[id] = (due, Fire, sourceOrigin, time);
        }

        TraceSchedule(time is null ? "FrameScheduled" : "TimerScheduled", id, double.IsFinite(due) ? due : null);

        async void Start(object? _)
        {
            try
            {
                if (time is { } wait)
                {
                    await Task.Delay(TimeSpan.FromMilliseconds(Math.Max(0, wait)), source.Token);
                }
                else
                {
                    while (true)
                    {
                        double?[] answer = await bridge!.InvokeAsync<double?[]>("frame", source.Token, [asking, frameStart, cause?.Pack()]);
                        (frameStamp, frameStart, asking, cause) = (answer[0], answer[1], null, null);
                        if (frameStamp is not null)
                        {
                            break;
                        }

                        _ = drawn.TrySetResult();
                        frameStart = null;
                        TraceSchedule("FrameDeferred", id);
                        source.Token.ThrowIfCancellationRequested();
                    }

                    frameOrigin = frameStamp - Clock;
                }

                Task frame = Task.CompletedTask;
                await HandleAsync(() =>
                {
                    if (time < shortDelay && !framed.IsCompleted)
                    {
                        frame = framed;
                        return;
                    }

                    Fire();
                }, null, double.MinValue, false, sourceOrigin, place);
                if (!frame.IsCompleted)
                {
                    await frame;
                    await HandleAsync(Fire, null, double.MinValue, false, sourceOrigin, place);
                }
            }
            catch (Exception error) when (error is OperationCanceledException or JSDisconnectedException or ObjectDisposedException)
            {
                source.Dispose();
            }
            finally
            {
                _ = drawn.TrySetResult();
            }
        }

        Defer(() =>
        {
            Post(Start);

            return Task.CompletedTask;
        });
        return id;
    }

    object? Cancel(object? id)
    {
        if (id is double whole && repeating.TryRemove(whole, out double current))
        {
            id = current;
        }

        lock (timers)
        {
            _ = id is double plan && planned.Remove(plan);
            if (id is not double key || !timers.Remove(key, out CancellationTokenSource? source))
            {
                return Js.Undefined;
            }

            source.Cancel();
            return true;
        }
    }

    void Post(SendOrPostCallback body)
    {
        if (IsDirect)
        {
            _ = ThreadPool.QueueUserWorkItem(_ => body(null));
        }
        else if (context is null)
        {
            body(null);
        }
        else
        {
            context.Post(body, null);
        }
    }

    [JSInvokable]
    public void Receive(int id, string part)
    {
        if (parcels.Values.Sum(item => item.Length) + part.Length > parcelLimit)
        {
            parcels.Clear();
            throw new InvalidOperationException("The browser sent too much data.");
        }

        if (!parcels.TryGetValue(id, out StringBuilder? text))
        {
            parcels[id] = text = new();
        }

        _ = text.Append(part);
    }

    JsonElement Unwrap(JsonElement value) => value.ValueKind == JsonValueKind.Object && value.TryGetProperty("parcel", out JsonElement id)
        ? parcels.Remove(id.GetInt32(), out StringBuilder? text) ? JsonSerializer.Deserialize<JsonElement>(text.ToString()) : throw Js.Error("The browser data is incomplete.")
        : value;

    [JSInvokable]
    public Task Raise(int id, JsonElement[] args)
    {
        if (!functions.TryGetValue(id, out JsFunction? function))
        {
            return Task.CompletedTask;
        }

        TaskCompletionSource done = new();
        if (!IsDirect && SynchronizationContext.Current is null)
        {
            Post(_ => Run());
        }
        else
        {
            Run();
        }

        return done.Task;

        async void Run()
        {
            try
            {
                object?[] values = (args is [JsonElement only] && Unwrap(only) is { ValueKind: JsonValueKind.Array } list ? list.EnumerateArray() : args.AsEnumerable()).Select(item => Unpack(item, null)).ToArray();
                JsRemote? source = values.FirstOrDefault() as JsRemote;
                object? target = source?.Cache.GetValueOrDefault("currentTarget");
                await HandleAsync(() =>
                {
                    if (target is not JsRemote owner)
                    {
                        _ = function.Body(values);
                        return;
                    }

                    _ = source!.P("currentTarget", owner);
                    foreach (JsFunction receiver in Receivers(id, function, source!, owner))
                    {
                        _ = receiver.Run(owner, values);
                    }

                    if (source!.Cache.GetValueOrDefault("code") is string code)
                    {
                        Decide(Js.Str(source.Cache.GetValueOrDefault("type")), code, owner, Js.Str((double)id), source.Cache.GetValueOrDefault("defaultPrevented") is true);
                    }
                }, source, source?.Cache.GetValueOrDefault("arrival") as double? ?? double.PositiveInfinity, source?.Cache.GetValueOrDefault("isLate") is true);
                done.SetResult();
            }
            catch (Exception error)
            {
                done.SetException(error);
            }
        }
    }

    [JSInvokable]
    public void Release(int id)
    {
        _ = functions.TryRemove(id, out _);
        Post(_ =>
        {
            foreach ((int Id, string Type, string Target) key in removed.Keys.Where(item => item.Id == id).ToArray())
            {
                _ = removed.Remove(key);
            }

            foreach ((string Type, string Target) key in listeners.Keys.ToArray())
            {
                _ = listeners[key].RemoveAll(item => item.Id == id);
                if (listeners[key].Count == 0)
                {
                    _ = listeners.Remove(key);
                }
            }
        });
    }

    JsFunction[] Receivers(int id, JsFunction function, JsRemote source, JsRemote target)
    {
        string type = Js.Str(source.Cache.GetValueOrDefault("type"));
        List<Listener> known = listeners.GetValueOrDefault((type, target.Id)) ?? [];
        if (!removed.TryGetValue((id, type, target.Id), out int moment))
        {
            Listener? own = known.Find(item => item.Id == id);
            if (own is { IsOnce: true })
            {
                _ = known.Remove(own);
            }

            return own?.Seen.Contains(source.Id) is true ? [] : [function];
        }

        Listener[] successors = known.Where(item => item.Order > moment && item.Seen.Add(source.Id)).ToArray();
        foreach (Listener item in successors.Where(item => item.IsOnce))
        {
            _ = Call(target, "removeEventListener", [type, item.Function]);
        }

        return successors.Select(item => item.Function).ToArray();
    }

    sealed record Listener(int Id, int Order, JsFunction Function, bool IsOnce, HashSet<string> Seen);

    sealed class JsOrigin(int id, double? arrival, string? type, string? target, object?[] facts)
    {
        public int Id { get; } = id;
        public double? Arrival { get; set; } = arrival;
        public string? Type { get; } = type;
        public string? Target { get; set; } = target;
        public object?[] Facts { get; } = facts;
        public object Pack() => new { i = Id, a = Arrival, t = Type, h = Target, f = Facts };
    }

    int IdOf(JsFunction function) => (int)functionIds.GetValue(function, _ => ++serial);

    object? Pack(object? value)
    {
        switch (value)
        {
            case JsUndefined: return new { u = 1 };
            case double number when !double.IsFinite(number): return new { n = Js.Str(value) };
            case JsRemote remote: return new { h = remote.Id };
            case JsDate date: return double.IsNaN(date.Value) ? new { d = (double?)null } : new { d = (double?)date.Value };
            case JsFunction function:
                int id = IdOf(function);
                functions[id] = function;
                return new { f = id, p = function.IsPreventing, s = function.IsStopping };
            case JsTypedArray numbers: return new { t = numbers.Type, v = numbers.Items.Select(Pack).ToArray() };
            case JsArray list: return new { a = list.Items.Select(Pack).ToArray() };
            case JsObject item: return new { o = item.Names().ToDictionary(name => name, name => Pack(item.Read(name))) };
            default: return value;
        }
    }

    object? Unpack(JsonElement value, JsOperation? operation)
    {
        if (value.ValueKind != JsonValueKind.Object)
        {
            return Js.Read(value);
        }

        if (value.TryGetProperty("a", out JsonElement list))
        {
            object?[] items = [.. list.EnumerateArray().Select(item => Unpack(item, null))];
            return value.TryGetProperty("l", out _) ? new JsList([.. items]) : Js.Arr(items);
        }

        if (value.TryGetProperty("o", out JsonElement fields))
        {
            return fields.EnumerateObject().Aggregate(new JsObject(), (item, field) => item.P(field.Name, Unpack(field.Value, null)));
        }

        if (value.TryGetProperty("n", out JsonElement number))
        {
            return Js.ToNumber(number.GetString());
        }

        if (value.TryGetProperty("d", out JsonElement moment))
        {
            return new JsDate(moment.ValueKind == JsonValueKind.Null ? double.NaN : moment.GetDouble());
        }

        if (value.TryGetProperty("g", out JsonElement type))
        {
            return Global(type.GetString()!);
        }

        if (value.TryGetProperty("m", out _) && operation is not null)
        {
            return Js.Fn(operation.Name, args => Call(Remote(operation.Id, []), operation.Name, args));
        }

        if (!value.TryGetProperty("h", out JsonElement id))
        {
            return Js.Undefined;
        }

        JsRemote remote = Remote(id.GetString()!, value.GetProperty("k").EnumerateArray().Select(item => item.GetString()!).ToArray());
        if (value.TryGetProperty("c", out JsonElement cache))
        {
            foreach (JsonProperty field in cache.EnumerateObject())
            {
                remote.Cache[field.Name] = Unpack(field.Value, null);
            }
        }

        if (value.TryGetProperty("f", out JsonElement fresh))
        {
            foreach (JsonProperty field in fresh.EnumerateObject())
            {
                reads.Store(remote, "get\0" + field.Name, Unpack(field.Value, null));
            }
        }

        return remote;
    }
}

public readonly struct JsLoading : IDisposable
{
    readonly JsHost? host;
    public JsLoading(JsHost? host)
    {
        this.host = host ?? JsHost.Draft;
        _ = this.host?.Loading += 1;
    }

    public void Dispose() => _ = host?.Loading -= 1;
}

public sealed class JsPending() : OperationCanceledException("The browser is needed to render this component.")
{
    internal Action? Load { get; set; }
}

public sealed class JsRemote(JsHost host, string id, string[] kinds) : JsObject
{
    public string Id { get; } = id;
    public Dictionary<string, object?> Cache { get; } = [];
    public Dictionary<string, object?> Stable { get; } = [];
    public Dictionary<string, object?> Fresh { get; } = [];
    public int Epoch { get; set; } = -1;
    public string Group => Id is "window" or "document" ? Id : Id.Contains('/') ? "Element/" + Id.Split('/')[1] : IsKind("Element") ? "Element" : kinds.FirstOrDefault("");
    public bool IsKind(string name) => kinds.Contains(name);
    internal string Name => kinds.FirstOrDefault("Object");
    internal bool IsSheet => Cache.GetValueOrDefault("tagName") is "STYLE" or "LINK" or "META" or "SCRIPT";
    internal bool IsPrivate(string key) => key.StartsWith('_') && (Id == "window" || JsHost.PlainTag(this) is not null);

    internal JsRemote Copy(string id)
    {
        JsRemote copy = new(host, id, kinds);
        foreach ((string key, object? value) in Cache)
        {
            copy.Cache[key] = value;
        }

        return copy;
    }

    bool IsShared(string key) => Id == "window" && (key is "setTimeout" or "clearTimeout" or "setInterval" or "clearInterval" or "requestAnimationFrame" or "cancelAnimationFrame" || Js.IsOwnGlobal(key));

    public override object? Read(string key)
    {
        if (Fields.TryGetValue(key, out object? own) || Cache.TryGetValue(key, out own))
        {
            return own;
        }

        if (JsSymbol.IsKey(key) || (Id == "window" && key == "trustedTypes"))
        {
            return Js.Undefined;
        }

        if (JsHost.Browser is null)
        {
            return Js.Undefined;
        }

        return IsShared(key) ? Js.Global(key) : host.Read(this, key);
    }

    public override void Write(string key, object? value)
    {
        if (JsHost.Current is null || JsSymbol.IsKey(key) || (value is JsFunction && !key.StartsWith("on", StringComparison.Ordinal)) || (value is JsObject and not (JsFunction or JsRemote or JsArray or JsDate)))
        {
            Fields[key] = value;
            return;
        }

        _ = Cache.Remove(key);
        _ = Stable.Remove("get\0" + key);
        if (IsPrivate(key))
        {
            Stable["get\0" + key] = value;
        }

        _ = Stable.Remove("has\0" + key);
        host.Write(this, key, value);
    }

    public override IEnumerable<string> Names() => Fields.Keys;
    public object? Has(string key) => Fields.ContainsKey(key) || Cache.ContainsKey(key) || (!JsSymbol.IsKey(key) && JsHost.Browser is not null && host.Has(this, key) is true);

    public object? Call(string key, object?[] args) => Fields.TryGetValue(key, out object? own) ? own is JsFunction function ? function.Run(this, args) : throw Js.Wrong($"{key} is not a function")
        : host.Patched(this, key) is { } patched ? patched.Run(this, args) : Native(key, args);
    public object? Native(string key, object?[] args) => key == "composedPath" && Cache.TryGetValue("path", out object? path) ? path
        : IsShared(key) ? Js.Call(Js.Global(key), args)
        : JsHost.Browser is null ? throw Js.Error($"'{key}' needs the browser.") : host.Call(this, key, args);
}

sealed class JsWorker : IDisposable
{
    static readonly ConcurrentStack<JsWorker> idle = new();
    readonly SemaphoreSlim resume = new(0);
    readonly SemaphoreSlim paused = new(0);
    Action? body;
    ExecutionContext? context;
    bool isWaiting;
    bool isCanceled;

    public JsonElement Response { get; set; }
    public ExceptionDispatchInfo? Error { get; private set; }

    public static JsWorker Start(Action body)
    {
        if (JsHost.IsDirect)
        {
            return new() { body = body };
        }

        if (!idle.TryPop(out JsWorker? worker))
        {
            worker = new JsWorker();
            new Thread(worker.Loop) { IsBackground = true, Name = "Script worker" }.Start();
        }

        (worker.body, worker.context, worker.Error, worker.isCanceled) = (body, ExecutionContext.Capture(), null, false);
        return worker;
    }

    void Loop()
    {
        while (true)
        {
            resume.Wait();
            try
            {
                if (context is null)
                {
                    body!();
                }
                else
                {
                    ExecutionContext.Run(context, _ => body!(), null);
                }
            }
            catch (Exception error)
            {
                Error = isCanceled ? null : ExceptionDispatchInfo.Capture(error);
            }

            isWaiting = false;
            _ = paused.Release();
        }
    }

    public bool Step()
    {
        if (JsHost.IsDirect)
        {
            try
            {
                body!();
            }
            catch (Exception error)
            {
                Error = ExceptionDispatchInfo.Capture(error);
            }

            return false;
        }

        _ = resume.Release();
        paused.Wait();
        return isWaiting;
    }

    public JsonElement Pause()
    {
        isWaiting = true;
        _ = paused.Release();
        resume.Wait();
        return isCanceled ? throw new OperationCanceledException() : Response;
    }

    public void Dispose()
    {
        if (isWaiting)
        {
            isCanceled = true;
            while (Step())
            {
            }
        }

        (body, context) = (null, null);
        if (JsHost.IsDirect)
        {
            return;
        }

        idle.Push(this);
    }
}
