import { describe, expect, test } from "bun:test";
import { compile } from "../src/compiler";
import { parse } from "../src/syntax/parser";

describe("IcX parser and golden output", () => {
  test("смешанный пример компилируется без лишних строк", async () => {
    const source = `use alias
var a =0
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
    expect(result.outputs[0]?.code).toContain("mul r0 r0 10");
    expect(result.outputs[0]?.code).toContain("s d0 Activate 1");
    expect(result.outputs[0]?.code).toContain("s d0 On r0");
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
    expect(result.outputs[0]?.code).toContain("bge r0 2");
    expect(result.outputs[0]?.code).toContain("bge r1 2");
    expect(result.outputs[0]?.code).not.toContain("__icx_");
  });

  test("raw IC10 использует имя переменной как регистр", async () => {
    const result = await compile("var a in r3 = 1\nadd a a 2");
    expect(result.outputs[0]?.code).toBe("move r3 1\nadd r3 r3 2");
  });

  test("незакрытый блок даёт исходную диагностику", () => {
    const parsed = parse("while true\n var a = 1");
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "ICX002")).toBeTrue();
  });

  test("без директив заменяет alias пином и удаляет комментарии", async () => {
    const source = `alias furnace d0
# controller
var temperature = furnace.Temperature # read
l r1 furnace Temperature
furnace.On = true`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toBe(`l r0 d0 Temperature
l r1 d0 Temperature
s d0 On 1`);
  });

  test("use alias сохраняет alias без добавления комментариев", async () => {
    const source = `use alias
alias furnace d0 # furnace pin
var temperature = furnace.Temperature`;
    const result = await compile(source);
    expect(result.outputs[0]?.code).toBe("alias furnace d0\nl r0 furnace Temperature");
  });

  test("use comment добавляет подключения и переносит комментарии", async () => {
    const source = `use alias
use comment
# Main controller
alias furnace d0 # Furnace pin
var temperature = furnace.Temperature # Read temperature
furnace.On = true`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toBe(`# Device connections:
# d0: furnace
# Main controller
alias furnace d0 # Furnace pin
l r0 furnace Temperature # Read temperature
s furnace On 1`);
  });

  test("use alias применяется к remote-подключению", async () => {
    const source = `use alias
housing Main {
 alias storage d5
 remote Storage via storage
 var received = Storage.value
}
housing Storage {
 shared var value = 1
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toContain("get r0 storage 0");
    expect(result.outputs[0]?.code).not.toContain("alias Storage d5");
  });

  test("use alias создаёт alias для прямых remote-подключений", async () => {
    const source = `use alias
housing Main {
 remote Storage via d5
 remote Storage2 via d4
 Storage.command = 20
 var received = Storage2.response
}
housing Storage {
 shared var command = 0
}
housing Storage2 {
 shared var response = 0
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const code = result.outputs[0]?.code;
    expect(code).toStartWith("alias Storage d5\nalias Storage2 d4\n");
    expect(code).toContain("put Storage 0 20");
    expect(code).toContain("get r0 Storage2 0");
  });

  test("remote spill тоже использует автоматический alias", async () => {
    const source = `use alias
housing Main {
 remote Storage via d5
 var a = 1
 var b = 2
}
housing Storage {
}`;
    const result = await compile(source, { limits: { variableRegisters: 0, stackSize: 1 } });
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toStartWith("alias Storage d5\n");
    expect(result.outputs[0]?.code).toContain("put Storage 0 r14");
  });

  test("use принимает несколько директив в одной строке", async () => {
    const result = await compile("use comment defines\nconst value = 4\nvar copy = value # comment");
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(result.outputs[0]?.code).toBe("define value 4\nmove r0 value # comment");
  });

  test("неизвестная use-директива даёт отдельную диагностику", () => {
    const parsed = parse("use labels");
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "ICX007")).toBeTrue();
  });
});
