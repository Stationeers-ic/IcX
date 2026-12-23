import type {
  AnalysisResult,
  DefineSymbol,
  FunctionSymbol,
  HousingUnit,
  RemoteLink,
  VariableSymbol,
} from "../analysis/analyzer";
import { error, type Diagnostic, type SourceSpan } from "../core/diagnostics";
import { batchMethodCall, type BatchMethodCall } from "../core/batch";
import { isBuiltinCheckName, type BuiltinCheckName } from "../core/checks";
import { evaluateConstExpression } from "../core/const-eval";
import { networkMethodCall, type NetworkMethodCall } from "../core/network";
import { CONSTANT_SET, isDeviceName, isLogicName, isRegisterName, MATH_FUNCTION_ARITY } from "../ic10-metadata";
import type { CallExpression, Expression, Statement } from "../syntax/ast";
import { calculateMemoryUsage, type MemoryUsage } from "../core/usage";
import type { TargetLimits } from "../core/target";
import { SCRATCH_REGISTERS } from "./locations";

export interface GeneratedLine {
  text: string;
  span: SourceSpan;
}

export interface SourceMapEntry {
  outputLine: number;
  sourceStart: number;
  sourceEnd: number;
}

export interface IcxConsoleEvent {
  level: "log" | "warn" | "error";
  outputLine: number;
  span: SourceSpan;
  arguments: Expression[];
  constants: Record<string, string>;
}

export interface GeneratedOutput {
  name: string;
  fileName: string;
  code: string;
  lines: GeneratedLine[];
  sourceMap: SourceMapEntry[];
  consoleEvents: IcxConsoleEvent[];
  memUsage: MemoryUsage;
}

export interface GenerateResult {
  outputs: GeneratedOutput[];
  diagnostics: Diagnostic[];
}

const binaryOpcodes: Record<string, string> = {
  "+": "add",
  "-": "sub",
  "*": "mul",
  "/": "div",
  "%": "mod",
  "<<": "sll",
  ">>": "sra",
  "&": "and",
  "|": "or",
  "^": "xor",
  "==": "seq",
  "!=": "sne",
  ">": "sgt",
  "<": "slt",
  ">=": "sge",
  "<=": "sle",
};

const branchOpcodes: Record<string, [string, string]> = {
  "==": ["beq", "bne"],
  "!=": ["bne", "beq"],
  ">": ["bgt", "ble"],
  "<": ["blt", "bge"],
  ">=": ["bge", "blt"],
  "<=": ["ble", "bgt"],
};

export function generateIc10(analysis: AnalysisResult, limits: TargetLimits): GenerateResult {
  return new Generator(analysis, limits).run();
}

class Generator {
  private readonly diagnostics: Diagnostic[] = [];
  private readonly outputs: GeneratedOutput[] = [];
  private readonly referenceSymbols = new Map<string, VariableSymbol>();
  private readonly functionReferences = new Map<string, FunctionSymbol>();
  private readonly defineReferences = new Map<string, DefineSymbol>();
  private readonly functionLabels = new Map<FunctionSymbol, string>();
  private readonly returnLabels = new Map<FunctionSymbol, string>();
  private currentFunction?: FunctionSymbol;
  private housing!: HousingUnit;
  private lines: GeneratedLine[] = [];
  private consoleEvents: IcxConsoleEvent[] = [];
  private useAlias = false;
  private useComments = false;
  private useDefines = false;
  private labelId = 0;
  private stackStartsAtZero = false;
  private readonly generatedLabels = new Set<string>();
  private readonly loopStack: { breakLabel: string; continueLabel: string }[] = [];

  constructor(
    private readonly analysis: AnalysisResult,
    private readonly limits: TargetLimits,
  ) {
    for (const reference of analysis.references) {
      if (reference.symbol.kind === "variable") {
        this.referenceSymbols.set(this.key(reference.span), reference.symbol);
      } else if (reference.symbol.kind === "function") {
        this.functionReferences.set(this.key(reference.span), reference.symbol);
      } else if (reference.symbol.kind === "define") {
        this.defineReferences.set(this.key(reference.span), reference.symbol);
      }
    }
  }

  run(): GenerateResult {
    for (const housing of this.analysis.housings) {
      this.housing = housing;
      this.lines = [];
      this.consoleEvents = [];
      this.useAlias = this.hasDirective(housing, "alias");
      this.useComments = this.hasDirective(housing, "comment");
      this.useDefines = this.hasDirective(housing, "defines");
      this.labelId = 0;
      this.stackStartsAtZero = false;
      this.generatedLabels.clear();
      this.loopStack.length = 0;
      this.currentFunction = undefined;
      this.functionLabels.clear();
      this.returnLabels.clear();
      for (const symbol of housing.functions.values()) {
        this.functionLabels.set(symbol, this.label(`func_${symbol.name}`));
        this.returnLabels.set(symbol, this.label(`return_${symbol.name}`));
      }
      if (housing.statement && this.useComments) this.emitGlobalComments();
      const housingLoop = housing.statement?.loop ?? false;
      if (housingLoop) this.emitInfiniteLoop(housing.body, housing.span);
      else this.emitStatements(housing.body);
      if (housing.functions.size) {
        const reachesFunctions = !housingLoop || this.containsLoopBreak(housing.body);
        const endLabel = reachesFunctions ? this.label("program_end") : undefined;
        if (endLabel) this.emit(`j ${endLabel}`, housing.span);
        for (const symbol of housing.functions.values()) this.emitFunction(symbol);
        if (endLabel) this.emit(`${endLabel}:`, housing.span);
        housing.needsStack = true;
      }
      const generatedLineCount = this.lines.length;
      if (this.useDefines) this.lines.unshift(...this.globalDefineLines(housing));
      if (housing.needsStack) {
        const stackPointer = this.stackStartsAtZero ? 0 : housing.localSlots + housing.remoteSlots;
        this.lines.unshift({ text: `move sp ${stackPointer}`, span: housing.span });
      }
      if (this.useAlias) this.lines.unshift(...this.remoteAliasLines());
      if (this.useComments) this.lines.unshift(...this.connectionHeader());
      const prefixLength = this.lines.length - generatedLineCount;
      for (const event of this.consoleEvents) event.outputLine += prefixLength;
      this.resolveGeneratedLabels();
      this.outputs.push({
        name: housing.name,
        fileName: `${housing.name}.ic10`,
        code: this.lines.map((line) => line.text).join("\n"),
        sourceMap: this.lines.map((line, outputLine) => ({
          outputLine,
          sourceStart: line.span.start,
          sourceEnd: line.span.end,
        })),
        lines: [...this.lines],
        memUsage: calculateMemoryUsage({ lines: this.lines }, housing, this.limits),
        consoleEvents: this.consoleEvents.map((event) => ({ ...event })),
      });
    }
    return { outputs: this.outputs, diagnostics: this.diagnostics };
  }

  private emitStatements(statements: Statement[]): void {
    for (const statement of statements) this.emitStatement(statement);
  }

  private emitStatement(statement: Statement): void {
    const firstLine = this.lines.length;
    this.emitStatementBody(statement);
    if (!this.useComments || !statement.comment) return;
    const line = this.lines[firstLine];
    if (line) line.text += ` ${statement.comment}`;
    else if (statement.kind !== "UseStatement") this.emit(statement.comment, statement.span);
  }

