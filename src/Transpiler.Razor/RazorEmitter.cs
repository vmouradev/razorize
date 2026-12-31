using Transpiler.Core.Analysis;
using Transpiler.Core.Components;

namespace Transpiler.Razor;

internal sealed record CompiledComponent(
    ComponentModel Model, RazorComponentReport Report, RazorFile? File, bool HasSlot);

public static class RazorEmitter
{
    public static RazorEmitResult Emit(ComponentModule module, RazorEmitOptions? options = null)
    {
        ArgumentNullException.ThrowIfNull(module);
        options ??= new RazorEmitOptions();
        var names = RazorNameMapper.Map(module.Components.Select(c => c.ExportName));
        var definitions = module.Components.ToDictionary(c => c.Id, StringComparer.Ordinal);
        var compiled = new Dictionary<string, CompiledComponent>(StringComparer.Ordinal);
        var active = new HashSet<string>(StringComparer.Ordinal);
        var collector = new ComponentDiagnosticCollector();

        CompiledComponent? Compile(string id)
        {
            if (compiled.TryGetValue(id, out var existing))
            {
                return existing;
            }
            if (!active.Add(id))
            {
                return null;
            }

            var component = definitions[id];
            var name = names[component.ExportName];
            var parameters = RazorNameMapper.MapParameters(component, name);
            var issues = collector.Collect(component).Distinct().ToList();
            RazorFile? file = null;
            var writer = new ComponentWriter(parameters, issues, Compile, options.StyleScope, options.MotionModule);
            if (issues.Count == 0)
            {
                var content = writer.Write(component, options.Namespace);
                if (issues.Count == 0)
                {
                    file = new RazorFile(name + ".razor", content) { Locations = writer.Locations.AsReadOnly() };
                }
            }

            active.Remove(id);
            var report = new RazorComponentReport(id, component.ExportName, name, file?.RelativePath,
                file is null ? RazorConversionStatus.Blocked : RazorConversionStatus.Complete, parameters, issues);
            var result = new CompiledComponent(component, report, file, writer.HasSlot);
            compiled.Add(id, result);
            return result;
        }

        var exports = module.Components.Select(c => Compile(c.Id)!).ToArray();
        return new RazorEmitResult(
            exports.Select(c => c.File).OfType<RazorFile>(),
            exports.Select(c => c.Report),
            module.Diagnostics.Concat(exports.SelectMany(c => c.Report.Diagnostics)));
    }
}
