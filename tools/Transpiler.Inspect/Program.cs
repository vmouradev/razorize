using System.Text.Json;
using Transpiler.Core.Analysis;
using Transpiler.Json;

using var input = Console.OpenStandardInput();
using var buffer = new MemoryStream();
input.CopyTo(buffer);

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
