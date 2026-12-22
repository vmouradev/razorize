namespace Transpiler.Razor;

public sealed record RazorEmitOptions
{
    public const string DefaultNamespace = "Generated.Components";

    public string Namespace { get; }

    public RazorEmitOptions(string @namespace = DefaultNamespace)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(@namespace);
        if (!RazorNameMapper.IsValidNamespace(@namespace))
        {
            throw new ArgumentException("Namespace must be a valid dotted C# identifier.", nameof(@namespace));
        }

        Namespace = @namespace;
    }
}
