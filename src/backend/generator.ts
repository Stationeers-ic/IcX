import type { AnalysisResult, HousingUnit, VariableSymbol } from "../analysis/analyzer";
import { error, type Diagnostic, type SourceSpan } from "../core/diagnostics";
import { CONSTANT_SET, isDeviceName, isRegisterName, MATH_FUNCTION_ARITY } from "../ic10-metadata";
import type { Expression, Statement, VariableDeclaration } from "../syntax/ast";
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

export interface GeneratedOutput {
	name: string;
	fileName: string;
	code: string;
	lines: GeneratedLine[];
	sourceMap: SourceMapEntry[];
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

export function generateIc10(analysis: AnalysisResult): GenerateResult {
	return new Generator(analysis).run();
}

class Generator {
	private readonly diagnostics: Diagnostic[] = [];
	private readonly outputs: GeneratedOutput[] = [];
	private readonly referenceSymbols = new Map<string, VariableSymbol>();
	private housing!: HousingUnit;
	private lines: GeneratedLine[] = [];
	private labelId = 0;
	private readonly loopStack: { breakLabel: string; continueLabel: string }[] = [];

	constructor(private readonly analysis: AnalysisResult) {
		for (const reference of analysis.references) {
			if (reference.symbol.kind === "variable") {
				this.referenceSymbols.set(this.key(reference.span), reference.symbol);
			}
		}
	}

