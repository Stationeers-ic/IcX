import { INSTRUCTION_SET } from "../ic10-metadata";
import { Lexer, type Token } from "../syntax/lexer";

export interface IcxFormatOptions {
	tabSize?: number;
	insertSpaces?: boolean;
}

export function formatIcx(source: string, options: IcxFormatOptions = {}): string {
	const eol = source.includes("\r\n") ? "\r\n" : "\n";
	const hadFinalNewline = /(?:\r\n|\n|\r)$/.test(source);
	const indentUnit = options.insertSpaces === false ? "\t" : " ".repeat(Math.max(1, options.tabSize ?? 2));
	const lines = source.split(/\r\n|\n|\r/);
	if (hadFinalNewline) lines.pop();
	let depth = 0;
	const formatted = lines.map((line) => {
		const trimmed = line.trim();
		if (!trimmed) return "";
		if (isRawLine(trimmed)) return line.trimEnd();
		const { code, comment } = splitComment(trimmed);
		const normalized = normalizeCode(code.trim());
		if (dedentsBefore(normalized)) depth = Math.max(0, depth - 1);
		const output = `${indentUnit.repeat(depth)}${normalized}${comment ? `  ${comment}` : ""}`;
		if (opensBlock(normalized)) depth++;
		return output;
	});
	return formatted.join(eol) + (hadFinalNewline ? eol : "");
}

function isRawLine(line: string): boolean {
	if (line.startsWith("#") || /^[A-Za-z_][A-Za-z0-9_]*:\s*(?:#.*)?$/.test(line)) return true;
	const opcode = line.split(/\s+/, 1)[0]?.toLowerCase();
	return opcode ? INSTRUCTION_SET.has(opcode) : false;
}

function splitComment(line: string): { code: string; comment: string } {
	let quote = "";
	for (let i = 0; i < line.length; i++) {
		const char = line[i]!;
		if ((char === '"' || char === "'") && line[i - 1] !== "\\") quote = quote === char ? "" : quote || char;
		if (char === "#" && !quote) return { code: line.slice(0, i), comment: line.slice(i).trim() };
	}
	return { code: line, comment: "" };
}

function dedentsBefore(code: string): boolean {
	return /^(?:}|else\b|endif\b|endwhile\b|endfor\b|end\b)/.test(code);
}

function opensBlock(code: string): boolean {
	if (/^(?:endif|endwhile|endfor|end)\b/.test(code)) return false;
	if (code.endsWith("{")) return true;
	if (code === "}") return false;
	return /^(?:if|while|for|else|func)\b/.test(code) || code === "{";
}

function normalizeCode(code: string): string {
	if (!code) return "";
	const tokens = new Lexer(code).tokenize();
	tokens.pop();
	return tokens.map((token, index) => {
		const previous = tokens[index - 1];
		const separator = previous && needsSpace(tokens, index) ? " " : "";
		return `${separator}${token.value}`;
	}).join("");
}

function needsSpace(tokens: Token[], index: number): boolean {
	const current = tokens[index]!;
	const previous = tokens[index - 1]!;
	if (current.value === "." || previous.value === ".") return false;
	if (current.value === ")" || previous.value === "(") return false;
	if (current.value === "]" || previous.value === "[") return false;
	if (current.value === "[") return previous.type !== "identifier" && ![")", "]"].includes(previous.value);
	if (current.value === "," || current.value === ";") return false;
	if (previous.value === "," || previous.value === ";") return true;
	if (current.value === "{") return true;
	if (current.value === "++" || current.value === "--" || previous.value === "++" || previous.value === "--") return false;
	if (current.value === "(") {
		return ["if", "while", "for"].includes(previous.value);
	}
	if (previous.value === "{") return current.value !== "}";
	if (current.value === "}") return previous.value !== "{";
	if (isUnary(tokens, index - 1)) return false;
	if (isOperator(current.value) || isOperator(previous.value)) return true;
	return true;
}

function isUnary(tokens: Token[], index: number): boolean {
	const token = tokens[index];
	if (!token || !["!", "~", "+", "-"].includes(token.value)) return false;
	if (["!", "~"].includes(token.value)) {
		const next = tokens[index + 1];
		return !!next && !isOperator(next.value);
	}
	if (index === 0) return true;
	const previous = tokens[index - 1]!;
	return previous.value === "(" || previous.value === "[" || previous.value === "," || previous.value === ";" || isOperator(previous.value);
}

function isOperator(value: string): boolean {
	return /^(?:==|!=|>=|<=|&&|\|\||\+\+|--|\+=|-=|\*=|\/=|%=|<<|>>|[+\-*/%<>=!~&|^])$/.test(value);
}
