import { describe, expect, test } from "bun:test";
import { Network } from "@stationeers-ic/ic10";
import { analyze, compile } from "../src/compiler";
import { createHousing, execute, registerFor } from "./helpers";

function errors(result: Awaited<ReturnType<typeof compile>>) {
  return result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
}

function codes(source: string): string[] {
  return analyze(source).diagnostics.map((diagnostic) => diagnostic.code);
}

describe("IcX network access and checks", () => {
  test("compiles static channels, aliases, indirect devices and discovery", async () => {
    const result = await compile(`const port = 0
alias cable d0
var request = network(db, port).read(3)
network(cable, 0).write(3, 42)
var indirect = network(dr2, 0).device(1)
debug.log(request, indirect)`);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe(`l r0 db:0 Channel3
s d0:0 Channel3 42
get r1 dr2:0 1`);
  });

  test("resolves network aliases even when aliases are retained", async () => {
    const result = await compile(`use alias
alias cable d0
var value = network(cable, 0).read(0)
debug.log(value)`);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe("alias cable d0\nl r0 d0:0 Channel0");
  });

  test("supports dynamic channels and device checks", async () => {
    const result = await compile(`var channel = 2
network(db, 0).write(channel, 42)
var value = network(db, 0).read(channel)
var valid = network(db, 0).isValid(channel)
var found = network(db, 0).hasDevice(value)
var connected = isConnected(db)
var readable = canRead(db, Setting)
var writable = canWrite(db, LogicType.Setting)
var missing = isNaN(value)
var numeric = isNumber(value)
debug.log(value, valid, found, connected, readable, writable, missing, numeric)`);
    expect(errors(result)).toEqual([]);
    const code = result.outputs[0]!.code;
    expect(code).toContain("add r12 r12 LogicType.Channel0\ns db:0 r12 42");
    expect(code).toContain("l r1 db:0 r12");
    expect(code).toContain("snanz r2 r2");
    expect(code).toContain("get r3 db:0 r1\nsne r3 r3 -1");
    expect(code).toContain("sdse r4 db");
    expect(code).toContain("bdnvl db LogicType.Setting");
    expect(code).toContain("bdnvs db LogicType.Setting");
    expect(code).toContain("snan r7 r1");
    expect(code).toContain("snanz r8 r1");
  });

  test("executes channel IO and predicates with spilled variables", async () => {
    const result = await compile(
      `var channel = 2
var input = 40
network(db, 0).write(channel, input + 2)
var value = network(db, 0).read(channel)
var valid = network(db, 0).isValid(channel)
network(db, 0).write(7, 0 / 0)
var missing = network(db, 0).isValid(7)
var connected = isConnected(db)
var nanValue = isNaN(0 / 0)
var numberValue = isNumber(value)
debug.log(value, valid, missing, connected, nanValue, numberValue)`,
      { limits: { variableRegisters: 0 } },
    );
    expect(errors(result)).toEqual([]);
    const network = new Network();
    const housing = createHousing(result.outputs[0]!.code, network);
    housing.ports.setNetwork(0, network);
    const runner = await execute(housing);
    const valueAt = (name: string) => {
      const symbol = result.analysis.housings[0]?.variables.find((candidate) => candidate.name === name);
      if (symbol?.location?.kind !== "memory") throw new Error(`${name} is not in memory`);
      return runner.realContext.chip.memory.get(symbol.location.address);
    };
    expect(valueAt("value")).toBe(42);
    expect(valueAt("valid")).toBe(1);
    expect(valueAt("missing")).toBe(0);
    expect(valueAt("connected")).toBe(1);
    expect(valueAt("nanValue")).toBe(1);
    expect(valueAt("numberValue")).toBe(1);
  });

  test("executes device presence and numeric checks in conditions", async () => {
    const result = await compile(`var result = 0
if isConnected(db) && isNumber(5) && !isNaN(5) {
 result = 1
}
if isConnected(d0) {
 result = 2
}
debug.log(result)`);
    expect(errors(result)).toEqual([]);
    const runner = await execute(createHousing(result.outputs[0]!.code));
    expect(runner.realContext.chip.registers.get(registerFor(result, "result"))).toBe(1);
  });

  test("diagnoses invalid targets, ports, channels, methods and predicates", () => {
    expect(codes("var x = network().read(0)")).toContain("ICX273");
    expect(codes("var x = network(unknown, 0).read(0)")).toContain("ICX273");
    expect(codes("var port = 0\nvar x = network(db, port).read(0)")).toContain("ICX274");
    expect(codes("var x = network(db, -1).read(0)")).toContain("ICX274");
    expect(codes("var x = network(db, 0).raed(0)")).toContain("ICX275");
    expect(codes("var x = network(db, 0).write(0, 1)")).toContain("ICX276");
    expect(codes("var x = network(db, 0).read(8)")).toContain("ICX277");
    expect(codes("var x = network(db, 0).read(-1)")).toContain("ICX277");
    expect(codes("var x = isConnected(1)")).toContain("ICX278");
    expect(codes("var x = isNaN()")).toContain("ICX226");
    expect(codes("var x = canRead(d0)")).toContain("ICX226");
    expect(codes("var channel = 2\nvar x = network(db, 0).read(channel)")).not.toContain("ICX277");
  });
});
