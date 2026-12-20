import { describe, expect, test } from "bun:test";
import { compile } from "../src/compiler";
import { formatIcx } from "../src/formatting/formatter";
import { createHousing, execute, registerFor } from "./helpers";

describe("IcX optimized code generation", () => {
  test("инициализирует локальный массив через push", async () => {
    const result = await compile("var a = 30\nvar values = [10, 20, a]");
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toBe("move sp 0\nmove r0 30\npush 10\npush 20\npush r0");

    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.memory.toArray().slice(0, 3)).toEqual([10, 20, 30]);
    expect(runner.realContext.chip.registers.get(16)).toBe(3);
  });

  test("if без else использует числовой выход без метки", async () => {
    const result = await compile("var a = 0\nif a {\n a = 1\n}");
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toBe("move r0 0\nbeqz r0 3\nmove r0 1");
    expect(result.outputs[0]?.sourceMap).toHaveLength(3);
  });

  test("while true не генерирует условие и метки", async () => {
    const source = `var a = 0
while true {
 a++
 yield
 if a == 3 {
  break
 }
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toBe("move r0 0\nadd r0 r0 1\nyield\nbne r0 3 5\nj 6\nj 1");

    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "a"))).toBe(3);
  });

  test("housing loop повторяет тело и поддерживает break", async () => {
    const source = `housing Main loop {
  add r0 r0 1
  yield
  if r0 == 3 {
    break
  }
}`;
    expect(formatIcx(source)).toBe(source);
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toBe("add r0 r0 1\nyield\nbne r0 3 4\nj 5\nj 0");

    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(0)).toBe(3);
  });

  test("арифметика и сравнения используют прямые операнды", async () => {
    const source = `var a = 2
var b = 3
b = a + b
if b == 5 {
 a = 7
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toBe("move r0 2\nmove r1 3\nadd r1 r0 r1\nbne r1 5 5\nmove r0 7");

    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "a"))).toBe(7);
    expect(runner.realContext.chip.registers.get(registerFor(result, "b"))).toBe(5);
  });
});