  private emitStatementBody(statement: Statement): void {
    switch (statement.kind) {
      case "ConstDeclaration": {
        if (this.useDefines) {
          const symbol = this.housing.defines.get(statement.name.name);
          if (symbol) this.emit(`define ${symbol.name} ${symbol.value}`, statement.span);
        }
        return;
      }
      case "VariableDeclaration": {
        const symbol = this.housing.variables.find((candidate) => candidate.declaration === statement);
        if (!symbol?.location) return;
        if (statement.initializer?.kind === "ArrayLiteral" && symbol.location.kind === "memory") {
          this.emitArrayInitializer(symbol, statement.initializer.elements);
          return;
        }
        const initializer =
          statement.initializer ?? ({ kind: "NumberLiteral", raw: "0", span: statement.span } as Expression);
        if (symbol.location.kind === "register") {
          this.emitInto(initializer, symbol.location.register);
        } else {
          this.emitInto(initializer, "r14");
          this.store(symbol, "r14", statement.span);
        }
        return;
      }
      case "RawStatement": {
        let text = statement.text;
        const code = stripComment(text).trim();
        if (!code) {
          if (this.useComments) this.emit(text, statement.span);
          return;
        }
        if (statement.opcode === "alias" && !this.useAlias) {
          const comment = commentText(text);
          if (this.useComments && comment) this.emit(comment, statement.span);
          return;
        }
        const references = [...(this.analysis.rawReferences.get(statement) ?? [])].sort(
          (a, b) => b.span.start - a.span.start,
        );
        for (const reference of references) {
          let replacement: string | undefined;
          if (reference.symbol.kind === "variable" && reference.symbol.location?.kind === "register") {
            replacement = reference.symbol.location.register;
          } else if (reference.symbol.kind === "define" && reference.symbol.declaration && !this.useDefines) {
            replacement = reference.symbol.value;
          } else if (reference.symbol.kind === "alias" && !this.useAlias) {
            replacement = reference.symbol.target;
          }
          if (!replacement) continue;
          const start = reference.span.start - statement.span.start;
          const end = reference.span.end - statement.span.start;
          text = text.slice(0, start) + replacement + text.slice(end);
        }
        this.emit(this.useComments ? text : stripComment(text).trimEnd(), statement.span);
        return;
      }
      case "ExpressionStatement":
        this.emitExpressionStatement(statement.expression);
        return;
      case "BlockStatement":
        this.emitStatements(statement.body);
        return;
      case "IfStatement":
        this.emitIf(statement);
        return;
      case "WhileStatement": {
        if (statement.test.kind === "BooleanLiteral") {
          if (statement.test.value) this.emitInfiniteLoop(statement.body, statement.span);
          return;
        }
        const start = this.label("while_start");
        const end = this.label("while_end");
        this.emit(`${start}:`, statement.span);
        this.emitCondition(statement.test, false, end);
        this.loopStack.push({ breakLabel: end, continueLabel: start });
        this.emitStatements(statement.body);
        this.loopStack.pop();
        this.emit(`j ${start}`, statement.span);
        this.emit(`${end}:`, statement.span);
        return;
      }
      case "ForStatement": {
        if (statement.init) {
          if (statement.init.kind === "VariableDeclaration") this.emitStatement(statement.init);
          else this.emitExpressionStatement(statement.init);
        }
        const start = this.label("for_start");
        const update = this.label("for_update");
        const end = this.label("for_end");
        this.emit(`${start}:`, statement.span);
        if (statement.test) this.emitCondition(statement.test, false, end);
        this.loopStack.push({ breakLabel: end, continueLabel: update });
        this.emitStatements(statement.body);
        this.loopStack.pop();
        this.emit(`${update}:`, statement.span);
        if (statement.update) this.emitExpressionStatement(statement.update);
        this.emit(`j ${start}`, statement.span);
        this.emit(`${end}:`, statement.span);
        return;
      }
      case "ForOfStatement": {
        const symbols = this.analysis.forOfLoops.get(statement);
        if (!symbols?.array.location || symbols.array.location.kind !== "memory") return;
        const start = this.label("for_of_start");
        const update = this.label("for_of_update");
        const end = this.label("for_of_end");
        this.setValue(symbols.index, statement.reverse ? symbols.array.arrayLength! - 1 : 0, statement.span);
        this.emit(`${start}:`, statement.span);
        this.load(symbols.index, "r14", statement.span);
        this.emit(
          `${statement.reverse ? "blt" : "bge"} r14 ${statement.reverse ? 0 : symbols.array.arrayLength} ${end}`,
          statement.span,
        );
        this.emit(`add r15 r14 ${symbols.array.location.address}`, statement.span);
        this.emit("get r14 db r15", statement.array.span);
        this.store(symbols.item, "r14", statement.item.span);
        this.loopStack.push({ breakLabel: end, continueLabel: update });
        this.emitStatements(statement.body);
        this.loopStack.pop();
        this.emit(`${update}:`, statement.span);
        this.load(symbols.index, "r14", statement.span);
        this.emit(`${statement.reverse ? "sub" : "add"} r14 r14 1`, statement.span);
        this.store(symbols.index, "r14", statement.span);
        this.emit(`j ${start}`, statement.span);
        this.emit(`${end}:`, statement.span);
        return;
      }
      case "BreakStatement":
        if (this.loopStack.length) this.emit(`j ${this.loopStack.at(-1)!.breakLabel}`, statement.span);
        return;
      case "ContinueStatement":
        if (this.loopStack.length) this.emit(`j ${this.loopStack.at(-1)!.continueLabel}`, statement.span);
        return;
      case "FunctionDeclaration":
        return;
      case "ReturnStatement": {
        if (!this.currentFunction) return;
        if (statement.argument) this.emitInto(statement.argument, "r14");
        else this.emit("move r14 0", statement.span);
        this.emit(`j ${this.returnLabels.get(this.currentFunction)!}`, statement.span);
        return;
      }
      case "RemoteStatement":
      case "HousingStatement":
      case "UseStatement":
        return;
    }
  }

  private emitInfiniteLoop(statements: Statement[], sourceSpan: SourceSpan): void {
    const start = this.label("loop_start");
    const end = this.label("loop_end");
    this.emit(`${start}:`, sourceSpan);
    this.loopStack.push({ breakLabel: end, continueLabel: start });
    this.emitStatements(statements);
    this.loopStack.pop();
    this.emit(`j ${start}`, sourceSpan);
    this.emit(`${end}:`, sourceSpan);
  }

  private containsLoopBreak(statements: Statement[]): boolean {
    return statements.some((statement) => {
      if (statement.kind === "BreakStatement") return true;
      if (statement.kind === "BlockStatement") return this.containsLoopBreak(statement.body);
      if (statement.kind === "IfStatement") {
        return this.containsLoopBreak(statement.consequent) || this.containsLoopBreak(statement.alternate);
      }
      return false;
    });
  }

  private emitFunction(symbol: FunctionSymbol): void {
    this.currentFunction = symbol;
    const declaration = symbol.declaration;
    this.emit(`${this.functionLabels.get(symbol)!}:`, declaration.span);
    this.emit("push ra", declaration.span);
    const pinned = symbol.variables.filter((variable) => variable.pin);
    for (const variable of pinned) {
      if (variable.location?.kind === "register")
        this.emit(`push ${variable.location.register}`, variable.declaration.span);
    }
    this.emit("move r14 0", declaration.span);
    this.emitStatements(declaration.body);
    this.emit(`${this.returnLabels.get(symbol)!}:`, declaration.span);
    for (const variable of [...pinned].reverse()) {
      if (variable.location?.kind === "register")
        this.emit(`pop ${variable.location.register}`, variable.declaration.span);
    }
    this.emit("pop ra", declaration.span);
    this.emit("j ra", declaration.span);
    this.currentFunction = undefined;
  }

