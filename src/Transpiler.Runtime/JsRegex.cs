using System.Collections.Concurrent;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Transpiler.Runtime;

public sealed class JsRegex(string source, string flags) : JsObject
{
    const string word = "a-zA-Z0-9_";
    static readonly ConcurrentDictionary<(string, string), (Regex Value, Dictionary<string, int> Names)> known = new();
    static readonly Dictionary<string, string> categories = new() { ["Letter"] = "L", ["Mark"] = "M", ["Number"] = "N", ["Punctuation"] = "P", ["Symbol"] = "S", ["Separator"] = "Z", ["Uppercase_Letter"] = "Lu", ["Lowercase_Letter"] = "Ll", ["Decimal_Number"] = "Nd" };

    public string Source { get; } = source;
    public string Flags { get; } = flags;
    public bool IsGlobal { get; } = flags.Contains('g');
    public bool IsSticky { get; } = flags.Contains('y');
    public double LastIndex { get; set; }
    readonly (Regex Value, Dictionary<string, int> Names) compiled = Compile(source, flags);
    public Regex Value => compiled.Value;
    public Dictionary<string, int> GroupNames => compiled.Names;

    public Match? Exec(string text)
    {
        bool isTracking = IsGlobal || IsSticky;
        int start = isTracking ? (int)Math.Clamp(LastIndex, 0, text.Length + 1d) : 0;
        Match? match = start > text.Length ? null : Value.Match(text, start);
        if (match is not { Success: true } || (IsSticky && match.Index != start))
        {
            LastIndex = isTracking ? 0 : LastIndex;
            return null;
        }

        LastIndex = isTracking ? match.Index + match.Length : LastIndex;
        return match;
    }

    public object?[] Split(string text)
    {
        List<object?> parts = [];
        int start = 0;
        foreach (Match match in Value.Matches(text).Where(match => match.Length > 0 || (match.Index > 0 && match.Index < text.Length)))
        {
            if (match.Index + match.Length == start)
            {
                continue;
            }

            parts.Add(text[start..match.Index]);
            parts.AddRange(match.Groups.Cast<Group>().Skip(1).Select(group => group.Success ? group.Value : Js.Undefined));
            start = match.Index + match.Length;
        }

        return text.Length == 0 && Value.IsMatch(text) ? [] : [.. parts, text[start..]];
    }

    public override object? Read(string key) => key switch
    {
        "lastIndex" => LastIndex,
        "source" => Source,
        "flags" => Flags,
        "global" => IsGlobal,
        "sticky" => IsSticky,
        "ignoreCase" => Flags.Contains('i'),
        "multiline" => Flags.Contains('m'),
        "dotAll" => Flags.Contains('s'),
        "unicode" => Flags.Contains('u'),
        _ => base.Read(key)
    };

    public override void Write(string key, object? value)
    {
        if (key == "lastIndex")
        {
            LastIndex = Js.ToNumber(value);
        }
        else
        {
            base.Write(key, value);
        }
    }

    static (Regex, Dictionary<string, int>) Compile(string source, string flags)
    {
        if (known.Count > 1000)
        {
            known.Clear();
        }

        return known.GetOrAdd((source, flags), _ =>
        {
            Dictionary<string, int> names = NamesOf(source);
            return (new(Convert(source, flags, names), RegexOptions.CultureInvariant | (flags.Contains('i') ? RegexOptions.IgnoreCase : 0) | (flags.Contains('m') ? RegexOptions.Multiline : 0)), names);
        });
    }

    static Dictionary<string, int> NamesOf(string source)
    {
        Dictionary<string, int> names = [];
        int count = 0;
        foreach (Match match in Regex.Matches(source, @"\\.|\[(?:\\.|[^\]\\])*\]|\((?:(?!\?)|\?<(?<name>[^=!>][^>]*)>)", RegexOptions.Singleline))
        {
            count += match.Value[0] == '(' ? 1 : 0;
            if (match.Groups["name"].Success)
            {
                names[match.Groups["name"].Value] = count;
            }
        }

        return names;
    }

