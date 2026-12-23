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

  test("переносит use, константы и переменные наверх без сортировки объявлений", () => {
    const source = `var first=1


# factor comment
const factor=2
use defines
var second=3
use alias
const alpha=4
use comment
func value() {
 return first+second
}`;
    const formatted = `use alias comment defines
# factor comment
const factor = 2
const alpha = 4
var first = 1
var second = 3
func value() {
  return first + second
}`;
    expect(formatIcx(source)).toBe(formatted);
    expect(formatIcx(formatted)).toBe(formatted);
  });

  test("сохраняет порядок const/var и не переносит объявления из housing", () => {
    const source = `const z=1
const a=2
var z=3
var a=4
housing Main {
 use defines
 use comment
 var b=2
 const a=1
}`;
    expect(formatIcx(source)).toBe(`const z = 1
const a = 2
var z = 3
var a = 4
housing Main {
  use comment defines
  var b = 2
  const a = 1
}`);
  });

  test("схлопывает лишние пустые строки и сохраняет CRLF", () => {
    const source = "const a=1\r\n\r\n\r\nconst b=2\r\n\r\n\r\nvar c=3\r\nuse defines";
    expect(formatIcx(source)).toBe("use defines\r\nconst a = 1\r\nconst b = 2\r\nvar c = 3");
  });

  test("форматирует batch read/write", async () => {
    const source = `var average=batch("StructureFurnace").read(Average,Temperature)
batch("StructureFurnace","Furnace").write(Activate,1)`;
    const formatted = `var average = batch("StructureFurnace").read(Average, Temperature)
batch("StructureFurnace", "Furnace").write(Activate, 1)`;
    expect(formatIcx(source)).toBe(formatted);
    expect(formatIcx(formatted)).toBe(formatted);
    expect((await compile(formatted)).diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });

  test("форматирует network и встроенные предикаты", async () => {
    const source = `var value=network(db,0).read(3)
network(db,0).write(3,value+1)
var valid=network(db,0).isValid(3)
var connected=isConnected(db)&&isNumber(value)`;
    const formatted = `var value = network(db, 0).read(3)
var valid = network(db, 0).isValid(3)
var connected = isConnected(db) && isNumber(value)
network(db, 0).write(3, value + 1)`;
    expect(formatIcx(source)).toBe(formatted);
    expect(formatIcx(formatted)).toBe(formatted);
    expect((await compile(formatted)).diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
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
