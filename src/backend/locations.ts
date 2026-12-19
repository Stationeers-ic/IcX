import type { HousingUnit } from "../analysis/analyzer";

export interface RegisterLocation {
  kind: "register";
  register: string;
}

export interface MemoryLocation {
  kind: "memory";
  address: number;
  provider: HousingUnit;
  device?: string;
}

export type VariableLocation = RegisterLocation | MemoryLocation;

export const SCRATCH_REGISTERS = ["r14", "r15"] as const;
export const VARIABLE_REGISTERS = Array.from({ length: 14 }, (_, index) => `r${index}`);
