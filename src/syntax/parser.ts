import { error, type Diagnostic, type SourceSpan } from "../core/diagnostics";
import { INSTRUCTION_SET } from "../ic10-metadata";
import type {
  ConstDeclaration,
  UseFeature,
  Expression,
  ForOfStatement,
  ForStatement,
  FunctionDeclaration,
  HousingStatement,
  Identifier,
  IfStatement,
  Program,
  RemoteStatement,
  Statement,
  UseStatement,
  VariableDeclaration,
  WhileStatement,
} from "./ast";
import { Lexer, type Token } from "./lexer";

interface SourceLine {
  text: string;
  code: string;
  comment: string;
  start: number;
  end: number;
  codeStart: number;
}

interface IfHeader {
  code: string;
  codeStart: number;
  comment: string;
  span: SourceSpan;
}

const binaryPrecedence: Record<string, number> = {
  "=": 1,
  "+=": 1,
  "-=": 1,
  "*=": 1,
  "/=": 1,
  "%=": 1,
  "||": 2,
  "&&": 3,
  "|": 4,
  "^": 5,
  "&": 6,
  "==": 7,
  "!=": 7,
  ">": 8,
  "<": 8,
  ">=": 8,
  "<=": 8,
  "<<": 9,
  ">>": 9,
  "+": 10,
  "-": 10,
  "*": 11,
  "/": 11,
  "%": 11,
};

export function parse(source: string): { ast: Program; diagnostics: Diagnostic[] } {
  return new Parser(source).parse();
}

class Parser {
  private readonly lines: SourceLine[] = [];
  private readonly diagnostics: Diagnostic[] = [];
  private index = 0;

