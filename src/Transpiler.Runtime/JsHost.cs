using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Runtime.ExceptionServices;
using System.Text.Json;
using Microsoft.JSInterop;

namespace Transpiler.Runtime;

public sealed record JsOperation(string Kind, string Id, string Name, object?[] Args, bool IsRead);

public sealed class JsHost
{
    const string bridgePath = "./_content/Transpiler.Runtime/script-bridge.js";
    static readonly ConditionalWeakTable<IJSRuntime, JsHost> hosts = [];
    static readonly HashSet<string> silent = ["addEventListener", "removeEventListener", "setAttribute", "removeAttribute", "focus", "blur", "click", "select", "scrollTo", "scroll", "scrollBy", "scrollIntoView", "setProperty", "removeProperty",
        "add", "remove", "setSelectionRange", "setPointerCapture", "releasePointerCapture", "observe", "unobserve", "disconnect", "preventDefault", "stopPropagation", "stopImmediatePropagation", "setItem", "removeItem", "append", "prepend", "appendChild", "insertBefore"];
    [ThreadStatic] static JsHost? current;

    readonly IJSRuntime runtime;
    readonly ConcurrentDictionary<string, WeakReference<JsRemote>> remotes = new();
    readonly ConcurrentDictionary<int, JsFunction> functions = new();
    readonly ConditionalWeakTable<JsFunction, object> functionIds = [];
    readonly Dictionary<string, object?> globals = [];
    readonly HashSet<JsTag> radios = [];
    readonly Dictionary<double, CancellationTokenSource> timers = [];
    readonly SynchronizationContext? context = SynchronizationContext.Current;
    readonly DotNetObjectReference<JsHost> self;
    List<(int Phase, string Path, Action Body)> queue = [];
    List<JsOperation> operations = [];
    List<Func<Task>> deferred = [];
    IJSObjectReference? bridge;
    JsWorker? worker;
    Task tail = Task.CompletedTask;
    int serial;
    bool isClosed;

    JsHost(IJSRuntime runtime)
    {
        this.runtime = runtime;
        self = DotNetObjectReference.Create(this);
    }

    public static JsHost? Current => current;
    public static JsHost? For(IServiceProvider services) => services.GetService(typeof(IJSRuntime)) is IJSRuntime runtime ? hosts.GetValue(runtime, key => new JsHost(key)) : null;

    public Task Schedule(int phase, string path, Action body)
    {
        queue.Add((phase, path, body));
        return queue.Count == 1 ? FlushAsync() : Task.CompletedTask;
    }

    async Task FlushAsync()
    {
        await Task.Yield();
        List<(int Phase, string Path, Action Body)> items = queue;
        queue = [];
        await RunAsync(() => items.OrderBy(item => item.Phase).ThenBy(item => item.Path + "\uffff", StringComparer.Ordinal).ToList().ForEach(item => item.Body()));
    }

