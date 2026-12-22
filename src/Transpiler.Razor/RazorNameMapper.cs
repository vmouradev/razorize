using System.Globalization;
using System.Text;
using Transpiler.Core.Components;

namespace Transpiler.Razor;

internal static class RazorNameMapper
{
    private static readonly HashSet<string> Keywords = new(
        ("abstract as base bool break byte case catch char checked class const continue decimal default " +
         "delegate do double else enum event explicit extern false finally fixed float for foreach goto if " +
         "implicit in int interface internal is lock long namespace new null object operator out override " +
         "params private protected public readonly ref return sbyte sealed short sizeof stackalloc static " +
         "string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual " +
         "void volatile while file global").Split(' '), StringComparer.Ordinal);

    public static bool IsValidNamespace(string value) => value.Split('.').All(part =>
        part.Length > 0 && !Keywords.Contains(part) && !char.IsAsciiDigit(part[0]) &&
        part.All(c => char.IsAsciiLetterOrDigit(c) || c == '_'));

    public static Dictionary<string, string> MapParameters(ComponentModel component, string owner)
    {
        var names = Map(component.Parameters.Select(p => p.Name), owner);
        var used = new HashSet<string>(names.Values, StringComparer.OrdinalIgnoreCase) { owner };
        foreach (var flag in component.Parameters.Where(p => p.Kind == ComponentParameterKind.Flag))
        {
            var callback = "on" + char.ToUpperInvariant(flag.Name[0]) + flag.Name[1..] + "Changed";
            var target = names[flag.Name] + "Changed";
            if (component.Parameters.Any(p => p.Kind == ComponentParameterKind.FlagEvent && p.Name == callback)
                && used.Add(target))
            {
                names[callback] = target;
            }
        }
        return names;
    }

    public static Dictionary<string, string> Map(IEnumerable<string> names, string? owner = null)
    {
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "BuildRenderTree", "SetParametersAsync", "OnInitialized", "OnInitializedAsync",
            "OnParametersSet", "OnParametersSetAsync", "OnAfterRender", "OnAfterRenderAsync",
            "ShouldRender", "StateHasChanged", "InvokeAsync", "DispatchExceptionAsync",
            "RendererInfo", "AssignedRenderMode", "Assets", "Equals", "GetHashCode",
            "GetType", "ToString", "MemberwiseClone", "Finalize", "ReferenceEquals",
            "Con", "Prn", "Aux", "Nul", "Microsoft", "System", "ChildContent"
        };
        if (owner is not null)
        {
            used.Add(owner);
        }

        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var name in names.Order(StringComparer.Ordinal))
        {
            var builder = new StringBuilder();
            var capitalize = true;
            foreach (var c in name)
            {
                if (!char.IsAsciiLetterOrDigit(c))
                {
                    capitalize = true;
                    continue;
                }
                builder.Append(capitalize ? char.ToUpperInvariant(c) : c);
                capitalize = false;
            }
            if (builder.Length == 0 || char.IsAsciiDigit(builder[0]))
            {
                builder.Insert(0, "Ui");
            }

            var stem = builder.ToString();
            if (stem is ['C', 'o' or 'O', 'm' or 'M', >= '1' and <= '9']
                or ['L', 'p' or 'P', 't' or 'T', >= '1' and <= '9'])
            {
                stem = "Ui" + stem;
            }
            var candidate = stem;
            for (var suffix = 2; !used.Add(candidate); suffix++)
            {
                candidate = stem + suffix.ToString(CultureInfo.InvariantCulture);
            }
            result.Add(name, candidate);
        }
        return result;
    }
}