  private emitIf(statement: Extract<Statement, { kind: "IfStatement" }>): void {
    if (statement.test.kind === "BooleanLiteral") {
      this.emitStatements(statement.test.value ? statement.consequent : statement.alternate);
      return;
    }
    const elseLabel = this.label("else");
    const endLabel = this.label("endif");
    this.emitCondition(statement.test, false, elseLabel);
    this.emitStatements(statement.consequent);
    if (statement.alternate.length) {
      this.emit(`j ${endLabel}`, statement.span);
      this.emit(`${elseLabel}:`, statement.span);
      this.emitStatements(statement.alternate);
      this.emit(`${endLabel}:`, statement.span);
    } else {
      this.emit(`${elseLabel}:`, statement.span);
    }
  }

  private emitExpressionStatement(expression: Expression): void {
    if (expression.kind === "AssignmentExpression") {
      this.emitAssignment(expression);
      return;
    }
    if (expression.kind === "UpdateExpression") {
      this.emitUpdate(expression, false);
      return;
    }
    if (expression.kind === "CallExpression" && expression.callee.kind === "MemberExpression") {
      const member = expression.callee;
      const network = networkMethodCall(expression);
      if (network) {
        if (network.method.name === "write") this.emitNetworkWrite(network);
        else this.emitNetworkExpression(network, "r14");
        return;
      }
      const batch = batchMethodCall(expression);
      if (batch) {
        if (batch.method.name === "read") this.emitBatchRead(batch, "r14");
        if (batch.method.name === "write") this.emitBatchWrite(batch);
        return;
      }
      if (
        member.object.kind === "Identifier" &&
        member.object.name === "debug" &&
        ["log", "warn", "error"].includes(member.property.name)
      ) {
        this.consoleEvents.push({
          level: member.property.name as "log" | "warn" | "error",
          outputLine: this.lines.length,
          span: expression.span,
          arguments: expression.arguments,
          constants: Object.fromEntries(
            [...this.analysis.globalDefines.values(), ...this.housing.defines.values()].map((symbol) => [
              symbol.name,
              symbol.value,
            ]),
          ),
        });
        return;
      }
      const device = this.device(member.object);
      if (!device) return;
      const argument = expression.arguments[0];
      const operand = argument ? this.directOperand(argument) : undefined;
      if (argument && operand === undefined) this.emitInto(argument, "r14");
      this.emit(`s ${device} ${member.property.name} ${operand ?? (argument ? "r14" : "1")}`, expression.span);
      return;
    }
    this.emitInto(expression, "r14");
  }

  private emitInto(expression: Expression, target: string): void {
    switch (expression.kind) {
      case "NumberLiteral":
        this.emit(`move ${target} ${expression.raw}`, expression.span);
        return;
      case "BooleanLiteral":
        this.emit(`move ${target} ${expression.value ? 1 : 0}`, expression.span);
        return;
      case "StringLiteral":
        this.diagnostics.push(
          error("ICX401", "Строка допустима только в HASH() или STR()", expression.span, this.housing.name),
        );
        this.emit(`move ${target} 0`, expression.span);
        return;
      case "ArrayLiteral":
        this.emit(`move ${target} 0`, expression.span);
        return;
      case "Identifier": {
        const symbol = this.referenceSymbols.get(this.key(expression.span));
        if (symbol) {
          this.load(symbol, target, expression.span);
          return;
        }
        const define = this.defineReferences.get(this.key(expression.span));
        if (define?.declaration && !this.useDefines) {
          this.emit(`move ${target} ${define.value}`, expression.span);
          return;
        }
        this.emit(`move ${target} ${expression.name}`, expression.span);
        return;
      }
      case "MemberExpression": {
        const array = this.arraySymbol(expression.object);
        if (array && expression.property.name === "length") {
          this.emit(`move ${target} ${array.arrayLength}`, expression.span);
          return;
        }
        const constant = this.constantName(expression);
        if (constant) {
          this.emit(`move ${target} ${constant}`, expression.span);
          return;
        }
        const shared = this.referenceSymbols.get(this.key(expression.property.span));
        if (shared) {
          this.load(shared, target, expression.span);
          return;
        }
        const device = this.device(expression.object);
        if (device) this.emit(`l ${target} ${device} ${expression.property.name}`, expression.span);
        return;
      }
      case "IndexExpression": {
        const array = this.arraySymbol(expression.object);
        if (!array?.location || array.location.kind !== "memory") return;
        const address = this.otherRegister(target);
        this.emitArrayAddress(expression.index, array, address);
        this.emit(`get ${target} db ${address}`, expression.span);
        return;
      }
      case "UnaryExpression": {
        const literal = this.directOperand(expression);
        if (literal !== undefined) {
          this.emit(`move ${target} ${literal}`, expression.span);
          return;
        }
        const operand = this.directOperand(expression.argument);
        if (operand !== undefined) {
          if (expression.operator === "+") this.emit(`move ${target} ${operand}`, expression.span);
          if (expression.operator === "!") this.emit(`seqz ${target} ${operand}`, expression.span);
          if (expression.operator === "-") this.emit(`sub ${target} 0 ${operand}`, expression.span);
          if (expression.operator === "~") this.emit(`not ${target} ${operand}`, expression.span);
          return;
        }
        this.emitInto(expression.argument, target);
        if (expression.operator === "!") this.emit(`seqz ${target} ${target}`, expression.span);
        if (expression.operator === "-") this.emit(`sub ${target} 0 ${target}`, expression.span);
        if (expression.operator === "~") this.emit(`not ${target} ${target}`, expression.span);
        return;
      }
      case "BinaryExpression":
        this.emitBinary(expression, target);
        return;
      case "AssignmentExpression": {
        const result = this.emitAssignment(expression);
        if (result !== target) this.emit(`move ${target} ${result}`, expression.span);
        return;
      }
      case "UpdateExpression": {
        const result = this.emitUpdate(expression, true);
        if (result !== target) this.emit(`move ${target} ${result}`, expression.span);
        return;
      }
      case "CallExpression":
        this.emitCall(expression, target);
        return;
    }
  }

