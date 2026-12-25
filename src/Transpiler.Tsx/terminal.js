import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { styleText } from "node:util";

export const name = "transpilador";
const limit = 10;
const paint = (style, text) => styleText(style, text, { stream: process.stdout });

export const commands = {
  convert: {
    summary: "Converte uma biblioteca em componentes Blazor",
    usage: "convert <pasta> --out <pasta> --name <Nome> [opções]",
    options: [["--out <pasta>", "Onde salvar a biblioteca gerada"], ["--name <Nome>", "Nome do projeto Blazor, como MinhaUI"], ["--package <pacote>", "Converte um pacote npm instalado na pasta"],
      ["--provider <Nome>", "Componente que envolve os demais, usado com --package"], ["--select <Nome>", "Converte só este componente. Pode ser repetido"],
      ["--strict", "Só salva se tudo for convertido"], ["--dry-run", "Mostra o que mudaria, sem salvar"], ["--no-js", "Não gera JavaScript. Não vale com --package"]],
    examples: ["convert ./minha-biblioteca --out ./saida --name MinhaUI", "convert ./meu-projeto --package @mantine/core --provider MantineProvider --out ./saida --name MantineUI"]
  },
  inspect: {
    summary: "Mostra o que existe em uma biblioteca",
    usage: "inspect <pasta> [--select <Nome>]",
    options: [["--select <Nome>", "Analisa só este componente. Pode ser repetido"]],
    examples: ["inspect ./minha-biblioteca"]
  },
  verify: {
    summary: "Compara a biblioteca gerada com a original",
    usage: "verify <biblioteca> --plan <arquivo> --out <pasta> [--strict]",
    options: [["--plan <arquivo>", "Plano com os componentes e passos a comparar"], ["--out <pasta>", "Onde salvar o relatório"], ["--strict", "Retorna erro se algo não for aprovado"]],
    examples: ["verify ./saida --plan ./plano.json --out ./relatorio --strict"]
  },
  fetch: {
    summary: "Baixa uma versão fixa de uma biblioteca",
    usage: "fetch <git|npm|offline> <origem> [opções]",
    options: [["--cache <pasta>", "Onde guardar os arquivos, com git e npm"], ["--commit <hash>", "Commit completo, com git"], ["--version <versão>", "Versão exata, com npm"],
      ["--registry <url>", "Outro registro npm"], ["--sha256 <hash>", "Confere o arquivo já baixado, com offline"]],
    examples: ["fetch npm clsx --version 2.1.1 --cache ./cache"]
  },
  resources: {
    summary: "Lista estilos, imagens, fontes e licenças",
    usage: "resources <pasta> --scope <nome>",
    options: [["--scope <nome>", "Prefixo dos estilos, como minha-ui"]],
    examples: ["resources ./minha-biblioteca --scope minha-ui"]
  }
};

const others = [["help [comando]", "Mostra esta lista ou explica um comando"], ["version", "Mostra a versão do transpilador"], ["sair", "Fecha a tela do transpilador"]];
const letters = { T: ["╔╦╗", " ║ ", " ╩ "], R: ["╦═╗", "╠╦╝", "╩╚═"], A: ["╔═╗", "╠═╣", "╩ ╩"], N: ["╔╗╔", "║║║", "╝╚╝"], S: ["╔═╗", "╚═╗", "╚═╝"], P: ["╔═╗", "╠═╝", "╩  "],
  I: ["╦", "║", "╩"], L: ["╦  ", "║  ", "╩═╝"], D: ["╔╦╗", " ║║", "═╩╝"], O: ["╔═╗", "║ ║", "╚═╝"] };