  constructor(private readonly source: string) {
    const pattern = /.*(?:\r\n|\n|\r|$)/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      if (match[0] === "") break;
      const text = match[0].replace(/\r\n|\n|\r$/, "");
      const start = match.index;
      const trimmed = text.trimStart();
      const codeStart = start + text.length - trimmed.length;
      const { code, comment } = splitComment(trimmed);
      this.lines.push({ text, code: code.trimEnd(), comment, start, end: start + text.length, codeStart });
    }
  }

  parse(): { ast: Program; diagnostics: Diagnostic[] } {
    const body = this.parseStatements();
    return {
      ast: { kind: "Program", body, span: { start: 0, end: this.source.length } },
      diagnostics: this.diagnostics,
    };
  }

  private parseStatements(shouldStop?: (code: string) => boolean): Statement[] {
    const statements: Statement[] = [];
    while (this.index < this.lines.length) {
      const line = this.lines[this.index]!;
      if (!line.code.trim()) {
        if (line.comment) statements.push(this.raw(line));
        this.index++;
        continue;
      }
      const code = line.code.trim();
      if (shouldStop?.(code)) break;
      if (code === "}" || /^(?:else\b|endif\b|endwhile\b|endfor\b|end\b)/.test(code)) {
        this.diagnostics.push(error("ICX001", `Неожиданное закрытие блока: ${code}`, this.lineSpan(line)));
        this.index++;
        continue;
      }
      if (this.isRaw(line)) {
        statements.push(this.raw(line));
        this.index++;
        continue;
      }
      if (/^use\b/.test(code)) {
        statements.push(this.parseUse(line));
        this.index++;
        continue;
      }
      if (/^func\b/.test(code)) {
        statements.push(this.parseFunction());
        continue;
      }
      if (/^if\b/.test(code)) {
        statements.push(this.parseIfChain());
        continue;
      }
      if (/^while\b/.test(code)) {
        statements.push(this.parseWhile());
        continue;
      }
      if (/^for\b/.test(code)) {
        statements.push(this.parseFor());
        continue;
      }
      if (/^housing\b/.test(code)) {
        statements.push(this.parseHousing());
        continue;
      }
      if (/^remote\b/.test(code)) {
        statements.push(this.parseRemote());
        continue;
      }
      if (code === "{") {
        const start = line.codeStart;
        this.index++;
        const body = this.parseStatements((value) => value.startsWith("}"));
        const end = this.consumeBlockEnd("}", "блок");
        statements.push({ kind: "BlockStatement", body, comment: line.comment, span: { start, end } });
        continue;
      }
      if (/^break\b/.test(code)) {
        statements.push({ kind: "BreakStatement", comment: line.comment, span: this.lineSpan(line) });
        this.index++;
        continue;
      }
      if (/^continue\b/.test(code)) {
        statements.push({ kind: "ContinueStatement", comment: line.comment, span: this.lineSpan(line) });
        this.index++;
        continue;
      }
      if (/^return\b/.test(code)) {
        const argumentText = code.replace(/^return\b/, "").trim();
        const argumentOffset = findSubsequenceOffset(code, argumentText, 6);
        statements.push({
          kind: "ReturnStatement",
          argument: argumentText
            ? this.parseExpressionText(argumentText, line.codeStart + line.code.indexOf(code) + argumentOffset)
            : undefined,
          comment: line.comment,
          span: this.lineSpan(line),
        });
        this.index++;
        continue;
      }
      if (/^const\b/.test(code)) {
        statements.push(this.parseConst(line));
        this.index++;
        continue;
      }
      if (/^(?:shared\s+)?var\b/.test(code)) {
        statements.push({ ...this.parseVariableLine(line), comment: line.comment });
        this.index++;
        continue;
      }
      const expression = this.parseExpressionText(line.code, line.codeStart);
      if (expression)
        statements.push({ kind: "ExpressionStatement", expression, comment: line.comment, span: expression.span });
      this.index++;
    }
    return statements;
  }

  private parseConst(line: SourceLine): ConstDeclaration {
    const text = line.code.trim();
    const start = line.codeStart + line.code.indexOf(text);
    const match = text.match(/^const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/);
    if (!match) {
      this.diagnostics.push(
        error("ICX010", "Ожидается const name = constantExpression", { start, end: start + text.length }),
      );
      return {
        kind: "ConstDeclaration",
        name: { kind: "Identifier", name: `invalid_${start}`, span: { start, end: start + text.length } },
        initializer: { kind: "NumberLiteral", raw: "0", span: { start, end: start + text.length } },
        comment: line.comment,
        span: { start, end: start + text.length },
      };
    }
    const nameStart = start + text.indexOf(match[1]!, 5);
    const initializerText = match[2]!.trim();
    const initializerStart = start + text.lastIndexOf(initializerText);
    return {
      kind: "ConstDeclaration",
      name: { kind: "Identifier", name: match[1]!, span: { start: nameStart, end: nameStart + match[1]!.length } },
      initializer: this.parseExpressionText(initializerText, initializerStart)!,
      comment: line.comment,
      span: { start, end: start + text.length },
    };
  }

  private parseUse(line: SourceLine): UseStatement {
    const match = line.code.trim().match(/^use\s+((?:alias|comment|defines)(?:\s+(?:alias|comment|defines))*)$/);
    if (!match)
      this.diagnostics.push(
        error(
          "ICX007",
          "Ожидается use с одной или несколькими директивами: alias, comment, defines",
          this.lineSpan(line),
        ),
      );
    return {
      kind: "UseStatement",
      features: (match?.[1]?.split(/\s+/) ?? []) as UseFeature[],
      comment: line.comment,
      span: this.lineSpan(line),
    };
  }

  private parseFunction(): FunctionDeclaration {
    const header = this.currentHeader();
    const match = header.code.match(/^func\s+([A-Za-z_][A-Za-z0-9_]*)\s*\((.*)\)\s*(\{|begin)?\s*$/);
    if (!match?.[3]) {
      this.diagnostics.push(
        error("ICX008", "Ожидается func name(args) { ... } или func name(args) begin ... end", header.span),
      );
      this.index++;
      return {
        kind: "FunctionDeclaration",
        name: { kind: "Identifier", name: `Invalid${this.index}`, span: header.span },
        parameters: [],
        body: [],
        comment: header.comment,
        span: header.span,
      };
    }
    const nameStart = header.codeStart + header.code.indexOf(match[1]!);
    const name: Identifier = {
      kind: "Identifier",
      name: match[1]!,
      span: { start: nameStart, end: nameStart + match[1]!.length },
    };
    const parameters: Identifier[] = [];
    const parametersStart = header.codeStart + header.code.indexOf("(") + 1;
    let previous: Token | undefined;
    for (const token of new Lexer(match[2]!).tokenize()) {
      if (token.type === "eof") break;
      const span = { start: parametersStart + token.start, end: parametersStart + token.end };
      if (token.type === "identifier") {
        parameters.push({ kind: "Identifier", name: token.value, span });
      } else if (token.value !== "," || previous?.type !== "identifier") {
        this.diagnostics.push(error("ICX009", `Некорректный параметр функции: ${token.value}`, span));
      }
      previous = token;
    }
    const braced = match[3] === "{";
    this.index++;
    const body = this.parseStatements((code) => (braced ? code.startsWith("}") : /^end\b/.test(code)));
    const end = this.consumeBlockEnd(braced ? "}" : "end", `func ${name.name}`);
    return {
      kind: "FunctionDeclaration",
      name,
      parameters,
      body,
      comment: header.comment,
      span: { start: header.span.start, end },
    };
  }

  private parseIfChain(): IfStatement {
    const clauses: { header: IfHeader; test: Expression; body: Statement[]; braced: boolean }[] = [];
    let alternate: Statement[] = [];
    let header = this.currentHeader();
    let end: number;
    while (true) {
      const braced = header.code.endsWith("{");
      const conditionText = header.code
        .replace(/^(?:else\s+)?if\b/, "")
        .replace(/\{$/, "")
        .trim();
      const keywordLength = header.code.indexOf("if") + 2;
      const conditionOffset = findSubsequenceOffset(header.code, conditionText, keywordLength);
      const test = this.parseExpressionText(conditionText, header.codeStart + conditionOffset) ?? {
        kind: "BooleanLiteral",
        value: false,
        span: header.span,
      };
      this.index++;
      const body = this.parseStatements((code) => (braced ? code.startsWith("}") : /^(?:else\b|endif\b)/.test(code)));
      clauses.push({ header, test, body, braced });
      end = this.lines[Math.max(0, this.index - 1)]?.end ?? header.span.end;
      if (this.index >= this.lines.length) {
        this.diagnostics.push(error("ICX002", "Блок if не закрыт", header.span));
        break;
      }
      const closer = this.lines[this.index]!;
      const closerCode = closer.code.trim();
      let remainder = closerCode;
      if (braced) {
        remainder = closerCode.slice(1).trim();
        if (!closerCode.startsWith("}")) {
          this.diagnostics.push(error("ICX002", "Ожидалась }", this.lineSpan(closer)));
          break;
        }
      }
      if (/^else\s+if\b/.test(remainder)) {
        header = {
          code: remainder,
          codeStart: closer.codeStart + closer.code.indexOf(remainder),
          comment: closer.comment,
          span: this.lineSpan(closer),
        };
        continue;
      }
      if (/^else\b/.test(remainder)) {
        const elseBraced = remainder.endsWith("{");
        this.index++;
        alternate = this.parseStatements((code) => (elseBraced ? code.startsWith("}") : /^endif\b/.test(code)));
        end = this.consumeBlockEnd(elseBraced ? "}" : "endif", "if");
        break;
      }
      if ((!braced && /^endif\b/.test(remainder)) || (braced && remainder === "")) {
        end = closer.end;
        this.index++;
        break;
      }
      this.diagnostics.push(error("ICX002", "Некорректное окончание блока if", this.lineSpan(closer)));
      this.index++;
      break;
    }
    let result: IfStatement | undefined;
    for (let i = clauses.length - 1; i >= 0; i--) {
      const clause = clauses[i]!;
      result = {
        kind: "IfStatement",
        test: clause.test,
        consequent: clause.body,
        alternate: result ? [result] : alternate,
        comment: clause.header.comment,
        span: { start: clause.header.span.start, end },
      };
      alternate = [];
    }
    return result!;
  }

  private parseWhile(): WhileStatement {
    const header = this.currentHeader();
    const braced = header.code.endsWith("{");
    const conditionText = header.code
      .replace(/^while\b/, "")
      .replace(/\{$/, "")
      .trim();
    const conditionOffset = findSubsequenceOffset(header.code, conditionText, 5);
    const test = this.parseExpressionText(conditionText, header.codeStart + conditionOffset) ?? {
      kind: "BooleanLiteral",
      value: false,
      span: header.span,
    };
    this.index++;
    const body = this.parseStatements((code) => (braced ? code.startsWith("}") : /^endwhile\b/.test(code)));
    const end = this.consumeBlockEnd(braced ? "}" : "endwhile", "while");
    return { kind: "WhileStatement", test, body, comment: header.comment, span: { start: header.span.start, end } };
  }

  private parseFor(): ForStatement | ForOfStatement {
    const header = this.currentHeader();
    const braced = header.code.endsWith("{");
    const bodyText = header.code
      .replace(/^for\b/, "")
      .replace(/\{$/, "")
      .trim();
    const bodyOffset = header.codeStart + findSubsequenceOffset(header.code, bodyText, 3);
    const forOf = bodyText.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+in\s+(?:(reverse)\s+)?([A-Za-z_][A-Za-z0-9_]*)$/);
    if (forOf) {
      const itemOffset = bodyOffset + bodyText.indexOf(forOf[1]!);
      const arrayOffset = bodyOffset + bodyText.lastIndexOf(forOf[3]!);
      this.index++;
      const body = this.parseStatements((code) => (braced ? code.startsWith("}") : /^endfor\b/.test(code)));
      const end = this.consumeBlockEnd(braced ? "}" : "endfor", "for");
      return {
        kind: "ForOfStatement",
        item: { kind: "Identifier", name: forOf[1]!, span: { start: itemOffset, end: itemOffset + forOf[1]!.length } },
        array: {
          kind: "Identifier",
          name: forOf[3]!,
          span: { start: arrayOffset, end: arrayOffset + forOf[3]!.length },
        },
        reverse: Boolean(forOf[2]),
        body,
        comment: header.comment,
        span: { start: header.span.start, end },
      };
    }
    const parts = splitTopLevel(bodyText, ";");
    if (parts.length !== 3) {
      this.diagnostics.push(
        error("ICX003", "for ожидает: инициализация; условие; шаг или item in [reverse] array", header.span),
      );
    }
    const initText = parts[0]?.text ?? "";
    let init: VariableDeclaration | Expression | undefined;
    if (/^(?:shared\s+)?var\b/.test(initText)) {
      init = this.parseVariable(initText, bodyOffset + (parts[0]?.offset ?? 0));
    } else if (initText) {
      init = this.parseExpressionText(initText, bodyOffset + (parts[0]?.offset ?? 0));
    }
    const testText = parts[1]?.text ?? "";
    const updateText = parts[2]?.text ?? "";
    const test = testText ? this.parseExpressionText(testText, bodyOffset + (parts[1]?.offset ?? 0)) : undefined;
    const update = updateText ? this.parseExpressionText(updateText, bodyOffset + (parts[2]?.offset ?? 0)) : undefined;
    this.index++;
    const body = this.parseStatements((code) => (braced ? code.startsWith("}") : /^endfor\b/.test(code)));
    const end = this.consumeBlockEnd(braced ? "}" : "endfor", "for");
    return {
      kind: "ForStatement",
      init,
      test,
      update,
      body,
      comment: header.comment,
      span: { start: header.span.start, end },
    };
  }

  private parseHousing(): HousingStatement {
    const line = this.lines[this.index]!;
    const match = line.code.trim().match(/^housing\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+(loop))?\s*\{?/);
    if (!match) {
      this.diagnostics.push(error("ICX004", "Ожидается housing Name [loop] { ... }", this.lineSpan(line)));
      this.index++;
      return {
        kind: "HousingStatement",
        name: { kind: "Identifier", name: `Invalid${this.index}`, span: this.lineSpan(line) },
        body: [],
        span: this.lineSpan(line),
      };
    }
    const nameStart = line.codeStart + line.code.indexOf(match[1]!);
    const name: Identifier = {
      kind: "Identifier",
      name: match[1]!,
      span: { start: nameStart, end: nameStart + match[1]!.length },
    };
    this.index++;
    const body = this.parseStatements((code) => code.startsWith("}"));
    const end = this.consumeBlockEnd("}", `housing ${name.name}`);
    return {
      kind: "HousingStatement",
      name,
      loop: Boolean(match[2]),
      body,
      comment: line.comment,
      span: { start: line.codeStart, end },
    };
  }

  private parseRemote(): RemoteStatement {
    const line = this.lines[this.index]!;
    const match = line.code.trim().match(/^remote\s+([A-Za-z_][A-Za-z0-9_]*)\s+via\s+(.+)$/);
    if (!match) {
      this.diagnostics.push(error("ICX005", "Ожидается remote Housing via dN", this.lineSpan(line)));
      this.index++;
      return {
        kind: "RemoteStatement",
        housing: { kind: "Identifier", name: "Invalid", span: this.lineSpan(line) },
        device: { kind: "Identifier", name: "db", span: this.lineSpan(line) },
        span: this.lineSpan(line),
      };
    }
    const nameStart = line.codeStart + line.code.indexOf(match[1]!);
    const deviceOffset = line.codeStart + line.code.lastIndexOf(match[2]!);
    this.index++;
    return {
      kind: "RemoteStatement",
      housing: { kind: "Identifier", name: match[1]!, span: { start: nameStart, end: nameStart + match[1]!.length } },
      device: this.parseExpressionText(match[2]!, deviceOffset)!,
      comment: line.comment,
      span: this.lineSpan(line),
    };
  }

  private parseVariableLine(line: SourceLine): VariableDeclaration {
    return this.parseVariable(line.code.trim(), line.codeStart + line.code.indexOf(line.code.trim()));
  }

  private parseVariable(text: string, start: number): VariableDeclaration {
    const match = text.match(
      /^(shared\s+)?var\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+in\s+((?:r(?:1[0-7]|[0-9]))|sp|ra))?\s*(?:=\s*([\s\S]*))?$/,
    );
    if (!match) {
      this.diagnostics.push(
        error("ICX006", "Ожидается [shared] var name [in rN] [= expression]", { start, end: start + text.length }),
      );
      return {
        kind: "VariableDeclaration",
        name: { kind: "Identifier", name: `invalid_${start}`, span: { start, end: start + text.length } },
        span: { start, end: start + text.length },
      };
    }
    const nameOffset = text.indexOf(match[2]!);
    const initializerText = match[4]?.trim();
    const initializerOffset = initializerText ? text.lastIndexOf(initializerText) : text.length;
    return {
      kind: "VariableDeclaration",
      name: {
        kind: "Identifier",
        name: match[2]!,
        span: { start: start + nameOffset, end: start + nameOffset + match[2]!.length },
      },
      shared: Boolean(match[1]),
      pin: match[3],
      initializer: initializerText ? this.parseExpressionText(initializerText, start + initializerOffset) : undefined,
      span: { start, end: start + text.length },
    };
  }

  private parseExpressionText(text: string, start: number): Expression | undefined {
    if (!text.trim()) return undefined;
    const leading = text.length - text.trimStart().length;
    const expressionStart = start + leading;
    const parser = new ExpressionParser(text.trim(), expressionStart, this.diagnostics);
    return parser.parse();
  }

  private currentHeader(): IfHeader {
    const line = this.lines[this.index]!;
    const code = line.code.trim();
    return {
      code,
      codeStart: line.codeStart + line.code.indexOf(code),
      comment: line.comment,
      span: this.lineSpan(line),
    };
  }

  private consumeBlockEnd(expected: string, name: string): number {
    const line = this.lines[this.index];
    if (!line) {
      const end = this.source.length;
      this.diagnostics.push(
        error("ICX002", `Блок ${name} не закрыт; ожидалось ${expected}`, { start: Math.max(0, end - 1), end }),
      );
      return end;
    }
    const valid = expected === "}" ? line.code.trim().startsWith("}") : line.code.trim().startsWith(expected);
    if (!valid) this.diagnostics.push(error("ICX002", `Ожидалось ${expected} для ${name}`, this.lineSpan(line)));
    this.index++;
    return line.end;
  }

  private isRaw(line: SourceLine): boolean {
    const trimmed = line.text.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith("#") || /^[A-Za-z_][A-Za-z0-9_]*:\s*(?:#.*)?$/.test(trimmed)) return true;
    const opcode = stripComment(trimmed).trim().split(/\s+/, 1)[0]?.toLowerCase();
    return opcode ? INSTRUCTION_SET.has(opcode) : false;
  }

  private raw(line: SourceLine): Statement {
    const text = line.text.trim();
    const opcode = stripComment(text).trim().split(/\s+/, 1)[0]?.toLowerCase();
    return {
      kind: "RawStatement",
      text,
      opcode,
      span: { start: line.start + line.text.indexOf(text), end: line.end },
    };
  }

  private lineSpan(line: SourceLine): SourceSpan {
    return { start: line.codeStart, end: line.end };
  }
}

class ExpressionParser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(
    source: string,
    offset: number,
    private readonly diagnostics: Diagnostic[],
  ) {
    this.tokens = new Lexer(source)
      .tokenize()
      .map((token) => ({ ...token, start: token.start + offset, end: token.end + offset }));
  }

  parse(): Expression | undefined {
    const expression = this.parseExpression();
    if (!expression) return undefined;
    const current = this.current();
    if (current.type !== "eof") {
      this.diagnostics.push(
        error("ICX101", `Неожиданный токен ${current.value}`, { start: current.start, end: current.end }),
      );
    }
    return expression;
  }

  private parseExpression(minPrecedence = 1): Expression | undefined {
    let left = this.parsePrefix();
    if (!left) return undefined;
    while (true) {
      const token = this.current();
      const precedence = binaryPrecedence[token.value];
      if (!precedence || precedence < minPrecedence) break;
      this.index++;
      const right = this.parseExpression(precedence + (precedence === 1 ? 0 : 1));
      if (!right) {
        this.diagnostics.push(
          error("ICX102", `После ${token.value} ожидается выражение`, { start: token.start, end: token.end }),
        );
        break;
      }
      left =
        precedence === 1
          ? {
              kind: "AssignmentExpression",
              operator: token.value as "=" | "+=" | "-=" | "*=" | "/=" | "%=",
              left,
              right,
              span: { start: left.span.start, end: right.span.end },
            }
          : {
              kind: "BinaryExpression",
              operator: token.value,
              left,
              right,
              span: { start: left.span.start, end: right.span.end },
            };
    }
    return left;
  }

  private parsePrefix(): Expression | undefined {
    const token = this.current();
    let expression: Expression;
    if (token.type === "number") {
      this.index++;
      expression = { kind: "NumberLiteral", raw: token.value, span: this.tokenSpan(token) };
    } else if (token.type === "string") {
      this.index++;
      expression = {
        kind: "StringLiteral",
        raw: token.value,
        value: token.value.slice(1, -1),
        span: this.tokenSpan(token),
      };
    } else if (token.type === "identifier") {
      this.index++;
      expression =
        token.value === "true" || token.value === "false"
          ? { kind: "BooleanLiteral", value: token.value === "true", span: this.tokenSpan(token) }
          : { kind: "Identifier", name: token.value, span: this.tokenSpan(token) };
    } else if (["!", "-", "+", "~"].includes(token.value)) {
      this.index++;
      const argument = this.parseExpression(12);
      if (!argument) return undefined;
      expression = {
        kind: "UnaryExpression",
        operator: token.value as "!" | "-" | "+" | "~",
        argument,
        span: { start: token.start, end: argument.span.end },
      };
    } else if (["++", "--"].includes(token.value)) {
      this.index++;
      const argument = this.parseExpression(12);
      if (!argument) return undefined;
      expression = {
        kind: "UpdateExpression",
        operator: token.value as "++" | "--",
        argument,
        prefix: true,
        span: { start: token.start, end: argument.span.end },
      };
    } else if (token.value === "[") {
      this.index++;
      const elements: Expression[] = [];
      while (this.current().value !== "]" && this.current().type !== "eof") {
        const element = this.parseExpression();
        if (!element) break;
        elements.push(element);
        if (this.current().value === ",") this.index++;
        else break;
      }
      const close = this.current();
      if (close.value === "]") this.index++;
      else this.diagnostics.push(error("ICX106", "Ожидалась ]", this.tokenSpan(close)));
      expression = {
        kind: "ArrayLiteral",
        elements,
        span: { start: token.start, end: close.type === "eof" ? (elements.at(-1)?.span.end ?? token.end) : close.end },
      };
    } else if (token.value === "(") {
      this.index++;
      const inner = this.parseExpression();
      const close = this.current();
      if (close.value !== ")") {
        this.diagnostics.push(error("ICX103", "Ожидалась )", { start: close.start, end: close.end }));
      } else {
        this.index++;
      }
      if (!inner) return undefined;
      expression = { ...inner, span: { start: token.start, end: close.type === "eof" ? inner.span.end : close.end } };
    } else {
      this.diagnostics.push(
        error("ICX104", `Ожидалось выражение, получено ${token.value || "конец строки"}`, this.tokenSpan(token)),
      );
      return undefined;
    }
    return this.parsePostfix(expression);
  }

  private parsePostfix(expression: Expression): Expression {
    while (true) {
      const token = this.current();
      if (token.value === ".") {
        this.index++;
        const property = this.current();
        if (property.type !== "identifier") {
          this.diagnostics.push(error("ICX105", "После . ожидается имя свойства", this.tokenSpan(property)));
          break;
        }
        this.index++;
        expression = {
          kind: "MemberExpression",
          object: expression,
          property: { kind: "Identifier", name: property.value, span: this.tokenSpan(property) },
          span: { start: expression.span.start, end: property.end },
        };
        continue;
      }
      if (token.value === "(") {
        this.index++;
        const args: Expression[] = [];
        while (this.current().value !== ")" && this.current().type !== "eof") {
          const argument = this.parseExpression();
          if (!argument) break;
          args.push(argument);
          if (this.current().value === ",") this.index++;
          else break;
        }
        const close = this.current();
        if (close.value === ")") this.index++;
        else this.diagnostics.push(error("ICX103", "Ожидалась )", this.tokenSpan(close)));
        expression = {
          kind: "CallExpression",
          callee: expression,
          arguments: args,
          span: { start: expression.span.start, end: close.type === "eof" ? expression.span.end : close.end },
        };
        continue;
      }
      if (token.value === "[") {
        this.index++;
        const index = this.parseExpression();
        const close = this.current();
        if (close.value === "]") this.index++;
        else this.diagnostics.push(error("ICX106", "Ожидалась ]", this.tokenSpan(close)));
        if (!index) break;
        expression = {
          kind: "IndexExpression",
          object: expression,
          index,
          span: { start: expression.span.start, end: close.type === "eof" ? index.span.end : close.end },
        };
        continue;
      }
      if (token.value === "++" || token.value === "--") {
        this.index++;
        expression = {
          kind: "UpdateExpression",
          operator: token.value,
          argument: expression,
          prefix: false,
          span: { start: expression.span.start, end: token.end },
        };
        continue;
      }
      break;
    }
    return expression;
  }

  private current(): Token {
    return this.tokens[this.index] ?? this.tokens[this.tokens.length - 1]!;
  }

  private tokenSpan(token: Token): SourceSpan {
    return { start: token.start, end: token.end };
  }
}

function stripComment(text: string): string {
  return splitComment(text).code;
}

function splitComment(text: string): { code: string; comment: string } {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if ((char === '"' || char === "'") && text[i - 1] !== "\\") {
      quote = quote === char ? "" : quote || char;
    }
    if (char === "#" && !quote) return { code: text.slice(0, i), comment: text.slice(i).trim() };
  }
  return { code: text, comment: "" };
}

function findSubsequenceOffset(source: string, part: string, fallback: number): number {
  if (!part) return fallback;
  const index = source.indexOf(part, fallback);
  return index < 0 ? fallback : index;
}

function splitTopLevel(source: string, separator: string): { text: string; offset: number }[] {
  const result: { text: string; offset: number }[] = [];
  let depth = 0;
  let start = 0;
  let quote = "";
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if ((char === '"' || char === "'") && source[i - 1] !== "\\") quote = quote === char ? "" : quote || char;
    if (quote) continue;
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (char === separator && depth === 0) {
      const raw = source.slice(start, i);
      const leading = raw.length - raw.trimStart().length;
      result.push({ text: raw.trim(), offset: start + leading });
      start = i + 1;
    }
  }
  const raw = source.slice(start);
  const leading = raw.length - raw.trimStart().length;
  result.push({ text: raw.trim(), offset: start + leading });
  return result;
}