  private emitBinary(expression: Extract<Expression, { kind: "BinaryExpression" }>, target: string): void {
    if (expression.operator === "&&" || expression.operator === "||") {
      const trueLabel = this.label("bool_true");
      const endLabel = this.label("bool_end");
      this.emitCondition(expression, true, trueLabel);
      this.emit(`move ${target} 0`, expression.span);
      this.emit(`j ${endLabel}`, expression.span);
      this.emit(`${trueLabel}:`, expression.span);
      this.emit(`move ${target} 1`, expression.span);
      this.emit(`${endLabel}:`, expression.span);
      return;
    }
    const opcode = binaryOpcodes[expression.operator];
    if (!opcode) {
      this.diagnostics.push(
        error(
          "ICX402",
          `Оператор ${expression.operator} не поддерживается backend`,
          expression.span,
          this.housing.name,
        ),
      );
      this.emit(`move ${target} 0`, expression.span);
      return;
    }
    const directLeft = this.directOperand(expression.left);
    const directRight = this.directOperand(expression.right);
    if (directLeft !== undefined && directRight !== undefined) {
      this.emit(`${opcode} ${target} ${directLeft} ${directRight}`, expression.span);
      return;
    }
    if (directRight !== undefined && directRight !== "r14" && directRight !== "r15") {
      if (directRight === target) {
        const other = this.otherRegister(target);
        this.emitInto(expression.left, other);
        this.emit(`${opcode} ${target} ${other} ${directRight}`, expression.span);
      } else {
        this.emitInto(expression.left, target);
        this.emit(`${opcode} ${target} ${target} ${directRight}`, expression.span);
      }
      return;
    }
    if (directLeft !== undefined && (!this.isComplex(expression.right) || this.isStableOperand(expression.left))) {
      const other = this.otherRegister(target);
      if (directLeft !== other) {
        this.emitInto(expression.right, other);
        this.emit(`${opcode} ${target} ${directLeft} ${other}`, expression.span);
        return;
      }
    }
    this.emitInto(expression.left, target);
    if (this.isComplex(expression.right)) {
      this.housing.needsStack = true;
      const other = this.otherRegister(target);
      this.emit(`push ${target}`, expression.span);
      this.emitInto(expression.right, other);
      this.emit(`pop ${target}`, expression.span);
      this.emit(`${opcode} ${target} ${target} ${other}`, expression.span);
    } else {
      const other = this.otherRegister(target);
      this.emitInto(expression.right, other);
      this.emit(`${opcode} ${target} ${target} ${other}`, expression.span);
    }
  }

  private emitCondition(expression: Expression, when: boolean, targetLabel: string): void {
    if (expression.kind === "BooleanLiteral") {
      if (expression.value === when) this.emit(`j ${targetLabel}`, expression.span);
      return;
    }
    if (expression.kind === "UnaryExpression" && expression.operator === "!") {
      this.emitCondition(expression.argument, !when, targetLabel);
      return;
    }
    if (expression.kind === "BinaryExpression" && (expression.operator === "&&" || expression.operator === "||")) {
      const isAnd = expression.operator === "&&";
      if (when === isAnd) {
        const intermediate = this.label("condition");
        this.emitCondition(expression.left, !when, intermediate);
        this.emitCondition(expression.right, when, targetLabel);
        this.emit(`${intermediate}:`, expression.span);
      } else {
        this.emitCondition(expression.left, when, targetLabel);
        this.emitCondition(expression.right, when, targetLabel);
      }
      return;
    }
    if (expression.kind === "BinaryExpression" && branchOpcodes[expression.operator]) {
      const opcode = branchOpcodes[expression.operator]![when ? 0 : 1];
      const directLeft = this.directOperand(expression.left);
      const directRight = this.directOperand(expression.right);
      if (directLeft !== undefined && directRight !== undefined) {
        this.emit(`${opcode} ${directLeft} ${directRight} ${targetLabel}`, expression.span);
        return;
      }
      if (directRight !== undefined && directRight !== "r14" && directRight !== "r15") {
        this.emitInto(expression.left, "r14");
        this.emit(`${opcode} r14 ${directRight} ${targetLabel}`, expression.span);
        return;
      }
      if (directLeft !== undefined && (!this.isComplex(expression.right) || this.isStableOperand(expression.left))) {
        this.emitInto(expression.right, "r14");
        this.emit(`${opcode} ${directLeft} r14 ${targetLabel}`, expression.span);
        return;
      }
      this.emitInto(expression.left, "r14");
      let left = "r14";
      let right = "r15";
      if (this.isComplex(expression.right)) {
        this.housing.needsStack = true;
        this.emit(`push r14`, expression.span);
        this.emitInto(expression.right, "r14");
        this.emit(`pop r15`, expression.span);
        left = "r15";
        right = "r14";
      } else {
        this.emitInto(expression.right, "r15");
      }
      this.emit(`${opcode} ${left} ${right} ${targetLabel}`, expression.span);
      return;
    }
    const operand = this.directOperand(expression);
    if (operand !== undefined) {
      this.emit(`${when ? "bnez" : "beqz"} ${operand} ${targetLabel}`, expression.span);
      return;
    }
    this.emitInto(expression, "r14");
    this.emit(`${when ? "bnez" : "beqz"} r14 ${targetLabel}`, expression.span);
  }

  private emitAssignment(expression: Extract<Expression, { kind: "AssignmentExpression" }>): string {
    if (expression.left.kind === "Identifier") {
      const symbol = this.referenceSymbols.get(this.key(expression.left.span));
      if (!symbol) {
        this.emit(`move r14 0`, expression.span);
        return "r14";
      }
      if (symbol.location?.kind === "register") {
        const target = symbol.location.register;
        if (expression.operator === "=") {
          const operand = this.directOperand(expression.right);
          if (operand !== undefined) {
            if (operand !== target) this.emit(`move ${target} ${operand}`, expression.span);
          } else {
            this.emitInto(expression.right, target);
          }
        } else {
          const operand = this.directOperand(expression.right);
          if (operand !== undefined) {
            this.emit(`${binaryOpcodes[expression.operator[0]!]} ${target} ${target} ${operand}`, expression.span);
          } else {
            const other = target === "r14" ? "r15" : "r14";
            this.emitInto(expression.right, other);
            this.emit(`${binaryOpcodes[expression.operator[0]!]} ${target} ${target} ${other}`, expression.span);
          }
        }
        return target;
      }
      if (expression.operator === "=") {
        const operand = this.directOperand(expression.right);
        if (operand !== undefined) {
          this.store(symbol, operand, expression.span);
          return operand;
        }
        this.emitInto(expression.right, "r14");
      } else {
        this.load(symbol, "r14", expression.left.span);
        this.housing.needsStack = true;
        this.emit(`push r14`, expression.span);
        this.emitInto(expression.right, "r14");
        this.emit(`pop r15`, expression.span);
        this.emit(`${binaryOpcodes[expression.operator[0]!]} r14 r15 r14`, expression.span);
      }
      this.store(symbol, "r14", expression.span);
      return "r14";
    }
    if (expression.left.kind === "IndexExpression") {
      const array = this.arraySymbol(expression.left.object);
      if (!array?.location || array.location.kind !== "memory") return "r14";
      if (expression.operator === "=") {
        this.housing.needsStack = true;
        this.emitInto(expression.right, "r14");
        this.emit("push r14", expression.span);
        this.emitArrayAddress(expression.left.index, array, "r15");
        this.emit("pop r14", expression.span);
      } else {
        this.housing.needsStack = true;
        this.emitArrayAddress(expression.left.index, array, "r14");
        this.emit("push r14", expression.left.span);
        this.emit("get r14 db r14", expression.left.span);
        this.emit("push r14", expression.left.span);
        this.emitInto(expression.right, "r14");
        this.emit("pop r15", expression.span);
        this.emit(`${binaryOpcodes[expression.operator[0]!]} r14 r15 r14`, expression.span);
        this.emit("pop r15", expression.span);
      }
      this.emit("poke r15 r14", expression.span);
      return "r14";
    }
    if (expression.left.kind === "MemberExpression") {
      const shared = this.referenceSymbols.get(this.key(expression.left.property.span));
      if (shared) {
        if (expression.operator === "=") {
          const operand = this.directOperand(expression.right);
          if (operand !== undefined) {
            this.store(shared, operand, expression.span);
            return operand;
          }
          this.emitInto(expression.right, "r14");
        } else {
          this.load(shared, "r14", expression.left.span);
          this.housing.needsStack = true;
          this.emit(`push r14`, expression.span);
          this.emitInto(expression.right, "r14");
          this.emit(`pop r15`, expression.span);
          this.emit(`${binaryOpcodes[expression.operator[0]!]} r14 r15 r14`, expression.span);
        }
        this.store(shared, "r14", expression.span);
        return "r14";
      }
      const device = this.device(expression.left.object);
      if (!device) return "r14";
      if (expression.operator === "=") {
        const operand = this.directOperand(expression.right);
        if (operand !== undefined) {
          this.emit(`s ${device} ${expression.left.property.name} ${operand}`, expression.span);
          return operand;
        }
        this.emitInto(expression.right, "r14");
      } else {
        this.emit(`l r14 ${device} ${expression.left.property.name}`, expression.left.span);
        this.housing.needsStack = true;
        this.emit(`push r14`, expression.span);
        this.emitInto(expression.right, "r14");
        this.emit(`pop r15`, expression.span);
        this.emit(`${binaryOpcodes[expression.operator[0]!]} r14 r15 r14`, expression.span);
      }
      this.emit(`s ${device} ${expression.left.property.name} r14`, expression.span);
      return "r14";
    }
    return "r14";
  }

