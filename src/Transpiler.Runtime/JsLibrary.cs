using System.Runtime.CompilerServices;
using Microsoft.JSInterop;

namespace Transpiler.Runtime;

public interface IJsModules
{
    IEnumerable<Func<object?>> Effects { get; }
}

public static class JsLibrary
{
    public static T For<T>(IServiceProvider services) where T : class, new() =>
        Users<T>.All.GetValue(services.GetService(typeof(IJSRuntime)) ?? services, _ =>
        {
            T library = new();
            JsHost.For(services)?.Load((library as IJsModules)?.Effects ?? []);
            return library;
        });

    static class Users<T> where T : class
    {
        public static readonly ConditionalWeakTable<object, T> All = [];
    }
}
