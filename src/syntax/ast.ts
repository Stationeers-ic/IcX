import type { SourceSpan } from "../core/diagnostics";

interface Node {
  span: SourceSpan;
  comment?: string;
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

export interface ConstDeclaration extends Node {
  kind: "ConstDeclaration";
  name: Identifier;
  initializer: Expression;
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

export interface ForOfStatement extends Node {
  kind: "ForOfStatement";
  item: Identifier;
  array: Identifier;
  reverse: boolean;
  body: Statement[];
}

export interface BreakStatement extends Node {
  kind: "BreakStatement";
}

export interface ContinueStatement extends Node {
  kind: "ContinueStatement";
}

export interface FunctionDeclaration extends Node {
  kind: "FunctionDeclaration";
  name: Identifier;
  parameters: Identifier[];
  body: Statement[];
}

export interface ReturnStatement extends Node {
  kind: "ReturnStatement";
  argument?: Expression;
}

export interface HousingStatement extends Node {
  kind: "HousingStatement";
  name: Identifier;
  loop?: boolean;
  body: Statement[];
}

export interface RemoteStatement extends Node {
  kind: "RemoteStatement";
  housing: Identifier;
  device: Expression;
}

export type UseFeature = "alias" | "comment" | "defines";

export interface UseStatement extends Node {
  kind: "UseStatement";
  features: UseFeature[];
}

export type Statement =
  | BlockStatement
  | VariableDeclaration
  | ConstDeclaration
  | RawStatement
  | ExpressionStatement
  | IfStatement
  | WhileStatement
  | ForStatement
  | ForOfStatement
  | BreakStatement
  | ContinueStatement
  | FunctionDeclaration
  | ReturnStatement
  | HousingStatement
  | RemoteStatement
  | UseStatement;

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

export interface ArrayLiteral extends Node {
  kind: "ArrayLiteral";
  elements: Expression[];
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

export interface IndexExpression extends Node {
  kind: "IndexExpression";
  object: Expression;
  index: Expression;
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
  | ArrayLiteral
  | UnaryExpression
  | UpdateExpression
  | BinaryExpression
  | AssignmentExpression
  | MemberExpression
  | IndexExpression
  | CallExpression;