    public async Task RunAsync(Action body)
    {
        List<Func<Task>> callbacks;
        Task previous = tail;
        TaskCompletionSource turn = new(TaskCreationOptions.RunContinuationsAsynchronously);
        tail = turn.Task;
        await previous;
        try
        {
            if (isClosed)
            {
                return;
            }

            await ConnectAsync();
            using JsWorker own = JsWorker.Start(() => { current = this; try { body(); } finally { current = null; } });
            worker = own;
            while (own.Step())
            {
                own.Response = await SendAsync();
            }

            if (operations.Count > 0)
            {
                _ = await SendAsync();
            }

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
        }

        foreach (Func<Task> callback in callbacks)
        {
            await callback();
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
            return await bridge!.InvokeAsync<JsonElement>("run", batch);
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

    public void Track(JsTag radio) => radios.Add(radio);
    public void Forget(JsTag radio) => radios.Remove(radio);
    public void Defer(Func<Task> callback) => deferred.Add(callback);

    object? Request(JsOperation operation)
    {
        operations.Add(operation);
        JsonElement response = worker!.Pause();
        return response.ValueKind == JsonValueKind.Object && response.TryGetProperty("e", out JsonElement message) ? throw Js.Error(message.GetString()!) : Unpack(response, operation);
    }

    void Queue(JsOperation operation) => operations.Add(operation);
    static object?[] PackAll(JsHost host, object?[] args) => args.Select(host.Pack).ToArray();

    public object? Read(JsRemote target, string name) => name is "style" or "classList" or "dataset" && target.IsKind("Element")
        ? Remote($"{target.Id}/{name}", []) : Request(new("get", target.Id, name, [], true));
    public object? Has(JsRemote target, string name) => Request(new("has", target.Id, name, [], true));
    public void Write(JsRemote target, string name, object? value) => Queue(new("set", target.Id, name, [Pack(value)], false));
    public object? New(string type, object?[] args) => Request(new("new", "", type, PackAll(this, args), true));
    public JsRemote? LastEvent(string type) => Request(new("event", "", type, [], true)) as JsRemote;

    public object? Call(JsRemote target, string name, object?[] args)
    {
        if (target.IsKind("Event") && name is "preventDefault" or "stopPropagation" or "stopImmediatePropagation" or "persist")
        {
            return Js.Undefined;
        }

        if (!silent.Contains(name))
        {
            return Request(new("call", target.Id, name, PackAll(this, args), true));
        }

        Queue(new("call", target.Id, name, PackAll(this, args), false));
        return name is "appendChild" or "insertBefore" ? args[0] : Js.Undefined;
    }

    public JsRemote Remote(string id, string[] kinds)
    {
        if (remotes.TryGetValue(id, out WeakReference<JsRemote>? known) && known.TryGetTarget(out JsRemote? remote))
        {
            return remote;
        }

        JsRemote created = new(this, id, kinds);
        remotes[id] = new(created);
        return created;
    }

    public object? Global(string name)
    {
        if (globals.TryGetValue(name, out object? known))
        {
            return known;
        }

        return globals[name] = name switch
        {
            "window" or "globalThis" => Remote("window", ["Window", "EventTarget"]),
            "document" => Remote("document", ["HTMLDocument", "Document", "Node", "EventTarget"]),
            "setTimeout" => Js.Fn(name, args => Delay(Js.Arg(args, 0), Js.Arg(args, 1) is double time ? time : 0, args.Skip(2).ToArray())),
            "requestAnimationFrame" => Js.Fn(name, args => Delay(args[0], 16, [Environment.TickCount64 * 1d])),
            "clearTimeout" or "cancelAnimationFrame" => Js.Fn(name, args => Cancel(Js.Arg(args, 0))),
            _ when char.IsUpper(name[0]) && name != "CSS" => Js.Fn(name, _ => throw Js.Error($"Class constructor {name} cannot be invoked without 'new'")),
            _ => Read(Remote("window", []), name)
        };
    }

    double Delay(object? body, double time, object?[] args)
    {
        double id = ++serial;
        CancellationTokenSource source = new();
        lock (timers)
        {
            timers[id] = source;
        }

        async void Start(object? _)
        {
            try
            {
                await Task.Delay(TimeSpan.FromMilliseconds(Math.Max(0, time)), source.Token);
                await RunAsync(() => { if (Cancel(id) is true) { _ = Js.Call(body, args); } });
            }
            catch (OperationCanceledException)
            {
                source.Dispose();
            }
        }

        Defer(() => { Post(Start); return Task.CompletedTask; });
        return id;
    }

    object? Cancel(object? id)
    {
        lock (timers)
        {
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
        if (context is null)
        {
            body(null);
        }
        else
        {
            context.Post(body, null);
        }
    }

    [JSInvokable]
    public Task Raise(int id, JsonElement[] args)
    {
        if (!functions.TryGetValue(id, out JsFunction? function))
        {
            return Task.CompletedTask;
        }

        TaskCompletionSource done = new();
        Post(async _ =>
        {
            try
            {
                await RunAsync(() => function.Body(args.Select(item => Unpack(item, null)).ToArray()));
                done.SetResult();
            }
            catch (Exception error)
            {
                done.SetException(error);
            }
        });
        return done.Task;
    }

    [JSInvokable]
    public void Release(int id) => functions.TryRemove(id, out _);

    object? Pack(object? value)
    {
        switch (value)
        {
            case JsUndefined: return new { u = 1 };
            case double number when !double.IsFinite(number): return new { n = Js.Str(value) };
            case JsRemote remote: return new { h = remote.Id };
            case JsFunction function:
                int id = (int)functionIds.GetValue(function, _ => ++serial);
                functions[id] = function;
                return new { f = id, p = function.IsPreventing, s = function.IsStopping };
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
            return Js.Arr(list.EnumerateArray().Select(item => Unpack(item, null)).ToArray());
        }

        if (value.TryGetProperty("o", out JsonElement fields))
        {
            return fields.EnumerateObject().Aggregate(new JsObject(), (item, field) => item.P(field.Name, Unpack(field.Value, null)));
        }

        if (value.TryGetProperty("n", out JsonElement number))
        {
            return Js.ToNumber(number.GetString());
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

        return remote;
    }
}

public sealed class JsRemote(JsHost host, string id, string[] kinds) : JsObject
{
    public string Id { get; } = id;
    public Dictionary<string, object?> Cache { get; } = [];
    public bool IsKind(string name) => kinds.Contains(name);

    public override object? Read(string key)
    {
        if (Fields.TryGetValue(key, out object? own) || Cache.TryGetValue(key, out own))
        {
            return own;
        }

        if (JsHost.Current is null)
        {
            return Js.Undefined;
        }

        return Id == "window" && key is "setTimeout" or "clearTimeout" or "requestAnimationFrame" or "cancelAnimationFrame" ? host.Global(key) : host.Read(this, key);
    }

    public override void Write(string key, object? value)
    {
        if (JsHost.Current is null || (value is JsFunction && !key.StartsWith("on", StringComparison.Ordinal)))
        {
            Fields[key] = value;
            return;
        }

        _ = Cache.Remove(key);
        host.Write(this, key, value);
    }

    public override IEnumerable<string> Names() => Fields.Keys;
    public object? Has(string key) => Fields.ContainsKey(key) || Cache.ContainsKey(key) || (JsHost.Current is not null && host.Has(this, key) is true);

    public object? Call(string key, object?[] args) => Fields.TryGetValue(key, out object? own) ? Js.Call(own, args)
        : key == "composedPath" && Cache.TryGetValue("path", out object? path) ? path
        : Id == "window" && key is "setTimeout" or "clearTimeout" or "requestAnimationFrame" or "cancelAnimationFrame" ? Js.Call(host.Global(key), args)
        : JsHost.Current is null ? throw Js.Error($"'{key}' needs the browser.") : host.Call(this, key, args);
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
        idle.Push(this);
    }
}
