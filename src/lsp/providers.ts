import {
	CompletionItemKind,
	DiagnosticSeverity,
	DocumentSymbol,
	Location,
	MarkupKind,
	Range,
	SemanticTokensBuilder,
	SymbolKind,
	TextEdit,
	type CompletionItem,
	type Diagnostic,
	type Hover,
	type TextDocumentPositionParams,
	type WorkspaceEdit,
} from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import {
	findReferenceAt,
	deviceBindingForName,
	visibleVariablesAt,
	type AnalysisResult,
	type HousingUnit,
	type SymbolReference,
} from "../analysis/analyzer";
import type { CompileResult } from "../compiler";
import { CONSTANT_NAMES, INSTRUCTION_SET, isDeviceName, LOGIC_NAMES } from "../ic10-metadata";
import { INSTRUCTIONS } from "@stationeers-ic/ic10";
import { getDeviceDefinition, type IcxDeviceBinding, type IcxDeviceProperty } from "../environment";
import type { MemberExpression } from "../syntax/ast";

const keywords = ["var", "in", "if", "else", "endif", "while", "endwhile", "for", "endfor", "break", "continue", "housing", "remote", "via", "true", "false"];
const tokenTypes = ["keyword", "variable", "function", "property", "number", "comment", "string", "operator", "type"];
const tokenModifiers = ["declaration", "definition", "readonly", "writeonly", "deprecated"];

export const semanticTokensLegend = { tokenTypes, tokenModifiers };

export function toLspDiagnostics(document: TextDocument, result: CompileResult): Diagnostic[] {
	return result.diagnostics.map((diagnostic) => ({
		severity: diagnostic.severity === "error"
			? DiagnosticSeverity.Error
			: diagnostic.severity === "warning"
				? DiagnosticSeverity.Warning
				: DiagnosticSeverity.Information,
		code: diagnostic.code,
		source: diagnostic.housing ? `icx/${diagnostic.housing}` : "icx",
		range: Range.create(document.positionAt(diagnostic.span.start), document.positionAt(diagnostic.span.end)),
		message: diagnostic.message,
	}));
}

export function completions(document: TextDocument, position: TextDocumentPositionParams["position"], result: CompileResult): CompletionItem[] {
	const offset = document.offsetAt(position);
	const before = document.getText(Range.create(position.line, 0, position.line, position.character));
	const housing = housingAt(result.analysis, offset);
	const memberMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*|d[0-5]|db)\.[A-Za-z0-9_]*$/);
	if (memberMatch) {
		const binding = housing ? deviceBindingForName(housing, memberMatch[1]!) : undefined;
		const definition = binding ? getDeviceDefinition(binding.prefabName) : undefined;
		if (binding && definition) {
			return definition.properties.map((property) => propertyCompletion(memberMatch[1]!, binding, property));
		}
		return LOGIC_NAMES.map((name) => ({
			label: name,
			kind: CompletionItemKind.Property,
			detail: `LogicType.${name}`,
			documentation: { kind: MarkupKind.Markdown, value: `\`\`\`ic10\nl r14 d0 ${name}\ns d0 ${name} r14\n\`\`\`` },
		}));
	}
	const items: CompletionItem[] = keywords.map((keyword) => ({ label: keyword, kind: CompletionItemKind.Keyword }));
	for (const [name, instruction] of Object.entries(INSTRUCTIONS)) {
		items.push({
			label: name,
			kind: CompletionItemKind.Function,
			detail: instruction.example,
			documentation: instruction.description,
			insertText: name,
			filterText: name,
		});
	}
	for (const name of CONSTANT_NAMES) {
		items.push({ label: name, kind: CompletionItemKind.Constant, detail: "IC10 constant" });
	}
	if (housing) {
		for (const symbol of visibleVariablesAt(result.analysis, housing, offset)) {
			items.push({
				label: symbol.name,
				kind: CompletionItemKind.Variable,
				detail: locationText(symbol),
				sortText: `0_${symbol.name}`,
			});
		}
		for (const alias of housing.aliases.values()) {
			items.push({ label: alias.name, kind: CompletionItemKind.Reference, detail: `device ${alias.target}` });
		}
	}
	return uniqueCompletions(items);
}

