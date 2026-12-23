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
  semanticTokensLegend,
  toLspDiagnostics,
} from "../src/lsp/providers";

const source = "var value = 1\nvalue += 2\nd0.Setting(value)";

async function setup() {
  const document = TextDocument.create("file:///test.icx", "icx", 1, source);
  const result = await compile(source);
  return { document, result };
}

function decodedTokens(document: TextDocument, data: number[]) {
  const lines = document.getText().split("\n");
  const tokens: { value: string; type: string }[] = [];
  let line = 0;
  let character = 0;
  for (let index = 0; index < data.length; index += 5) {
    line += data[index]!;
    character = data[index] === 0 ? character + data[index + 1]! : data[index + 1]!;
    tokens.push({
      value: lines[line]!.slice(character, character + data[index + 2]!),
      type: semanticTokensLegend.tokenTypes[data[index + 3]!]!,
    });
  }
  return tokens;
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

  test("semantic tokens используют типы IC10 для общих конструкций", async () => {
    const sharedSource = `const furnaceHash = HASH("Furnace")
const packedText = STR("Hello")
alias furnace d0
sbn furnaceHash HASH("StructureCircuitHousingCompact") furnace On 1
add r0 r0 1`;
    const document = TextDocument.create("file:///highlighting.icx", "icx", 1, sharedSource);
    const result = await compile(sharedSource);
    const tokens = decodedTokens(document, semanticTokens(document, result).data);

    expect(tokens).toContainEqual({ value: "const", type: "keyword" });
    expect(tokens).toContainEqual({ value: "furnaceHash", type: "constant" });
    expect(tokens).toContainEqual({ value: "alias", type: "function" });
    expect(tokens).toContainEqual({ value: "furnace", type: "deviceAlias" });
    expect(tokens).toContainEqual({ value: "d0", type: "device" });
    expect(tokens).toContainEqual({ value: "sbn", type: "function" });
    expect(tokens).toContainEqual({ value: "r0", type: "register" });
    expect(tokens).toContainEqual({ value: "HASH", type: "builtin" });
    expect(tokens).toContainEqual({ value: "STR", type: "builtin" });
    expect(tokens).toContainEqual({ value: '"Furnace"', type: "string" });
    expect(tokens).toContainEqual({ value: '"Hello"', type: "string" });
    expect(tokens).toContainEqual({ value: '"StructureCircuitHousingCompact"', type: "string" });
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

  test("network completion, predicates, semantic tokens и quick fixes", async () => {
    const completionSource = "var value = network(db, 0).";
    const completionDocument = TextDocument.create("file:///network.icx", "icx", 1, completionSource);
    const completionResult = await compile(completionSource);
    const methods = completions(completionDocument, { line: 0, character: completionSource.length }, completionResult);
    expect(methods.map((item) => item.label)).toEqual(["read", "write", "device", "isValid", "hasDevice"]);

    const globalSource = "var value = 1";
    const globalDocument = TextDocument.create("file:///network-global.icx", "icx", 1, globalSource);
    const globalResult = await compile(globalSource);
    const globals = completions(globalDocument, { line: 0, character: 0 }, globalResult);
    expect(globals.some((item) => item.label === "network")).toBeTrue();
    expect(globals.some((item) => item.label === "isConnected")).toBeTrue();
    expect(globals.some((item) => item.label === "canWrite")).toBeTrue();

    const source = `var value = network(db, 0).read(0)
var connected = isConnected(db)
var numeric = isNaN(value)`;
    const document = TextDocument.create("file:///network-tokens.icx", "icx", 1, source);
    const result = await compile(source);
    const tokens = decodedTokens(document, semanticTokens(document, result).data);
    expect(tokens).toContainEqual({ value: "network", type: "function" });
    expect(tokens).toContainEqual({ value: "isConnected", type: "function" });
    expect(tokens).toContainEqual({ value: "isNaN", type: "function" });

    const invalidSource = `network(db, 0).raed(0)
var numeric = isNumb(5)`;
    const invalidDocument = TextDocument.create("file:///network-fixes.icx", "icx", 1, invalidSource);
    const invalidResult = await compile(invalidSource);
    const fixes = codeActions(invalidDocument, invalidResult).map(
      (action) => action.edit?.changes?.[invalidDocument.uri]?.[0]?.newText,
    );
    expect(fixes).toEqual(["read", "isNumber"]);
  });

  test("network API предлагает аргументы и показывает локализованный hover", async () => {
    const completionAt = async (source: string, line = 0, locale: "en" | "ru" = "en") => {
      const document = TextDocument.create("file:///network-arguments.icx", "icx", 1, source);
      const result = await compile(source);
      const character = source.split("\n")[line]!.length;
      return completions(document, { line, character }, result, locale);
    };

    const devices = await completionAt("network(");
    expect(devices.some((item) => item.label === "db")).toBeTrue();
    expect(devices.some((item) => item.label === "d0")).toBeTrue();

    const channels = await completionAt("var value = 1\nnetwork(db, 0).read(", 1);
    expect(channels.some((item) => item.label === "0" && item.detail === "Channel0")).toBeTrue();
    expect(channels.some((item) => item.label === "7" && item.detail === "Channel7")).toBeTrue();
    expect(channels.some((item) => item.label === "value")).toBeTrue();

    const logic = await completionAt("canRead(d0, ");
    expect(logic.some((item) => item.label === "Temperature")).toBeTrue();
    expect(logic.some((item) => item.label === "On")).toBeTrue();
    const numeric = await completionAt("var value = 1\nisNaN(", 1);
    expect(numeric.some((item) => item.label === "value")).toBeTrue();

    const source = `var value = network(db, 0).read(0)
var connected = isConnected(db)
var numeric = isNaN(value)`;
    const document = TextDocument.create("file:///network-hover.icx", "icx", 1, source);
    const result = await compile(source);
    expect(JSON.stringify(hover(document, { line: 0, character: 14 }, result))).toContain("network(device, port)");
    expect(JSON.stringify(hover(document, { line: 0, character: 27 }, result))).toContain("l result");
    expect(JSON.stringify(hover(document, { line: 1, character: 19 }, result))).toContain("sdse");
    expect(JSON.stringify(hover(document, { line: 2, character: 16 }, result))).toContain("snan");

    const russian = await completionAt("network(db, 0).", 0, "ru");
    expect(JSON.stringify(russian[0]?.documentation)).toContain("Читает канал");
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
