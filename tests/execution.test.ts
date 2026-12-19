import { describe, expect, test } from "bun:test";
import { Network, StructureActiveVent, StructureGasSensor } from "@stationeers-ic/ic10";
import { compile } from "../src/compiler";
import { createHousing, execute, registerFor } from "./helpers";

describe("IcX execution", () => {
  test("арифметика, if, while и for исполняются в IC10", async () => {
    const source = `var a = 2
var b = 3
var c = (a + b) * 4
if c == 20 {
 c += 2
} else {
 c = 0
}
while c > 0 {
 c--
}
for var i = 0; i < 3; i++ {
 c += 2
}`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "c"))).toBe(6);
  });

  test("глубокое правое подвыражение сохраняет левый операнд", async () => {
    const result = await compile("var value = 1 + 2 * 3");
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "value"))).toBe(7);
  });

  test("&& выполняет short-circuit", async () => {
    const source = `var x = 0
var y = 1
if x && (y = 2) {
 y = 3
}`;
    const result = await compile(source);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "y"))).toBe(1);
  });

  test("else if, break, continue и for/endfor", async () => {
    const source = `var x = 2
var y = 0
if x == 1
 y = 1
else if x == 2
 y = 2
else
 y = 3
endif
var i = 0
var sum = 0
while i < 6 {
 i++
 if i == 2 {
  continue
 }
 if i == 5 {
  break
 }
 sum += i
}
for var j = 0; j < 3; j++
 sum++
endfor`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "y"))).toBe(2);
    expect(runner.realContext.chip.registers.get(registerFor(result, "sum"))).toBe(11);
  });

  test("двух- и трёхаргументные функции сохраняют аргументы", async () => {
    const source = `var a = pow(2, 1 + 2)
var b = clamp(5, 0, 3)
var c = 1 + clamp(5, 0, 3)
var d = lerp(0, 10, 0.5)
var sum = a + b + c + d`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "a"))).toBe(8);
    expect(runner.realContext.chip.registers.get(registerFor(result, "b"))).toBe(3);
    expect(runner.realContext.chip.registers.get(registerFor(result, "c"))).toBe(4);
    expect(runner.realContext.chip.registers.get(registerFor(result, "d"))).toBe(5);
    expect(runner.realContext.chip.registers.get(registerFor(result, "sum"))).toBe(20);
  });

  test("prefix и postfix возвращают новое и прежнее значение", async () => {
    const source = `var x = 1
var previous = x++
var current = ++x
var result = previous * 10 + current`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "x"))).toBe(3);
    expect(runner.realContext.chip.registers.get(registerFor(result, "previous"))).toBe(1);
    expect(runner.realContext.chip.registers.get(registerFor(result, "current"))).toBe(3);
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(13);
  });

  test("postfix сохраняет прежнее значение spill-переменной", async () => {
    const source = `var x = 1
var previous = x++
var current = ++x
var result = previous * 10 + current`;
    const result = await compile(source, { limits: { variableRegisters: 0, stackSize: 8 } });
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    const resultSymbol = result.analysis.housings[0]!.variables.find((symbol) => symbol.name === "result");
    if (resultSymbol?.location?.kind !== "memory") throw new Error("result must be in memory");
    expect(runner.realContext.chip.memory.get(resultSymbol.location.address)).toBe(13);
  });

  test("postfix и prefix работают со свойством устройства", async () => {
    const source = `d1.On = 4
var previous = d1.On++
var current = ++d1.On
var result = previous * 10 + current`;
    const result = await compile(source);
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const network = new Network();
    const housing = createHousing(result.outputs[0]!.code, network);
    const vent = new StructureActiveVent({ network });
    housing.connectDevices(1, vent);
    const runner = await execute(housing);
    expect(runner.realContext.chip.registers.get(registerFor(result, "previous"))).toBe(4);
    expect(runner.realContext.chip.registers.get(registerFor(result, "current"))).toBe(6);
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(46);
    expect(vent.props?.forceRead("On")).toBe(6);
  });

  test("чтение и запись свойств устройств", async () => {
    const source = `use alias
alias sensor d0
alias vent d1
var value = sensor.Pressure * 10 + 2
vent.Open()
vent.On = value`;
    const result = await compile(source);
    const network = new Network();
    const housing = createHousing(result.outputs[0]!.code, network);
    const sensor = new StructureGasSensor({ network });
    const vent = new StructureActiveVent({ network });
    sensor.props?.forceWrite("Pressure", 12.5);
    housing.connectDevices(0, sensor);
    housing.connectDevices(1, vent);
    await execute(housing);
    expect(vent.props?.forceRead("Open")).toBe(1);
    expect(vent.props?.forceRead("On")).toBe(127);
  });
});