export function hover(document: TextDocument, position: TextDocumentPositionParams["position"], result: CompileResult): Hover | undefined {
	const offset = document.offsetAt(position);
	const housing = housingAt(result.analysis, offset);
	const member = housing ? result.analysis.members.find((candidate) => candidate.span.start <= offset && offset <= candidate.span.end) : undefined;
	if (member && housing && member.object.kind === "Identifier") {
		const binding = deviceBindingForName(housing, member.object.name);
		if (binding) {
			return {
				contents: { kind: MarkupKind.Markdown, value: deviceHoverMarkdown(member, binding) },
				range: Range.create(document.positionAt(member.span.start), document.positionAt(member.span.end)),
			};
		}
	}
	const reference = findReferenceAt(result.analysis, offset);
	if (!reference) return undefined;
	const symbol = reference.symbol;
	let contents = "";
	if (symbol.kind === "variable") {
		contents = `### ${symbol.name}\n\n**${locationText(symbol)}** · housing \`${symbol.housing.name}\``;
	} else if (symbol.kind === "alias") {
		contents = `### ${symbol.name}\n\nDevice alias → \`${symbol.target}\``;
	} else {
		contents = `### ${symbol.name}\n\n\`${symbol.value}\``;
	}
	const fragment = generatedFragment(result, reference);
	if (fragment) contents += `\n\n\`\`\`ic10\n${fragment}\n\`\`\``;
	return {
		contents: { kind: MarkupKind.Markdown, value: contents },
		range: Range.create(document.positionAt(reference.span.start), document.positionAt(reference.span.end)),
	};
}

export function definition(document: TextDocument, position: TextDocumentPositionParams["position"], result: CompileResult): Location | undefined {
	const reference = findReferenceAt(result.analysis, document.offsetAt(position));
	if (!reference) return undefined;
	const declaration = declarationReference(result.analysis, reference);
	return Location.create(document.uri, Range.create(document.positionAt(declaration.span.start), document.positionAt(declaration.span.end)));
}

export function references(document: TextDocument, position: TextDocumentPositionParams["position"], result: CompileResult, includeDeclaration: boolean): Location[] {
	const reference = findReferenceAt(result.analysis, document.offsetAt(position));
	if (!reference) return [];
	const all = includeDeclaration ? [declarationReference(result.analysis, reference), ...reference.symbol.references] : reference.symbol.references;
	return all.map((item) => Location.create(document.uri, Range.create(document.positionAt(item.span.start), document.positionAt(item.span.end))));
}

export function rename(document: TextDocument, position: TextDocumentPositionParams["position"], newName: string, result: CompileResult): WorkspaceEdit | undefined {
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)) return undefined;
	const reference = findReferenceAt(result.analysis, document.offsetAt(position));
	if (!reference) return undefined;
	const declaration = declarationReference(result.analysis, reference);
	const edits = [declaration, ...reference.symbol.references].map((item) => TextEdit.replace(
		Range.create(document.positionAt(item.span.start), document.positionAt(item.span.end)),
		newName,
	));
	return { changes: { [document.uri]: edits } };
}

export function documentSymbols(document: TextDocument, result: CompileResult): DocumentSymbol[] {
	const symbols: DocumentSymbol[] = [];
	for (const housing of result.analysis.housings) {
		const children: DocumentSymbol[] = [];
		for (const variable of housing.variables) {
			children.push(symbol(
				variable.name,
				SymbolKind.Variable,
				document,
				variable.declaration.span,
				variable.declaration.name.span,
				locationText(variable),
			));
		}
		for (const alias of housing.aliases.values()) {
			children.push(symbol(alias.name, SymbolKind.Interface, document, alias.span, alias.span, alias.target));
		}
		for (const define of housing.defines.values()) {
			children.push(symbol(define.name, SymbolKind.Constant, document, define.span, define.span, define.value));
		}
		if (housing.statement) {
			symbols.push({
				...symbol(housing.name, SymbolKind.Module, document, housing.span, housing.statement.name.span, "housing"),
				children,
			});
		} else {
			symbols.push(...children);
		}
	}
	return symbols;
}

