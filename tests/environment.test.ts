import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { analyze } from "../src/compiler";
import { environmentFromData, loadIcxEnvironmentForFile } from "../src/environment";

const environment = environmentFromData({
  version: 1,
  chips: [{ id: 1, file: "Main.ic10" }],
  devices: [
    {
      id: 1,
      PrefabName: "StructureCircuitHousingCompact",
      chip: 1,
      pins: [
        { pin: "d0", device: 2 },
        { pin: "d1", device: 3 },
        { pin: "d2", device: 4 },
      ],
    },
    { id: 2, PrefabName: "StructureActiveVent" },
    { id: 3, PrefabName: "StructureAutoMinerSmall" },
    { id: 4, PrefabName: "StructureFurnace" },
  ],
  networks: [],
});

function codes(source: string): string[] {
  return analyze(source, { environment }).diagnostics.map((diagnostic) => diagnostic.code);
}

describe("IC10 environment device diagnostics", () => {
  test("находит отсутствующее свойство конкретного prefab", () => {
    expect(codes("var value = d0.Pressure")).toContain("ICX240");
  });

  test("запрещает запись read-only и чтение write-only", () => {
    expect(codes("d0.Error = 1")).toContain("ICX242");
    expect(codes("var value = d1.ClearMemory")).toContain("ICX241");
  });

  test("предлагает исправление опечатки", () => {
    const result = analyze("var value = d0.Presure", { environment });
    expect(
      result.diagnostics.some((diagnostic) => diagnostic.code === "ICX208" && diagnostic.message.includes("Pressure")),
    ).toBeTrue();
  });

  test("использует фактические права StructureFurnace", () => {
    const result = analyze("var pressure = d2.Pressure\nd2.Setting = pressure\nd2.Activate()", { environment });
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });

  test("разрешает alias в prefab устройства", () => {
    expect(codes("alias vent d0\nvent.Error = 1")).toContain("ICX242");
  });
});

describe("IC10 environment loading", () => {
  test("загружает соседний <source>.ic.json", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "icx-env-"));
    try {
      const sourcePath = path.join(directory, "main.icx");
      await writeFile(sourcePath, "var value = d0.On");
      await writeFile(
        path.join(directory, "main.ic.json"),
        JSON.stringify({
          version: 1,
          chips: [{ id: 1, file: "Main.ic10" }],
          devices: [
            { id: 1, PrefabName: "StructureCircuitHousingCompact", chip: 1, pins: [{ pin: "d0", device: 2 }] },
            { id: 2, PrefabName: "StructureFurnace" },
          ],
          networks: [],
        }),
      );
      const loaded = loadIcxEnvironmentForFile(sourcePath);
      expect(loaded?.housings.Main?.devices.d0?.prefabName).toBe("StructureFurnace");
      expect(loaded?.filePath).toBe(path.join(directory, "main.ic.json"));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
