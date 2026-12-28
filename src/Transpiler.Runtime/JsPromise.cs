using System.Runtime.CompilerServices;

namespace Transpiler.Runtime;

public static class JsTasks
{
    [ThreadStatic] static Queue<Action>? current;
    [ThreadStatic] static List<JsPromise>? failures;

    internal static Action Detach()
    {
        (Queue<Action>? outer, List<JsPromise>? known) = (current, failures);
        (current, failures) = (null, null);
        return () => (current, failures) = (outer, known);
    }

    public static void Run(Action body)
    {
        (Queue<Action>? outer, List<JsPromise>? known) = (current, failures);
        (current, failures) = (new(), []);
        try
        {
            body();
            Drain();
        }
        finally
        {
            (current, failures) = (outer, known);
        }
    }

    internal static Action? Suspend()
    {
        if (current is not { Count: > 0 })
        {
            return null;
        }

        (Queue<Action> pending, List<JsPromise>? rejected) = (current, failures);
        (current, failures) = (new(), []);
        return () =>
        {
            foreach (Action item in pending)
            {
                Add(item);
            }

            failures?.AddRange(rejected ?? []);
        };
    }

    public static void Drain()
    {
        while (current is not null && current.TryDequeue(out Action? item))
        {
            item();
        }

        foreach (JsPromise promise in failures ?? [])
        {
            if (!promise.IsHandled)
            {
                JsHost.Current?.Report("Uncaught (in promise) " + Js.Str(promise.Value));
            }
        }

        failures?.Clear();
    }

    public static void Add(Action item)
    {
        if (current is null)
        {
            Run(item);
        }
        else
        {
            current.Enqueue(item);
        }
    }

    public static void Fail(JsPromise promise) => failures?.Add(promise);
}

public sealed class JsPromise : JsObject
{
    readonly List<Action> waiting = [];
    bool isResolved;
    bool isSettled;
    bool isRejected;

    public object? Value { get; private set; }
    public bool IsHandled { get; private set; }

    public static JsPromise Of(object? value)
    {
        if (value is JsPromise own)
        {
            return own;
        }

        JsPromise created = new();
        created.Resolve(value);
        return created;
    }

    public void Resolve(object? value)
    {
        if (isResolved)
        {
            return;
        }

        isResolved = true;
        if (ReferenceEquals(value, this))
        {
            Settle(Js.NewError("TypeError", "Chaining cycle detected for promise #<Promise>"), true);
        }
        else if (value is JsPromise promise)
        {
            JsTasks.Add(() => promise.Listen(result => Settle(result, false), reason => Settle(reason, true)));
        }
        else if (value is JsRemote remote ? remote.IsKind("Promise") : value is JsObject item && item.Read("then") is JsFunction)
        {
            JsTasks.Add(() => Adopt(value));
        }
        else
        {
            Settle(value, false);
        }
    }

    void Adopt(object? value)
    {
        JsPromise inner = new();
        inner.Start((done, failed) => Js.Invoke(value, "then", [done, failed]));
        inner.Listen(result => Settle(result, false), reason => Settle(reason, true));
    }

    public void Start(Func<object?, object?, object?> body)
    {
        try
        {
            _ = body(Js.Fn("", args => { Resolve(Js.Arg(args, 0)); return Js.Undefined; }), Js.Fn("", args => { Reject(Js.Arg(args, 0)); return Js.Undefined; }));
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            Reject(Js.Caught(error));
        }
    }

    public void Reject(object? reason)
    {
        if (!isResolved)
        {
            isResolved = true;
            Settle(reason, true);
        }
    }

    void Settle(object? value, bool isFailure)
    {
        (Value, isRejected, isSettled) = (value, isFailure, true);
        waiting.ForEach(JsTasks.Add);
        waiting.Clear();
        if (isFailure && !IsHandled)
        {
            JsTasks.Fail(this);
        }
    }

    public void Listen(Action<object?> done, Action<object?> failed)
    {
        IsHandled = true;
        void React() => (isRejected ? failed : done)(Value);
        if (isSettled)
        {
            JsTasks.Add(React);
        }
        else
        {
            waiting.Add(React);
        }
    }

    public JsPromise Then(object? done, object? failed)
    {
        JsPromise next = new();
        void React(object? body, object? value)
        {
            try
            {
                next.Resolve(((JsFunction)body!).Body([value]));
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                next.Reject(Js.Caught(error));
            }
        }

        Listen(value => { if (done is JsFunction) { React(done, value); } else { next.Resolve(value); } }, reason => { if (failed is JsFunction) { React(failed, reason); } else { next.Reject(reason); } });
        return next;
    }

    public JsPromise Finally(object? body) => Then(
        Js.Fn("", args => Of(Js.Call(body, Js.None)).Then(Js.Fn("", _ => args[0]), null)),
        Js.Fn("", args => Of(Js.Call(body, Js.None)).Then(Js.Fn("", _ => throw Js.Thrown(args[0])), null)));

    public static JsPromise All(object?[] items, bool isSettling)
    {
        JsPromise result = new();
        object?[] values = new object?[items.Length];
        int missing = items.Length;
        void Keep(int index, object? value)
        {
            values[index] = value;
            if (--missing == 0)
            {
                result.Resolve(Js.Arr(values));
            }
        }

        if (missing == 0)
        {
            result.Resolve(Js.Arr([]));
        }

        for (int index = 0; index < items.Length; index++)
        {
            int place = index;
            Of(items[index]).Listen(value => Keep(place, isSettling ? Js.Obj().P("status", "fulfilled").P("value", value) : value),
                reason => { if (isSettling) { Keep(place, Js.Obj().P("status", "rejected").P("reason", reason)); } else { result.Reject(reason); } });
        }

        return result;
    }

    public static JsPromise Race(object?[] items)
    {
        JsPromise result = new();
        foreach (object? item in items)
        {
            Of(item).Listen(result.Resolve, result.Reject);
        }

        return result;
    }
}

public sealed class JsAwaiter(object? value) : INotifyCompletion
{
    object? result;
    bool isRejected;

    public bool IsCompleted => false;
    public JsAwaiter GetAwaiter() => this;
    public object? GetResult() => isRejected ? throw Js.Thrown(result) : result;
    public void OnCompleted(Action continuation) => JsPromise.Of(value).Listen(item => { result = item; continuation(); }, reason => { (result, isRejected) = (reason, true); continuation(); });
}
