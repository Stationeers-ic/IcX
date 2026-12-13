import { describe, expect, test } from "bun:test";
import { INSTRUCTIONS } from "@stationeers-ic/ic10";
import { compile, parse } from "../src";

function operand(example: string, name: string, index: number): string {
  if (name === "str")
    return example.startsWith("alias ")
      ? `Alias${index}`
      : example.startsWith("define ")
        ? `CONST${index}`
        : `Label${index}`;
  if (name === "logicType") return "Setting";
  if (name === "logicSlotType") return "Quantity";
  if (name === "batchMode") return "Sum";
  if (name === "reagentMode") return "TotalContents";
  if (name === "deviceHash" || name === "nameHash" || name === "reagentHash")
    return `HASH("${name}")`;
  if (name === "int") return "1";
  const alternatives = name.split("|");
  if (alternatives.includes("d?")) return "d0";
  if (alternatives.includes("r?")) return `r${Math.min(index, 13)}`;
  if (alternatives.includes("num") || alternatives.includes("id")) return "1";
  return "1";
}

function validExample(example: string): string {
  const parts = example.split(/\s+/);
  return parts
    .map((part, index) => {
      if (index === 0) return part;
      const named = part.match(/^(\w+)\((.+)\)$/);
      if (named) return operand(example, named[2] ?? "num", index);
      return operand(example, part, index);
    })
    .join(" ");
}

describe("IC10 compatibility", () => {
  for (const [name, instruction] of Object.entries(INSTRUCTIONS)) {
    test(`accepts ${name} as raw IC10`, async () => {
      const source = validExample(instruction.example);
      const parsed = parse(source);
      expect(parsed.ast.body[0]?.kind).toBe("RawStatement");
      const result = await compile(source, { validate: false, locale: "en" });
      expect(
        result.diagnostics.filter(
          (diagnostic) => diagnostic.severity === "error",
        ),
      ).toEqual([]);
    });
  }

  test("preserves raw instruction and operand order", async () => {
    const source =
      "define LIMIT 10\nalias Sensor d0\nmain:\nmove r0 0\nl r1 Sensor Pressure\nadd r0 r0 1\nblt r0 LIMIT main\nyield";
    const result = await compile(source, { locale: "en" });
    expect(
      result.diagnostics.filter(
        (diagnostic) => diagnostic.severity === "error",
      ),
    ).toEqual([]);
    expect(result.outputs[0]?.code).toBe(
      "define LIMIT 10\nmain:\nmove r0 0\nl r1 d0 Pressure\nadd r0 r0 1\nblt r0 LIMIT main\nyield",
    );
  });
});
