import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compile } from "../src/compiler";
import {
  codeActions,
  completions,
  definition,
  documentSymbols,
  hover,
  references,
  rename,
  semanticTokens,
  toLspDiagnostics,
} from "../src/lsp/providers";

const source = "var value = 1\nvalue += 2\nd0.Setting(value)";

async function setup() {
  const document = TextDocument.create("file:///test.icx", "icx", 1, source);
  const result = await compile(source);
  return { document, result };
}

describe("LSP providers", () => {
  test("property completion использует LogicType", async () => {
    const { document, result } = await setup();
    const items = completions(document, { line: 2, character: 3 }, result);
    expect(items.some((item) => item.label === "Activate")).toBeTrue();
    expect(items.some((item) => item.label === "Pressure")).toBeTrue();
  });

  test("hover показывает регистр и generated IC10", async () => {
    const { document, result } = await setup();
    const value = hover(document, { line: 1, character: 2 }, result);
    expect(JSON.stringify(value)).toContain("r0");
    expect(JSON.stringify(value)).toContain("add r0");
  });

  test("definition, references и rename используют общие символы", async () => {
    const { document, result } = await setup();
    const position = { line: 2, character: 12 };
    expect(definition(document, position, result)?.range.start.line).toBe(0);
    expect(references(document, position, result, true)).toHaveLength(3);
    const edits = rename(document, position, "total", result)?.changes?.[document.uri];
    expect(edits).toHaveLength(3);
    expect(edits?.every((edit) => edit.newText === "total")).toBeTrue();
  });

  test("symbols, diagnostics и semantic tokens доступны", async () => {
    const { document, result } = await setup();
    expect(documentSymbols(document, result).some((symbol) => symbol.name === "value")).toBeTrue();
    expect(toLspDiagnostics(document, result)).toEqual([]);
    expect(semanticTokens(document, result).data.length).toBeGreaterThan(0);
  });

  test("quick fixes добавляют LogicType и исправляют опечатки", async () => {
    const quickFixSource = `debug.log("Acceleration", Acceleration)
d0.Presure = 1
debug.wrn("warning")
alias furnace d0
furnae.On = 1
batch("StructureFurnace").raed(Average, Temperature)
var value = batch("StructureFurnace").read(Averag, Temperature)`;
    const document = TextDocument.create("file:///quick-fixes.icx", "icx", 1, quickFixSource);
    const result = await compile(quickFixSource);
    const actions = codeActions(document, result, undefined, "ru");
    expect(actions.map((action) => action.edit?.changes?.[document.uri]?.[0]?.newText)).toEqual([
      "LogicType.Acceleration",
      "Pressure",
      "warn",
      "furnace",
      "read",
      "Average",
    ]);
    expect(actions.every((action) => action.kind === "quickfix" && action.isPreferred)).toBeTrue();
    expect(actions[0]?.title).toContain("LogicType.Acceleration");
    expect(actions[0]?.diagnostics?.[0]?.code).toBe("ICX206");
  });

  test("shared completion, definition и rename связывают housing", async () => {
    const sharedSource = `housing Main {
 remote Storage via d5
 Storage.command = 1
 var copy = Storage.command
}
housing Storage {
 shared var command = 0
}`;
    const document = TextDocument.create("file:///shared.icx", "icx", 1, sharedSource);
    const result = await compile(sharedSource);
    const items = completions(document, { line: 2, character: 9 }, result);
    expect(items.some((item) => item.label === "command")).toBeTrue();
    expect(items.some((item) => item.label === "Pressure")).toBeFalse();
    const position = { line: 2, character: 10 };
    expect(definition(document, position, result)?.range.start.line).toBe(6);
    expect(references(document, position, result, true)).toHaveLength(3);
    expect(rename(document, position, "request", result)?.changes?.[document.uri]).toHaveLength(3);
    expect(JSON.stringify(hover(document, position, result))).toContain("Storage.stack[0]");
  });
});
