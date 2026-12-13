import { CONSTS, GROUPED_CONSTS, INSTRUCTIONS, Logics, LogicSlot } from "@stationeers-ic/ic10";

export const INSTRUCTION_SET = new Set(Object.keys(INSTRUCTIONS).map((name) => name.toLowerCase()));
export const LOGIC_NAMES = Object.keys(GROUPED_CONSTS.LogicType);
export const SLOT_LOGIC_NAMES = Object.keys(GROUPED_CONSTS.LogicSlotType);
export const CONSTANT_NAMES = Object.keys(CONSTS);
export const CONSTANT_SET = new Set(CONSTANT_NAMES);
export const IC10_KEYWORDS = new Set(["true", "false", "pi", "tau", "deg2rad", "rad2deg", "rgas", "epsilon", "nan", "pinf", "ninf"]);

export function isDeviceName(name: string): boolean {
	return /^(?:d(?:[0-5]|b)|d+r\d+)$/i.test(name);
}

export function isRegisterName(name: string): boolean {
	return /^(?:r(?:1[0-7]|[0-9])|sp|ra)$/i.test(name);
}

export function isLogicName(name: string): boolean {
	return Logics.hasKey(name as keyof typeof GROUPED_CONSTS.LogicType);
}

export function isSlotLogicName(name: string): boolean {
	return LogicSlot.hasKey(name as keyof typeof GROUPED_CONSTS.LogicSlotType);
}
