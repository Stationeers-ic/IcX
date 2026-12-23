import { describe, expect, test } from "bun:test";
import { TextDocument } from "vscode-languageserver-textdocument";
import { compile } from "../src";
import { diagnosticCatalogKeys } from "../src/core/diagnostic-messages";
import { completions, hover, toLspDiagnostics } from "../src/lsp/providers";

describe("IcX localization", () => {
  test("returns the same diagnostic code and span in English and Russian", async () => {
    const source = "var value = pow(2)";
    const english = await compile(source, { locale: "en" });
    const russian = await compile(source, { locale: "ru-RU" });
    const en = english.diagnostics.find((diagnostic) => diagnostic.code === "ICX226")!;
    const ru = russian.diagnostics.find((diagnostic) => diagnostic.code === "ICX226")!;
    expect(en.span).toEqual(ru.span);
    expect(en.messageKey).toBe(ru.messageKey);
    expect(en.message).toBe("pow expects 2 argument(s), got 1");
    expect(ru.message).toBe("pow ожидает аргументов: 2, получено: 1");
    expect(diagnosticCatalogKeys()).toContain(en.messageKey);
  });

  test("localizes parser and compiler limit diagnostics", async () => {
    const english = await compile("if true", { locale: "en" });
    const russian = await compile("if true", { locale: "ru" });
    expect(english.diagnostics[0]?.message).toBe("The if block is not closed");
    expect(russian.diagnostics[0]?.message).toBe("Блок if не закрыт");
    const limited = await compile("var value = 1", {
      limits: { maxLines: 0 },
      locale: "en",
    });
    expect(
      limited.diagnostics.some(
        (diagnostic) => diagnostic.code === "ICX501" && diagnostic.message.includes("limit is 0"),
      ),
    ).toBeTrue();
  });

  test("localizes network diagnostics", async () => {
    const source = "var value = network(db, 0).read(8)";
    const english = await compile(source, { locale: "en" });
    const russian = await compile(source, { locale: "ru" });
    expect(english.diagnostics[0]?.message).toBe("Network channel must be an integer from 0 to 7");
    expect(russian.diagnostics[0]?.message).toBe("Канал сети должен быть целым числом от 0 до 7");
    expect(english.diagnostics[0]?.messageKey).toBe("analysis.networkChannel");
  });

  test("localizes shared raw IC10 completion, hover and LSP diagnostics", async () => {
    const source = "add r0 r0 1\nvar value = pow(2)";
    const document = TextDocument.create("file:///localized.icx", "icx", 1, source);
    const result = await compile(source, { locale: "ru" });
    expect(
      toLspDiagnostics(document, result).some((diagnostic) =>
        JSON.stringify(diagnostic.message).includes("получено: 1"),
      ),
    ).toBeTrue();
    const completion = completions(document, { line: 0, character: 4 }, result, "ru");
    expect(completion.some((item) => item.label === "r0" && item.detail === "Регистр")).toBeTrue();
    expect(JSON.stringify(hover(document, { line: 0, character: 1 }, result, "ru"))).toContain("Аргументы");
  });
});
