using Transpiler.Core.Analysis;
using Transpiler.Core.Components;

namespace Transpiler.Razor;

public static class RazorEmitter
{
    public static RazorEmitResult Emit(ComponentModule module, RazorEmitOptions? options = null)
    {
        ArgumentNullException.ThrowIfNull(module);
        options ??= new RazorEmitOptions();
        var names = RazorNameMapper.Map(module.Components.Select(c => c.ExportName));
        var files = new List<RazorFile>();
        var reports = new List<RazorComponentReport>();
        var diagnostics = module.Diagnostics.ToList();
        var collector = new ComponentDiagnosticCollector();

        foreach (var component in module.Components)
        {
            var name = names[component.ExportName];
            var parameters = RazorNameMapper.Map(component.Parameters.Select(p => p.Name), name);
            var issues = collector.Collect(component).Distinct().ToList();
            string? path = null;
            if (issues.Count == 0)
            {
                var writer = new ComponentWriter(parameters, issues);
                var content = writer.Write(component, options.Namespace);
                if (issues.Count == 0)
                {
                    path = name + ".razor";
                    files.Add(new RazorFile(path, content));
                }
            }

            diagnostics.AddRange(issues);
            reports.Add(new RazorComponentReport(component.Id, component.ExportName, name, path,
                path is null ? RazorConversionStatus.Blocked : RazorConversionStatus.Complete, parameters, issues));
        }

        return new RazorEmitResult(files, reports, diagnostics);
    }
}
