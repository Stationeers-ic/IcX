import { CONSTS, crc32, stringToCode } from "@stationeers-ic/ic10";
import type { Expression } from "../syntax/ast";

const constants = CONSTS as Record<string, number>;

export function evaluateConstExpression(
  expression: Expression,
  defines: ReadonlyMap<string, { numericValue?: number }>,
): number {
  switch (expression.kind) {
    case "NumberLiteral":
      return parseNumber(expression.raw);
    case "BooleanLiteral":
      return expression.value ? 1 : 0;
    case "Identifier": {
      const previous = defines.get(expression.name)?.numericValue;
      if (previous !== undefined) return previous;
      if (Object.hasOwn(constants, expression.name)) return constants[expression.name]!;
      const named: Record<string, number> = {
        pi: Math.PI,
        tau: Math.PI * 2,
        deg2rad: Math.PI / 180,
        rad2deg: 180 / Math.PI,
        nan: Number.NaN,
        pinf: Number.POSITIVE_INFINITY,
        ninf: Number.NEGATIVE_INFINITY,
      };
      if (Object.hasOwn(named, expression.name)) return named[expression.name]!;
      throw new Error(`${expression.name} не является константой`);
    }
    case "MemberExpression": {
      if (expression.object.kind !== "Identifier")
        throw new Error("В константе допустимы только именованные IC10-константы");
      const name = `${expression.object.name}.${expression.property.name}`;
      if (!Object.hasOwn(constants, name)) throw new Error(`${name} не является константой`);
      return constants[name]!;
    }
    case "UnaryExpression": {
      const value = evaluateConstExpression(expression.argument, defines);
      if (expression.operator === "!") return value ? 0 : 1;
      if (expression.operator === "-") return -value;
      if (expression.operator === "+") return value;
      return ~value;
    }
    case "BinaryExpression":
      return evaluateBinary(expression, defines);
    case "CallExpression":
      return evaluateCall(expression, defines);
    case "StringLiteral":
      throw new Error("Строка допустима только как аргумент HASH() или STR()");
    case "ArrayLiteral":
      throw new Error("Массив не является скалярной константой");
    case "AssignmentExpression":
    case "UpdateExpression":
      throw new Error("Константное выражение должно быть read-only");
    case "IndexExpression":
      throw new Error("Индексирование не поддерживается в константных выражениях");
  }
}

export function formatConstNumber(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (value === Number.POSITIVE_INFINITY) return "pinf";
  if (value === Number.NEGATIVE_INFINITY) return "ninf";
  if (Object.is(value, -0)) return "0";
  return String(value);
}

function evaluateBinary(
  expression: Extract<Expression, { kind: "BinaryExpression" }>,
  defines: ReadonlyMap<string, { numericValue?: number }>,
): number {
  const left = evaluateConstExpression(expression.left, defines);
  if (expression.operator === "&&") return left ? evaluateConstExpression(expression.right, defines) : 0;
  if (expression.operator === "||") return left || evaluateConstExpression(expression.right, defines);
  const right = evaluateConstExpression(expression.right, defines);
  switch (expression.operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      return left / right;
    case "%":
      return left % right;
    case "<<":
      return left << right;
    case ">>":
      return left >> right;
    case "&":
      return left & right;
    case "|":
      return left | right;
    case "^":
      return left ^ right;
    case "==":
      return left === right ? 1 : 0;
    case "!=":
      return left !== right ? 1 : 0;
    case ">":
      return left > right ? 1 : 0;
    case "<":
      return left < right ? 1 : 0;
    case ">=":
      return left >= right ? 1 : 0;
    case "<=":
      return left <= right ? 1 : 0;
    default:
      throw new Error(`Оператор ${expression.operator} не поддерживается в константе`);
  }
}

function evaluateCall(
  expression: Extract<Expression, { kind: "CallExpression" }>,
  defines: ReadonlyMap<string, { numericValue?: number }>,
): number {
  if (expression.callee.kind !== "Identifier") throw new Error("В константе допустимы только встроенные функции");
  const name = expression.callee.name;
  if (name === "HASH" || name === "STR") {
    const argument = expression.arguments[0];
    if (expression.arguments.length !== 1 || argument?.kind !== "StringLiteral") {
      throw new Error(`${name} ожидает один строковый литерал`);
    }
    return name === "HASH" ? crc32(argument.value) : stringToCode(argument.value);
  }
  if (name === "rand") throw new Error("rand не является константной функцией");
  const args = expression.arguments.map((argument) => evaluateConstExpression(argument, defines));
  const [a = 0, b = 0, c = 0] = args;
  switch (name) {
    case "abs":
      return Math.abs(a);
    case "acos":
      return Math.acos(a);
    case "asin":
      return Math.asin(a);
    case "atan":
      return Math.atan(a);
    case "atan2":
      return Math.atan2(a, b);
    case "ceil":
      return Math.ceil(a);
    case "clamp":
      return Math.min(Math.max(a, b), c);
    case "cos":
      return Math.cos(a);
    case "exp":
      return Math.exp(a);
    case "floor":
      return Math.floor(a);
    case "lerp":
      return a + (b - a) * c;
    case "log":
      return Math.log(a);
    case "max":
      return Math.max(a, b);
    case "min":
      return Math.min(a, b);
    case "pow":
      return Math.pow(a, b);
    case "round":
      return Math.round(a);
    case "sgn":
      return Math.sign(a);
    case "sin":
      return Math.sin(a);
    case "sqrt":
      return Math.sqrt(a);
    case "tan":
      return Math.tan(a);
    case "trunc":
      return Math.trunc(a);
    default:
      throw new Error(`${name} не является константной функцией`);
  }
}

function parseNumber(raw: string): number {
  const normalized = raw.replaceAll("_", "");
  if (normalized.startsWith("$")) return Number.parseInt(normalized.slice(1), 16);
  if (normalized.startsWith("%")) return Number.parseInt(normalized.slice(1), 2);
  const value = Number(normalized);
  if (Number.isNaN(value)) throw new Error(`Некорректный числовой литерал ${raw}`);
  return value;
}
