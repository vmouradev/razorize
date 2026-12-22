using System.Text.Json;
using Transpiler.Core.Analysis;
using Transpiler.Json;

using var input = Console.OpenStandardInput();
using var buffer = new MemoryStream();
input.CopyTo(buffer);

var isComponentMode = args.Length == 1 && args[0] == "--component";
if (args.Length > 1 || (args.Length == 1 && !isComponentMode))
{
    Console.Error.WriteLine(JsonSerializer.Serialize(new { code = "option", path = "$" }));
    return 1;
}

if (isComponentMode)
{
    try
    {
        var document = ComponentReader.Read(buffer.ToArray());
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
