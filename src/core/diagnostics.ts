import type { Ic10Locale } from "../lsp/ic10-shared";
import {
  describeDiagnosticMessage,
  localizeDiagnosticMessage,
  type DiagnosticDescription,
} from "./diagnostic-messages";

export interface SourceSpan {
  start: number;
  end: number;
}

export type DiagnosticSeverity = "error" | "warning" | "information";

export interface Diagnostic extends DiagnosticDescription {
  code: string;
  message: string;
  severity: DiagnosticSeverity;
  span: SourceSpan;
  housing?: string;
}

export function span(start: number, end: number): SourceSpan {
  return { start, end };
}

function diagnostic(
  severity: DiagnosticSeverity,
  code: string,
  message: string,
  sourceSpan: SourceSpan,
  housing?: string,
): Diagnostic {
  const description = describeDiagnosticMessage(code, message);
  return {
    code,
    message: localizeDiagnosticMessage("en", code, message, description),
    severity,
    span: sourceSpan,
    housing,
    ...description,
  };
}

export function localizeDiagnostic(
  diagnostic: Diagnostic,
  locale: Ic10Locale,
): Diagnostic {
  return {
    ...diagnostic,
    message: localizeDiagnosticMessage(
      locale,
      diagnostic.code,
      diagnostic.message,
      diagnostic,
    ),
  };
}

export function localizeDiagnostics(
  diagnostics: Diagnostic[],
  locale: Ic10Locale,
): Diagnostic[] {
  return diagnostics.map((diagnostic) =>
    localizeDiagnostic(diagnostic, locale),
  );
}

export function error(
  code: string,
  message: string,
  sourceSpan: SourceSpan,
  housing?: string,
): Diagnostic {
  return diagnostic("error", code, message, sourceSpan, housing);
}

export function warning(
  code: string,
  message: string,
  sourceSpan: SourceSpan,
  housing?: string,
): Diagnostic {
  return diagnostic("warning", code, message, sourceSpan, housing);
}

export function information(
  code: string,
  message: string,
  sourceSpan: SourceSpan,
  housing?: string,
): Diagnostic {
  return diagnostic("information", code, message, sourceSpan, housing);
}