    static string Convert(string source, string flags, Dictionary<string, int> names)
    {
        StringBuilder text = new();
        int count = 0;
        bool isUnicode = flags.Contains('u') || flags.Contains('v');
        bool isInside = false;
        for (int index = 0; index < source.Length; index++)
        {
            char item = source[index];
            if (names.Count > 0 && !isInside && item == '(' && (index + 1 == source.Length || source[index + 1] != '?' || (source.AsSpan(index).StartsWith("(?<", StringComparison.Ordinal) && source[index + 3] is not ('=' or '!'))))
            {
                _ = text.Append("(?<").Append(++count).Append('>');
                index = index + 1 < source.Length && source[index + 1] == '?' ? source.IndexOf('>', index) : index;
            }
            else if (names.Count > 0 && source.AsSpan(index).StartsWith("\\k<", StringComparison.Ordinal) && source.IndexOf('>', index) is var end and > 0 && names.TryGetValue(source[(index + 3)..end], out int number))
            {
                _ = text.Append("\\k<").Append(number).Append('>');
                index = end;
            }
            else if (item == '\\' && index + 1 < source.Length)
            {
                index = Escape(text, source, index + 1, isInside, isUnicode);
            }
            else if (isInside)
            {
                isInside = item != ']';
                _ = text.Append(item == '[' ? "\\[" : item);
            }
            else if (item == '[')
            {
                string empty = source.AsSpan(index).StartsWith("[^]", StringComparison.Ordinal) ? "[\\s\\S]" : source.AsSpan(index).StartsWith("[]", StringComparison.Ordinal) ? "(?!)" : "";
                isInside = empty.Length == 0;
                index += empty.Length == 0 ? 0 : empty == "(?!)" ? 1 : 2;
                _ = text.Append(isInside ? "[" : empty);
                if (isInside && index + 1 < source.Length && source[index + 1] == '^')
                {
                    _ = text.Append('^');
                    index++;
                }
            }
            else
            {
                _ = item switch
                {
                    '$' => text.Append(flags.Contains('m') ? "(?=\\n|\\z)" : "\\z"),
                    '.' when isUnicode => text.Append("(?:[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]|").Append(flags.Contains('s') ? "[\\s\\S])" : "[^\\n\\r\\u2028\\u2029])"),
                    '.' => text.Append(flags.Contains('s') ? "[\\s\\S]" : "[^\\n\\r\\u2028\\u2029]"),
                    _ => text.Append(item)
                };
            }
        }

        return text.ToString();
    }

    static int Escape(StringBuilder text, string source, int index, bool isInside, bool isUnicode)
    {
        char item = source[index];
        string? set = item switch { 'd' => "0-9", 'w' => word, 's' => "\\s\\uFEFF", _ => null };
        if (set is not null)
        {
            if (isInside && text[^1] == '-' && text[^2] is not ('[' or '\\'))
            {
                _ = text.Insert(text.Length - 1, '\\');
            }

            _ = text.Append(isInside ? set : $"[{set}]");
            if (isInside && index + 2 < source.Length && source[index + 1] == '-' && source[index + 2] != ']')
            {
                _ = text.Append("\\-");
                index++;
            }

            return index;
        }

        if (!isInside && item is 'D' or 'W' or 'b' or 'B')
        {
            _ = text.Append(item switch
            {
                'D' => "[^0-9]",
                'W' => $"[^{word}]",
                'b' => $"(?:(?<=[{word}])(?![{word}])|(?<![{word}])(?=[{word}]))",
                _ => $"(?:(?<=[{word}])(?=[{word}])|(?<![{word}])(?![{word}]))"
            });
            return index;
        }

        if (isUnicode && item is 'u' or 'p' or 'P' && index + 1 < source.Length && source[index + 1] == '{')
        {
            int end = source.IndexOf('}', index);
            string name = source[(index + 2)..end];
            _ = text.Append(item == 'u' ? Regex.Escape(char.ConvertFromUtf32(int.Parse(name, NumberStyles.HexNumber, CultureInfo.InvariantCulture))) : name == "White_Space" ? (item == 'p' ? "\\s" : "\\S") : $"\\{item}{{{categories.GetValueOrDefault(name, name)}}}");
            return end;
        }

        _ = text.Append(item is '/' or '-' && !isInside ? item.ToString() : "\\" + item);
        return index;
    }
}
