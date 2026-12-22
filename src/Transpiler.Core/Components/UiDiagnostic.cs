namespace Transpiler.Core.Components;

public sealed record UiDiagnostic
{
    public string Code { get; }
    public string Message { get; }
    public SourceSpan Span { get; }

    public UiDiagnostic(string code, string message, SourceSpan span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(code);
        ArgumentException.ThrowIfNullOrWhiteSpace(message);
        ArgumentNullException.ThrowIfNull(span);
        Code = code;
        Message = message;
        Span = span;
    }
}