  private emitUpdate(expression: Extract<Expression, { kind: "UpdateExpression" }>, valueUsed: boolean): string {
    const opcode = expression.operator === "++" ? "add" : "sub";
    const preserveOld = valueUsed && !expression.prefix;
    if (expression.argument.kind === "Identifier") {
      const symbol = this.referenceSymbols.get(this.key(expression.argument.span));
      if (symbol?.location?.kind === "register") {
        const target = symbol.location.register;
        if (preserveOld) this.emit(`move r14 ${target}`, expression.span);
        this.emit(`${opcode} ${target} ${target} 1`, expression.span);
        return preserveOld ? "r14" : target;
      }
      if (symbol) {
        this.load(symbol, "r14", expression.span);
        if (preserveOld) this.emit("move r15 r14", expression.span);
        this.emit(`${opcode} r14 r14 1`, expression.span);
        this.store(symbol, "r14", expression.span);
        return preserveOld ? "r15" : "r14";
      }
    }
    if (expression.argument.kind === "IndexExpression") {
      const array = this.arraySymbol(expression.argument.object);
      if (!array?.location || array.location.kind !== "memory") return "r14";
      this.housing.needsStack = true;
      if (preserveOld) this.emit("push r13", expression.span);
      this.emitArrayAddress(expression.argument.index, array, "r14");
      this.emit("push r14", expression.argument.span);
      this.emit("get r14 db r14", expression.argument.span);
      if (preserveOld) this.emit("move r13 r14", expression.span);
      this.emit(`${opcode} r14 r14 1`, expression.span);
      this.emit("pop r15", expression.span);
      this.emit("poke r15 r14", expression.span);
      if (preserveOld) {
        this.emit("move r14 r13", expression.span);
        this.emit("pop r13", expression.span);
      }
      return "r14";
    }
    if (expression.argument.kind === "MemberExpression") {
      const shared = this.referenceSymbols.get(this.key(expression.argument.property.span));
      if (shared) {
        this.load(shared, "r14", expression.span);
        if (preserveOld) this.emit("move r15 r14", expression.span);
        this.emit(`${opcode} r14 r14 1`, expression.span);
        this.store(shared, "r14", expression.span);
        return preserveOld ? "r15" : "r14";
      }
      const device = this.device(expression.argument.object);
      if (device) {
        this.emit(`l r14 ${device} ${expression.argument.property.name}`, expression.span);
        if (preserveOld) this.emit("move r15 r14", expression.span);
        this.emit(`${opcode} r14 r14 1`, expression.span);
        this.emit(`s ${device} ${expression.argument.property.name} r14`, expression.span);
        return preserveOld ? "r15" : "r14";
      }
    }
    return "r14";
  }

  private emitBatchRead(batch: BatchMethodCall, target: string): void {
    const [mode, logic] = batch.expression.arguments;
    if (!mode || !logic) return;
    const opcode = batch.target.arguments.length === 2 ? "lbn" : "lb";
    this.emitBatchInstruction(batch, [...batch.target.arguments, logic, mode], target, (operands) =>
      this.emit(`${opcode} ${target} ${operands.join(" ")}`, batch.expression.span),
    );
  }

  private emitBatchWrite(batch: BatchMethodCall): void {
    const [logic, value] = batch.expression.arguments;
    if (!logic || !value) return;
    const opcode = batch.target.arguments.length === 2 ? "sbn" : "sb";
    this.emitBatchInstruction(batch, [...batch.target.arguments, logic, value], undefined, (operands) =>
      this.emit(`${opcode} ${operands.join(" ")}`, batch.expression.span),
    );
  }

  private emitBatchInstruction(
    batch: BatchMethodCall,
    expressions: Expression[],
    resultTarget: string | undefined,
    emitInstruction: (operands: string[]) => void,
  ): void {
    this.emitInstructionOperands(batch.expression, expressions, resultTarget, emitInstruction, (expression) =>
      this.batchDirectOperand(expression),
    );
  }

  private emitInstructionOperands(
    expression: CallExpression,
    expressions: Expression[],
    resultTarget: string | undefined,
    emitInstruction: (operands: string[]) => void,
    directOperand: (expression: Expression, index: number) => string | undefined,
  ): void {
    const operands = expressions.map((item, index) => directOperand(item, index));
    const indirect = expressions.flatMap((item, index) => (operands[index] ? [] : [{ expression: item, index }]));
    const scratch = ["r12", "r13", "r14", "r15"].slice(0, indirect.length);
    if (scratch.length) this.housing.needsStack = true;
    for (const register of scratch) this.emit(`push ${register}`, expression.span);
    for (const { expression: item } of indirect) {
      this.emitInto(item, "r14");
      this.emit("push r14", item.span);
    }
    for (let index = indirect.length - 1; index >= 0; index--) {
      const register = scratch[index]!;
      operands[indirect[index]!.index] = register;
      this.emit(`pop ${register}`, expression.span);
    }
    emitInstruction(operands.map((operand) => operand ?? "0"));
    for (const register of [...scratch].reverse()) {
      const restore = register === resultTarget ? (resultTarget === "r14" ? "r15" : "r14") : register;
      this.emit(`pop ${restore}`, expression.span);
    }
  }

  private batchDirectOperand(expression: Expression): string | undefined {
    if (expression.kind === "StringLiteral") return `HASH(${expression.raw})`;
    return this.directOperand(expression);
  }

  private emitNetworkExpression(network: NetworkMethodCall, target: string): void {
    switch (network.method.name) {
      case "read":
        this.emitNetworkRead(network, target);
        return;
      case "isValid":
        this.emitNetworkRead(network, target);
        this.emit(`snanz ${target} ${target}`, network.expression.span);
        return;
      case "device":
        this.emitNetworkDevice(network, target);
        return;
      case "hasDevice":
        this.emitNetworkDevice(network, target);
        this.emit(`sne ${target} ${target} -1`, network.expression.span);
        return;
      default:
        this.emit(`move ${target} 0`, network.expression.span);
    }
  }