export function semanticTokens(document: TextDocument, result: CompileResult): { data: number[] } {
	const builder = new SemanticTokensBuilder();
	const source = document.getText();
	const lines = source.split(/\r\n|\n|\r/);
	let sourceOffset = 0;
	for (let line = 0; line < lines.length; line++) {
		const text = lines[line]!;
		const pattern = /#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\$[A-Fa-f0-9_]+|%[01_]+|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|[A-Za-z_][A-Za-z0-9_]*|&&|\|\||==|!=|>=|<=|<<|>>|[+\-*/%<>=!~&|^]/g;
		let match: RegExpExecArray | null;
		while ((match = pattern.exec(text)) !== null) {
			const value = match[0];
			let type: number | undefined;
			let modifier = 0;
			if (value.startsWith("#")) type = tokenTypes.indexOf("comment");
			else if (value.startsWith('"') || value.startsWith("'")) type = tokenTypes.indexOf("string");
			else if (/^(?:\$|%|\d)/.test(value)) type = tokenTypes.indexOf("number");
			else if (/^[A-Za-z_]/.test(value)) {
				const offset = sourceOffset + match.index;
				const reference = findReferenceAt(result.analysis, offset);
				const before = text.slice(0, match.index).trimEnd();
				if (keywords.includes(value)) type = tokenTypes.indexOf("keyword");
				else if (reference?.symbol.kind === "variable") {
					type = tokenTypes.indexOf("variable");
					if (reference.symbol.declaration.name.span.start === offset) modifier = 1;
				} else if (reference?.symbol.kind === "alias") type = tokenTypes.indexOf("type");
				else if (reference?.symbol.kind === "define") type = tokenTypes.indexOf("number");
				else if (before.endsWith(".")) {
					type = tokenTypes.indexOf("property");
					modifier = propertyTokenModifiers(result, offset);
				}
				else if (INSTRUCTION_SET.has(value.toLowerCase())) type = tokenTypes.indexOf("function");
				else if (isDeviceName(value)) type = tokenTypes.indexOf("type");
				else type = tokenTypes.indexOf("variable");
			} else type = tokenTypes.indexOf("operator");
			if (type >= 0) builder.push(line, match.index, value.length, type, modifier);
			if (value.startsWith("#")) break;
		}
		sourceOffset += text.length + (source.slice(sourceOffset + text.length, sourceOffset + text.length + 2) === "\r\n" ? 2 : 1);
	}
	return builder.build();
}

