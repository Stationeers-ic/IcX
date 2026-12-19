import { Chip, Ic10Runner, Network, StructureCircuitHousing } from "@stationeers-ic/ic10";
import type { CompileResult } from "../src/compiler";

export function createHousing(code: string, network = new Network(), id = 0): StructureCircuitHousing {
  const chip = new Chip({ id, ic10Code: code, register_length: 18, stack_length: 512 });
  const housing = new StructureCircuitHousing({ network, chip });
  housing.id = id;
  return housing;
}

export async function execute(housing: StructureCircuitHousing): Promise<Ic10Runner> {
  const runner = new Ic10Runner({ housing, jumpLimit: 1000, randomSeed: 1 });
  await runner.run();
  runner.switchContext("real");
  await runner.run();
  return runner;
}

export function registerFor(result: CompileResult, name: string, housing = "Main"): number {
  const unit = result.analysis.housings.find((candidate) => candidate.name === housing);
  const symbol = unit?.variables.find((candidate) => candidate.name === name);
  if (symbol?.location?.kind !== "register") throw new Error(`${name} is not in a register`);
  return Number(symbol.location.register.slice(1));
}
