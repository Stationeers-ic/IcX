import type { AnalysisResult, HousingUnit, Scope, VariableSymbol } from "../analysis/analyzer";
import { error, type Diagnostic } from "../core/diagnostics";
import type { Statement } from "../syntax/ast";
import { VARIABLE_REGISTERS } from "./locations";

export interface AllocationOptions {
  stackSize: number;
  variableRegisters: number;
}

export function allocateVariables(analysis: AnalysisResult, options: AllocationOptions): Diagnostic[] {
  const allocator = new Allocator(analysis, options);
  return allocator.run();
}

class Allocator {
  private readonly diagnostics: Diagnostic[] = [];
  private readonly active = new Map<string, VariableSymbol>();

  constructor(
    private readonly analysis: AnalysisResult,
    private readonly options: AllocationOptions,
  ) {}

  run(): Diagnostic[] {
    for (const housing of this.analysis.housings) {
      let address = 0;
      for (const symbol of housing.variables.filter((candidate) => candidate.shared)) {
        if (address >= this.options.stackSize) {
          this.diagnostics.push(
            error(
              "ICX301",
              `Недостаточно памяти для общей переменной ${symbol.name}`,
              symbol.declaration.name.span,
              housing.name,
            ),
          );
          symbol.location = { kind: "memory", address: 0, provider: housing };
          continue;
        }
        symbol.location = { kind: "memory", address: address++, provider: housing };
      }
      for (const symbol of housing.variables.filter((candidate) => candidate.arrayLength !== undefined)) {
        const length = symbol.arrayLength!;
        if (address + length > this.options.stackSize) {
          this.diagnostics.push(
            error(
              "ICX301",
              `Недостаточно памяти для массива ${symbol.name}`,
              symbol.declaration.name.span,
              housing.name,
            ),
          );
          symbol.location = { kind: "memory", address: 0, provider: housing };
          continue;
        }
        symbol.location = { kind: "memory", address, provider: housing };
        address += length;
      }
      housing.localSlots = address;
      housing.needsStack = address > 0;
    }
    for (const housing of this.analysis.housings) this.allocateRegisters(housing);
    for (const housing of this.analysis.housings) {
      const unplaced = housing.variables.filter((symbol) => !symbol.location);
      const localCount = Math.min(unplaced.length, Math.max(0, this.options.stackSize - housing.localSlots));
      for (let i = 0; i < localCount; i++) {
        unplaced[i]!.location = { kind: "memory", address: housing.localSlots + i, provider: housing };
      }
      housing.localSlots += localCount;
      housing.needsStack ||= localCount > 0;
    }
    for (const housing of this.analysis.housings) {
      const unplaced = housing.variables.filter((symbol) => !symbol.location);
      let remoteIndex = 0;
      for (const symbol of unplaced) {
        let remote = housing.remotes[remoteIndex];
        while (remote && remote.target.localSlots + remote.target.remoteSlots >= this.options.stackSize) {
          remoteIndex++;
          remote = housing.remotes[remoteIndex];
        }
        if (!remote) {
          this.diagnostics.push(
            error(
              "ICX301",
              `Недостаточно памяти для переменной ${symbol.name}`,
              symbol.declaration.name.span,
              housing.name,
            ),
          );
          symbol.location = { kind: "memory", address: 0, provider: housing };
          continue;
        }
        const address = remote.target.localSlots + remote.target.remoteSlots;
        remote.target.remoteSlots++;
        symbol.location = { kind: "memory", address, provider: remote.target, device: remote.device };
      }
    }
    for (const reference of this.analysis.references) {
      if (!reference.raw || reference.symbol.kind !== "variable") continue;
      if (reference.symbol.location?.kind !== "register") {
        this.diagnostics.push(
          error(
            "ICX302",
            `Переменная ${reference.name} размещена в стеке и не может быть операндом raw IC10; используйте var ${reference.name} in rN`,
            reference.span,
            reference.symbol.housing.name,
          ),
        );
      }
    }
    return this.diagnostics;
  }

  private allocateRegisters(housing: HousingUnit): void {
    const variableRegisters = VARIABLE_REGISTERS.slice(0, this.options.variableRegisters);
    const pinned = new Map<string, VariableSymbol>();
    for (const symbol of housing.variables) {
      if (!symbol.pin) continue;
      const pin = symbol.pin.toLowerCase();
      if (!variableRegisters.includes(pin)) {
        this.diagnostics.push(
          error(
            "ICX303",
            `${pin} зарезервирован; закрепление возможно только в r0–r13`,
            symbol.declaration.span,
            housing.name,
          ),
        );
        continue;
      }
      const previous = pinned.get(pin);
      if (previous) {
        this.diagnostics.push(
          error("ICX304", `${pin} уже закреплён за ${previous.name}`, symbol.declaration.name.span, housing.name),
        );
      } else {
        pinned.set(pin, symbol);
      }
      symbol.location = { kind: "register", register: pin };
    }
    const reserved = new Set(pinned.keys());
    this.active.clear();
    const walk = (statements: Statement[], scope: Scope): void => {
      for (const statement of statements) {
        switch (statement.kind) {
          case "VariableDeclaration": {
            const symbol = scope.symbols.get(statement.name.name);
            if (!symbol || symbol.declaration !== statement || symbol.location) break;
            const register = variableRegisters.find(
              (candidate) => !reserved.has(candidate) && !this.active.has(candidate),
            );
            if (register) {
              symbol.location = { kind: "register", register };
              if (symbol.references.length > 0 || symbol.internal) this.active.set(register, symbol);
            }
            break;
          }
          case "BlockStatement":
            this.walkBody(statement.body, walk);
            break;
          case "IfStatement":
            this.walkBody(statement.consequent, walk);
            this.walkBody(statement.alternate, walk);
            break;
          case "WhileStatement":
            this.walkBody(statement.body, walk);
            break;
          case "ForStatement":
            {
              const bodyScope = this.analysis.bodyScopes.get(statement.body)!;
              if (statement.init?.kind === "VariableDeclaration") walk([statement.init], bodyScope);
              this.walkNested(statement.body, bodyScope, walk);
            }
            break;
          case "ForOfStatement": {
            const bodyScope = this.analysis.bodyScopes.get(statement.body)!;
            const symbols = this.analysis.forOfLoops.get(statement);
            if (symbols) walk([symbols.index.declaration, symbols.item.declaration], bodyScope);
            this.walkNested(statement.body, bodyScope, walk);
            break;
          }
        }
      }
    };
    walk(housing.body, housing.scope);
  }

  private walkBody(body: Statement[], walk: (statements: Statement[], scope: Scope) => void): void {
    const scope = this.analysis.bodyScopes.get(body);
    if (scope) this.walkNested(body, scope, walk);
  }

  private walkNested(body: Statement[], scope: Scope, walk: (statements: Statement[], scope: Scope) => void): void {
    walk(body, scope);
    for (const symbol of scope.symbols.values()) {
      if (symbol.location?.kind !== "register" || symbol.pin) continue;
      const register = symbol.location.register;
      if (this.active.get(register) === symbol) this.active.delete(register);
    }
  }
}
