import { describe, expect, test } from "bun:test";
import { analyze } from "../src/compiler";

function codes(source: string): string[] {
  return analyze(source).diagnostics.map((diagnostic) => diagnostic.code);
}

describe("IcX static and semantic analysis", () => {
  test("проверяет арность встроенных функций", () => {
    expect(codes("var value = pow(2)")).toContain("ICX226");
  });

  test("запрещает числовое использование устройств и строк", () => {
    expect(codes("var value = d0")).toContain("ICX238");
    expect(codes('var value = "text"')).toContain("ICX239");
    expect(codes('var value = 1 + "text"')).toContain("ICX236");
  });

  test("предупреждает о нулевом делителе", () => {
    expect(codes("var input = 10\nvar value = input / 0")).toContain("ICX235");
  });

  test("находит неиспользуемые и скрывающие переменные", () => {
    const result = analyze("var value = 1\nif true {\n var value = 2\n}");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "ICX230")).toBeTrue();
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "ICX231")).toBeTrue();
  });

  test("находит недостижимый код", () => {
    expect(codes("while true {\n yield\n break\n var value = 1\n}")).toContain("ICX232");
  });

  test("проверяет границу тика в бесконечном цикле", () => {
    expect(codes("while true {\n var value = 1\n}")).toContain("ICX234");
    expect(codes("while true {\n yield\n}")).not.toContain("ICX234");
    expect(codes("housing Main loop {\n var value = 1\n}")).toContain("ICX234");
    expect(codes("housing Main loop {\n yield\n continue\n}")).not.toContain("ICX204");
  });
});
