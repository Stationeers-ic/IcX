import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compile } from "../src/compiler";
import { environmentFromData } from "../src/environment";
import { completions, hover, semanticTokens } from "../src/lsp/providers";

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
    { id: 2, PrefabName: "StructureActiveVent" },
  ],
  networks: [],
});

async function setup(source: string) {
  const document = TextDocument.create(
    "file:///environment.icx",
    "icx",
    1,
    source,
  );
  return { document, result: await compile(source, { environment }) };
}

describe("environment-aware LSP providers", () => {
  test("completion показывает только реальные свойства и их права", async () => {
    const { document, result } = await setup("d0.");
    const items = completions(document, { line: 0, character: 3 }, result);
    expect(
      items.some(
        (item) => item.label === "On" && item.detail?.includes("Read | Write"),
      ),
    ).toBeTrue();
    expect(
      items.some(
        (item) => item.label === "Error" && item.detail?.includes("Read"),
      ),
    ).toBeTrue();
    expect(items.some((item) => item.label === "Pressure")).toBeFalse();
  });

  test("hover объясняет prefab, права и формы записи", async () => {
    const { document, result } = await setup("d0.On = 1");
    const value = hover(document, { line: 0, character: 4 }, result);
    expect(JSON.stringify(value)).toContain("StructureActiveVent");
    expect(JSON.stringify(value)).toContain("Read");
    expect(JSON.stringify(value)).toContain("Write");
    expect(JSON.stringify(value)).toContain("writes 1");
  });

  test("semantic tokens отмечают readonly и неподдерживаемые свойства", async () => {
    const { document, result } = await setup(
      "var value = d0.Error\nd0.Pressure = 1",
    );
    const tokens = semanticTokens(document, result).data;
    let line = 0;
    let character = 0;
    const modifiers = new Map<string, number>();
    for (let i = 0; i < tokens.length; i += 5) {
      line += tokens[i]!;
      character = tokens[i] === 0 ? character + tokens[i + 1]! : tokens[i + 1]!;
      const text = document
        .getText()
        .split("\n")
        [line]?.slice(character, character + tokens[i + 2]!);
      if (text === "Error" || text === "Pressure")
        modifiers.set(text, tokens[i + 4]!);
    }
    expect(modifiers.get("Error")! & 4).toBe(4);
    expect(modifiers.get("Pressure")! & 16).toBe(16);
  });
});
