import type { HousingUnit } from "../analysis/analyzer";
import type { GeneratedLine, GeneratedOutput } from "../backend/generator";
import type { TargetLimits } from "./target";

export interface ResourceUsage {
  used: number;
  limit: number;
  remaining: number;
}

export interface MemoryUsage {
  lines: ResourceUsage;
  registers: ResourceUsage;
  stack: ResourceUsage;
}

export function calculateMemoryUsage(
  output: Pick<GeneratedOutput, "lines">,
  housing: Pick<HousingUnit, "localSlots" | "remoteSlots">,
  limits: TargetLimits,
): MemoryUsage {
  return {
    lines: resourceUsage(output.lines.length, limits.maxLines),
    registers: resourceUsage(countVariableRegisters(output.lines), limits.variableRegisters),
    stack: resourceUsage(housing.localSlots + housing.remoteSlots, limits.stackSize),
  };
}

function resourceUsage(used: number, limit: number): ResourceUsage {
  return { used, limit, remaining: limit - used };
}

function countVariableRegisters(lines: GeneratedLine[]): number {
  const registers = new Set<string>();
  for (const line of lines) {
    for (const match of withoutComment(line.text).matchAll(/\br(?:[0-9]|1[0-3])\b/gi)) {
      registers.add(match[0].toLowerCase());
    }
  }
  return registers.size;
}

function withoutComment(text: string): string {
  let quote = "";
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if ((char === '"' || char === "'") && text[index - 1] !== "\\") quote = quote === char ? "" : quote || char;
    if (char === "#" && !quote) return text.slice(0, index);
  }
  return text;
}
