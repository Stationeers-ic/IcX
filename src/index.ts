export { analyze, compile, type CompileOptions, type CompileResult } from "./compiler";
export { IcX } from "./icx";
export { STATIONEERS_GAME_LIMITS, type TargetLimits } from "./core/target";
export type { MemoryUsage, ResourceUsage } from "./core/usage";
export {
  environmentFromData,
  getDeviceDefinition,
  loadIcxEnvironmentForFile,
  selectHousingEnvironment,
  type IcxDeviceBinding,
  type IcxDeviceDefinition,
  type IcxDeviceProperty,
  type IcxEnvironment,
  type IcxHousingEnvironment,
} from "./environment";
export type { Diagnostic, DiagnosticSeverity, SourceSpan } from "./core/diagnostics";
export type { GeneratedLine, GeneratedOutput, IcxConsoleEvent, SourceMapEntry } from "./backend/generator";
export type {
  AliasSymbol,
  AnalysisResult,
  DefineSymbol,
  ForOfLoopSymbols,
  FunctionSymbol,
  HousingUnit,
  Scope,
  Symbol,
  SymbolReference,
  VariableSymbol,
} from "./analysis/analyzer";
export type { RegisterLocation, MemoryLocation, VariableLocation } from "./backend/locations";
export { findReferenceAt, visibleVariablesAt } from "./analysis/analyzer";
export { parse } from "./syntax/parser";
export { formatIcx, type IcxFormatOptions } from "./formatting/formatter";
export {
  buildInstructionMarkdown,
  normalizeIc10Locale,
  rawIc10Completions,
  rawIc10Hover,
  type Ic10Locale,
  type RawIc10Analysis,
  type RawIc10Document,
} from "./lsp/ic10-shared";
export * from "./syntax/ast";
