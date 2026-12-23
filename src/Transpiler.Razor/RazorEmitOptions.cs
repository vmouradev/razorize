namespace Transpiler.Razor;

public sealed record RazorEmitOptions
{
    public const string DefaultNamespace = "Generated.Components";

    public string Namespace { get; }
    public string? StyleScope { get; }
    public string? MotionModule { get; }

    public RazorEmitOptions(string @namespace = DefaultNamespace, string? styleScope = null, string? motionModule = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(@namespace);
        if (!RazorNameMapper.IsValidNamespace(@namespace))
        {
            throw new ArgumentException("Namespace must be a valid dotted C# identifier.", nameof(@namespace));
        }

        if (styleScope is not null && !IsValidStyleScope(styleScope))
        {
            throw new ArgumentException(
                "Style scope must start with a letter and use lowercase letters, digits or hyphens.", nameof(styleScope));
        }

        Namespace = @namespace;
        StyleScope = styleScope;
        MotionModule = motionModule;
    }

    public static bool IsValidNamespace(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        return RazorNameMapper.IsValidNamespace(value);
    }

    public static bool IsValidStyleScope(string scope)
    {
        ArgumentNullException.ThrowIfNull(scope);
        return scope.Length > 0 && char.IsAsciiLetterLower(scope[0])
            && scope.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '-');
    }
}
