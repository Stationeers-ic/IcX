import { describe, expect, test } from "bun:test";
import { Ic10Runner, Network } from "@stationeers-ic/ic10";
import { analyze, compile } from "../src/compiler";
import { createHousing, execute, registerFor } from "./helpers";

const exchangeSource = `housing Main {
 remote Storage via d5
 while Storage.ready == 0 {
  yield
 }
 Storage.command = 20
 while Storage.response == 0 {
  yield
 }
 var copy = Storage.response
}
housing Storage {
 shared var ready = 0
 shared var command = 0
 shared var response = 0
 ready = 1
 while command == 0 {
  yield
 }
 response = command + 2
}`;

describe("shared memory between housings", () => {
  test("два housing читают и изменяют одни ячейки", async () => {
    const result = await compile(exchangeSource);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toContain("put d5 1 r14");
    expect(result.outputs[0]?.code).toContain("get r0 d5 2");
    expect(result.outputs[1]?.code).toContain("poke 0 r14");

    const network = new Network();
    const main = createHousing(result.outputs[0]!.code, network, 1);
    const storage = createHousing(result.outputs[1]!.code, network, 2);
    main.connectDevices(5, storage);
    const mainRunner = new Ic10Runner({ housing: main, jumpLimit: 1000, randomSeed: 1 });
    const storageRunner = new Ic10Runner({ housing: storage, jumpLimit: 1000, randomSeed: 1 });
    mainRunner.switchContext("real").init();
    storageRunner.switchContext("real").init();
    for (let step = 0; step < 200 && (!mainRunner.isStopped() || !storageRunner.isStopped()); step++) {
      await mainRunner.step();
      await storageRunner.step();
    }
    expect(storage.chip?.memory.get(0)).toBe(1);
    expect(storage.chip?.memory.get(1)).toBe(20);
    expect(storage.chip?.memory.get(2)).toBe(22);
    expect(mainRunner.realContext.chip.registers.get(registerFor(result, "copy"))).toBe(22);
  });

  test("use alias выполняет обмен через автоматический remote alias", async () => {
    const result = await compile(`use alias\n${exchangeSource}`);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toStartWith("alias Storage d5\n");
    expect(result.outputs[0]?.code).toContain("put Storage 1 r14");
    expect(result.outputs[0]?.code).toMatch(/get r\d+ Storage 2/);

    const network = new Network();
    const main = createHousing(result.outputs[0]!.code, network, 1);
    const storage = createHousing(result.outputs[1]!.code, network, 2);
    main.connectDevices(5, storage);
    const mainRunner = new Ic10Runner({ housing: main, jumpLimit: 1000, randomSeed: 1 });
    const storageRunner = new Ic10Runner({ housing: storage, jumpLimit: 1000, randomSeed: 1 });
    mainRunner.switchContext("real").init();
    storageRunner.switchContext("real").init();
    for (let step = 0; step < 200 && (!mainRunner.isStopped() || !storageRunner.isStopped()); step++) {
      await mainRunner.step();
      await storageRunner.step();
    }
    expect(storage.chip?.memory.get(1)).toBe(20);
    expect(storage.chip?.memory.get(2)).toBe(22);
    expect(mainRunner.realContext.chip.registers.get(registerFor(result, "copy"))).toBe(22);
  });

  test("несколько housing используют общее хранилище через разные порты", async () => {
    const source = `housing Writer {
 remote Storage via d4
 Storage.value = 10
 Storage.value += 5
 Storage.value++
}
housing Reader {
 remote Storage via d5
 var received = Storage.value
}
housing Storage {
 shared var value = 0
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const network = new Network();
    const writer = createHousing(result.outputs[0]!.code, network, 1);
    const reader = createHousing(result.outputs[1]!.code, network, 2);
    const storage = createHousing(result.outputs[2]!.code, network, 3);
    writer.connectDevices(4, storage);
    reader.connectDevices(5, storage);
    await execute(writer);
    const readerRunner = await execute(reader);
    expect(readerRunner.realContext.chip.registers.get(registerFor(result, "received", "Reader"))).toBe(16);
  });

  test("prefix и postfix сохраняют значение shared-переменной", async () => {
    const source = `housing Writer {
 remote Storage via d5
 Storage.value = 10
 var previous = Storage.value++
 var current = ++Storage.value
 var result = previous * 10 + current
}
housing Storage {
 shared var value = 0
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const network = new Network();
    const writer = createHousing(result.outputs[0]!.code, network, 1);
    const storage = createHousing(result.outputs[1]!.code, network, 2);
    writer.connectDevices(5, storage);
    const runner = await execute(writer);
    expect(runner.realContext.chip.registers.get(registerFor(result, "previous", "Writer"))).toBe(10);
    expect(runner.realContext.chip.registers.get(registerFor(result, "current", "Writer"))).toBe(12);
    expect(runner.realContext.chip.registers.get(registerFor(result, "result", "Writer"))).toBe(112);
    expect(storage.chip?.memory.get(0)).toBe(12);
  });

  test("проверяет объявления и доступ к shared", () => {
    const storage = "housing Storage {\n shared var value = 0\n var privateValue = 0\n}";
    expect(
      analyze(`housing Main {\n var value = Storage.value\n}\n${storage}`).diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX247",
      ),
    ).toBeTrue();
    expect(
      analyze(`housing Main {\n remote Storage via d5\n var value = Storage.missing\n}\n${storage}`).diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX246",
      ),
    ).toBeTrue();
    expect(
      analyze(
        `housing Main {\n remote Storage via d5\n var value = Storage.privateValue\n}\n${storage}`,
      ).diagnostics.some((diagnostic) => diagnostic.code === "ICX248"),
    ).toBeTrue();
    expect(
      analyze(`housing Main {\n remote Storage via d5\n Storage.value()\n}\n${storage}`).diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX249",
      ),
    ).toBeTrue();
    expect(analyze("shared var value = 0").diagnostics.some((diagnostic) => diagnostic.code === "ICX245")).toBeTrue();
    expect(
      analyze("housing Main {\n if true {\n  shared var value = 0\n }\n}").diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX245",
      ),
    ).toBeTrue();
    expect(
      analyze("housing Main {\n shared var value in r0 = 0\n}").diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX245",
      ),
    ).toBeTrue();
  });

  test("shared ячейки резервируются до локальных и учитывают лимит", async () => {
    const source = `housing Main {
 remote Storage via d5
 var value = Storage.command
}
housing Storage {
 shared var command = 0
 var local = 1
}`;
    const result = await compile(source, { limits: { variableRegisters: 0, stackSize: 2 } });
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const storage = result.analysis.housings.find((housing) => housing.name === "Storage");
    expect(storage?.variables.find((symbol) => symbol.name === "command")?.location).toMatchObject({
      kind: "memory",
      address: 0,
    });
    expect(storage?.variables.find((symbol) => symbol.name === "local")?.location).toMatchObject({
      kind: "memory",
      address: 1,
    });

    const overflow = await compile("housing Storage {\n shared var value = 0\n}", { limits: { stackSize: 0 } });
    expect(overflow.diagnostics.some((diagnostic) => diagnostic.code === "ICX301")).toBeTrue();
  });
});