	run(): GenerateResult {
		for (const housing of this.analysis.housings) {
			this.housing = housing;
			this.lines = [];
			this.labelId = 0;
			this.loopStack.length = 0;
			this.emitStatements(housing.body);
			if (housing.needsStack) {
				this.lines.unshift({ text: `move sp ${housing.localSlots + housing.remoteSlots}`, span: housing.span });
			}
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
			});
		}
		return { outputs: this.outputs, diagnostics: this.diagnostics };
	}

	private emitStatements(statements: Statement[]): void {
		for (const statement of statements) this.emitStatement(statement);
	}

	private emitStatement(statement: Statement): void {
		switch (statement.kind) {
			case "VariableDeclaration": {
				const symbol = this.housing.variables.find((candidate) => candidate.declaration === statement);
				if (!symbol?.location) return;
				const initializer = statement.initializer ?? { kind: "NumberLiteral", raw: "0", span: statement.span } as Expression;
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
				const references = [...(this.analysis.rawReferences.get(statement) ?? [])].sort((a, b) => b.span.start - a.span.start);
				for (const reference of references) {
					if (reference.symbol.kind !== "variable" || reference.symbol.location?.kind !== "register") continue;
					const start = reference.span.start - statement.span.start;
					const end = reference.span.end - statement.span.start;
					text = text.slice(0, start) + reference.symbol.location.register + text.slice(end);
				}
				this.emit(text, statement.span);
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
			case "BreakStatement":
				if (this.loopStack.length) this.emit(`j ${this.loopStack.at(-1)!.breakLabel}`, statement.span);
				return;
			case "ContinueStatement":
				if (this.loopStack.length) this.emit(`j ${this.loopStack.at(-1)!.continueLabel}`, statement.span);
				return;
			case "RemoteStatement":
			case "HousingStatement":
				return;
		}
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
			this.emitUpdate(expression);
			return;
		}
		if (expression.kind === "CallExpression" && expression.callee.kind === "MemberExpression") {
			const member = expression.callee;
			const device = this.device(member.object);
			if (!device) return;
			if (expression.arguments[0]) this.emitInto(expression.arguments[0], "r14");
			this.emit(`s ${device} ${member.property.name} ${expression.arguments[0] ? "r14" : "1"}`, expression.span);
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
				this.diagnostics.push(error("ICX401", "Строка допустима только в HASH() или STR()", expression.span, this.housing.name));
				this.emit(`move ${target} 0`, expression.span);
				return;
			case "Identifier": {
				const symbol = this.referenceSymbols.get(this.key(expression.span));
				if (symbol) {
					this.load(symbol, target, expression.span);
					return;
				}
				this.emit(`move ${target} ${expression.name}`, expression.span);
				return;
			}
			case "MemberExpression": {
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
			case "UnaryExpression":
				this.emitInto(expression.argument, target);
				if (expression.operator === "!") this.emit(`seqz ${target} ${target}`, expression.span);
				if (expression.operator === "-") this.emit(`sub ${target} 0 ${target}`, expression.span);
				if (expression.operator === "~") this.emit(`not ${target} ${target}`, expression.span);
				return;
			case "BinaryExpression":
				this.emitBinary(expression, target);
				return;
			case "AssignmentExpression": {
				const result = this.emitAssignment(expression);
				if (result !== target) this.emit(`move ${target} ${result}`, expression.span);
				return;
			}
			case "UpdateExpression": {
				const result = this.emitUpdate(expression);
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
			this.diagnostics.push(error("ICX402", `Оператор ${expression.operator} не поддерживается backend`, expression.span, this.housing.name));
			this.emit(`move ${target} 0`, expression.span);
			return;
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
			const opcode = branchOpcodes[expression.operator]![when ? 0 : 1];
			this.emit(`${opcode} ${left} ${right} ${targetLabel}`, expression.span);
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
					this.emitInto(expression.right, target);
				} else {
					const other = target === "r14" ? "r15" : "r14";
					this.emitInto(expression.right, other);
					this.emit(`${binaryOpcodes[expression.operator[0]!]} ${target} ${target} ${other}`, expression.span);
				}
				return target;
			}
			if (expression.operator === "=") {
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
		if (expression.left.kind === "MemberExpression") {
			const shared = this.referenceSymbols.get(this.key(expression.left.property.span));
			if (shared) {
				if (expression.operator === "=") {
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

	private emitUpdate(expression: Extract<Expression, { kind: "UpdateExpression" }>): string {
		const amount = expression.operator === "++" ? 1 : -1;
		const opcode = amount === 1 ? "add" : "sub";
		if (expression.argument.kind === "Identifier") {
			const symbol = this.referenceSymbols.get(this.key(expression.argument.span));
			if (symbol?.location?.kind === "register") {
				const target = symbol.location.register;
				this.emit(`${opcode} ${target} ${target} 1`, expression.span);
				return target;
			}
			if (symbol) {
				this.load(symbol, "r14", expression.span);
				this.emit(`${opcode} r14 r14 1`, expression.span);
				this.store(symbol, "r14", expression.span);
				return "r14";
			}
		}
		if (expression.argument.kind === "MemberExpression") {
			const shared = this.referenceSymbols.get(this.key(expression.argument.property.span));
			if (shared) {
				this.load(shared, "r14", expression.span);
				this.emit(`${opcode} r14 r14 1`, expression.span);
				this.store(shared, "r14", expression.span);
				return "r14";
			}
			const device = this.device(expression.argument.object);
			if (device) {
				this.emit(`l r14 ${device} ${expression.argument.property.name}`, expression.span);
				this.emit(`${opcode} r14 r14 1`, expression.span);
				this.emit(`s ${device} ${expression.argument.property.name} r14`, expression.span);
			}
		}
		return "r14";
	}

	private emitCall(expression: Extract<Expression, { kind: "CallExpression" }>, target: string): void {
		if (expression.callee.kind === "MemberExpression") {
			this.diagnostics.push(error("ICX403", "Команда устройства не может использоваться как значение", expression.span, this.housing.name));
			this.emit(`move ${target} 0`, expression.span);
			return;
		}
		if (expression.callee.kind !== "Identifier") return;
		const name = expression.callee.name;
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
			this.diagnostics.push(error("ICX404", `${name} ожидает аргументов: ${arity}`, expression.span, this.housing.name));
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
		if (symbol.housing !== this.housing) {
			return this.housing.remotes.find((remote) => remote.target === symbol.housing)?.device;
		}
		return symbol.location?.kind === "memory" ? symbol.location.device : undefined;
	}

	private device(expression: Expression): string | undefined {
		if (expression.kind !== "Identifier") {
			this.diagnostics.push(error("ICX405", "Устройство должно быть dN, регистром с ReferenceId или alias", expression.span, this.housing.name));
			return undefined;
		}
		if (isDeviceName(expression.name) || isRegisterName(expression.name)) return expression.name;
		const reference = this.referenceSymbols.get(this.key(expression.span));
		if (reference?.location?.kind === "register") return reference.location.register;
		const alias = this.housing.aliases.get(expression.name);
		if (alias) return alias.target;
		this.diagnostics.push(error("ICX406", `Неизвестное устройство ${expression.name}`, expression.span, this.housing.name));
		return undefined;
	}

	private constantName(expression: Extract<Expression, { kind: "MemberExpression" }>): string | undefined {
		if (expression.object.kind !== "Identifier") return undefined;
		const name = `${expression.object.name}.${expression.property.name}`;
		return CONSTANT_SET.has(name) ? name : undefined;
	}

	private otherRegister(target: string): string {
		return SCRATCH_REGISTERS.find((register) => register !== target) ?? (target === "r14" ? "r15" : "r14");
	}

	private isComplex(expression: Expression): boolean {
		return ["BinaryExpression", "AssignmentExpression", "CallExpression", "UpdateExpression"].includes(expression.kind);
	}

	private label(prefix: string): string {
		return `__icx_${this.housing.name.replace(/[^A-Za-z0-9_]/g, "_")}_${prefix}_${this.labelId++}`;
	}

	private key(sourceSpan: SourceSpan): string {
		return `${sourceSpan.start}:${sourceSpan.end}`;
	}
}
