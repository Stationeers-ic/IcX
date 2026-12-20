import { describe, expect, test } from "bun:test";
import { compile, IcX } from "../src/index";

describe("IC10 memory usage", () => {
  test("считает итоговые строки и пользовательские регистры, включая raw IC10", async () => {
    const result = await compile("use comment\nvar a = 1\nmove r7 a # r12 r14", { validate: false });
    expect(result.outputs[0]?.code).toBe("move r0 1\nmove r7 r0 # r12 r14");
    expect(result.outputs[0]?.memUsage).toEqual({
      lines: { used: 2, limit: 128, remaining: 126 },
      registers: { used: 2, limit: 14, remaining: 12 },
      stack: { used: 0, limit: 512, remaining: 512 },
    });
  });

  test("считает локальные переменные и массивы в статическом стеке", async () => {
    const result = await compile("var a = 1\nvar values = [2, 3]", {
      validate: false,
      limits: { variableRegisters: 0, stackSize: 8 },
    });
    expect(result.outputs[0]?.code).toStartWith("move sp 3\n");
    expect(result.outputs[0]?.memUsage.stack).toEqual({ used: 3, limit: 8, remaining: 5 });
    expect(result.outputs[0]?.memUsage.registers).toEqual({ used: 0, limit: 0, remaining: 0 });
  });

  test("считает стек каждого housing при remote spill", async () => {
    const source = `housing Main {
 remote Storage via d5
 var a = 1
 var b = 2
 var c = a + b
}
housing Storage {
}`;
    const result = await compile(source, {
      validate: false,
      limits: { variableRegisters: 0, stackSize: 2 },
    });
    expect(result.outputs[0]?.name).toBe("Main");
    expect(result.outputs[0]?.memUsage.stack).toEqual({ used: 2, limit: 2, remaining: 0 });
    expect(result.outputs[1]?.name).toBe("Storage");
    expect(result.outputs[1]?.memUsage.stack).toEqual({ used: 1, limit: 2, remaining: 1 });
  });

  test("использует внешние лимиты и показывает отрицательный остаток", async () => {
    const result = await compile("var a = 1\nvar b = a + 2", {
      validate: false,
      limits: { maxLines: 1, variableRegisters: 1, stackSize: 1 },
    });
    const usage = result.outputs[0]?.memUsage;
    expect(usage?.lines.limit).toBe(1);
    expect(usage?.lines.remaining).toBe(1 - usage!.lines.used);
    expect(usage?.lines.remaining).toBeLessThan(0);
    expect(usage?.registers).toEqual({ used: 1, limit: 1, remaining: 0 });
    expect(usage?.stack).toEqual({ used: 1, limit: 1, remaining: 0 });
  });
});

describe("IcX object API", () => {
  test("компилирует и возвращает код, статистику и полный результат", async () => {
    const icx = new IcX("var a = 1", { validate: false });
    expect(() => icx.getIc10()).toThrow("call compile() first");
    expect(() => icx.getMemUsage()).toThrow("call compile() first");
    expect(() => icx.getResult()).toThrow("call compile() first");

    expect(await icx.compile()).toBe(icx);
    expect(icx.getIc10()).toBe("move r0 1");
    expect(icx.getMemUsage()).toEqual({
      lines: { used: 1, limit: 128, remaining: 127 },
      registers: { used: 1, limit: 14, remaining: 13 },
      stack: { used: 0, limit: 512, remaining: 512 },
    });
    expect(icx.getResult().outputs[0]?.memUsage).toBe(icx.getMemUsage());
    expect(icx.getIc10("Missing")).toBeUndefined();
    expect(icx.getMemUsage("Missing")).toBeUndefined();
  });

  test("выбирает output по имени housing", async () => {
    const icx = await new IcX("housing First {\n var a = 1\n}\nhousing Second {\n var b = 2\n}", {
      validate: false,
    }).compile();
    expect(icx.getIc10()).toBe("move r0 1");
    expect(icx.getIc10("Second")).toBe("move r0 2");
    expect(icx.getMemUsage("Second")?.registers.used).toBe(1);
  });
});
