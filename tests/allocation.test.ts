import { describe, expect, test } from "bun:test";
import { Network } from "@stationeers-ic/ic10";
import { compile } from "../src/compiler";
import { createHousing, execute } from "./helpers";

const multiSource = `housing Main {
 remote Storage via d5
 var a = 1
 var b = 2
 var c = a + b
}
housing Storage {
}`;

describe("register and memory allocation", () => {
  test("локальный spill использует память housing", async () => {
    const result = await compile("var a = 1\nvar b = 2\nvar c = a + b", {
      limits: { variableRegisters: 1, stackSize: 2 },
    });
    expect(result.outputs[0]?.code).toContain("poke 0");
    expect(result.outputs[0]?.code).toContain("get r15 db 0");
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.memory.get(1)).toBe(3);
  });

  test("remote spill создаёт два IC10 и пишет во второй housing", async () => {
    const result = await compile(multiSource, { limits: { variableRegisters: 1, stackSize: 1 } });
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs.map((output) => output.fileName)).toEqual(["Main.ic10", "Storage.ic10"]);
    expect(result.outputs[0]?.code).toContain("put d5 0 r14");
    const network = new Network();
    const main = createHousing(result.outputs[0]!.code, network, 1);
    const storage = createHousing(result.outputs[1]!.code, network, 2);
    main.connectDevices(5, storage);
    await execute(main);
    expect(storage.chip?.memory.get(0)).toBe(3);
  });

  test("raw обращение к spill-переменной диагностируется", async () => {
    const result = await compile("var a = 1\nvar b = 2\nmove b 3\nmove a b", {
      limits: { variableRegisters: 1, stackSize: 2 },
    });
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "ICX302")).toBeTrue();
  });

  test("конфликт pinned-регистров диагностируется", async () => {
    const result = await compile("var a in r0 = 1\nvar b in r0 = 2");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "ICX304")).toBeTrue();
  });

  test("предел строк проверяется после layout", async () => {
    const result = await compile("var a = 1\nvar b = a + 2", { limits: { maxLines: 1 } });
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "ICX501")).toBeTrue();
  });
});
