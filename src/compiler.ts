import { i18n, Languages, ValidateIc10Runner } from "@stationeers-ic/ic10";
import { analyzeAst, type AnalysisResult } from "./analysis/analyzer";
import { allocateVariables } from "./backend/allocator";
import { generateIc10, type GeneratedOutput } from "./backend/generator";
import {
  error,
  localizeDiagnostics,
  warning,
  type Diagnostic,
  type DiagnosticSeverity,
} from "./core/diagnostics";
import { normalizeIc10Locale } from "./lsp/ic10-shared";
import { STATIONEERS_GAME_LIMITS, type TargetLimits } from "./core/target";
import type { IcxEnvironment } from "./environment";
import { parse } from "./syntax/parser";

export interface CompileOptions {
  limits?: Partial<TargetLimits>;
  validate?: boolean;
  environment?: IcxEnvironment;
  sourceName?: string;
  locale?: string;
}

export interface CompileResult {
  analysis: AnalysisResult;
  outputs: GeneratedOutput[];
  diagnostics: Diagnostic[];
}

let localization: Promise<unknown> | undefined;

export function analyze(
  source: string,
  options: Pick<CompileOptions, "environment" | "sourceName" | "locale"> = {},
): AnalysisResult {
  const { ast, diagnostics } = parse(source);
  const result = analyzeAst(
    ast,
    diagnostics,
    options.environment,
    sourceHousingName(options.sourceName),
  );
  return {
    ...result,
    diagnostics: localizeDiagnostics(
      result.diagnostics,
      normalizeIc10Locale(options.locale),
    ),
  };
}

export async function compile(
  source: string,
  options: CompileOptions = {},
): Promise<CompileResult> {
  const locale = normalizeIc10Locale(options.locale);
  const analysis = analyze(source, { ...options, locale: "en" });
  const diagnostics = [...analysis.diagnostics];
  const finish = (outputs: CompileResult["outputs"]): CompileResult => ({
    analysis: {
      ...analysis,
      diagnostics: localizeDiagnostics(analysis.diagnostics, locale),
    },
    outputs,
    diagnostics: localizeDiagnostics(diagnostics, locale),
  });
  const limits = { ...STATIONEERS_GAME_LIMITS, ...options.limits };
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    return finish([]);
  }
  diagnostics.push(...allocateVariables(analysis, limits));
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    return finish([]);
  }
  const generated = generateIc10(analysis);
  diagnostics.push(...generated.diagnostics);
  for (const output of generated.outputs) {
    checkLimits(output, limits, diagnostics);
    if (options.validate !== false && output.code) {
      await ensureLocalization(locale);
      const validationErrors = await ValidateIc10Runner.validate(output.code, {
        stack_length: limits.stackSize,
        register_length: 18,
      });
      for (const validationError of validationErrors) {
        const line = validationError.line ?? 0;
        const mapped = output.sourceMap[line];
        const sourceSpan = mapped
          ? { start: mapped.sourceStart, end: mapped.sourceEnd }
          : (analysis.housings.find((housing) => housing.name === output.name)
              ?.span ?? { start: 0, end: source.length });
        const severity: DiagnosticSeverity =
          validationError.severity === "warning" ||
          validationError.severity === "weak"
            ? "warning"
            : "error";
        const diagnostic = {
          code: `IC10.${validationError.code || "VALIDATION"}`,
          message:
            validationError.message ||
            (locale === "ru" ? "Ошибка IC10" : "IC10 validation error"),
          severity,
          span: sourceSpan,
          housing: output.name,
          messageKey: "validation.ic10",
          params: {},
        };
        diagnostics.push(diagnostic);
      }
    }
  }
  return finish(generated.outputs);
}

function sourceHousingName(sourceName?: string): string {
  if (!sourceName) return "Main";
  const fileName = sourceName.replaceAll("\\", "/").split("/").pop() ?? "Main";
  const extension = fileName.lastIndexOf(".");
  return (extension > 0 ? fileName.slice(0, extension) : fileName) || "Main";
}

function checkLimits(
  output: GeneratedOutput,
  limits: TargetLimits,
  diagnostics: Diagnostic[],
): void {
  const sourceSpan = output.sourceMap[0]
    ? {
        start: output.sourceMap[0].sourceStart,
        end: output.sourceMap[0].sourceEnd,
      }
    : { start: 0, end: 0 };
  if (output.lines.length > limits.maxLines) {
    diagnostics.push(
      error(
        "ICX501",
        `${output.name}: ${output.lines.length} строк при пределе ${limits.maxLines}`,
        sourceSpan,
        output.name,
      ),
    );
  }
  output.lines.forEach((line, index) => {
    if (line.text.length > limits.maxLineLength) {
      diagnostics.push(
        error(
          "ICX502",
          `${output.name}:${index + 1}: строка длиннее ${limits.maxLineLength} символов`,
          line.span,
          output.name,
        ),
      );
    }
  });
  const bytes = new TextEncoder().encode(
    output.code.replace(/\n/g, "\r\n"),
  ).length;
  if (bytes > limits.maxBytes) {
    diagnostics.push(
      error(
        "ICX503",
        `${output.name}: ${bytes} байт при пределе ${limits.maxBytes}`,
        sourceSpan,
        output.name,
      ),
    );
  }
  if (output.lines.length >= limits.maxLines - 8) {
    diagnostics.push(
      warning(
        "ICX504",
        `${output.name}: осталось ${Math.max(0, limits.maxLines - output.lines.length)} строк IC10`,
        sourceSpan,
        output.name,
      ),
    );
  }
}

async function ensureLocalization(locale: "en" | "ru"): Promise<void> {
  localization ??= i18n.init({
    lng: locale,
    fallbackLng: "en",
    resources: Languages,
  });
  await localization;
  if (i18n.language !== locale) await i18n.changeLanguage(locale);
}
