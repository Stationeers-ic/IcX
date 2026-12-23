export const BUILTIN_CHECK_ARITY = {
  isNaN: 1,
  isNumber: 1,
  isConnected: 1,
  canRead: 2,
  canWrite: 2,
} as const;

export type BuiltinCheckName = keyof typeof BUILTIN_CHECK_ARITY;

export function isBuiltinCheckName(name: string): name is BuiltinCheckName {
  return Object.hasOwn(BUILTIN_CHECK_ARITY, name);
}
