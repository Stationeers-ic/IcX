export interface SourceSpan {
	start: number;
	end: number;
}

export type DiagnosticSeverity = "error" | "warning" | "information";

export interface Diagnostic {
	code: string;
	message: string;
	severity: DiagnosticSeverity;
	span: SourceSpan;
	housing?: string;
}

export function span(start: number, end: number): SourceSpan {
	return { start, end };
}

export function error(code: string, message: string, sourceSpan: SourceSpan, housing?: string): Diagnostic {
	return { code, message, severity: "error", span: sourceSpan, housing };
}

export function warning(code: string, message: string, sourceSpan: SourceSpan, housing?: string): Diagnostic {
	return { code, message, severity: "warning", span: sourceSpan, housing };
}

export function information(code: string, message: string, sourceSpan: SourceSpan, housing?: string): Diagnostic {
	return { code, message, severity: "information", span: sourceSpan, housing };
}
