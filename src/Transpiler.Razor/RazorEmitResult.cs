using System.Collections.ObjectModel;
using Transpiler.Core.Components;

namespace Transpiler.Razor;

public enum RazorConversionStatus
{
    Complete,
    Blocked
}

public sealed record RazorLocation(string Kind, string? Parameter, SourceSpan Original, int Offset);

public sealed record RazorFile
{
    public string RelativePath { get; }
    public string Content { get; }
    public IReadOnlyList<RazorLocation> Locations { get; init; } = [];

    public RazorFile(string relativePath, string content)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(relativePath);
        ArgumentNullException.ThrowIfNull(content);
        RelativePath = relativePath;
        Content = content;
    }
}

public sealed record RazorComponentReport
{
    public string ComponentId { get; }
    public string ExportName { get; }
    public string RazorTypeName { get; }
    public string? FilePath { get; }
    public RazorConversionStatus Status { get; }
    public IReadOnlyDictionary<string, string> ParameterMap { get; }
    public IReadOnlyList<UiDiagnostic> Diagnostics { get; }

    public RazorComponentReport(
        string componentId,
        string exportName,
        string razorTypeName,
        string? filePath,
        RazorConversionStatus status,
        IDictionary<string, string> parameterMap,
        IEnumerable<UiDiagnostic> diagnostics)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(componentId);
        ArgumentException.ThrowIfNullOrWhiteSpace(exportName);
        ArgumentException.ThrowIfNullOrWhiteSpace(razorTypeName);
        ArgumentNullException.ThrowIfNull(parameterMap);
        ArgumentNullException.ThrowIfNull(diagnostics);

        ComponentId = componentId;
        ExportName = exportName;
        RazorTypeName = razorTypeName;
        FilePath = filePath;
        Status = status;
        ParameterMap = new ReadOnlyDictionary<string, string>(new Dictionary<string, string>(parameterMap, StringComparer.Ordinal));
        Diagnostics = CopyNonNull(diagnostics, nameof(diagnostics));
    }

    internal static IReadOnlyList<T> CopyNonNull<T>(IEnumerable<T> items, string paramName) where T : class
    {
        ArgumentNullException.ThrowIfNull(items, paramName);
        var array = items.ToArray();
        for (var i = 0; i < array.Length; i++)
        {
            ArgumentNullException.ThrowIfNull(array[i], paramName);
        }

        return Array.AsReadOnly(array);
    }
}

public sealed record RazorEmitResult
{
    public IReadOnlyList<RazorFile> Files { get; }
    public IReadOnlyList<RazorComponentReport> Components { get; }
    public IReadOnlyList<UiDiagnostic> Diagnostics { get; }
    public bool HasBlockedExports { get; }

    public RazorEmitResult(
        IEnumerable<RazorFile> files,
        IEnumerable<RazorComponentReport> components,
        IEnumerable<UiDiagnostic> diagnostics)
    {
        Files = RazorComponentReport.CopyNonNull(files, nameof(files));
        Components = RazorComponentReport.CopyNonNull(components, nameof(components));
        Diagnostics = RazorComponentReport.CopyNonNull(diagnostics, nameof(diagnostics));
        HasBlockedExports = Components.Any(component => component.Status == RazorConversionStatus.Blocked);
    }
}
