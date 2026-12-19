import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compile } from "../src/compiler";
import { completions, definition, documentSymbols, hover, references, rename } from "../src/lsp/providers";
import { parse } from "../src/syntax/parser";

function errors(result: Awaited<ReturnType<typeof compile>>) {
  return result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
}

describe("IcX constants", () => {
  test("inlines constants in high-level and raw IC10 by default", async () => {
    const result = await compile("const a = 10\nvar b = a\nadd r0 a 2");
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe("move r0 10\nadd r0 10 2");
  });

  test("emits define and preserves names with use defines", async () => {
    const result = await compile("use defines\nconst a = 10\nvar b = a\nadd r0 a 2");
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe("define a 10\nmove r0 a\nadd r0 a 2");
  });

  test("folds expressions and earlier constant declarations", async () => {
    const source = `const base = 2
const factor = pow(base, 3) + 1
const enabled = true && false
var result = factor + enabled`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe("move r0 9\nmove r14 0\nadd r0 r0 r14");
  });

  test("supports HASH, STR, IC10 constants and special numbers", async () => {
    const source = `const hash = HASH("A")
const text = STR("A")
const color = Color.Red
const infinity = 1 / 0
var result = hash + text + color + infinity`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toContain("move r0");
    expect(result.outputs[0]?.code).toContain("pinf");
  });

  test("use defines applies to the entire housing regardless of directive position", async () => {
    const result = await compile("const a = 10\nvar b = a\nuse defines");
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe("define a 10\nmove r0 a");
  });

  test("emits global defines only into housings that use them", async () => {
    const source = `use defines
const shared = 10
const unused = 99
const next = shared + 5
housing First {
 var a = next
}
housing Second {
 var b = shared
 add r0 shared 1
}
housing Third {
 var c = 1
}`;
    const result = await compile(source);
    expect(errors(result)).toEqual([]);
    expect(result.outputs[0]?.code).toBe("define shared 10\ndefine next 15\nmove r0 next");
    expect(result.outputs[1]?.code).toBe("define shared 10\nmove r0 shared\nadd r0 shared 1");
    expect(result.outputs[2]?.code).toBe("move r0 1");
  });

  test("inlines global constants without emitting them and allows local shadowing", async () => {
    const inline = await compile(`const a = 10
housing First {
 var x = a
}
housing Second {
 var y = 1
}`);
    expect(errors(inline)).toEqual([]);
    expect(inline.outputs[0]?.code).toBe("move r0 10");
    expect(inline.outputs[1]?.code).toBe("move r0 1");

    const shadowed = await compile(`use defines
const a = 10
housing First {
 const a = 20
 var x = a
}
housing Second {
 var y = a
}`);
    expect(errors(shadowed)).toEqual([]);
    expect(shadowed.outputs[0]?.code).toBe("define a 20\nmove r0 a");
    expect(shadowed.outputs[1]?.code).toBe("define a 10\nmove r0 a");
  });

  test("diagnoses invalid declarations and nonconstant expressions", async () => {
    expect(parse("const a").diagnostics.some((diagnostic) => diagnostic.code === "ICX010")).toBeTrue();
    expect(
      (await compile("if true {\n const a = 1\n}")).diagnostics.some((diagnostic) => diagnostic.code === "ICX266"),
    ).toBeTrue();
    expect(
      (await compile("const a = rand()")).diagnostics.some((diagnostic) => diagnostic.code === "ICX267"),
    ).toBeTrue();
    expect(
      (await compile('const a = "text"')).diagnostics.some((diagnostic) => diagnostic.code === "ICX267"),
    ).toBeTrue();
    expect(
      (await compile("const a = 1\nconst a = 2")).diagnostics.some((diagnostic) => diagnostic.code === "ICX216"),
    ).toBeTrue();
    expect(
      (await compile("const a = 1\na = 2")).diagnostics.some((diagnostic) => diagnostic.code === "ICX214"),
    ).toBeTrue();
  });

  test("LSP resolves global constants across housings", async () => {
    const source = `use defines
const factor = 10
housing First {
 var a = factor
}
housing Second {
 var b = factor
}`;
    const document = TextDocument.create("file:///global-constants.icx", "icx", 1, source);
    const result = await compile(source);
    const position = { line: 6, character: 9 };
    expect(completions(document, position, result).some((item) => item.label === "factor")).toBeTrue();
    expect(definition(document, position, result)?.range.start.line).toBe(1);
    expect(references(document, position, result, true)).toHaveLength(3);
    expect(rename(document, position, "scale", result)?.changes?.[document.uri]).toHaveLength(3);
    expect(
      documentSymbols(document, result).some((symbol) => symbol.name === "factor" && symbol.detail === "10"),
    ).toBeTrue();
  });

  test("LSP resolves constant completion, hover and edits", async () => {
    const source = "const factor = 10\nvar result = factor + 5";
    const document = TextDocument.create("file:///constants.icx", "icx", 1, source);
    const result = await compile(source);
    const position = { line: 1, character: 15 };
    expect(
      completions(document, { line: 1, character: 15 }, result).some(
        (item) => item.label === "factor" && item.detail === "10",
      ),
    ).toBeTrue();
    expect(JSON.stringify(hover(document, position, result))).toContain("10");
    expect(definition(document, position, result)?.range.start.line).toBe(0);
    expect(references(document, position, result, true)).toHaveLength(2);
    expect(rename(document, position, "scale", result)?.changes?.[document.uri]).toHaveLength(2);
    expect(
      documentSymbols(document, result).some((symbol) => symbol.name === "factor" && symbol.detail === "10"),
    ).toBeTrue();
  });
});
