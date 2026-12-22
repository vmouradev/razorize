namespace Transpiler.Core.Components;

public sealed class UiModelException(string code, string path) : InvalidOperationException($"{code} at {path}")
{
    public string Code { get; } = code;
    public string Path { get; } = path;
}
