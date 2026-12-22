namespace Transpiler.Core.Components;

public sealed record SourceSpan
{
    public string Source { get; }
    public int StartLine { get; }
    public int StartColumn { get; }
    public int EndLine { get; }
    public int EndColumn { get; }

    public SourceSpan(string source, int startLine, int startColumn, int endLine, int endColumn)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(source);
        ArgumentOutOfRangeException.ThrowIfLessThan(startLine, 1);
        ArgumentOutOfRangeException.ThrowIfLessThan(startColumn, 1);
        ArgumentOutOfRangeException.ThrowIfLessThan(endLine, startLine);
        if (endLine == startLine && endColumn < startColumn)
        {
            throw new ArgumentOutOfRangeException(nameof(endColumn));
        }

        ArgumentOutOfRangeException.ThrowIfLessThan(endColumn, 1);
        Source = source;
        StartLine = startLine;
        StartColumn = startColumn;
        EndLine = endLine;
        EndColumn = endColumn;
    }
}