  private emitNetworkRead(network: NetworkMethodCall, target: string): void {
    const channel = network.expression.arguments[0];
    if (!channel) return;
    const constant = this.networkConstant(channel);
    this.emitInstructionOperands(
      network.expression,
      [channel],
      target,
      (operands) => {
        if (constant === undefined) {
          this.emit(`add ${operands[0]} ${operands[0]} LogicType.Channel0`, channel.span);
        }
        this.emit(`l ${target} ${this.networkReference(network)} ${operands[0]}`, network.expression.span);
      },
      () => (constant === undefined ? undefined : `Channel${constant}`),
    );
  }

  private emitNetworkWrite(network: NetworkMethodCall): void {
    const channel = network.expression.arguments[0];
    const value = network.expression.arguments[1];
    if (!channel || !value) return;
    const constant = this.networkConstant(channel);
    this.emitInstructionOperands(
      network.expression,
      [channel, value],
      undefined,
      (operands) => {
        if (constant === undefined) {
          this.emit(`add ${operands[0]} ${operands[0]} LogicType.Channel0`, channel.span);
        }
        this.emit(`s ${this.networkReference(network)} ${operands[0]} ${operands[1]}`, network.expression.span);
      },
      (expression, index) => {
        if (index === 0) return constant === undefined ? undefined : `Channel${constant}`;
        return this.directOperand(expression);
      },
    );
  }

  private emitNetworkDevice(network: NetworkMethodCall, target: string): void {
    const index = network.expression.arguments[0];
    if (!index) return;
    this.emitInstructionOperands(
      network.expression,
      [index],
      target,
      (operands) =>
        this.emit(`get ${target} ${this.networkReference(network)} ${operands[0]}`, network.expression.span),
      (expression) => this.directOperand(expression),
    );
  }

  private networkReference(network: NetworkMethodCall): string {
    const device = network.target.arguments[0];
    const port = network.target.arguments[1];
    let name = device?.kind === "Identifier" ? device.name : "db";
    const alias = device?.kind === "Identifier" ? this.housing.aliases.get(device.name) : undefined;
    if (alias) name = alias.target;
    return `${name}:${port ? (this.networkConstant(port) ?? 0) : 0}`;
  }

  private networkConstant(expression: Expression): number | undefined {
    try {
      return evaluateConstExpression(expression, new Map([...this.analysis.globalDefines, ...this.housing.defines]));
    } catch {
      return undefined;
    }
  }

  private emitBuiltinCheck(
    expression: Extract<Expression, { kind: "CallExpression" }>,
    target: string,
    name: BuiltinCheckName,
  ): void {
    if (name === "isNaN" || name === "isNumber") {
      const argument = expression.arguments[0];
      if (!argument) return;
      const opcode = name === "isNaN" ? "snan" : "snanz";
      const operand = this.directOperand(argument);
      if (operand !== undefined) this.emit(`${opcode} ${target} ${operand}`, expression.span);
      else {
        this.emitInto(argument, target);
        this.emit(`${opcode} ${target} ${target}`, expression.span);
      }
      return;
    }
    if (name === "isConnected") {
      const device = expression.arguments[0];
      if (!device) return;
      this.emitInstructionOperands(
        expression,
        [device],
        target,
        (operands) => this.emit(`sdse ${target} ${operands[0]}`, expression.span),
        (item) => this.checkDeviceOperand(item),
      );
      return;
    }
    const invalid = this.label("check_invalid");
    const end = this.label("check_end");
    this.emitInstructionOperands(
      expression,
      expression.arguments,
      undefined,
      (operands) =>
        this.emit(
          `${name === "canRead" ? "bdnvl" : "bdnvs"} ${operands[0]} ${operands[1]} ${invalid}`,
          expression.span,
        ),
      (item, index) => (index === 0 ? this.checkDeviceOperand(item) : this.checkLogicOperand(item)),
    );
    this.emit(`move ${target} 1`, expression.span);
    this.emit(`j ${end}`, expression.span);
    this.emit(`${invalid}:`, expression.span);
    this.emit(`move ${target} 0`, expression.span);
    this.emit(`${end}:`, expression.span);
  }

  private checkDeviceOperand(expression: Expression): string | undefined {
    if (expression.kind !== "Identifier") return undefined;
    if (isDeviceName(expression.name) || isRegisterName(expression.name)) return expression.name;
    const variable = this.referenceSymbols.get(this.key(expression.span));
    if (variable) return variable.location?.kind === "register" ? variable.location.register : undefined;
    const alias = this.housing.aliases.get(expression.name);
    if (alias) return this.useAlias ? alias.name : alias.target;
    return undefined;
  }

  private checkLogicOperand(expression: Expression): string | undefined {
    if (expression.kind === "Identifier" && isLogicName(expression.name)) return `LogicType.${expression.name}`;
    return this.directOperand(expression);
  }

  private directOperand(expression: Expression): string | undefined {
    switch (expression.kind) {
      case "NumberLiteral":
        return expression.raw;
      case "BooleanLiteral":
        return expression.value ? "1" : "0";
      case "UnaryExpression":
        if (
          (expression.operator === "-" || expression.operator === "+") &&
          expression.argument.kind === "NumberLiteral"
        ) {
          return `${expression.operator}${expression.argument.raw}`;
        }
        return undefined;
      case "Identifier": {
        const variable = this.referenceSymbols.get(this.key(expression.span));
        if (variable) return variable.location?.kind === "register" ? variable.location.register : undefined;
        const define = this.defineReferences.get(this.key(expression.span));
        if (define) return define.declaration && !this.useDefines ? define.value : define.name;
        return expression.name;
      }
      case "MemberExpression": {
        const constant = this.constantName(expression);
        if (constant) return constant;
        const shared = this.referenceSymbols.get(this.key(expression.property.span));
        return shared?.location?.kind === "register" ? shared.location.register : undefined;
      }
      case "CallExpression":
        if (
          expression.callee.kind === "Identifier" &&
          (expression.callee.name === "HASH" || expression.callee.name === "STR") &&
          expression.arguments[0]?.kind === "StringLiteral"
        ) {
          return `${expression.callee.name}(${expression.arguments[0].raw})`;
        }
        return undefined;
      default:
        return undefined;
    }
  }

  private isStableOperand(expression: Expression): boolean {
    if (expression.kind === "NumberLiteral" || expression.kind === "BooleanLiteral") return true;
    if (expression.kind === "UnaryExpression") return this.isStableOperand(expression.argument);
    if (expression.kind === "Identifier") return this.defineReferences.has(this.key(expression.span));
    if (expression.kind === "MemberExpression") return this.constantName(expression) !== undefined;
    return expression.kind === "CallExpression" && this.directOperand(expression) !== undefined;
  }

