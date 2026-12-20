import { compile, type CompileOptions, type CompileResult } from "./compiler";
import type { GeneratedOutput } from "./backend/generator";
import type { MemoryUsage } from "./core/usage";

export class IcX {
  private result?: CompileResult;

  constructor(
    private readonly source: string,
    private readonly options: CompileOptions = {},
  ) {}

  async compile(): Promise<this> {
    this.result = await compile(this.source, this.options);
    return this;
  }

  getResult(): CompileResult {
    return this.requireResult();
  }

  getIc10(name?: string): string | undefined {
    return this.getOutput(name)?.code;
  }

  getMemUsage(name?: string): MemoryUsage | undefined {
    return this.getOutput(name)?.memUsage;
  }

  private getOutput(name?: string): GeneratedOutput | undefined {
    const outputs = this.requireResult().outputs;
    return name === undefined ? outputs[0] : outputs.find((output) => output.name === name);
  }

  private requireResult(): CompileResult {
    if (!this.result) throw new Error("IcX is not compiled yet; call compile() first");
    return this.result;
  }
}
