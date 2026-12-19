import { describe, expect, test } from "bun:test";
import { Network, StructureActiveVent } from "@stationeers-ic/ic10";
import { compile } from "../src/compiler";
import { createHousing, execute, registerFor } from "./helpers";

function errors(result: Awaited<ReturnType<typeof compile>>) {
  return result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
}

describe("IcX batch device access", () => {
  test("compiles prefab and named reads and writes", async () => {
    const program = `var average = batch("StructureFurnace").read(Average, Temperature)
var total = batch("StructureFurnace").read(Sum, Temperature)
batch("StructureFurnace").write(Activate, 1)
var named = batch("StructureFurnace", "Furnace").read(Average, Temperature)
batch("StructureFurnace", "Furnace").write(Activate, 1)
debug.log(average, total, named)`;
    const result = await compile(program);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe(`lb r0 HASH("StructureFurnace") Temperature Average
lb r1 HASH("StructureFurnace") Temperature Sum
sb HASH("StructureFurnace") Activate 1
lbn r2 HASH("StructureFurnace") HASH("Furnace") Temperature Average
sbn HASH("StructureFurnace") HASH("Furnace") Activate 1`);
  });

  test("accepts constants, variables, registers and numeric operands", async () => {
    const constants = await compile(`use comment defines alias
const furnaceHash = HASH("StructureCircuitHousingCompact")
const furnaceName = HASH("Furnace")
const packedText = STR("Hello")
const aaa = 4
housing Main {
 debug.log("Acceleration", LogicType.Acceleration)
 debug.log("packedText", packedText)
 batch(furnaceHash, "Furnace").write(On, 1)
 batch("StructureCircuitHousingCompact", furnaceName).write(On, 1)
}`);
    expect(errors(constants)).toEqual([]);
    expect(constants.outputs[0]?.code).toBe(`define furnaceHash 2037291645
define furnaceName -2085733260
define packedText 310939249775
sbn furnaceHash HASH("Furnace") On 1
sbn HASH("StructureCircuitHousingCompact") furnaceName On 1`);

    const variables = await compile(`var prefab = HASH("StructureActiveVent")
var name = HASH("Vent")
var mode = LogicBatchMethod.Sum
var logic = LogicType.On
var result = batch(prefab, name).read(mode, logic)
batch(prefab, name).write(logic, 1)
var numeric = batch(235638270, HASH("Vent")).read(1, LogicType.On)
batch(235638270, HASH("Vent")).write(LogicType.On, 1)
add r4 result numeric`);
    expect(errors(variables)).toEqual([]);
    expect(variables.outputs[0]?.code).toContain("lbn r4 r0 r1 r3 r2");
    expect(variables.outputs[0]?.code).toContain("sbn r0 r1 r3 1");
    expect(variables.outputs[0]?.code).toContain('lbn r5 235638270 HASH("Vent") LogicType.On 1');
    expect(variables.outputs[0]?.code).toContain('sbn 235638270 HASH("Vent") LogicType.On 1');
  });

  test("executes batch aggregation and named writes", async () => {
    const program = `var total = batch("StructureActiveVent").read(Sum, On)
var average = batch("StructureActiveVent", "Vent").read(Average, On)
batch("StructureActiveVent", "Vent").write(On, 1)
add r3 total average`;
    const result = await compile(program);
    expect(errors(result)).toEqual([]);
    const network = new Network();
    const housing = createHousing(result.outputs[0]!.code, network);
    const first = new StructureActiveVent({ network, name: "Vent" });
    const second = new StructureActiveVent({ network, name: "Vent" });
    first.props?.forceWrite("On", 2);
    second.props?.forceWrite("On", 4);
    const runner = await execute(housing);
    expect(runner.realContext.chip.registers.get(registerFor(result, "total"))).toBe(6);
    expect(runner.realContext.chip.registers.get(registerFor(result, "average"))).toBe(3);
    expect(first.props?.forceRead("On")).toBe(1);
    expect(second.props?.forceRead("On")).toBe(1);
  });

  test("evaluates dynamic operands safely when variables use memory", async () => {
    const program = `var prefab = HASH("StructureActiveVent")
var name = HASH("Vent")
var mode = LogicBatchMethod.Sum
var logic = LogicType.On
var total = batch(prefab, name).read(mode, logic)
batch(prefab, name).write(logic, 1)
var after = batch(prefab, name).read(mode, logic)
debug.log(total, after)`;
    const result = await compile(program, { limits: { variableRegisters: 0 } });
    expect(errors(result)).toEqual([]);
    const network = new Network();
    const housing = createHousing(result.outputs[0]!.code, network);
    const first = new StructureActiveVent({ network, name: "Vent" });
    const second = new StructureActiveVent({ network, name: "Vent" });
    first.props?.forceWrite("On", 2);
    second.props?.forceWrite("On", 4);
    const runner = await execute(housing);
    const valueAt = (name: string) => {
      const symbol = result.analysis.housings[0]?.variables.find((candidate) => candidate.name === name);
      if (symbol?.location?.kind !== "memory") throw new Error(`${name} is not in memory`);
      return runner.realContext.chip.memory.get(symbol.location.address);
    };
    expect(valueAt("total")).toBe(6);
    expect(valueAt("after")).toBe(2);
    expect(first.props?.forceRead("On")).toBe(1);
    expect(second.props?.forceRead("On")).toBe(1);
  });

  test("diagnoses invalid targets, modes, methods and write expressions", async () => {
    expect(
      (await compile("var x = batch().read(Average, On)")).diagnostics.some((d) => d.code === "ICX269"),
    ).toBeTrue();
    expect(
      (await compile('var x = batch("StructureFurnace").read(Median, Temperature)')).diagnostics.some(
        (d) => d.code === "ICX271",
      ),
    ).toBeTrue();
    expect(
      (await compile('batch("StructureFurnace").delete(On)')).diagnostics.some((d) => d.code === "ICX270"),
    ).toBeTrue();
    expect(
      (await compile('var x = batch("StructureFurnace").write(On, 1)')).diagnostics.some((d) => d.code === "ICX272"),
    ).toBeTrue();
  });
});