  private emitCall(expression: Extract<Expression, { kind: "CallExpression" }>, target: string): void {
    const network = networkMethodCall(expression);
    if (network) {
      this.emitNetworkExpression(network, target);
      return;
    }
    const batch = batchMethodCall(expression);
    if (batch) {
      if (batch.method.name === "read") this.emitBatchRead(batch, target);
      else this.emit(`move ${target} 0`, expression.span);
      return;
    }
    if (expression.callee.kind === "MemberExpression") {
      this.diagnostics.push(
        error("ICX403", "Команда устройства не может использоваться как значение", expression.span, this.housing.name),
      );
      this.emit(`move ${target} 0`, expression.span);
      return;
    }
    if (expression.callee.kind !== "Identifier") return;
    const name = expression.callee.name;
    if (isBuiltinCheckName(name)) {
      this.emitBuiltinCheck(expression, target, name);
      return;
    }
    const functionSymbol = this.functionReferences.get(this.key(expression.callee.span));
    if (functionSymbol) {
      for (const [index, argument] of expression.arguments.entries()) {
        const parameter = functionSymbol.parameters[index];
        if (!parameter) continue;
        const operand = this.directOperand(argument);
        if (operand !== undefined) this.store(parameter, operand, argument.span);
        else {
          this.emitInto(argument, "r14");
          this.store(parameter, "r14", argument.span);
        }
      }
      const returnLabel = this.label("call_return");
      this.emit(`move ra ${returnLabel}`, expression.span);
      this.emit(`j ${this.functionLabels.get(functionSymbol)!}`, expression.span);
      this.emit(`${returnLabel}:`, expression.span);
      if (target !== "r14") this.emit(`move ${target} r14`, expression.span);
      return;
    }
    if (name === "HASH" || name === "STR") {
      const argument = expression.arguments[0];
      if (argument?.kind === "StringLiteral") this.emit(`move ${target} ${name}(${argument.raw})`, expression.span);
      return;
    }
    const arity = MATH_FUNCTION_ARITY[name];
    if (arity === undefined) {
      this.emit(`move ${target} 0`, expression.span);
      return;
    }
    if (expression.arguments.length !== arity) {
      this.diagnostics.push(
        error("ICX404", `${name} ожидает аргументов: ${arity}`, expression.span, this.housing.name),
      );
    }
    if (arity === 0) {
      this.emit(`${name} ${target}`, expression.span);
      return;
    }
    if (arity === 1) {
      this.emitInto(expression.arguments[0]!, target);
      this.emit(`${name} ${target} ${target}`, expression.span);
      return;
    }
    if (arity === 2) {
      this.emitInto(expression.arguments[0]!, target);
      const other = this.otherRegister(target);
      if (this.isComplex(expression.arguments[1]!)) {
        this.housing.needsStack = true;
        this.emit(`push ${target}`, expression.span);
        this.emitInto(expression.arguments[1]!, other);
        this.emit(`pop ${target}`, expression.span);
      } else {
        this.emitInto(expression.arguments[1]!, other);
      }
      this.emit(`${name} ${target} ${target} ${other}`, expression.span);
      return;
    }
    this.housing.needsStack = true;
    const calculationTarget = target === "r13" ? "r14" : target;
    this.emit(`push r13`, expression.span);
    this.emitInto(expression.arguments[0]!, "r13");
    this.emit(`push r13`, expression.span);
    this.emitInto(expression.arguments[1]!, "r13");
    this.emit(`push r13`, expression.span);
    this.emitInto(expression.arguments[2]!, "r15");
    this.emit(`pop r14`, expression.span);
    this.emit(`pop r13`, expression.span);
    this.emit(`${name} ${calculationTarget} r13 r14 r15`, expression.span);
    this.emit(`pop r13`, expression.span);
    if (calculationTarget !== target) this.emit(`move ${target} ${calculationTarget}`, expression.span);
  }

  private emit(text: string, sourceSpan: SourceSpan): void {
    this.lines.push({ text, span: sourceSpan });
  }

  private emitArrayInitializer(symbol: VariableSymbol, elements: Expression[]): void {
    if (symbol.location?.kind !== "memory") return;
    const address = symbol.location.address;
    const operands = elements.map((element) => this.directOperand(element));
    if (operands.every((operand) => operand !== undefined)) {
      const reserved = this.housing.localSlots + this.housing.remoteSlots;
      const startsAtZero =
        address === 0 && !this.housing.statement?.loop && this.canStartStackAtZero() && !this.stackStartsAtZero;
      const restoreStack = address + elements.length !== reserved;
      const pushCost = elements.length + (startsAtZero ? 0 : 1) + (restoreStack ? 1 : 0);
      if (startsAtZero || pushCost < elements.length * 2) {
        if (startsAtZero) this.stackStartsAtZero = true;
        else this.emit(`move sp ${address}`, elements[0]!.span);
        for (const [index, operand] of operands.entries()) this.emit(`push ${operand}`, elements[index]!.span);
        if (restoreStack) this.emit(`move sp ${reserved}`, elements.at(-1)!.span);
        return;
      }
    }
    for (const [index, element] of elements.entries()) {
      const operand = operands[index];
      if (operand !== undefined) {
        this.emit(`poke ${address + index} ${operand}`, element.span);
      } else {
        this.emitInto(element, "r14");
        this.emit(`poke ${address + index} r14`, element.span);
      }
    }
  }

