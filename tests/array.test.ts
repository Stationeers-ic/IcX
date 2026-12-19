import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { analyze, compile } from "../src/compiler";
import { formatIcx } from "../src/formatting/formatter";
import { completions, rename } from "../src/lsp/providers";
import { createHousing, execute, registerFor } from "./helpers";

function errorCodes(source: string): string[] {
  return analyze(source)
    .diagnostics.filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => diagnostic.code);
}

describe("IcX arrays", () => {
  test("читает и изменяет элементы по динамическому индексу", async () => {
    const source = `var values = [10, 20, 30]
var index = 1
var selected = values[index]
values[index + 1] = selected + values.length
values[0] += 5
values[2]++
var result = values[0] + values[1] + values[2] + values.length`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(62);
  });

  test("prefix и postfix сохраняют значение элемента и результат выражения", async () => {
    const source = `var values = [5]
var index = 0
var previous = values[index]++
var current = ++values[index]
var result = previous * 100 + current * 10 + values[0]`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "previous"))).toBe(5);
    expect(runner.realContext.chip.registers.get(registerFor(result, "current"))).toBe(7);
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(577);
  });

  test("итерирует вперёд с break/continue и назад", async () => {
    const source = `var values = [1, 2, 3, 4]
var sum = 0
var backwards = 0
for value in values
 if value == 2 {
  continue
 }
 if value == 4 {
  break
 }
 sum += value
endfor
for value in reverse values {
 backwards = backwards * 10 + value
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "sum"))).toBe(4);
    expect(runner.realContext.chip.registers.get(registerFor(result, "backwards"))).toBe(4321);
  });

  test("вложенные циклы сохраняют независимые индексы и значения", async () => {
    const source = `var left = [1, 2]
var right = [3, 4]
var sum = 0
for a in left {
 for b in right {
  sum += a * b
 }
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "sum"))).toBe(21);
  });

  test("индексные выражения работают при spill всех переменных", async () => {
    const source = `var values = [2, 3]
var result = values[0] + values[1]
values[0] = result * 2
var final = values[0]`;
    const result = await compile(source, { limits: { variableRegisters: 0, stackSize: 16 } });
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    const final = result.analysis.housings[0]!.variables.find((symbol) => symbol.name === "final");
    expect(final?.location?.kind).toBe("memory");
    if (final?.location?.kind !== "memory") throw new Error("final must be in memory");
    expect(runner.realContext.chip.memory.get(final.location.address)).toBe(10);
  });

  test("диагностирует неверные операции и границы", () => {
    expect(errorCodes("var values = [1, 2]\nvar result = values[2]")).toContain("ICX259");
    expect(errorCodes("var values = [1]\nvar result = values[-1]")).toContain("ICX259");
    expect(errorCodes("var value = 1\nvar result = value[0]")).toContain("ICX258");
    expect(errorCodes("var value = 1\nfor item in value {\n}")).toContain("ICX253");
    expect(errorCodes("var values in r0 = [1]")).toContain("ICX251");
    expect(errorCodes("var values = [1]\nvalues = 2")).toContain("ICX257");
    expect(errorCodes("var values = [1]\nvalues.length = 2")).toContain("ICX255");
    expect(errorCodes("var values = []")).toContain("ICX250");
  });

  test("форматтер сохраняет синтаксис массивов и for-in", async () => {
    const source = `var values=[1,2,-3]
for value in reverse values{
values[0]+=value
}`;
    const formatted = `var values = [1, 2, -3]
for value in reverse values {
  values[0] += value
}`;
    expect(formatIcx(source)).toBe(formatted);
    expect(formatIcx(formatted)).toBe(formatted);
    expect((await compile(formatted)).diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });

  test("LSP предлагает length и переименовывает переменную цикла", async () => {
    const source = `var values = [1, 2]
var size = values.length
for value in values {
 values[0] += value
}`;
    const document = TextDocument.create("file:///array.icx", "icx", 1, source);
    const result = await compile(source);
    const items = completions(document, { line: 1, character: 20 }, result);
    expect(items.map((item) => item.label)).toEqual(["length"]);
    const edits = rename(document, { line: 3, character: 15 }, "element", result)?.changes?.[document.uri];
    expect(edits).toHaveLength(2);
    expect(edits?.every((edit) => edit.newText === "element")).toBeTrue();
  });
});