export function formatting(document: TextDocument, result: CompileResult): TextEdit[] {
	const rawLines = new Set<number>();
	for (const housing of result.analysis.housings) collectRawLines(housing.body, document, rawLines);
	const lines = document.getText().split(/\r\n|\n|\r/);
	let indent = 0;
	const formatted = lines.map((line, index) => {
		if (rawLines.has(index) || !line.trim()) return line;
		const code = line.trim();
		if (/^(?:}|else\b|endif\b|endwhile\b|endfor\b)/.test(code)) indent = Math.max(0, indent - 1);
		const output = `${"  ".repeat(indent)}${code}`;
		if ((/(?:\{|^|\s)(?:if|while|for)\b.*\{$/.test(code) || /^(?:housing\b.*\{|if\b(?!.*\bendif\b).*|while\b.*|for\b.*|else\b.*|\{)$/.test(code)) && !/^(?:endif|endwhile|endfor)/.test(code)) {
			indent++;
		}
		if (/^}.*\belse\b.*\{$/.test(code)) indent++;
		return output;
	});
	return [TextEdit.replace(Range.create(document.positionAt(0), document.positionAt(document.getText().length)), formatted.join("\n"))];
}

function propertyTokenModifiers(result: CompileResult, offset: number): number {
	const housing = housingAt(result.analysis, offset);
	const member = result.analysis.members.find((candidate) => candidate.property.span.start === offset);
	let modifiers = 0;
	if (housing && member?.object.kind === "Identifier") {
		const binding = deviceBindingForName(housing, member.object.name);
		const definition = binding ? getDeviceDefinition(binding.prefabName) : undefined;
		const property = definition?.properties.find((candidate) => candidate.name === member.property.name);
		if (binding && !property) modifiers |= 1 << 4;
		if (property?.canRead && !property.canWrite) modifiers |= 1 << 2;
		if (property?.canWrite && !property.canRead) modifiers |= 1 << 3;
	}
	if (result.diagnostics.some((diagnostic) => diagnostic.span.start === offset && ["ICX240", "ICX241", "ICX242"].includes(diagnostic.code))) {
		modifiers |= 1 << 4;
	}
	return modifiers;
}

function propertyCompletion(device: string, binding: IcxDeviceBinding, property: IcxDeviceProperty): CompletionItem {
	const permissions = [property.canRead ? "Read" : "", property.canWrite ? "Write" : ""].filter(Boolean).join(" | ");
	return {
		label: property.name,
		kind: CompletionItemKind.Property,
		detail: `${binding.prefabName} · ${permissions}`,
		labelDetails: { detail: ` ${permissions}` },
		documentation: { kind: MarkupKind.Markdown, value: propertyMarkdown(device, binding, property) },
		sortText: `${property.canWrite ? 0 : 1}_${property.name}`,
	};
}

function deviceHoverMarkdown(member: MemberExpression, binding: IcxDeviceBinding): string {
	const definition = getDeviceDefinition(binding.prefabName);
	if (!definition) return `### ${member.object.kind === "Identifier" ? member.object.name : "device"}\n\nUnknown prefab \`${binding.prefabName}\``;
	const property = definition.properties.find((candidate) => candidate.name === member.property.name);
	const device = member.object.kind === "Identifier" ? member.object.name : "device";
	if (!property) {
		return `### ${device} → ${definition.title}\n\n\`${binding.prefabName}\` не поддерживает \`${member.property.name}\`.`;
	}
	return `### ${definition.title}.${property.name}\n\nPrefab: \`${binding.prefabName}\`\n\n${propertyMarkdown(device, binding, property)}`;
}

function propertyMarkdown(device: string, binding: IcxDeviceBinding, property: IcxDeviceProperty): string {
	const permissions = [property.canRead ? "**Read**" : "", property.canWrite ? "**Write**" : ""].filter(Boolean).join(" · ");
	const examples: string[] = [];
	if (property.canRead) examples.push(`var value = ${device}.${property.name}`);
	if (property.canWrite) {
		examples.push(`${device}.${property.name}(value)`);
		examples.push(`${device}.${property.name} = value`);
		examples.push(`${device}.${property.name}()  # записывает 1`);
	}
	return `${binding.prefabName} · ${permissions}\n\n\`\`\`icx\n${examples.join("\n")}\n\`\`\``;
}

function housingAt(analysis: AnalysisResult, offset: number): HousingUnit | undefined {
	return analysis.housings.find((housing) => housing.span.start <= offset && offset <= housing.span.end) ?? analysis.housings[0];
}

function locationText(symbol: Extract<SymbolReference["symbol"], { kind: "variable" }>): string {
	if (!symbol.location) return `variable ${symbol.name}`;
	if (symbol.location.kind === "register") return `${symbol.name} → ${symbol.location.register}`;
	const remote = symbol.location.device ? ` via ${symbol.location.device}` : "";
	return `${symbol.name} → ${symbol.location.provider.name}.stack[${symbol.location.address}]${remote}`;
}

function declarationReference(analysis: AnalysisResult, reference: SymbolReference): SymbolReference {
	return analysis.declarations.find((candidate) => candidate.symbol === reference.symbol) ?? reference;
}

function generatedFragment(result: CompileResult, reference: SymbolReference): string | undefined {
	for (const output of result.outputs) {
		const indexes = output.sourceMap
			.filter((entry) => entry.sourceStart <= reference.span.start && reference.span.end <= entry.sourceEnd)
			.map((entry) => entry.outputLine);
		if (indexes.length) return indexes.map((index) => output.lines[index]?.text ?? "").join("\n");
	}
	return undefined;
}

function uniqueCompletions(items: CompletionItem[]): CompletionItem[] {
	const seen = new Set<string>();
	return items.filter((item) => {
		const key = `${item.label}:${item.kind}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function symbol(name: string, kind: SymbolKind, document: TextDocument, full: { start: number; end: number }, selection: { start: number; end: number }, detail?: string): DocumentSymbol {
	return {
		name,
		kind,
		detail,
		range: Range.create(document.positionAt(full.start), document.positionAt(full.end)),
		selectionRange: Range.create(document.positionAt(selection.start), document.positionAt(selection.end)),
	};
}

function collectRawLines(statements: AnalysisResult["ast"]["body"], document: TextDocument, output: Set<number>): void {
	for (const statement of statements) {
		if (statement.kind === "RawStatement") output.add(document.positionAt(statement.span.start).line);
		if ("body" in statement && Array.isArray(statement.body)) collectRawLines(statement.body, document, output);
		if (statement.kind === "IfStatement") {
			collectRawLines(statement.consequent, document, output);
			collectRawLines(statement.alternate, document, output);
		}
	}
}
