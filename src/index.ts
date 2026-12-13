export { analyze, compile, type CompileOptions, type CompileResult } from "./compiler";
export { STATIONEERS_GAME_LIMITS, type TargetLimits } from "./core/target";
export type { Diagnostic, DiagnosticSeverity, SourceSpan } from "./core/diagnostics";
export type { GeneratedLine, GeneratedOutput, SourceMapEntry } from "./backend/generator";
export type {
	AliasSymbol,
	AnalysisResult,
	DefineSymbol,
	HousingUnit,
	Scope,
	Symbol,
	SymbolReference,
	VariableSymbol,
} from "./analysis/analyzer";
export type { RegisterLocation, MemoryLocation, VariableLocation } from "./backend/locations";
export { findReferenceAt, visibleVariablesAt } from "./analysis/analyzer";
export { parse } from "./syntax/parser";
export * from "./syntax/ast";
