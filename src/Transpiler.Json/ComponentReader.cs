using System.Text.Json;
using Transpiler.Core.Components;
using Transpiler.Core.Expressions;

namespace Transpiler.Json;

public static class ComponentReader
{
    private const int SupportedComponentSchemaVersion = 1;
    private const int SupportedExpressionSchemaVersion = 1;
    private const int MaxComponentDocumentDepth = 96;

    public static ComponentDocument Read(ReadOnlyMemory<byte> utf8)
    {
        try
        {
            using var document = JsonInput.Parse(utf8, MaxComponentDocumentDepth);
            var root = document.RootElement;
            CheckFields(
                root,
                "$",
                "componentSchemaVersion",
                "expressionSchemaVersion",
                "components",
                "diagnostics",
                "imports");

            var componentVersion = ReadVersion(
                Required(root, "componentSchemaVersion", "$"),
                SupportedComponentSchemaVersion,
                "$.componentSchemaVersion");
            var expressionVersion = ReadVersion(
                Required(root, "expressionSchemaVersion", "$"),
                SupportedExpressionSchemaVersion,
                "$.expressionSchemaVersion");

            var componentsElement = Required(root, "components", "$");
            var components = ReadComponents(componentsElement);
            var diagnostics = ReadDiagnostics(Required(root, "diagnostics", "$"), "$.diagnostics");
            var imports = root.TryGetProperty("imports", out var importsElement)
                ? ReadImports(importsElement, "$.imports")
                : [];
            var module = new ComponentModule(components, diagnostics, imports);
            return new ComponentDocument(componentVersion, expressionVersion, module);
        }
        catch (ExpressionReadException error)
        {
            throw new ComponentReadException(error.Code, error.Path);
        }
        catch (UiModelException error)
        {
            throw new ComponentReadException(error.Code, error.Path);
        }
    }

    private static int ReadVersion(JsonElement element, int expected, string path)
    {
        if (element.ValueKind != JsonValueKind.Number || !element.TryGetInt32(out var version))
        {
            throw Structure(path);
        }

        if (version != expected)
        {
            throw new ComponentReadException("unsupported-version", path);
        }

        return version;
    }

    private static List<ComponentModel> ReadComponents(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure("$.components");
        }

        var list = new List<ComponentModel>();
        var index = 0;
        foreach (var item in element.EnumerateArray())
        {
            list.Add(ReadComponent(item, $"$.components[{index++}]"));
        }

