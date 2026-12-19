import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compile } from "../src/compiler";
import { environmentFromData } from "../src/environment";
import { codeActions, completions, hover, semanticTokens } from "../src/lsp/providers";

const environment = environmentFromData({
  version: 1,
  chips: [{ id: 1, file: "Main.ic10" }],
  devices: [
    {
      id: 1,
      PrefabName: "StructureCircuitHousingCompact",
      chip: 1,
      pins: [{ pin: "d0", device: 2 }],
    },
    { id: 2, PrefabName: "StructureActiveVent", name: "Vent" },
  ],
  networks: [],
});

async function setup(source: string) {
  const document = TextDocument.create("file:///environment.icx", "icx", 1, source);
  return { document, result: await compile(source, { environment }) };
}

describe("environment-aware LSP providers", () => {
  test("completion показывает только реальные свойства и их права", async () => {
    const { document, result } = await setup("d0.");
    const items = completions(document, { line: 0, character: 3 }, result);
    expect(items.some((item) => item.label === "On" && item.detail?.includes("Read | Write"))).toBeTrue();
    expect(items.some((item) => item.label === "Error" && item.detail?.includes("Read"))).toBeTrue();
    expect(items.some((item) => item.label === "Pressure")).toBeFalse();
  });

  test("use предлагает только ещё не указанные директивы", async () => {
    const source = "use comment defines";
    const { document, result } = await setup(source);
    const items = completions(document, { line: 0, character: source.length }, result);
    expect(items.map((item) => item.label)).toEqual(["alias"]);
  });

  test("HASH предлагает PrefabName и имена устройств из environment", async () => {
    const source = 'const hash = HASH("")';
    const { document, result } = await setup(source);
    const items = completions(document, { line: 0, character: source.indexOf('""') + 1 }, result);
    expect(items.some((item) => item.label === "StructureCircuitHousingCompact")).toBeTrue();
    expect(items.some((item) => item.label === "StructureActiveVent")).toBeTrue();
    expect(items.some((item) => item.label === "Vent" && item.detail?.includes("StructureActiveVent"))).toBeTrue();
    expect(items.some((item) => item.label === "hash")).toBeFalse();
  });

  test("batch предлагает методы, режимы и доступные LogicType", async () => {
    const prefabSource = 'batch("';
    const prefab = await setup(prefabSource);
    expect(
      completions(prefab.document, { line: 0, character: prefabSource.length }, prefab.result).some(
        (item) => item.label === "StructureActiveVent",
      ),
    ).toBeTrue();

    const nameSource = 'batch("StructureActiveVent", "';
    const name = await setup(nameSource);
    expect(
      completions(name.document, { line: 0, character: nameSource.length }, name.result).map((item) => item.label),
    ).toEqual(["Vent"]);

    const methodSource = 'batch("StructureActiveVent").';
    const method = await setup(methodSource);
    expect(
      completions(method.document, { line: 0, character: methodSource.length }, method.result).map(
        (item) => item.label,
      ),
    ).toEqual(["read", "write"]);

    const modeSource = 'batch("StructureActiveVent").read(';
    const mode = await setup(modeSource);
    const modeItems = completions(mode.document, { line: 0, character: modeSource.length }, mode.result);
    expect(modeItems.map((item) => item.label)).toEqual(
      expect.arrayContaining(["Average", "Sum", "Minimum", "Maximum", "Count", "r0"]),
    );

    const readSource = 'batch("StructureActiveVent").read(Average, ';
    const read = await setup(readSource);
    const readItems = completions(read.document, { line: 0, character: readSource.length }, read.result);
    expect(readItems.some((item) => item.label === "On")).toBeTrue();
    expect(readItems.some((item) => item.label === "Pressure")).toBeFalse();

    const writeSource = 'batch("StructureActiveVent").write(';
    const write = await setup(writeSource);
    const writeItems = completions(write.document, { line: 0, character: writeSource.length }, write.result);
    expect(writeItems.some((item) => item.label === "On")).toBeTrue();
    expect(writeItems.some((item) => item.label === "Error")).toBeFalse();
  });

  test("hover объясняет prefab, права и формы записи", async () => {
    const { document, result } = await setup("d0.On = 1");
    const value = hover(document, { line: 0, character: 4 }, result);
    expect(JSON.stringify(value)).toContain("StructureActiveVent");
    expect(JSON.stringify(value)).toContain("Read");
    expect(JSON.stringify(value)).toContain("Write");
    expect(JSON.stringify(value)).toContain("writes 1");
  });

  test("quick fix использует свойства prefab из environment", async () => {
    const { document, result } = await setup("d0.Minimum = 1");
    const actions = codeActions(document, result);
    expect(actions[0]?.edit?.changes?.[document.uri]?.[0]?.newText).toBe("Maximum");
    expect(actions[0]?.diagnostics?.[0]?.code).toBe("ICX240");
  });

  test("semantic tokens отмечают readonly и неподдерживаемые свойства", async () => {
    const { document, result } = await setup("var value = d0.Error\nd0.Pressure = 1");
    const tokens = semanticTokens(document, result).data;
    let line = 0;
    let character = 0;
    const modifiers = new Map<string, number>();
    const documentLines = document.getText().split("\n");
    for (let i = 0; i < tokens.length; i += 5) {
      line += tokens[i]!;
      character = tokens[i] === 0 ? character + tokens[i + 1]! : tokens[i + 1]!;
      const text = documentLines[line]?.slice(character, character + tokens[i + 2]!);
      if (text === "Error" || text === "Pressure") modifiers.set(text, tokens[i + 4]!);
    }
    expect(modifiers.get("Error")! & 4).toBe(4);
    expect(modifiers.get("Pressure")! & 16).toBe(16);
  });
});
