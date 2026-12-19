import type { CallExpression, Expression, Identifier, MemberExpression } from "../syntax/ast";

export const BATCH_MODES = ["Average", "Sum", "Minimum", "Maximum", "Count"] as const;

export function isBatchMode(name: string): boolean {
  return BATCH_MODES.includes(name as (typeof BATCH_MODES)[number]);
}

export interface BatchMethodCall {
  expression: CallExpression;
  target: CallExpression;
  member: MemberExpression;
  method: Identifier;
}

export function batchTarget(expression: Expression): CallExpression | undefined {
  if (
    expression.kind === "CallExpression" &&
    expression.callee.kind === "Identifier" &&
    expression.callee.name === "batch"
  ) {
    return expression;
  }
  return undefined;
}

export function batchMethodCall(expression: Expression): BatchMethodCall | undefined {
  if (expression.kind !== "CallExpression" || expression.callee.kind !== "MemberExpression") return undefined;
  const target = batchTarget(expression.callee.object);
  if (!target) return undefined;
  return {
    expression,
    target,
    member: expression.callee,
    method: expression.callee.property,
  };
}