  private canStartStackAtZero(): boolean {
    return this.lines.every((line) =>
      /^(?:move r(?:1[0-7]|[0-9]) \S+|alias \S+ \S+|define \S+ \S+|#|$)/.test(line.text),
    );
  }

  private setValue(symbol: VariableSymbol, value: number, sourceSpan: SourceSpan): void {
    if (symbol.location?.kind === "register") {
      this.emit(`move ${symbol.location.register} ${value}`, sourceSpan);
      return;
    }
    this.emit(`move r14 ${value}`, sourceSpan);
    this.store(symbol, "r14", sourceSpan);
  }

  private arraySymbol(expression: Expression): VariableSymbol | undefined {
    if (expression.kind !== "Identifier") return undefined;
    const symbol = this.referenceSymbols.get(this.key(expression.span));
    return symbol?.arrayLength !== undefined ? symbol : undefined;
  }

  private emitArrayAddress(index: Expression, array: VariableSymbol, target: string): void {
    this.emitInto(index, target);
    if (array.location?.kind === "memory") this.emit(`add ${target} ${target} ${array.location.address}`, index.span);
  }

  private load(symbol: VariableSymbol, target: string, sourceSpan: SourceSpan): void {
    const location = symbol.location;
    if (!location) return;
    if (location.kind === "register") {
      if (location.register !== target) this.emit(`move ${target} ${location.register}`, sourceSpan);
    } else {
      this.emit(`get ${target} ${this.memoryDevice(symbol) ?? "db"} ${location.address}`, sourceSpan);
    }
  }

  private store(symbol: VariableSymbol, operand: string, sourceSpan: SourceSpan): void {
    const location = symbol.location;
    if (!location) return;
    if (location.kind === "register") {
      if (location.register !== operand) this.emit(`move ${location.register} ${operand}`, sourceSpan);
      return;
    }
    const device = this.memoryDevice(symbol);
    if (device) {
      this.emit(`put ${device} ${location.address} ${operand}`, sourceSpan);
    } else {
      this.emit(`poke ${location.address} ${operand}`, sourceSpan);
    }
  }

  private memoryDevice(symbol: VariableSymbol): string | undefined {
    const location = symbol.location;
    let remote: RemoteLink | undefined;
    if (symbol.housing !== this.housing) {
      remote = this.housing.remotes.find((candidate) => candidate.target === symbol.housing);
    } else if (location?.kind === "memory" && location.device) {
      remote = this.housing.remotes.find(
        (candidate) => candidate.target === location.provider && candidate.device === location.device,
      );
    }
    if (remote) return this.useAlias ? this.remoteAlias(remote) : remote.device;
    return location?.kind === "memory" ? location.device : undefined;
  }

  private remoteAlias(remote: RemoteLink): string {
    const declaration = remote.declaration.device;
    if (declaration.kind === "Identifier") {
      const alias = this.housing.aliases.get(declaration.name);
      if (alias) return alias.name;
    }
    return remote.target.name;
  }

  private remoteAliasLines(): GeneratedLine[] {
    const lines: GeneratedLine[] = [];
    const emitted = new Set<string>();
    for (const remote of this.housing.remotes) {
      const declaration = remote.declaration.device;
      if (declaration.kind === "Identifier" && this.housing.aliases.has(declaration.name)) continue;
      const name = remote.target.name;
      if (emitted.has(name)) continue;
      emitted.add(name);
      const conflict = this.housing.aliases.get(name);
      if (conflict) {
        if (conflict.target !== remote.device) {
          this.diagnostics.push(
            error(
              "ICX407",
              `Автоматический alias ${name} конфликтует с alias ${conflict.target}`,
              remote.declaration.span,
              this.housing.name,
            ),
          );
        }
        continue;
      }
      lines.push({ text: `alias ${name} ${remote.device}`, span: remote.declaration.span });
    }
    return lines;
  }

  private device(expression: Expression): string | undefined {
    if (expression.kind !== "Identifier") {
      this.diagnostics.push(
        error(
          "ICX405",
          "Устройство должно быть dN, регистром с ReferenceId или alias",
          expression.span,
          this.housing.name,
        ),
      );
      return undefined;
    }
    if (isDeviceName(expression.name) || isRegisterName(expression.name)) return expression.name;
    const reference = this.referenceSymbols.get(this.key(expression.span));
    if (reference?.location?.kind === "register") return reference.location.register;
    const alias = this.housing.aliases.get(expression.name);
    if (alias) return this.useAlias ? alias.name : alias.target;
    this.diagnostics.push(
      error("ICX406", `Неизвестное устройство ${expression.name}`, expression.span, this.housing.name),
    );
    return undefined;
  }

  private constantName(expression: Extract<Expression, { kind: "MemberExpression" }>): string | undefined {
    if (expression.object.kind !== "Identifier") return undefined;
    const name = `${expression.object.name}.${expression.property.name}`;
    return CONSTANT_SET.has(name) ? name : undefined;
  }

  private globalDefineLines(housing: HousingUnit): GeneratedLine[] {
    const required = new Set<DefineSymbol>();
    for (const symbol of this.analysis.globalDefines.values()) {
      const used = this.analysis.references.some(
        (reference) =>
          reference.symbol === symbol &&
          reference.span.start >= housing.span.start &&
          reference.span.end <= housing.span.end,
      );
      if (used) required.add(symbol);
    }
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const symbol of [...required]) {
        const declaration = symbol.declaration;
        if (!declaration) continue;
        for (const reference of this.analysis.references) {
          if (
            reference.span.start < declaration.initializer.span.start ||
            reference.span.end > declaration.initializer.span.end
          )
            continue;
          if (
            reference.symbol.kind !== "define" ||
            this.analysis.globalDefines.get(reference.symbol.name) !== reference.symbol
          )
            continue;
          if (!required.has(reference.symbol)) {
            required.add(reference.symbol);
            expanded = true;
          }
        }
      }
    }
    return [...this.analysis.globalDefines.values()]
      .filter((symbol) => required.has(symbol))
      .map((symbol) => ({
        text: `define ${symbol.name} ${symbol.value}${this.useComments && symbol.declaration?.comment ? ` ${symbol.declaration.comment}` : ""}`,
        span: symbol.declaration?.span ?? symbol.span,
      }));
  }

  private hasDirective(housing: HousingUnit, feature: "alias" | "comment" | "defines"): boolean {
    return [...this.analysis.ast.body, ...housing.body].some(
      (statement) => statement.kind === "UseStatement" && statement.features.includes(feature),
    );
  }

  private emitGlobalComments(): void {
    for (const statement of this.analysis.ast.body) {
      if (statement.kind === "RawStatement" && !stripComment(statement.text).trim()) {
        this.emit(statement.text, statement.span);
      }
    }
  }

  private connectionHeader(): GeneratedLine[] {
    const connections = new Map<string, { names: Set<string>; span: SourceSpan }>();
    const add = (pin: string, name: string, span: SourceSpan): void => {
      const normalizedPin = pin.toLowerCase();
      if (!/^(?:d[0-5]|db)$/.test(normalizedPin)) return;
      const connection = connections.get(normalizedPin) ?? { names: new Set<string>(), span };
      connection.names.add(name);
      connections.set(normalizedPin, connection);
    };
    for (const alias of this.housing.aliases.values()) add(alias.target, alias.name, alias.span);
    for (const remote of this.housing.remotes)
      add(remote.device, `${remote.target.name} (remote)`, remote.declaration.span);
    for (const [pin, binding] of Object.entries(this.housing.environment?.devices ?? {})) {
      add(pin, binding.name ?? binding.prefabName, this.housing.span);
    }
    if (!connections.size) return [];
    const lines: GeneratedLine[] = [{ text: "# Device connections:", span: this.housing.span }];
    for (const [pin, connection] of [...connections.entries()].sort(([left], [right]) =>
      left.localeCompare(right, undefined, { numeric: true }),
    )) {
      lines.push({ text: `# ${pin}: ${[...connection.names].join(", ")}`, span: connection.span });
    }
    return lines;
  }

  private resolveGeneratedLabels(): void {
    const original = [...this.lines];
    const definitions = new Map<number, string>();
    const kept: GeneratedLine[] = [];
    for (const [index, line] of original.entries()) {
      const match = line.text.match(/^(__icx_[A-Za-z0-9_]+):(?:\s+(#.*))?$/);
      if (match && this.generatedLabels.has(match[1]!)) {
        definitions.set(index, match[1]!);
        if (match[2]) {
          line.text = match[2];
          kept.push(line);
        }
      } else {
        kept.push(line);
      }
    }
    const retained = new Set(kept);
    const addresses = new Map<string, number>();
    for (const [index, label] of definitions) {
      let target = index;
      while (target < original.length && !retained.has(original[target]!)) target++;
      addresses.set(label, target < original.length ? kept.indexOf(original[target]!) : kept.length);
    }
    for (const line of kept) {
      for (const [label, address] of addresses) {
        if (line.text.includes(label))
          line.text = line.text.replace(new RegExp(`\\b${label}\\b`, "g"), String(address));
      }
    }
    this.lines = kept;
    for (const event of this.consoleEvents) {
      let target = event.outputLine;
      while (target < original.length && !retained.has(original[target]!)) target++;
      event.outputLine = target < original.length ? kept.indexOf(original[target]!) : kept.length;
    }
  }

  private otherRegister(target: string): string {
    return SCRATCH_REGISTERS.find((register) => register !== target) ?? (target === "r14" ? "r15" : "r14");
  }

  private isComplex(expression: Expression): boolean {
    return [
      "BinaryExpression",
      "AssignmentExpression",
      "CallExpression",
      "UpdateExpression",
      "IndexExpression",
    ].includes(expression.kind);
  }

  private label(prefix: string): string {
    const label = `__icx_${this.housing.name.replace(/[^A-Za-z0-9_]/g, "_")}_${prefix}_${this.labelId++}`;
    this.generatedLabels.add(label);
    return label;
  }

  private key(sourceSpan: SourceSpan): string {
    return `${sourceSpan.start}:${sourceSpan.end}`;
  }
}

function stripComment(text: string): string {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if ((char === '"' || char === "'") && text[i - 1] !== "\\") quote = quote === char ? "" : quote || char;
    if (char === "#" && !quote) return text.slice(0, i);
  }
  return text;
}

function commentText(text: string): string {
  const code = stripComment(text);
  return text.slice(code.length).trim();
}
