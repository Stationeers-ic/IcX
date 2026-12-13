import { describe, expect, test } from "bun:test";
import { compile } from "../src/compiler";
import { parse } from "../src/syntax/parser";

describe("IcX parser and golden output", () => {
	test("смешанный пример компилируется без лишних строк", async () => {
		const source = `var a =0
alias furnace d0

if true 
  var a = 1
endif`;
		const result = await compile(source);
		expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
		expect(result.outputs[0]?.code).toBe("move r0 0\nalias furnace d0\nmove r0 1");
	});

	test("одиночный файл использует имя исходника для выходного IC10", async () => {
		const result = await compile("var a = 1", { sourceName: "simplified_filtration.icx" });
		expect(result.outputs[0]?.name).toBe("simplified_filtration");
		expect(result.outputs[0]?.fileName).toBe("simplified_filtration.ic10");
	});

	test("формулы и команды устройств", async () => {
		const result = await compile("var value = d0.Pressure * 10 + 2\nd0.Activate()\nd0.On = value");
		expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
		expect(result.outputs[0]?.code).toContain("l r0 d0 Pressure");
		expect(result.outputs[0]?.code).toContain("mul r0 r0 r14");
		expect(result.outputs[0]?.code).toContain("s d0 Activate 1");
		expect(result.outputs[0]?.code).toContain("s d0 On r14");
	});

	test("обе формы блоков создают корректные переходы", async () => {
		const source = `var a = 0
if a < 2 {
 a = 3
} else {
 a = 4
}
while a > 0
 a--
endwhile
for var i = 0; i < 2; i++ {
 a += i
}`;
		const result = await compile(source);
		expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
		expect(result.outputs[0]?.code).toContain("bge r14 r15");
		expect(result.outputs[0]?.code).toContain("for_start");
	});

	test("raw IC10 использует имя переменной как регистр", async () => {
		const result = await compile("var a in r3 = 1\nadd a a 2");
		expect(result.outputs[0]?.code).toBe("move r3 1\nadd r3 r3 2");
	});

	test("незакрытый блок даёт исходную диагностику", () => {
		const parsed = parse("while true\n var a = 1");
		expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "ICX002")).toBeTrue();
	});
});