const reasons = {
  ENOENT: "A pasta ou o arquivo não existe.",
  "invalid-name": "O nome deve começar com maiúscula e não ter espaços, como MinhaUI.",
  "invalid-output": "A pasta de saída não pode ficar dentro da pasta da biblioteca, nem o contrário.",
  "invalid-package": "O nome do pacote não é válido.",
  "missing-package": "O pacote não está instalado na pasta. Rode npm install nela primeiro.",
  "missing-types": "Faltam as declarações TypeScript. Em pacotes React, instale também @types/react.",
  "missing-module": "O pacote não publica um módulo JavaScript que possa ser lido.",
  "missing-entry": "O arquivo de entrada da biblioteca não foi encontrado.",
  "tool-unavailable": "Prepare o conversor uma vez: dotnet build tools/Transpiler.Inspect -c Release",
  "interrupted-update": "A última conversão foi interrompida. Converta sem --dry-run para restaurar a versão anterior.",
  "edited-file": "Este arquivo gerado foi editado à mão e não será substituído.",
  "manual-file": "Já existe um arquivo seu neste caminho.",
  "previous-version-kept": "A versão atual tem este componente e a nova não. A atual foi mantida.",
  "missing-license": "Nenhuma licença foi encontrada."
};
const detailed = {
  "unknown-export": "Componente não encontrado",
  "unsupported-script": "JavaScript ainda sem tradução",
  "external-component": "Depende de um componente de fora",
  "missing-import": "Arquivo ou pacote não encontrado",
  "license-review": "Confira a licença"
};

const table = rows => { const width = Math.max(...rows.map(([key]) => key.length)); return rows.map(([key, text]) => `  ${paint("cyan", key.padEnd(width))}  ${text}`); };
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const good = text => paint("green", "✔ ") + text;
const bad = text => paint("red", "✖ ") + text;
const warn = text => paint("yellow", "! ") + text;

export function banner(columns = 80) {
  const drawn = [0, 1, 2].map(row => [...name.toUpperCase()].map(letter => letters[letter][row]).join(""));
  const isWide = columns > drawn[0].length + 2;
  return [...(isWide ? drawn.map(line => "  " + paint(["bold", "cyan"], line)) : [paint(["bold", "cyan"], name)]), ...(isWide ? ["  " + paint("dim", "Bibliotecas web em componentes Blazor")] : [])].join("\n");
}

export function help(command) {
  if (!command) {
    return ["Comandos", ...table([...Object.entries(commands).map(([key, { summary }]) => [key, summary]), ...others]), "",
      `Detalhes de um comando: ${paint("cyan", "help convert")}`, `Com ${paint("cyan", "--json")}, o resultado sai em JSON para outros programas.`].join("\n");
  }
  if (!Object.hasOwn(commands, command)) throw unknown(command);
  const { summary, usage, options, examples } = commands[command];
  return [summary, "", "Uso", `  ${name} ${usage}`, "", "Opções", ...table(options), "", "Exemplos", ...examples.map(item => `  ${name} ${item}`)].join("\n");
}

export const version = () => `${name} ${JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")).version}`;
export const unknown = command => Object.assign(new Error(`O comando '${command}' não existe. Digite help para ver a lista.`), { code: "unknown-command" });

function some(items, write) {
  return [...items.slice(0, limit).map(item => "  " + write(item)), ...(items.length > limit ? [paint("dim", `  e mais ${items.length - limit}`)] : [])];
}

function describe({ code, message, reason, detail, source, origin, line }) {
  const place = source ?? origin;
  const original = message ?? reason ?? detail;
  const text = reasons[code] ?? (detailed[code] ? `${detailed[code]}${original ? ": " + original : ""}` : original);
  return [text, place && paint("dim", place + (line ? ":" + line : "")), paint("dim", `[${code}]`)].filter(Boolean).join(" ");
}

const notes = diagnostics => diagnostics?.length ? ["", warn(plural(diagnostics.length, "aviso", "avisos")), ...some(diagnostics, describe)] : [];

