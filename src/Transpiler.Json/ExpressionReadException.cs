namespace Transpiler.Json;

public sealed class ExpressionReadException(string code, string path) : FormatException($"{code} at {path}")
{
    public string Code { get; } = code;
    public string Path { get; } = path;
}