        return list;
    }

    private static ComponentModel ReadComponent(JsonElement element, string path)
    {
        CheckFields(element, path, "id", "exportName", "parameters", "states", "identifiers", "content", "diagnostics", "span");
        var id = ReadNonBlankString(Required(element, "id", path), $"{path}.id");
        var exportName = ReadIdentifierString(Required(element, "exportName", path), $"{path}.exportName");
        var parameters = ReadParameters(Required(element, "parameters", path), $"{path}.parameters", out var expressionParameters);
        var states = element.TryGetProperty("states", out var stateArray)
            ? ReadStates(stateArray, $"{path}.states", expressionParameters)
            : [];
        var identifiers = element.TryGetProperty("identifiers", out var identifierArray)
            ? ReadIdentifiers(identifierArray, $"{path}.identifiers", expressionParameters)
            : [];
        var content = ReadNodes(Required(element, "content", path), expressionParameters, $"{path}.content");
        var diagnostics = ReadDiagnostics(Required(element, "diagnostics", path), $"{path}.diagnostics");
        var span = ReadSpan(Required(element, "span", path), $"{path}.span");
        return new ComponentModel(id, exportName, parameters, content, diagnostics, span, states, identifiers);
    }

    private static List<InstanceIdentifier> ReadIdentifiers(
        JsonElement element, string path, Dictionary<string, Type> parameters)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var identifiers = new List<InstanceIdentifier>();
        foreach (var item in element.EnumerateArray())
        {
            var itemPath = $"{path}[{identifiers.Count}]";
            CheckFields(item, itemPath, "name", "span");
            var name = ReadIdentifierString(Required(item, "name", itemPath), $"{itemPath}.name");
            if (!parameters.TryAdd(name, typeof(string)))
            {
                throw new ComponentReadException("duplicate-id", $"{itemPath}.name");
            }
            identifiers.Add(new InstanceIdentifier(name, ReadSpan(Required(item, "span", itemPath), $"{itemPath}.span")));
        }
        return identifiers;
    }

    private static List<FlagState> ReadStates(JsonElement element, string path, Dictionary<string, Type> parameters)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var states = new List<FlagState>();
        foreach (var item in element.EnumerateArray())
        {
            var itemPath = $"{path}[{states.Count}]";
            CheckFields(item, itemPath, "name", "initial", "span");
            states.Add(new FlagState(
                ReadIdentifierString(Required(item, "name", itemPath), $"{itemPath}.name"),
                ExpressionReader.ReadNode<bool>(Required(item, "initial", itemPath), parameters, $"{itemPath}.initial"),
                ReadSpan(Required(item, "span", itemPath), $"{itemPath}.span")));
        }

        for (var i = 0; i < states.Count; i++)
        {
            if (!parameters.TryAdd(states[i].Name, typeof(bool)))
            {
                throw new ComponentReadException("duplicate-id", $"{path}[{i}].name");
            }
        }
        return states;
    }

    private static List<ComponentParameter> ReadParameters(
        JsonElement element,
        string path,
        out Dictionary<string, Type> expressionParameters)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var rawItems = new List<(string Name, ComponentParameterKind Kind, bool IsRequired, JsonElement DefaultValue, SourceSpan Span, string ItemPath)>();
        expressionParameters = new Dictionary<string, Type>(StringComparer.Ordinal);
        var seenNames = new HashSet<string>(StringComparer.Ordinal);

        var index = 0;
        foreach (var item in element.EnumerateArray())
        {
            var itemPath = $"{path}[{index++}]";
            CheckFields(item, itemPath, "name", "kind", "isRequired", "defaultValue", "span");
            var name = ReadIdentifierString(Required(item, "name", itemPath), $"{itemPath}.name");
            if (!seenNames.Add(name))
            {
                throw new ComponentReadException("duplicate-id", $"{itemPath}.name");
            }

            var kind = ReadParameterKind(Required(item, "kind", itemPath), $"{itemPath}.kind");
            var isRequiredElement = Required(item, "isRequired", itemPath);
            if (isRequiredElement.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            {
                throw Structure($"{itemPath}.isRequired");
            }

            var isRequired = isRequiredElement.GetBoolean();
            var defaultValueElement = Required(item, "defaultValue", itemPath);
            var span = ReadSpan(Required(item, "span", itemPath), $"{itemPath}.span");

            if (kind == ComponentParameterKind.Text)
            {
                expressionParameters.Add(name, typeof(string));
            }
            else if (kind == ComponentParameterKind.Flag)
            {
                expressionParameters.Add(name, typeof(bool));
            }
            else if (kind == ComponentParameterKind.Number)
            {
                expressionParameters.Add(name, typeof(double));
            }
            else if (kind == ComponentParameterKind.Data)
            {
                expressionParameters.Add(name, typeof(DataValue));
            }

            rawItems.Add((name, kind, isRequired, defaultValueElement, span, itemPath));
        }

        var result = new List<ComponentParameter>(rawItems.Count);
        foreach (var item in rawItems)
        {
            var defaultValue = ReadAttributeValue(
                item.DefaultValue,
                expressionParameters,
                $"{item.ItemPath}.defaultValue");
            try
            {
                result.Add(new ComponentParameter(item.Name, item.Kind, item.IsRequired, defaultValue, item.Span));
            }
            catch (UiModelException error)
            {
                throw new ComponentReadException(error.Code, $"{item.ItemPath}.defaultValue");
            }
        }

        return result;
    }

    private static ComponentParameterKind ReadParameterKind(JsonElement element, string path) =>
        element.ValueKind == JsonValueKind.String ? element.GetString() switch
        {
            "text" => ComponentParameterKind.Text,
            "flag" => ComponentParameterKind.Flag,
            "number" => ComponentParameterKind.Number,
            "data" => ComponentParameterKind.Data,
            "text-list" => ComponentParameterKind.TextList,
            "event" => ComponentParameterKind.Event,
            "flag-event" => ComponentParameterKind.FlagEvent,
            _ => throw Structure(path)
        } : throw Structure(path);

    private static List<UiNode> ReadNodes(
        JsonElement element,
        Dictionary<string, Type> expressionParameters,
        string path)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var nodes = new List<UiNode>();
        var index = 0;
        foreach (var item in element.EnumerateArray())
        {
            nodes.Add(ReadNode(item, expressionParameters, $"{path}[{index++}]"));
        }

        return nodes;
    }

    private static UiNode ReadNode(
        JsonElement element,
        Dictionary<string, Type> expressionParameters,
        string path)
    {
        var kind = Required(element, "kind", path);
        var kindText = kind.ValueKind == JsonValueKind.String ? kind.GetString() : null;

        switch (kindText)
        {
            case "text":
                CheckFields(element, path, "kind", "id", "text", "span");
                return new TextNode(
                    ReadNonBlankString(Required(element, "id", path), $"{path}.id"),
                    ReadString(Required(element, "text", path), $"{path}.text"),
                    ReadSpan(Required(element, "span", path), $"{path}.span"));

            case "expression":
                CheckFields(element, path, "kind", "id", "expression", "span");
                return new ExpressionNode(
                    ReadNonBlankString(Required(element, "id", path), $"{path}.id"),
                    ExpressionReader.ReadNode<string>(
                        Required(element, "expression", path),
                        expressionParameters,
                        $"{path}.expression"),
                    ReadSpan(Required(element, "span", path), $"{path}.span"));

            case "conditional":
                CheckFields(element, path, "kind", "id", "condition", "whenTrue", "whenFalse", "span");
                return new ConditionalNode(
                    ReadNonBlankString(Required(element, "id", path), $"{path}.id"),
                    ExpressionReader.ReadNode<bool>(Required(element, "condition", path), expressionParameters, $"{path}.condition"),
                    ReadNodes(Required(element, "whenTrue", path), expressionParameters, $"{path}.whenTrue"),
                    ReadNodes(Required(element, "whenFalse", path), expressionParameters, $"{path}.whenFalse"),
                    ReadSpan(Required(element, "span", path), $"{path}.span"));

            case "keyed-list":
                CheckFields(element, path, "kind", "id", "items", "item", "content", "span");
                var id = ReadNonBlankString(Required(element, "id", path), $"{path}.id");
                var items = ReadNonBlankString(Required(element, "items", path), $"{path}.items");
                var item = ReadNonBlankString(Required(element, "item", path), $"{path}.item");
                var scope = new Dictionary<string, Type>(expressionParameters, StringComparer.Ordinal);
                if (!scope.TryAdd(item, typeof(string)))
                {
                    throw new ComponentReadException("duplicate-id", $"{path}.item");
                }

                var content = ReadNodes(Required(element, "content", path), scope, $"{path}.content");
                var span = ReadSpan(Required(element, "span", path), $"{path}.span");
                try
                {
                    return new KeyedListNode(id, items, item, content, span);
                }
                catch (UiModelException error)
                {
                    throw new ComponentReadException(error.Code, $"{path}.content");
                }

            case "element":
                CheckFields(element, path, "kind", "id", "tagName", "namespace", "attributes", "events", "children", "gesture", "span");
                return new ElementNode(
                    ReadNonBlankString(Required(element, "id", path), $"{path}.id"),
                    ReadNonBlankString(Required(element, "tagName", path), $"{path}.tagName"),
                    ReadNamespace(Required(element, "namespace", path), $"{path}.namespace"),
                    ReadAttributes(Required(element, "attributes", path), expressionParameters, $"{path}.attributes"),
                    ReadEvents(Required(element, "events", path), $"{path}.events"),
                    ReadNodes(Required(element, "children", path), expressionParameters, $"{path}.children"),
                    ReadSpan(Required(element, "span", path), $"{path}.span"),
                    element.TryGetProperty("gesture", out var gesture) ? ReadGesture(gesture, $"{path}.gesture") : null);

            case "component":
                CheckFields(element, path, "kind", "id", "targetComponentId", "attributes", "events", "children", "span");
                return new ComponentReferenceNode(
                    ReadNonBlankString(Required(element, "id", path), $"{path}.id"),
                    ReadNonBlankString(Required(element, "targetComponentId", path), $"{path}.targetComponentId"),
                    ReadAttributes(Required(element, "attributes", path), expressionParameters, $"{path}.attributes"),
                    ReadEvents(Required(element, "events", path), $"{path}.events"),
                    ReadNodes(Required(element, "children", path), expressionParameters, $"{path}.children"),
                    ReadSpan(Required(element, "span", path), $"{path}.span"));

            case "slot":
                CheckFields(element, path, "kind", "id", "name", "fallback", "span");
                return new SlotNode(
                    ReadNonBlankString(Required(element, "id", path), $"{path}.id"),
                    ReadNonBlankString(Required(element, "name", path), $"{path}.name"),
                    ReadNodes(Required(element, "fallback", path), expressionParameters, $"{path}.fallback"),
                    ReadSpan(Required(element, "span", path), $"{path}.span"));

            case "opaque":
                CheckFields(element, path, "kind", "id", "diagnostic", "span");
                return new OpaqueNode(
                    ReadNonBlankString(Required(element, "id", path), $"{path}.id"),
                    ReadDiagnostic(Required(element, "diagnostic", path), $"{path}.diagnostic"),
                    ReadSpan(Required(element, "span", path), $"{path}.span"));

            default:
                throw Structure($"{path}.kind");
        }
    }

    private static ElementNamespace ReadNamespace(JsonElement element, string path) =>
        element.ValueKind == JsonValueKind.String ? element.GetString() switch
        {
            "html" => ElementNamespace.Html,
            "svg" => ElementNamespace.Svg,
            _ => throw Structure(path)
        } : throw Structure(path);

    private static List<UiAttributeBinding> ReadAttributes(
        JsonElement element,
        Dictionary<string, Type> expressionParameters,
        string path)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var attributes = new List<UiAttributeBinding>();
        var index = 0;
        foreach (var item in element.EnumerateArray())
        {
            var itemPath = $"{path}[{index++}]";
            CheckFields(item, itemPath, "name", "kind", "value", "span");
            var name = ReadNonBlankString(Required(item, "name", itemPath), $"{itemPath}.name");
            var kind = ReadAttributeKind(Required(item, "kind", itemPath), $"{itemPath}.kind");
            var value = ReadAttributeValue(Required(item, "value", itemPath), expressionParameters, $"{itemPath}.value");
            var span = ReadSpan(Required(item, "span", itemPath), $"{itemPath}.span");
            try
            {
                attributes.Add(new UiAttributeBinding(name, kind, value, span));
            }
            catch (UiModelException error)
            {
                throw new ComponentReadException(error.Code, itemPath);
            }
        }

        return attributes;
    }

    private static UiAttributeKind ReadAttributeKind(JsonElement element, string path) =>
        element.ValueKind == JsonValueKind.String ? element.GetString() switch
        {
            "text" => UiAttributeKind.Text,
            "flag" => UiAttributeKind.Flag,
            _ => throw Structure(path)
        } : throw Structure(path);

    private static AttributeValue ReadAttributeValue(
        JsonElement element,
        Dictionary<string, Type> expressionParameters,
        string path)
    {
        var kind = Required(element, "kind", path);
        var kindText = kind.ValueKind == JsonValueKind.String ? kind.GetString() : null;

        switch (kindText)
        {
            case "absent":
                CheckFields(element, path, "kind");
                return AttributeValue.Absent.Instance;

            case "empty":
                CheckFields(element, path, "kind");
                return AttributeValue.Empty.Instance;

            case "literal-text":
                CheckFields(element, path, "kind", "value");
                return new AttributeValue.LiteralText(
                    ReadString(Required(element, "value", path), $"{path}.value"));

            case "literal-flag":
                CheckFields(element, path, "kind", "value");
                var flag = Required(element, "value", path);
                if (flag.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                {
                    throw Structure($"{path}.value");
                }

                return new AttributeValue.Flag(flag.GetBoolean());

            case "text-expression":
                CheckFields(element, path, "kind", "expression");
                return new AttributeValue.TextExpression(
                    ExpressionReader.ReadNode<string>(
                        Required(element, "expression", path),
                        expressionParameters,
                        $"{path}.expression"));

            case "flag-expression":
                CheckFields(element, path, "kind", "expression");
                return new AttributeValue.FlagExpression(
                    ExpressionReader.ReadNode<bool>(
                        Required(element, "expression", path),
                        expressionParameters,
                        $"{path}.expression"));

            case "opaque":
                CheckFields(element, path, "kind", "diagnostic");
                return new AttributeValue.Opaque(
                    ReadDiagnostic(Required(element, "diagnostic", path), $"{path}.diagnostic"));

            default:
                throw Structure($"{path}.kind");
        }
    }

    private static List<UiEvent> ReadEvents(JsonElement element, string path)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var events = new List<UiEvent>();
        var index = 0;
        foreach (var item in element.EnumerateArray())
        {
            var itemPath = $"{path}[{index++}]";
            CheckFields(item, itemPath, "name", "handlerParameter", "toggle", "animations", "span");
            var toggle = item.TryGetProperty("toggle", out var value)
                ? ReadIdentifierString(value, $"{itemPath}.toggle") : null;
            var animations = item.TryGetProperty("animations", out var list)
                ? ReadAnimations(list, $"{itemPath}.animations") : [];
            var handler = Required(item, "handlerParameter", itemPath);
            events.Add(new UiEvent(
                ReadNonBlankString(Required(item, "name", itemPath), $"{itemPath}.name"),
                (toggle is not null || animations.Count > 0) && handler.ValueKind == JsonValueKind.String && handler.ValueEquals("")
                    ? "" : ReadIdentifierString(handler, $"{itemPath}.handlerParameter"),
                ReadSpan(Required(item, "span", itemPath), $"{itemPath}.span"),
                toggle, animations));
        }

        return events;
    }

    private static UiGesture ReadGesture(JsonElement element, string path)
    {
        CheckFields(element, path, "configuration", "containerElementId", "events", "span");
        var configuration = Required(element, "configuration", path);
        if (configuration.ValueKind != JsonValueKind.Object)
        {
            throw Structure($"{path}.configuration");
        }

        try
        {
            return new UiGesture(configuration.GetRawText(),
                element.TryGetProperty("containerElementId", out var container)
                    ? ReadNonBlankString(container, $"{path}.containerElementId") : null,
                ReadEvents(Required(element, "events", path), $"{path}.events"),
                ReadSpan(Required(element, "span", path), $"{path}.span"));
        }
        catch (UiModelException error)
        {
            throw new ComponentReadException(error.Code, $"{path}.events");
        }
    }

    private static List<UiAnimation> ReadAnimations(JsonElement element, string path)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var animations = new List<UiAnimation>();
        foreach (var item in element.EnumerateArray())
        {
            var itemPath = $"{path}[{animations.Count}]";
            CheckFields(item, itemPath, "targetElementId", "keyframes", "timing", "isMotionReducible", "span");
            var reducible = Required(item, "isMotionReducible", itemPath);
            if (reducible.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            {
                throw Structure($"{itemPath}.isMotionReducible");
            }
            var keyframes = Required(item, "keyframes", itemPath);
            var timing = Required(item, "timing", itemPath);
            if (keyframes.ValueKind is not (JsonValueKind.Array or JsonValueKind.Object))
            {
                throw Structure($"{itemPath}.keyframes");
            }
            if (timing.ValueKind != JsonValueKind.Object)
            {
                throw Structure($"{itemPath}.timing");
            }
            animations.Add(new UiAnimation(
                ReadNonBlankString(Required(item, "targetElementId", itemPath), $"{itemPath}.targetElementId"),
                keyframes.GetRawText(), timing.GetRawText(), reducible.GetBoolean(),
                ReadSpan(Required(item, "span", itemPath), $"{itemPath}.span")));
        }

        return animations;
    }

    private static List<ImportedSymbol> ReadImports(JsonElement element, string path)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var list = new List<ImportedSymbol>();
        var index = 0;
        foreach (var item in element.EnumerateArray())
        {
            var itemPath = $"{path}[{index++}]";
            CheckFields(item, itemPath, "localName", "importedName", "specifier", "kind", "isTypeOnly", "span");
            var localName = ReadImportLocalName(Required(item, "localName", itemPath), $"{itemPath}.localName");
            var importedName = ReadNonBlankString(Required(item, "importedName", itemPath), $"{itemPath}.importedName");
            var specifier = ReadNonBlankString(Required(item, "specifier", itemPath), $"{itemPath}.specifier");
            var kind = ReadImportKind(Required(item, "kind", itemPath), $"{itemPath}.kind");
            var isTypeOnlyElement = Required(item, "isTypeOnly", itemPath);
            if (isTypeOnlyElement.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            {
                throw Structure($"{itemPath}.isTypeOnly");
            }

            var span = ReadSpan(Required(item, "span", itemPath), $"{itemPath}.span");
            list.Add(new ImportedSymbol(localName, importedName, specifier, kind, isTypeOnlyElement.GetBoolean(), span));
        }

        return list;
    }

    private static ImportBindingKind ReadImportKind(JsonElement element, string path) =>
        element.ValueKind == JsonValueKind.String ? element.GetString() switch
        {
            "default" => ImportBindingKind.Default,
            "named" => ImportBindingKind.Named,
            "namespace" => ImportBindingKind.Namespace,
            _ => throw Structure(path)
        } : throw Structure(path);

    private static List<UiDiagnostic> ReadDiagnostics(JsonElement element, string path)
    {
        if (element.ValueKind != JsonValueKind.Array)
        {
            throw Structure(path);
        }

        var list = new List<UiDiagnostic>();
        var index = 0;
        foreach (var item in element.EnumerateArray())
        {
            list.Add(ReadDiagnostic(item, $"{path}[{index++}]"));
        }

        return list;
    }

    private static UiDiagnostic ReadDiagnostic(JsonElement element, string path)
    {
        CheckFields(element, path, "code", "message", "span");
        return new UiDiagnostic(
            ReadNonBlankString(Required(element, "code", path), $"{path}.code"),
            ReadNonBlankString(Required(element, "message", path), $"{path}.message"),
            ReadSpan(Required(element, "span", path), $"{path}.span"));
    }

    private static SourceSpan ReadSpan(JsonElement element, string path)
    {
        CheckFields(element, path, "source", "startLine", "startColumn", "endLine", "endColumn");
        var source = ReadNonBlankString(Required(element, "source", path), $"{path}.source");
        var startLine = ReadPositiveInt(Required(element, "startLine", path), $"{path}.startLine");
        var startColumn = ReadPositiveInt(Required(element, "startColumn", path), $"{path}.startColumn");
        var endLine = ReadPositiveInt(Required(element, "endLine", path), $"{path}.endLine");
        var endColumn = ReadPositiveInt(Required(element, "endColumn", path), $"{path}.endColumn");

        if (endLine < startLine || (endLine == startLine && endColumn < startColumn))
        {
            throw Structure(path);
        }

        return new SourceSpan(source, startLine, startColumn, endLine, endColumn);
    }

    private static int ReadPositiveInt(JsonElement element, string path) =>
        element.ValueKind == JsonValueKind.Number && element.TryGetInt32(out var value) && value >= 1
            ? value
            : throw Structure(path);

    private static string ReadString(JsonElement element, string path) =>
        element.ValueKind == JsonValueKind.String ? element.GetString()! : throw Structure(path);

    private static string ReadNonBlankString(JsonElement element, string path)
    {
        var text = ReadString(element, path);
        return string.IsNullOrWhiteSpace(text) ? throw Structure(path) : text;
    }

    private static string ReadIdentifierString(JsonElement element, string path)
    {
        var text = ReadString(element, path);
        return JsonInput.IsIdentifier(text) ? text : throw Structure(path);
    }

    private static string ReadImportLocalName(JsonElement element, string path)
    {
        var text = ReadString(element, path);
        if (text.Length == 0 || char.IsAsciiDigit(text[0]))
        {
            throw Structure(path);
        }

        foreach (var ch in text)
        {
            if (!char.IsAsciiLetterOrDigit(ch) && ch != '_' && ch != '$')
            {
                throw Structure(path);
            }
        }

        return text;
    }

    private static void CheckFields(JsonElement node, string path, params ReadOnlySpan<string> allowed)
    {
        if (node.ValueKind != JsonValueKind.Object)
        {
            throw Structure(path);
        }

        foreach (var field in node.EnumerateObject())
        {
            if (!allowed.Contains(field.Name))
            {
                throw Structure(JsonInput.FieldPath(path, field.Name));
            }
        }
    }

    private static JsonElement Required(JsonElement node, string name, string path)
    {
        if (node.ValueKind != JsonValueKind.Object)
        {
            throw Structure(path);
        }

        return node.TryGetProperty(name, out var value) ? value : throw Structure($"{path}.{name}");
    }

    private static ComponentReadException Structure(string path) => new("structure", path);
}