const views = {
  convert(result, args) {
    if (!result.totals) return [bad("Nada foi convertido"), ...some(result.diagnostics ?? [], describe)];
    const { exports: total, complete } = result.totals;
    const output = args[args.indexOf("--out") + 1];
    const project = args[args.indexOf("--name") + 1];
    const isPreview = args.includes("--dry-run");
    const blocked = result.exports.filter(item => item.conversion !== "complete");
    const files = result.changes?.files;
    return [(complete === total ? good : complete ? warn : bad)(`${complete} de ${plural(total, "componente convertido", "componentes convertidos")}`),
      ...(blocked.length ? ["", "Ficaram de fora", ...some(blocked, item => `${item.export}  ${item.diagnostics[0] ? describe(item.diagnostics[0]) : ""}`)] : []),
      ...notes(result.diagnostics),
      ...(files ? ["", `Arquivos: ${plural(files.added.length, "novo", "novos")}, ${plural(files.changed.length, "alterado", "alterados")}, ${plural(files.removed.length, "removido", "removidos")}`] : []),
      "", ...(result.isPromoted ? [`Salvo em ${output}`, `Para usar no seu projeto: ${paint("cyan", `dotnet add reference "${join(output, "src", project, project + ".csproj")}"`)}`,
        ...(args.includes("--package") ? [] : [`Para ver os componentes: ${paint("cyan", `dotnet run --project "${join(output, "samples/Gallery")}"`)}`])]
        : [isPreview ? "Simulação: nada foi salvo." : "Nada foi salvo."])];
  },
  inspect({ name: title, version: number, exports: found = [], modules, diagnostics }) {
    if (!modules) return [bad("A biblioteca não pôde ser lida"), ...some(diagnostics ?? [], describe)];
    return [good([title ?? "Biblioteca sem nome", number].filter(Boolean).join(" ")), `  ${plural(found.length, "item exportado", "itens exportados")} em ${plural(modules.length, "arquivo", "arquivos")}`,
      ...(found.length ? ["", ...some(found, item => item)] : []), ...notes(diagnostics)];
  },
  verify({ isApproved, totals, items, report, diagnostics }) {
    if (!totals) return [bad("A comparação não terminou"), ...some(diagnostics ?? [], describe)];
    const pending = items.filter(item => item.status !== "approved");
    const labels = { failed: "diferente do original", inconclusive: "inconclusivo", blocked: "não convertido", omitted: "não comparado" };
    return [(isApproved ? good : bad)(`${totals.approved} de ${plural(totals.items, "item aprovado", "itens aprovados")}`), ...some(pending, item => `${item.name}  ${labels[item.status] ?? item.status}`),
      ...notes(diagnostics), "", `Relatório em ${report}`];
  },
  fetch({ folder, manifestPath, sha256, diagnostics }) {
    if (!folder) return [bad("A biblioteca não foi baixada"), ...some(diagnostics ?? [], describe)];
    return [good("Biblioteca pronta"), `  Pasta      ${folder}`, `  Manifesto  ${manifestPath}`, `  SHA-256    ${sha256}`];
  },
  resources({ isDistributable, sources = [], resources = [], notices = [], diagnostics }) {
    return [(isDistributable ? good : warn)(isDistributable ? "Pode ser distribuída" : "Há pontos para revisar antes de distribuir"),
      `  ${plural(sources.length, "arquivo de origem", "arquivos de origem")}, ${plural(resources.length, "recurso", "recursos")}, ${plural(notices.length, "licença", "licenças")}`, ...notes(diagnostics)];
  }
};

export const show = (args, result) => result.diagnostics?.[0]?.code === "option" ? showError(result.diagnostics[0], args[0]) : views[args[0]](result, args).join("\n");
export const showError = (error, command) => error.code === "option" && Object.hasOwn(commands, command) ? `${bad("Faltou alguma informação no comando.")}\n\n${help(command)}` : bad(error.message);

// Backslashes stay as they are, because they separate folders on Windows.
export const splitLine = line => [...line.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g)].map(([part]) => part.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single));

export async function openSession(run, { input = process.stdin, output = process.stdout } = {}) {
  const write = text => output.write(text + "\n");
  write(`\n${banner(output.columns)}\n\nDigite ${paint("cyan", "help")} para ver os comandos ou ${paint("cyan", "sair")} para fechar.\n`);
  const lines = createInterface({ input, output, prompt: paint("cyan", name + " › ") });
  let isOpen = true;
  lines.once("close", () => { isOpen = false; });
  lines.prompt();
  for await (const line of lines) {
    const args = splitLine(line);
    if (args[0] === name) args.shift();
    const [command, topic] = args;
    if (["sair", "exit", "quit"].includes(command)) break;
    try {
      if (["help", "--help", "-h"].includes(command)) write(help(topic));
      else if (command === "version") write(version());
      else if (command && !Object.hasOwn(commands, command)) throw unknown(command);
      else if (command) {
        write(paint("dim", "Trabalhando..."));
        write(show(args, await run(args)));
      }
    } catch (error) {
      write(showError(error, command));
    }
    write("");
    if (isOpen) lines.prompt();
  }
  lines.close();
}
