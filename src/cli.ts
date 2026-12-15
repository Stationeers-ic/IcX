#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { compile } from "./compiler";
import type { Diagnostic } from "./core/diagnostics";

interface CliArguments {
  command?: string;
  input?: string;
  outDir: string;
  housing?: string;
  validate: boolean;
  locale: "en" | "ru";
}

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  if (args.command !== "compile" || !args.input) {
    printUsage(args.locale);
    process.exitCode =
      args.command === "help" || args.command === "--help" ? 0 : 1;
    return;
  }
  const input = path.resolve(args.input);
  const source = await readFile(input, "utf8");
  const result = await compile(source, {
    validate: args.validate,
    sourceName: path.basename(input, path.extname(input)),
    locale: args.locale,
  });
  for (const diagnostic of result.diagnostics)
    printDiagnostic(input, source, diagnostic);
  if (
    result.diagnostics.some((diagnostic) => diagnostic.severity === "error")
  ) {
    process.exitCode = 1;
    return;
  }
  const outDir = path.resolve(args.outDir);
  await mkdir(outDir, { recursive: true });
  const selected = args.housing
    ? result.outputs.filter((output) => output.name === args.housing)
    : result.outputs;
  if (args.housing && selected.length === 0) {
    console.error(
      args.locale === "ru"
        ? `Housing ${args.housing} не найден`
        : `Housing ${args.housing} was not found`,
    );
    process.exitCode = 1;
    return;
  }
  const manifest = {
    source: path.basename(input),
    outputs: selected.map((output) => ({
      name: output.name,
      file: output.fileName,
      sourceMap: output.sourceMap,
      consoleEvents: output.consoleEvents,
    })),
  };
  for (const output of selected) {
    await writeFile(
      path.join(outDir, output.fileName),
      `${output.code}\n`,
      "utf8",
    );
    console.log(`${output.name}: ${path.join(outDir, output.fileName)}`);
  }
  await writeFile(
    path.join(outDir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

function parseArguments(argv: string[]): CliArguments {
  const result: CliArguments = {
    command: argv[0],
    input: argv[1],
    outDir: "ic10-out",
    validate: true,
    locale: "en",
  };
  for (let i = 2; i < argv.length; i++) {
    const argument = argv[i];
    if (argument === "--out-dir" || argument === "-o")
      result.outDir = argv[++i] ?? result.outDir;
    else if (argument === "--housing") result.housing = argv[++i];
    else if (argument === "--no-validate") result.validate = false;
    else if (argument === "--lang")
      result.locale = argv[++i]?.toLowerCase().startsWith("ru") ? "ru" : "en";
  }
  return result;
}

function printDiagnostic(
  fileName: string,
  source: string,
  diagnostic: Diagnostic,
): void {
  const start = positionAt(source, diagnostic.span.start);
  const housing = diagnostic.housing ? ` [${diagnostic.housing}]` : "";
  console.error(
    `${fileName}:${start.line + 1}:${start.character + 1}${housing} ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`,
  );
}

function positionAt(
  source: string,
  offset: number,
): { line: number; character: number } {
  const before = source.slice(0, Math.max(0, Math.min(offset, source.length)));
  const lines = before.split(/\r\n|\n|\r/);
  return { line: lines.length - 1, character: lines.at(-1)?.length ?? 0 };
}

function printUsage(locale: "en" | "ru"): void {
  console.log(
    locale === "ru"
      ? "Компилятор IcX\n\nИспользование:\n  icx compile <file.icx> [--out-dir ic10-out] [--housing Main] [--no-validate] [--lang en|ru]\n  icx-lsp --stdio"
      : "IcX compiler\n\nUsage:\n  icx compile <file.icx> [--out-dir ic10-out] [--housing Main] [--no-validate] [--lang en|ru]\n  icx-lsp --stdio",
  );
}

await main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
