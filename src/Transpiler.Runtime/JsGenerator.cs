using System.Runtime.CompilerServices;

namespace Transpiler.Runtime;

sealed class JsReturn : OperationCanceledException;

public sealed class JsGenerator(Func<JsGenerator, Task<object?>> body) : JsObject, INotifyCompletion
{
    Task<object?>? task;
    Action? resume;
    object? inner;
    object? current;
    object? sent;
    object? returned;
    string mode = "next";
    Exception? raised;
    bool isRunning;
    bool isDone;

    public JsGenerator Yield(object? value) { current = value; return this; }
    public JsGenerator All(object? source) { inner = Js.Iterator(source); return this; }
    public JsGenerator GetAwaiter() => this;
    public bool IsCompleted => false;
    public void OnCompleted(Action continuation) => resume = continuation;
    public object? GetResult() => mode switch { "next" => sent, "throw" => throw (raised ?? Js.Thrown(sent)), _ => throw new JsReturn() };

    public object? Step(string kind, object? value)
    {
        if (isRunning)
        {
            throw new JsException(Js.NewError("TypeError", "Generator is already running"));
        }

        isDone |= task is null && kind != "next";
        if (isDone)
        {
            return kind == "throw" ? throw Js.Thrown(value) : Js.Step(kind == "return" ? value : Js.Undefined, true);
        }

        isRunning = true;
        try
        {
            (mode, sent, raised) = (kind, value, null);
            returned = kind == "return" ? value : returned;
            while (inner is null || Forward())
            {
                if (Continue())
                {
                    isDone = true;
                    return Js.Step(Finish(), true);
                }

                if (inner is null)
                {
                    break;
                }

                (mode, sent) = ("next", Js.Undefined);
            }

            return Js.Step(current, false);
        }
        finally
        {
            isRunning = false;
        }
    }

    bool Continue()
    {
        if (task is null)
        {
            task = body(this);
        }
        else
        {
            Action next = resume!;
            resume = null;
            next();
        }

        return task.IsCompleted;
    }

    object? Finish()
    {
        try
        {
            return task!.GetAwaiter().GetResult();
        }
        catch (JsReturn)
        {
            return returned;
        }
    }

    bool Forward()
    {
        try
        {
            if (mode != "next" && Js.Nullish(Js.Get(inner, mode)))
            {
                inner = null;
                return true;
            }

            object? step = Js.Invoke(inner, mode, [sent]);
            object? value = Js.Get(step, "value");
            if (!Js.True(Js.Get(step, "done")))
            {
                current = value;
                return false;
            }

            (inner, sent, returned) = (null, value, mode == "return" ? value : returned);
            mode = mode == "return" ? mode : "next";
        }
        catch (Exception error)
        {
            (inner, mode, raised) = (null, "throw", error);
        }

        return true;
    }
}

public static partial class Js
{
    const string iteratorKey = "Symbol(Symbol.iterator)";

    public static object? Generator(Func<JsGenerator, Task<object?>> body) => new JsGenerator(body);

    public static object? Iterator(object? source) => source is JsGenerator ? source : IteratorOf(source) is { } own ? own.Run(source, None) : Walk(Each(source));

    public static object? List(object? source, int count) => source is JsArray or JsRemote ? source : Arr((count < 0 ? Each(source) : Each(source).Take(count)).ToArray());

    static JsFunction? IteratorOf(object? source) => source is JsObject item and not JsRemote
        ? item.Read(iteratorKey) as JsFunction ?? (IsWrapped(item) ? new JsFunction("[Symbol.iterator]", _ => item) : null) : null;

    static bool IsWrapped(JsObject item)
    {
        for (JsObject? above = item.Parent; above is not null; above = above.Parent)
        {
            if (above is JsGenerator)
            {
                return true;
            }
        }

        return false;
    }

    static JsGenerator Walk(IEnumerable<object?> items) => new JsGenerator(async own =>
    {
        foreach (object? item in items)
        {
            _ = await own.Yield(item);
        }

        return Undefined;
    });

    static IEnumerable<object?> Steps(object? iterator)
    {
        bool isOpen = false;
        try
        {
            while (true)
            {
                object? step = Invoke(iterator, "next", None);
                if (True(Get(step, "done")))
                {
                    yield break;
                }

                object? value = Get(step, "value");
                isOpen = true;
                yield return value;
                isOpen = false;
            }
        }
        finally
        {
            if (isOpen && !Nullish(Get(iterator, "return")))
            {
                _ = Invoke(iterator, "return", None);
            }
        }
    }
}
