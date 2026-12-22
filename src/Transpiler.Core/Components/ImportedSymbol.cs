namespace Transpiler.Core.Components;

public enum ImportBindingKind
{
    Default,
    Named,
    Namespace
}

public sealed record ImportedSymbol
{
    public string LocalName { get; }
    public string ImportedName { get; }
    public string Specifier { get; }
    public ImportBindingKind Kind { get; }
    public bool IsTypeOnly { get; }
    public SourceSpan Span { get; }

    public ImportedSymbol(
        string localName,
        string importedName,
        string specifier,
        ImportBindingKind kind,
        bool isTypeOnly,
        SourceSpan span)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(localName);
        ArgumentException.ThrowIfNullOrWhiteSpace(importedName);
        ArgumentException.ThrowIfNullOrWhiteSpace(specifier);
        ArgumentNullException.ThrowIfNull(span);

        LocalName = localName;
        ImportedName = importedName;
        Specifier = specifier;
        Kind = kind;
        IsTypeOnly = isTypeOnly;
        Span = span;
    }
}
