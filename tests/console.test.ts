import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compile } from "../src/compiler";
import { completions, hover } from "../src/lsp/providers";

function errors(result: Awaited<ReturnType<typeof compile>>) {
  return result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
}

describe("IcX debug console", () => {
  test("stores console events without generating IC10", async () => {
    const source = `var a = 555
debug.log("Message", a)
var values = [1, 2, 3]
debug.warn("Array", values, values[1], values.length)
debug.error("Sum", a + values[2])
debug.log()`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).not.toContain("debug");
    expect(result.outputs[0]?.consoleEvents.map((event) => event.level)).toEqual(["log", "warn", "error", "log"]);
    expect(result.outputs[0]?.consoleEvents[0]).toMatchObject({
      outputLine: 2,
      arguments: [
        { kind: "StringLiteral", value: "Message" },
        { kind: "Identifier", name: "a" },
      ],
    });
    expect(result.outputs[0]?.consoleEvents[1]?.outputLine).toBe(8);
    expect(result.outputs[0]?.consoleEvents[3]?.arguments).toEqual([]);
  });

  test("console-only program has an empty IC10 output", async () => {
    const result = await compile('debug.log("Message", 555)');
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe("");
    expect(result.outputs[0]?.consoleEvents).toHaveLength(1);
    expect(result.outputs[0]?.consoleEvents[0]?.outputLine).toBe(0);
  });

  test("accepts strings, arrays, devices and shared values", async () => {
    const source = `housing Main {
 remote Storage via d5
 debug.log("Text", [1, 2], d0, d0.On, Storage.value)
}
housing Storage {
 shared var value = 1
}`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.consoleEvents[0]?.arguments.map((argument) => argument.kind)).toEqual([
      "StringLiteral",
      "ArrayLiteral",
      "Identifier",
      "MemberExpression",
      "MemberExpression",
    ]);
  });

  test("rejects expression use, unknown methods and side effects", async () => {
    expect(
      (await compile('var value = debug.log("Message")')).diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX263",
      ),
    ).toBeTrue();
    expect(
      (await compile('debug.debug("Message")')).diagnostics.some((diagnostic) => diagnostic.code === "ICX264"),
    ).toBeTrue();
    expect(
      (await compile('var a = 0\ndebug.log("Message", a = 1)')).diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX265",
      ),
    ).toBeTrue();
    expect(
      (await compile("func value() {\n return 1\n}\ndebug.log(value())")).diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX265",
      ),
    ).toBeTrue();
  });

  test("stores resolved const values in debug events", async () => {
    const source = `use comment defines
const furnaceHash = HASH("StructureFurnace")
const packedText = STR("Hello")
const aaa = 4
housing Main {
 debug.log("furnaceHash", furnaceHash)
 debug.log("packedText", packedText)
}`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.consoleEvents[0]?.constants).toMatchObject({
      furnaceHash: "1947944864",
      packedText: "310939249775",
      aaa: "4",
    });
  });

  test("reserves debug and leaves console available as a device alias", async () => {
    for (const source of [
      "var debug = 1",
      "const debug = 1",
      "func debug() {\n}",
      "func value(debug) {\n}",
      "alias debug d0",
      "define debug 1",
      "housing debug {}",
    ]) {
      expect((await compile(source)).diagnostics.some((diagnostic) => diagnostic.code === "ICX268")).toBeTrue();
    }
    const device = await compile("alias console d0\nconsole.On(true)");
    expect(errors(device)).toEqual([]);
    expect(device.outputs[0]?.code).toBe("move r14 1\ns d0 On r14");
  });

  test("LSP completes console methods and explains no-codegen behavior", async () => {
    const source = 'var a = 555\ndebug.log("Message", a)';
    const document = TextDocument.create("file:///debug.icx", "icx", 1, source);
    const result = await compile(source);
    const items = completions(document, { line: 1, character: 8 }, result);
    expect(items.map((item) => item.label)).toEqual(["log", "warn", "error"]);
    expect(items.some((item) => item.label === "Pressure")).toBeFalse();
    const globalItems = completions(document, { line: 1, character: 1 }, result);
    expect(globalItems.some((item) => item.label === "debug")).toBeTrue();
    const documentation = hover(document, { line: 1, character: 8 }, result, "ru");
    expect(JSON.stringify(documentation)).toContain("Debug Console");
    expect(JSON.stringify(documentation)).toContain("Не создаёт инструкций IC10");
  });
});
