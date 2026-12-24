using System.Runtime.CompilerServices;

namespace Transpiler.Runtime;

public sealed class JsAsyncGenerator(Func<JsAsyncGenerator, Task> body) : JsObject, INotifyCompletion
{
    readonly Queue<(string Kind, object? Value, JsPromise Promise)> requests = new();
    Action? resume;
    object? current;
    object? sent;
    string mode = "next";
    bool isStarted;
    bool isRunning;
    bool isDone;

    internal object? Returned { get; set; }

    public JsAsyncGenerator Yield(object? value) { current = value; return this; }
    public JsAsyncGenerator GetAwaiter() => this;
    public bool IsCompleted => false;
    public object? GetResult() => mode switch { "next" => sent, "throw" => throw Js.Thrown(sent), _ => throw new JsReturn() };

    public void OnCompleted(Action continuation)
    {
        resume = continuation;
        Settle(current, false);
    }

    public JsPromise Step(string kind, object? value)
    {
        JsPromise promise = new();
        requests.Enqueue((kind, value, promise));
        Advance();
        return promise;
    }

    public void Finish(object? value)
    {
        if (!isDone)
        {
            isDone = true;
            Settle(value, true);
        }
    }

    public void Fail(Exception error)
    {
        if (error is JsReturn)
        {
            Finish(Returned);
            return;
        }

        isDone = true;
        Refuse(Js.Caught(error));
    }

    void Settle(object? value, bool isLast)
    {
        isRunning = false;
        requests.Dequeue().Promise.Resolve(Js.Step(value, isLast));
        Advance();
    }

    void Refuse(object? reason)
    {
        isRunning = false;
        requests.Dequeue().Promise.Reject(reason);
        Advance();
    }

    void Advance()
    {
        if (isRunning || requests.Count == 0)
        {
            return;
        }

        isRunning = true;
        (string kind, object? value, _) = requests.Peek();
        isDone |= !isStarted && kind != "next";
        if (kind == "return")
        {
            JsPromise.Of(value).Listen(result =>
            {
                if (isDone)
                {
                    Settle(result, true);
                    return;
                }

                Returned = result;
                Resume(kind, result);
            }, reason => Raise(reason));
        }
        else if (kind == "throw")
        {
            Raise(value);
        }
        else if (isDone)
        {
            Settle(Js.Undefined, true);
        }
        else
        {
            Resume(kind, value);
        }
    }

    void Raise(object? reason)
    {
        if (isDone)
        {
            Refuse(reason);
        }
        else
        {
            Resume("throw", reason);
        }
    }

    void Resume(string kind, object? value)
    {
        (mode, sent) = (kind, value);
        if (!isStarted)
        {
            isStarted = true;
            _ = body(this);
            return;
        }

        Action next = resume!;
        resume = null;
        next();
    }

    public JsDelegation All(object? source)
    {
        JsDelegation result = new(this);
        result.Source = Js.Async(async promise =>
        {
            try
            {
                object? iterator = Js.AsyncIterator(source);
                (string kind, object? value) = ("next", Js.Undefined);
                while (true)
                {
                    if (kind != "next" && Js.Nullish(Js.Get(iterator, kind)))
                    {
                        if (kind == "throw")
                        {
                            _ = await Js.Close(iterator);
                            throw new JsException(Js.NewError("TypeError", "The iterator does not provide a 'throw' method"));
                        }

                        result.Leave(value);
                        return;
                    }

                    object? step = await Js.Await(Js.Invoke(iterator, kind, [value]));
                    if (Js.True(Js.Get(step, "done")))
                    {
                        if (kind == "return")
                        {
                            result.Leave(Js.Get(step, "value"));
                        }

                        result.Value = Js.Get(step, "value");
                        return;
                    }

                    try
                    {
                        (kind, value) = ("next", await Yield(Js.Get(step, "value")));
                    }
                    catch (JsReturn)
                    {
                        (kind, value) = ("return", Returned);
                    }
                    catch (JsException error)
                    {
                        (kind, value) = ("throw", error.Value);
                    }
                }
            }
            catch (Exception error)
            {
                promise.Reject(Js.Caught(error));
            }
            finally
            {
                promise.Resolve(Js.Undefined);
            }
        });
        return result;
    }
}

public sealed class JsDelegation(JsAsyncGenerator owner) : INotifyCompletion
{
    JsAwaiter? inner;
    bool isLeaving;

    internal object? Source { get; set; }
    internal object? Value { get; set; }

    internal void Leave(object? value) => (owner.Returned, isLeaving) = (value, true);
    public JsDelegation GetAwaiter() => this;
    public bool IsCompleted => false;
    public void OnCompleted(Action continuation) => (inner = new(Source)).OnCompleted(continuation);
    public object? GetResult()
    {
        _ = inner!.GetResult();
        return isLeaving ? throw new JsReturn() : Value;
    }
}

public static partial class Js
{
    const string asyncIteratorKey = "Symbol(Symbol.asyncIterator)";

    public static object? AsyncGenerator(Func<JsAsyncGenerator, Task> body) => new JsAsyncGenerator(body);
    public static JsObject Step(object? value, bool isDone) => new JsObject().P("value", value).P("done", isDone);
    public static JsAwaiter Close(object? iterator) => Await(Nullish(Get(iterator, "return")) ? Undefined : Invoke(iterator, "return", None));

    public static object? AsyncIterator(object? source)
    {
        if (source is JsAsyncGenerator)
        {
            return source;
        }

        if (source is JsObject item and not JsRemote && item.Read(asyncIteratorKey) is JsFunction own)
        {
            return own.Run(source, None);
        }

        object? inner = Iterator(source);
        JsObject wrapped = new();
        foreach (string kind in new[] { "next", "return", "throw" })
        {
            if (!Nullish(Get(inner, kind)))
            {
                _ = wrapped.P(kind, Fn(kind, args =>
                {
                    object? step = Invoke(inner, kind, args);
                    return JsPromise.Of(Get(step, "value")).Then(Fn("", value => Step(value[0], True(Get(step, "done")))), null);
                }));
            }
        }

        return wrapped;
    }
}
