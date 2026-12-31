using System.Text.Json;
using Transpiler.Core.Analysis;
using Transpiler.Json;
using Transpiler.Razor;

using var input = Console.OpenStandardInput();
using var buffer = new MemoryStream();
input.CopyTo(buffer);

var styleScope = args is ["--razor", "--scope", var scope, ..] && RazorEmitOptions.IsValidStyleScope(scope) ? scope : null;
var isUnscoped = args is ["--razor", "--scope", "", "--namespace", ..];
var razorNamespace = args is [_, _, _, "--namespace", var name, ..] && RazorEmitOptions.IsValidNamespace(name) ? name : null;
var motionModule = args is [_, _, _, _, _, "--motion", var module] && module.Length > 0 ? module : null;
var isRazor = args is ["--razor"] || (styleScope is not null || isUnscoped)
    && (args.Length == 3 || razorNamespace is not null && (args.Length == 5 || motionModule is not null));
var isComponentMode = isRazor || args is ["--component"];
if (args.Length > 0 && !isComponentMode)
{
    Console.Error.WriteLine(JsonSerializer.Serialize(new { code = "option", path = "$" }));
    return 1;
}

if (isComponentMode)
{
    try
    {
        var document = ComponentReader.Read(buffer.ToArray());
        if (isRazor)
        {
            var result = RazorEmitter.Emit(document.Module, new RazorEmitOptions(razorNamespace ?? RazorEmitOptions.DefaultNamespace, styleScope, motionModule));
            var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
            options.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter<RazorConversionStatus>(
                JsonNamingPolicy.CamelCase));
            Console.WriteLine(JsonSerializer.Serialize(new { result.Files, result.Components, result.Diagnostics, result.HasBlockedExports, Eligibility = NativeEligibility.Evaluate(document.Module, result) }, options));
            return result.HasBlockedExports || result.Diagnostics.Count > 0 ? 1 : 0;
        }
        var referenceCollector = new ComponentReferenceCollector();
        var diagnosticCollector = new ComponentDiagnosticCollector();
        var summary = new
        {
            componentSchemaVersion = document.ComponentSchemaVersion,
            expressionSchemaVersion = document.ExpressionSchemaVersion,
            imports = document.Module.Imports.Select(item => new
            {
                localName = item.LocalName,
                importedName = item.ImportedName,
                specifier = item.Specifier,
                kind = item.Kind.ToString().ToLowerInvariant(),
                isTypeOnly = item.IsTypeOnly
            }),
            components = document.Module.Components.Select(component => new
            {
                id = component.Id,
                exportName = component.ExportName,
                references = referenceCollector.Collect(component).ToArray()
            }),
            diagnostics = diagnosticCollector.Collect(document.Module).Select(diagnostic => new
            {
                code = diagnostic.Code,
                source = diagnostic.Span.Source,
                startLine = diagnostic.Span.StartLine,
                startColumn = diagnostic.Span.StartColumn
            })
        };

        Console.WriteLine(JsonSerializer.Serialize(summary));
        return 0;
    }
    catch (ComponentReadException error)
    {
        Console.Error.WriteLine(JsonSerializer.Serialize(new { code = error.Code, path = error.Path }));
        return 1;
    }
}

try
{
    var collector = new ReferenceCollector();
    var names = ExpressionReader.Read(buffer.ToArray()) switch
    {
        ExpressionDocument.Text text => text.Root.Accept(collector),
        ExpressionDocument.Flag flag => flag.Root.Accept(collector),
        _ => throw new InvalidOperationException()
    };

    Console.WriteLine(JsonSerializer.Serialize(names));
    return 0;
}
catch (ExpressionReadException error)
{
    Console.Error.WriteLine(JsonSerializer.Serialize(new { code = error.Code, path = error.Path }));
    return 1;
}
