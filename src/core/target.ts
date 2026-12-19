export interface TargetLimits {
  variableRegisters: number;
  stackSize: number;
  maxLines: number;
  maxLineLength: number;
  maxBytes: number;
}

export const STATIONEERS_GAME_LIMITS: TargetLimits = {
  variableRegisters: 14,
  stackSize: 512,
  maxLines: 128,
  maxLineLength: 90,
  maxBytes: 4096,
};
