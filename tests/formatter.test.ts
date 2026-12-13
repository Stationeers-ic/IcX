import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compile } from "../src/compiler";
import { formatIcx } from "../src/formatting/formatter";
import { formatting } from "../src/lsp/providers";

describe("IcX formatter", () => {
	test("форматирует вложенные блоки, выражения и оба стиля циклов", async () => {
		const source = `var a=0
if(a<2){
var b=d0.Pressure*10+2
if b>=100{
d0.Setting(b)
}else{
d0.Activate()
}
}else if a==2{
var c=-1
}else{
var c=1
}
for var i=0;i<3;i++{
a+=i
}
while a>0
a--
endwhile`;
		const formatted = formatIcx(source);
		expect(formatted).toBe(`var a = 0
if (a < 2) {
  var b = d0.Pressure * 10 + 2
  if b >= 100 {
    d0.Setting(b)
  } else {
    d0.Activate()
  }
} else if a == 2 {
  var c = -1
} else {
  var c = 1
}
for var i = 0; i < 3; i++ {
  a += i
}
while a > 0
  a--
endwhile`);
		expect(formatIcx(formatted)).toBe(formatted);
		expect((await compile(formatted)).diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
	});

	test("сохраняет raw IC10 и форматирует inline comment", () => {
		const source = `if true
    move   r0    0  # keep raw
alias   furnace d0
var a=1# comment
endif`;
		expect(formatIcx(source)).toBe(`if true
    move   r0    0  # keep raw
alias   furnace d0
  var a = 1  # comment
endif`);
	});

	test("поддерживает tabs, CRLF и строки с пробелами", () => {
		const source = 'if true {\r\nvar value=HASH("A B")\r\n}';
		expect(formatIcx(source, { insertSpaces: false })).toBe('if true {\r\n\tvar value = HASH("A B")\r\n}');
	});

	test("LSP использует FormattingOptions", async () => {
		const source = "if true {\nvar a=1\n}";
		const document = TextDocument.create("file:///format.icx", "icx", 1, source);
		const result = await compile(source);
		const edits = formatting(document, result, { tabSize: 4, insertSpaces: true });
		expect(edits[0]?.newText).toBe("if true {\n    var a = 1\n}");
		const unchanged = TextDocument.create("file:///format.icx", "icx", 1, edits[0]!.newText);
		expect(formatting(unchanged, result, { tabSize: 4, insertSpaces: true })).toEqual([]);
	});
});
