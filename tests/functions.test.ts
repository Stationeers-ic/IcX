import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { analyze, compile, type CompileResult } from "../src/compiler";
import { formatIcx } from "../src/formatting/formatter";
import {
  completions,
  definition,
  documentSymbols,
  hover,
  references,
  rename,
  semanticTokens,
} from "../src/lsp/providers";
import { parse } from "../src/syntax/parser";
import { createHousing, execute, registerFor } from "./helpers";

function errors(result: CompileResult) {
  return result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
}

describe("IcX user functions", () => {
  test("обе формы функций и вложенный вызов исполняются", async () => {
    const source = `func add(a, b) {
 return a + b
}
func twice(value) begin
 return add(value, value)
end
var result = twice(2)`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toContain("move ra __icx_Main_call_return");
    expect(result.outputs[0]?.code).toContain("push ra");
    expect(result.outputs[0]?.code).toContain("pop ra");
    expect(result.outputs[0]?.code).toContain("j ra");
    expect(result.outputs[0]?.sourceMap).toHaveLength(result.outputs[0]!.lines.length);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(4);
  });

  test("поддерживает forward call, statement, повторные вызовы и результат по умолчанию", async () => {
    const source = `var calls = 0
tick()
tick()
var value = zero()
var implicit = empty()
func tick() {
 calls++
}
func zero() begin
 return
end
func empty() {
}`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "calls"))).toBe(2);
    expect(runner.realContext.chip.registers.get(registerFor(result, "value"))).toBe(0);
    expect(runner.realContext.chip.registers.get(registerFor(result, "implicit"))).toBe(0);
  });

  test("поддерживает spill основного кода и статическую память функции", async () => {
    const result = await compile(
      `func add(a, b) {
 return a + b
}
var result = add(2, 3)
var copy = result + 1`,
      { limits: { variableRegisters: 0, stackSize: 8 } },
    );
    expect(errors(result)).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    for (const [name, value] of [
      ["result", 5],
      ["copy", 6],
    ] as const) {
      const symbol = result.analysis.housings[0]!.variables.find((candidate) => candidate.name === name);
      if (symbol?.location?.kind !== "memory") throw new Error(`${name} must be in memory`);
      expect(runner.realContext.chip.memory.get(symbol.location.address)).toBe(value);
    }
  });

  test("сохраняет внешние и pinned-регистры между вызовами", async () => {
    const source = `var outer = 5
func addPinned(value) {
 var local in r13 = 3
 return outer + value + local
}
var first = addPinned(2)
var second = addPinned(4)
var result = outer * 10 + first + second`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    const code = result.outputs[0]!.code;
    expect(code).toContain("push r13");
    expect(code).toContain("pop r13");
    const runner = await execute(createHousing(code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "outer"))).toBe(5);
    expect(runner.realContext.chip.registers.get(registerFor(result, "first"))).toBe(10);
    expect(runner.realContext.chip.registers.get(registerFor(result, "second"))).toBe(12);
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(72);
    expect(runner.realContext.chip.registers.get(13)).toBe(0);
  });

  test("return в условиях использует общий epilogue", async () => {
    const source = `func normalize(value) {
 if value < 0 {
  return -1
 }
 if value == 0 {
  return
 }
 return value * 2
}
var negative = normalize(-3)
var zero = normalize(0)
var positive = normalize(4)
var result = negative * 100 + zero * 10 + positive`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "negative"))).toBe(-1);
    expect(runner.realContext.chip.registers.get(registerFor(result, "zero"))).toBe(0);
    expect(runner.realContext.chip.registers.get(registerFor(result, "positive"))).toBe(8);
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(-92);
  });

  test("вычисляет аргументы один раз слева направо", async () => {
    const source = `var current = 0
func next() {
 current++
 return current
}
func pair(a, b) {
 return a * 10 + b
}
var result = pair(next(), next())`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "current"))).toBe(2);
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(12);
  });

  test("функции разных housing имеют независимые имена и значения", async () => {
    const source = `housing First {
 func value() {
  return 1
 }
 var result = value()
}
housing Second {
 func value() {
  return 2
 }
 var result = value()
}`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    for (const [index, housing] of ["First", "Second"].entries()) {
      const runner = await execute(createHousing(result.outputs[index]!.code));
      expect(runner.realContext.chip.registers.get(registerFor(result, "result", housing))).toBe(index + 1);
    }
  });

  test("принимает параметры через пробелы", () => {
    const parsed = parse("func add(a b) {\n return a + b\n}");
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.ast.body[0]).toMatchObject({
      kind: "FunctionDeclaration",
      parameters: [{ name: "a" }, { name: "b" }],
    });
  });

  test("диагностирует неверную арность, return вне функции и вложенное объявление", () => {
    expect(
      analyze("func add(a, b) {\n return a + b\n}\nvar result = add(1)").diagnostics.some((d) => d.code === "ICX226"),
    ).toBeTrue();
    expect(analyze("return 1").diagnostics.some((d) => d.code === "ICX261")).toBeTrue();
    expect(analyze("func outer() {\n func inner() {\n }\n}").diagnostics.some((d) => d.code === "ICX260")).toBeTrue();
    expect(analyze("func same(a, a) {\n return a\n}").diagnostics.some((d) => d.code === "ICX203")).toBeTrue();
  });

  test("диагностирует прямую и взаимную рекурсию", () => {
    const direct = analyze("func recurse(value) {\n return recurse(value)\n}");
    expect(direct.diagnostics.some((d) => d.code === "ICX262")).toBeTrue();
    const mutual = analyze(`func first() {
 return second()
}
func second() {
 return first()
}`);
    expect(mutual.diagnostics.some((d) => d.code === "ICX262")).toBeTrue();
  });

  test("форматирует обе формы функций", () => {
    const source = "func add(a,b){\nreturn a+b\n}\nfunc zero()begin\nreturn\nend";
    const formatted = `func add(a, b) {
  return a + b
}
func zero() begin
  return
end`;
    expect(formatIcx(source)).toBe(formatted);
    expect(formatIcx(formatted)).toBe(formatted);
  });

  test("LSP связывает completion, hover, navigation, rename, symbols и tokens", async () => {
    const source = "func add(a, b) {\n return a + b\n}\nvar result = add(1, 2)";
    const document = TextDocument.create("file:///functions.icx", "icx", 1, source);
    const result = await compile(source);
    const position = { line: 3, character: 14 };
    expect(
      completions(document, { line: 3, character: 13 }, result).some(
        (item) => item.label === "add" && item.detail === "func add(a, b)",
      ),
    ).toBeTrue();
    expect(JSON.stringify(hover(document, position, result))).toContain("func add(a, b)");
    expect(definition(document, position, result)?.range.start.line).toBe(0);
    expect(references(document, position, result, true)).toHaveLength(2);
    expect(rename(document, position, "sum", result)?.changes?.[document.uri]).toHaveLength(2);
    expect(
      documentSymbols(document, result).some((symbol) => symbol.name === "add" && symbol.children?.length === 2),
    ).toBeTrue();
    expect(semanticTokens(document, result).data.length).toBeGreaterThan(0);
  });
});
