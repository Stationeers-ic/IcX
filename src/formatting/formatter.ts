import { INSTRUCTION_SET } from "../ic10-metadata";
import { Lexer, type Token } from "../syntax/lexer";
import { parse } from "../syntax/parser";
import type { Statement } from "../syntax/ast";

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
  const orderedLines = combineUseDirectives(orderGlobalDeclarations(lines, source));
  let depth = 0;
  const formatted = orderedLines.map((line) => {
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

type DeclarationGroup = "use" | "const" | "var" | "rest";

interface DeclarationUnit {
  start: number;
  end: number;
  group: Exclude<DeclarationGroup, "rest">;
  feature?: string;
  order: number;
}

function orderGlobalDeclarations(lines: string[], source: string): string[] {
  const { ast, diagnostics } = parse(source);
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) return lines;
  const units: DeclarationUnit[] = [];
  for (const [order, statement] of ast.body.entries()) {
    const group = declarationGroup(statement);
    if (!group) continue;
    let start = lineAtOffset(source, statement.span.start);
    const end = lineAtOffset(source, statement.span.end);
    let blankLines = 0;
    while (start > 0) {
      const previous = lines[start - 1]!.trim();
      if (!previous) {
        blankLines++;
        if (blankLines > 1) break;
      } else if (!previous.startsWith("#")) {
        break;
      }
      start--;
    }
    units.push({
      start,
      end,
      group,
      feature: statement.kind === "UseStatement" ? statement.features.join(" ") : undefined,
      order,
    });
  }
  if (!units.length) return lines;
  const removed = new Set<number>();
  const take = (unit: DeclarationUnit): string[] => {
    for (let index = unit.start; index <= unit.end; index++) removed.add(index);
    return trimBlankLines(lines.slice(unit.start, unit.end + 1));
  };
  const uses = units
    .filter((unit) => unit.group === "use")
    .sort((left, right) => (left.feature ?? "").localeCompare(right.feature ?? "") || left.order - right.order);
  const constants = units.filter((unit) => unit.group === "const");
  const variables = units.filter((unit) => unit.group === "var");
  const groups = [uses, constants, variables].map((group) => group.flatMap(take));
  const remaining = trimBlankLines(lines.filter((_line, index) => !removed.has(index)));
  groups.push(remaining);
  return groups.filter((group) => group.length > 0).flat();
}

function combineUseDirectives(lines: string[]): string[] {
  const result: string[] = [];
  const directive = (line: string) => {
    const { code, comment } = splitComment(line.trim());
    const match = code.trim().match(/^use\s+(.+)$/);
    const features = match?.[1]?.trim().split(/\s+/) ?? [];
    return features.length && features.every((feature) => ["alias", "comment", "defines"].includes(feature))
      ? { features, comment }
      : undefined;
  };
  for (let index = 0; index < lines.length; index++) {
    const first = directive(lines[index]!);
    if (!first) {
      result.push(lines[index]!);
      continue;
    }
    const features = new Set(first.features);
    const comments = first.comment ? [first.comment] : [];
    let end = index;
    while (end + 1 < lines.length) {
      const next = directive(lines[end + 1]!);
      if (!next) break;
      for (const feature of next.features) features.add(feature);
      if (next.comment) comments.push(next.comment);
      end++;
    }
    const indent = lines[index]!.slice(0, lines[index]!.indexOf("use"));
    const ordered = ["alias", "comment", "defines"].filter((feature) => features.has(feature));
    const comment = comments.length ? `  # ${comments.map((value) => value.slice(1).trim()).join("; ")}` : "";
    result.push(`${indent}use ${ordered.join(" ")}${comment}`);
    index = end;
  }
  return result;
}

function declarationGroup(statement: Statement): DeclarationUnit["group"] | undefined {
  if (statement.kind === "UseStatement") return "use";
  if (statement.kind === "ConstDeclaration") return "const";
  if (statement.kind === "VariableDeclaration") return "var";
  return undefined;
}

function lineAtOffset(source: string, offset: number): number {
  return source.slice(0, Math.max(0, Math.min(offset, source.length))).split(/\r\n|\n|\r/).length - 1;
}

function trimBlankLines(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start]!.trim()) start++;
  while (end > start && !lines[end - 1]!.trim()) end--;
  const result: string[] = [];
  let blank = false;
  for (const line of lines.slice(start, end)) {
    if (!line.trim()) {
      if (blank) continue;
      blank = true;
    } else {
      blank = false;
    }
    result.push(line);
  }
  return result;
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
  return tokens
    .map((token, index) => {
      const previous = tokens[index - 1];
      const separator = previous && needsSpace(tokens, index) ? " " : "";
      return `${separator}${token.value}`;
    })
    .join("");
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
  if (current.value === "++" || current.value === "--" || previous.value === "++" || previous.value === "--")
    return false;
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
  return (
    previous.value === "(" ||
    previous.value === "[" ||
    previous.value === "," ||
    previous.value === ";" ||
    isOperator(previous.value)
  );
}

function isOperator(value: string): boolean {
  return /^(?:==|!=|>=|<=|&&|\|\||\+\+|--|\+=|-=|\*=|\/=|%=|<<|>>|[+\-*/%<>=!~&|^])$/.test(value);
}
