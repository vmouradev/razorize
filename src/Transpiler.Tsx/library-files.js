import { readFileSync } from "node:fs";

const line = value => String(value ?? "").replace(/\s+/g, " ").trim();

export function project({ name, scope }) {
  return `<Project Sdk="Microsoft.NET.Sdk.Razor">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
    <AssemblyName>${name}</AssemblyName>
    <RootNamespace>${name}</RootNamespace>
    <StaticWebAssetBasePath>_content/${scope}</StaticWebAssetBasePath>
  </PropertyGroup>

  <ItemGroup>
    <FrameworkReference Include="Microsoft.AspNetCore.App" />
  </ItemGroup>
</Project>
`;
}

function sampleValue({ kind }, target) {
  switch (kind) {
    case "text": return `"${target}"`;
    case "flag": return '"false"';
    case "number": return '"1"';
    case "data": return '"@(global::System.Text.Json.JsonSerializer.SerializeToElement(new { }))"';
    case "text-list": return `'@(new[] { "One", "Two" })'`;
    case "event": return '"@(() => { })"';
    case "flag-event": return '"@((bool _) => { })"';
    default: throw new Error(`Unknown parameter kind '${kind}'.`);
  }
}

export function hasSlot(value) {
  if (!value || typeof value !== "object") return false;
  return value.kind === "slot" || Object.values(value).some(hasSlot);
}

export function gallery({ name, namespace, scope, hasStyle, components }) {
  const items = components.map(({ item, model }) => {
    const tag = `${namespace}.${item.razorTypeName}`;
    const parameters = model.parameters.filter(parameter => parameter.isRequired).map(parameter => {
      const target = item.parameterMap[parameter.name];
      return ` ${target}=${sampleValue(parameter, target)}`;
    }).join("");
    const content = hasSlot(model.content) ? `>Content</${tag}>` : " />";
    return `<section id="${item.razorTypeName}">\n    <h2>${item.razorTypeName}</h2>\n    <${tag}${parameters}${content}\n</section>\n`;
  });
  return [
    ["Gallery.csproj", `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net11.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
    <AssemblyName>${name}.Gallery</AssemblyName>
    <RootNamespace>${name}.Gallery</RootNamespace>
  </PropertyGroup>

  <ItemGroup>
    <ProjectReference Include="../../src/${name}/${name}.csproj" />
  </ItemGroup>
</Project>
`],
    ["Program.cs", `var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseStaticWebAssets();
builder.Services.AddRazorComponents().AddInteractiveServerComponents();
var app = builder.Build();
app.UseAntiforgery();
app.MapStaticAssets();
app.MapRazorComponents<${name}.Gallery.App>().AddInteractiveServerRenderMode();
app.Run();
`],
    ["App.razor", `@page "/"
@using Microsoft.AspNetCore.Components.Web

<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <base href="/" />
    <title>${name}</title>
${hasStyle ? `    <link rel="stylesheet" href="_content/${scope}/${scope}.css" />\n` : ""}</head>
<body>
    <Showcase @rendermode="RenderMode.InteractiveServer" />
    <script src="_framework/blazor.web.js"></script>
</body>
</html>
`],
    ["Showcase.razor", items.join("\n")]
  ];
}

export function readme({ name, namespace, scope, hasStyle, conversion, tokens }) {
  const { totals, exports } = conversion;
  const rows = exports.map(item => `| \`${item.export}\` | ${item.component ? `\`${item.component}\`` : "—"} | ${
    item.conversion === "complete" ? "Convertido" : `Bloqueado (${[...new Set(item.diagnostics.map(({ code }) => code))].join(", ")})`} |`);
  const overrides = [...new Set(tokens.map(item => item.override))].sort();
  return `# ${name}

Biblioteca Razor gerada a partir de \`${line(conversion.library.source) || "uma biblioteca local"}\`.

## Uso

\`\`\`sh
dotnet add reference caminho/src/${name}/${name}.csproj
\`\`\`

Adicione o namespace em \`_Imports.razor\`.

\`\`\`razor
@using ${namespace}
\`\`\`
${hasStyle ? `
Carregue o tema no \`<head>\` da página.

\`\`\`html
<link rel="stylesheet" href="_content/${scope}/${scope}.css" />
\`\`\`
` : ""}
Componentes com eventos ou estado precisam de um modo de renderização interativo no servidor. O projeto referencia \`Microsoft.AspNetCore.App\` e por isso não pode ser usado em Blazor WebAssembly.

Para ver os componentes, execute \`dotnet run --project samples/Gallery\`.

## Personalização

Os arquivos listados em \`source.lock.json\` são gerados. Mantenha as personalizações em arquivos próprios, porque uma nova conversão para quando encontra um arquivo gerado que foi editado.
${overrides.length ? `\nDefina estas variáveis no seu CSS para alterar o tema.\n\n${overrides.map(item => `- \`${item}\``).join("\n")}\n` : ""}
## Cobertura

${totals.complete} de ${totals.exports} exports convertidos. Os motivos dos bloqueios estão em \`reports/conversion.json\`. A equivalência com a origem não foi verificada.

| Export | Componente | Conversão |
| --- | --- | --- |
${rows.join("\n")}

## Distribuição

${conversion.isDistributable ? "Todas as origens declaram uma licença reconhecida. Mantenha \`THIRD-PARTY-NOTICES.txt\` junto da biblioteca."
    : "Há pendências de licença ou de conversão. Revise \`reports/conversion.json\` antes de distribuir."}
`;
}

export function notices({ name, sources, resources, notices: texts }, razorizeFiles = []) {
  const groups = new Map();
  for (const item of [...sources, ...resources.flatMap(resource => resource.sources)]) {
    const key = JSON.stringify([item.package, item.license, item.author]);
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(item.path);
  }
  const parts = [...groups].sort(([a], [b]) => a < b ? -1 : 1).map(([key, paths]) => {
    const [owner, license, author] = JSON.parse(key);
    return [`Package: ${line(owner) || "unknown"}`, `License: ${line(license) || "not declared"}`,
      `Author: ${line(author) || "not declared"}`, "Files:", ...[...paths].sort().map(path => "  " + path)].join("\n");
  });
  const bodies = [...texts].sort((a, b) => a.path < b.path ? -1 : 1).map(item => `${item.path}\n\n${item.text.trim()}`);
  if (razorizeFiles.length) {
    const license = readFileSync(new URL("../../LICENSE", import.meta.url), "utf8").trim();
    bodies.push(`Razorize (${razorizeFiles.join(", ")})\n\n${license}`);
  }
  return [`${name} contains material converted from the sources below.`, ...parts, ...bodies].join("\n\n" + "-".repeat(72) + "\n\n") + "\n";
}
