import type { CallExpression, Expression, Identifier, MemberExpression } from "../syntax/ast";

export const NETWORK_METHODS = ["read", "write", "device", "isValid", "hasDevice"] as const;

export type NetworkMethod = (typeof NETWORK_METHODS)[number];

export interface NetworkMethodCall {
  expression: CallExpression;
  target: CallExpression;
  member: MemberExpression;
  method: Identifier;
}

export function networkTarget(expression: Expression): CallExpression | undefined {
  if (
    expression.kind === "CallExpression" &&
    expression.callee.kind === "Identifier" &&
    expression.callee.name === "network"
  ) {
    return expression;
  }
  return undefined;
}

export function networkMethodCall(expression: Expression): NetworkMethodCall | undefined {
  if (expression.kind !== "CallExpression" || expression.callee.kind !== "MemberExpression") return undefined;
  const target = networkTarget(expression.callee.object);
  if (!target) return undefined;
  return {
    expression,
    target,
    member: expression.callee,
    method: expression.callee.property,
  };
}
