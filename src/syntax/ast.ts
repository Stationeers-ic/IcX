import type { SourceSpan } from "../core/diagnostics";

interface Node {
	span: SourceSpan;
}

export interface Program extends Node {
	kind: "Program";
	body: Statement[];
}

export interface BlockStatement extends Node {
	kind: "BlockStatement";
	body: Statement[];
}

export interface VariableDeclaration extends Node {
	kind: "VariableDeclaration";
	name: Identifier;
	shared?: boolean;
	pin?: string;
	initializer?: Expression;
}

export interface RawStatement extends Node {
	kind: "RawStatement";
	text: string;
	opcode?: string;
}

export interface ExpressionStatement extends Node {
	kind: "ExpressionStatement";
	expression: Expression;
}

export interface IfStatement extends Node {
	kind: "IfStatement";
	test: Expression;
	consequent: Statement[];
	alternate: Statement[];
}

export interface WhileStatement extends Node {
	kind: "WhileStatement";
	test: Expression;
	body: Statement[];
}

export interface ForStatement extends Node {
	kind: "ForStatement";
	init?: VariableDeclaration | Expression;
	test?: Expression;
	update?: Expression;
	body: Statement[];
}

export interface BreakStatement extends Node {
	kind: "BreakStatement";
}

export interface ContinueStatement extends Node {
	kind: "ContinueStatement";
}

export interface HousingStatement extends Node {
	kind: "HousingStatement";
	name: Identifier;
	body: Statement[];
}

export interface RemoteStatement extends Node {
	kind: "RemoteStatement";
	housing: Identifier;
	device: Expression;
}

export type Statement =
	| BlockStatement
	| VariableDeclaration
	| RawStatement
	| ExpressionStatement
	| IfStatement
	| WhileStatement
	| ForStatement
	| BreakStatement
	| ContinueStatement
	| HousingStatement
	| RemoteStatement;

export interface Identifier extends Node {
	kind: "Identifier";
	name: string;
}

export interface NumberLiteral extends Node {
	kind: "NumberLiteral";
	raw: string;
}

export interface StringLiteral extends Node {
	kind: "StringLiteral";
	value: string;
	raw: string;
}

export interface BooleanLiteral extends Node {
	kind: "BooleanLiteral";
	value: boolean;
}

export interface UnaryExpression extends Node {
	kind: "UnaryExpression";
	operator: "!" | "-" | "+" | "~";
	argument: Expression;
}

export interface UpdateExpression extends Node {
	kind: "UpdateExpression";
	operator: "++" | "--";
	argument: Expression;
	prefix: boolean;
}

export interface BinaryExpression extends Node {
	kind: "BinaryExpression";
	operator: string;
	left: Expression;
	right: Expression;
}

export interface AssignmentExpression extends Node {
	kind: "AssignmentExpression";
	operator: "=" | "+=" | "-=" | "*=" | "/=" | "%=";
	left: Expression;
	right: Expression;
}

export interface MemberExpression extends Node {
	kind: "MemberExpression";
	object: Expression;
	property: Identifier;
}

export interface CallExpression extends Node {
	kind: "CallExpression";
	callee: Expression;
	arguments: Expression[];
}

export type Expression =
	| Identifier
	| NumberLiteral
	| StringLiteral
	| BooleanLiteral
	| UnaryExpression
	| UpdateExpression
	| BinaryExpression
	| AssignmentExpression
	| MemberExpression
	| CallExpression;
