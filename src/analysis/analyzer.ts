import { error, information, warning, type Diagnostic, type SourceSpan } from "../core/diagnostics";
import { evaluateConstExpression, formatConstNumber } from "../core/const-eval";
import { BATCH_MODES, batchMethodCall, isBatchMode, type BatchMethodCall } from "../core/batch";
import { BUILTIN_CHECK_ARITY, isBuiltinCheckName, type BuiltinCheckName } from "../core/checks";
import { NETWORK_METHODS, networkMethodCall, type NetworkMethodCall } from "../core/network";
import {
  CONSTANT_SET,
  IC10_KEYWORDS,
  isDeviceName,
  isLogicName,
  isRegisterName,
  LOGIC_NAMES,
  MATH_FUNCTION_ARITY,
} from "../ic10-metadata";
import type {
  ConstDeclaration,
  Expression,
  ForOfStatement,
  FunctionDeclaration,
  HousingStatement,
  MemberExpression,
  Program,
  RawStatement,
  RemoteStatement,
  Statement,
  VariableDeclaration,
} from "../syntax/ast";
import {
  getDeviceDefinition,
  selectHousingEnvironment,
  type IcxDeviceBinding,
  type IcxEnvironment,
  type IcxHousingEnvironment,
} from "../environment";
import type { VariableLocation } from "../backend/locations";

export interface VariableSymbol {
  kind: "variable";
  name: string;
  declaration: VariableDeclaration;
  scope: Scope;
  housing: HousingUnit;
  shared?: boolean;
  pin?: string;
  arrayLength?: number;
  internal?: boolean;
  references: SymbolReference[];
  location?: VariableLocation;
  function?: FunctionSymbol;
}

export interface FunctionSymbol {
  kind: "function";
  name: string;
  declaration: FunctionDeclaration;
  scope: Scope;
  housing: HousingUnit;
  parameters: VariableSymbol[];
  variables: VariableSymbol[];
  calls: Set<FunctionSymbol>;
  references: SymbolReference[];
}

export interface AliasSymbol {
  kind: "alias";
  name: string;
  target: string;
  span: SourceSpan;
  housing: HousingUnit;
  references: SymbolReference[];
}

export interface DefineSymbol {
  kind: "define";
  name: string;
  value: string;
  numericValue?: number;
  declaration?: ConstDeclaration;
  span: SourceSpan;
  housing?: HousingUnit;
  references: SymbolReference[];
}

export type Symbol = VariableSymbol | FunctionSymbol | AliasSymbol | DefineSymbol;

export interface SymbolReference {
  name: string;
  span: SourceSpan;
  symbol: Symbol;
  raw?: RawStatement;
}

export interface Scope {
  parent?: Scope;
  span: SourceSpan;
  symbols: Map<string, VariableSymbol>;
}

export interface RemoteLink {
  declaration: RemoteStatement;
  target: HousingUnit;
  device: string;
}

export interface HousingUnit {
  name: string;
  statement?: HousingStatement;
  body: Statement[];
  span: SourceSpan;
  scope: Scope;
  variables: VariableSymbol[];
  functions: Map<string, FunctionSymbol>;
  aliases: Map<string, AliasSymbol>;
  defines: Map<string, DefineSymbol>;
  remotes: RemoteLink[];
  remoteSlots: number;
  localSlots: number;
  needsStack: boolean;
  environment?: IcxHousingEnvironment;
}

export interface ForOfLoopSymbols {
  item: VariableSymbol;
  index: VariableSymbol;
  array: VariableSymbol;
}

export interface AnalysisResult {
  ast: Program;
  diagnostics: Diagnostic[];
  environment?: IcxEnvironment;
  housings: HousingUnit[];
  globalDefines: Map<string, DefineSymbol>;
  references: SymbolReference[];
  declarations: SymbolReference[];
  bodyScopes: Map<Statement[], Scope>;
  rawReferences: Map<RawStatement, SymbolReference[]>;
  forOfLoops: Map<ForOfStatement, ForOfLoopSymbols>;
  members: MemberExpression[];
}

interface WalkContext {
  housing: HousingUnit;
  scope: Scope;
  loopDepth: number;
  function?: FunctionSymbol;
}

type ExpressionUsage = "read" | "statement" | "write" | "call" | "console";

interface PendingSharedMember {
  expression: MemberExpression;
  context: WalkContext;
  usage: ExpressionUsage;
}

export function analyzeAst(
  ast: Program,
  parserDiagnostics: Diagnostic[],
  environment?: IcxEnvironment,
  defaultHousingName = "Main",
): AnalysisResult {
  const analyzer = new Analyzer(ast, parserDiagnostics, environment, defaultHousingName);
  return analyzer.run();
}

class Analyzer {
  private readonly diagnostics: Diagnostic[];
  private readonly housings: HousingUnit[] = [];
  private readonly globalDefines = new Map<string, DefineSymbol>();
  private readonly references: SymbolReference[] = [];
  private readonly declarations: SymbolReference[] = [];
  private readonly bodyScopes = new Map<Statement[], Scope>();
  private readonly rawReferences = new Map<RawStatement, SymbolReference[]>();
  private readonly forOfLoops = new Map<ForOfStatement, ForOfLoopSymbols>();
  private readonly members: MemberExpression[] = [];
  private readonly sharedMembers: PendingSharedMember[] = [];

  constructor(
    private readonly ast: Program,
    parserDiagnostics: Diagnostic[],
    private readonly environment?: IcxEnvironment,
    private readonly defaultHousingName = "Main",
  ) {
    this.diagnostics = [...parserDiagnostics];
  }

  run(): AnalysisResult {
    const housingStatements = this.ast.body.filter(
      (statement): statement is HousingStatement => statement.kind === "HousingStatement",
    );
    if (housingStatements.length) {
      for (const statement of this.ast.body) {
        if (
          statement.kind !== "HousingStatement" &&
          statement.kind !== "RawStatement" &&
          statement.kind !== "UseStatement" &&
          statement.kind !== "ConstDeclaration"
        ) {
          this.diagnostics.push(
            error("ICX201", "В multi-housing программе код должен находиться внутри housing", statement.span),
          );
        }
      }
      for (const statement of housingStatements) this.createHousing(statement);
      this.declareGlobalConstants();
    } else {
      this.createHousing(undefined, this.ast.body, this.ast.span);
    }
    for (const housing of this.housings) {
      housing.environment = selectHousingEnvironment(this.environment, housing.name, !housing.statement);
      this.bodyScopes.set(housing.body, housing.scope);
      this.declareFunctions(housing);
      if (housing.statement?.loop && !this.hasLoopBoundary(housing.body)) {
        this.diagnostics.push(
          warning(
            "ICX234",
            "Бесконечный цикл не содержит yield, sleep или break",
            housing.statement.name.span,
            housing.name,
          ),
        );
      }
      this.walkStatements(housing.body, {
        housing,
        scope: housing.scope,
        loopDepth: housing.statement?.loop ? 1 : 0,
      });
      for (const symbol of housing.functions.values()) {
        this.walkStatements(symbol.declaration.body, { housing, scope: symbol.scope, loopDepth: 0, function: symbol });
      }
    }
    this.resolveRemotes();
    this.resolveSharedMembers();
    this.checkRecursiveCalls();
    this.runStaticChecks();
    return {
      ast: this.ast,
      diagnostics: this.diagnostics,
      environment: this.environment,
      housings: this.housings,
      globalDefines: this.globalDefines,
      references: this.references,
      declarations: this.declarations,
      bodyScopes: this.bodyScopes,
      rawReferences: this.rawReferences,
      forOfLoops: this.forOfLoops,
      members: this.members,
    };
  }

  private declareGlobalConstants(): void {
    const housing = this.housings[0];
    if (!housing) return;
    const context: WalkContext = { housing, scope: housing.scope, loopDepth: 0 };
    for (const statement of this.ast.body) {
      if (statement.kind !== "ConstDeclaration") continue;
      this.checkReservedName(statement.name.name, statement.name.span);
      if (this.globalDefines.has(statement.name.name)) {
        this.diagnostics.push(error("ICX216", `Имя ${statement.name.name} уже объявлено`, statement.name.span));
      }
      this.walkExpression(statement.initializer, context, "read");
      try {
        const numericValue = evaluateConstExpression(statement.initializer, this.globalDefines);
        const symbol: DefineSymbol = {
          kind: "define",
          name: statement.name.name,
          value: formatConstNumber(numericValue),
          numericValue,
          declaration: statement,
          span: statement.name.span,
          references: [],
        };
        this.globalDefines.set(symbol.name, symbol);
        this.declarations.push({ name: symbol.name, span: symbol.span, symbol });
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        this.diagnostics.push(
          error("ICX267", `Некорректное константное выражение: ${message}`, statement.initializer.span),
        );
      }
    }
  }

  private createHousing(
    statement?: HousingStatement,
    body: Statement[] = statement?.body ?? [],
    sourceSpan: SourceSpan = statement?.span ?? this.ast.span,
  ): void {
    const name = statement?.name.name ?? this.defaultHousingName;
    if (statement) this.checkReservedName(name, statement.name.span);
    if (this.housings.some((housing) => housing.name === name)) {
      this.diagnostics.push(
        error("ICX202", `Housing ${name} объявлен повторно`, statement?.name.span ?? sourceSpan, name),
      );
      return;
    }
    const scope: Scope = { span: sourceSpan, symbols: new Map() };
    this.housings.push({
      name,
      statement,
      body,
      span: sourceSpan,
      scope,
      variables: [],
      functions: new Map(),
      aliases: new Map(),
      defines: new Map(),
      remotes: [],
      remoteSlots: 0,
      localSlots: 0,
      needsStack: false,
    });
  }

  private declareFunctions(housing: HousingUnit): void {
    for (const declaration of housing.body) {
      if (declaration.kind !== "FunctionDeclaration") continue;
      const name = declaration.name.name;
      this.checkReservedName(name, declaration.name.span, housing.name);
      if (
        housing.functions.has(name) ||
        MATH_FUNCTION_ARITY[name] !== undefined ||
        name === "HASH" ||
        name === "STR" ||
        name === "batch" ||
        name === "network" ||
        isBuiltinCheckName(name)
      ) {
        this.diagnostics.push(error("ICX216", `Имя ${name} уже объявлено`, declaration.name.span, housing.name));
        continue;
      }
      const scope = this.childScope(housing.scope, declaration.span);
      const symbol: FunctionSymbol = {
        kind: "function",
        name,
        declaration,
        scope,
        housing,
        parameters: [],
        variables: [],
        calls: new Set(),
        references: [],
      };
      housing.functions.set(name, symbol);
      this.bodyScopes.set(declaration.body, scope);
      this.declarations.push({ name, span: declaration.name.span, symbol });
      for (const parameter of declaration.parameters) {
        this.checkReservedName(parameter.name, parameter.span, housing.name);
        const parameterDeclaration: VariableDeclaration = {
          kind: "VariableDeclaration",
          name: parameter,
          span: parameter.span,
        };
        const parameterSymbol: VariableSymbol = {
          kind: "variable",
          name: parameter.name,
          declaration: parameterDeclaration,
          scope,
          housing,
          function: symbol,
          references: [],
        };
        if (scope.symbols.has(parameter.name)) {
          this.diagnostics.push(
            error("ICX203", `Переменная ${parameter.name} уже объявлена в этой области`, parameter.span, housing.name),
          );
        } else {
          scope.symbols.set(parameter.name, parameterSymbol);
        }
        symbol.parameters.push(parameterSymbol);
        symbol.variables.push(parameterSymbol);
        housing.variables.push(parameterSymbol);
        this.declarations.push({ name: parameter.name, span: parameter.span, symbol: parameterSymbol });
      }
    }
  }

  private walkStatements(statements: Statement[], context: WalkContext): void {
    let unreachable = false;
    let reportedUnreachable = false;
    for (const statement of statements) {
      if (statement.kind === "RawStatement" && /^[A-Za-z_]\w*:/.test(statement.text)) unreachable = false;
      if (unreachable && !reportedUnreachable) {
        this.diagnostics.push(
          warning("ICX232", "Код недостижим после break, continue или return", statement.span, context.housing.name),
        );
        reportedUnreachable = true;
      }
      switch (statement.kind) {
        case "ConstDeclaration": {
          this.checkReservedName(statement.name.name, statement.name.span, context.housing.name);
          if (context.scope !== context.housing.scope) {
            this.diagnostics.push(
              error(
                "ICX266",
                "const может быть объявлен только на верхнем уровне housing",
                statement.span,
                context.housing.name,
              ),
            );
          }
          if (
            context.housing.defines.has(statement.name.name) ||
            context.housing.aliases.has(statement.name.name) ||
            context.housing.functions.has(statement.name.name)
          ) {
            this.diagnostics.push(
              error("ICX216", `Имя ${statement.name.name} уже объявлено`, statement.name.span, context.housing.name),
            );
          }
          this.walkExpression(statement.initializer, context, "read");
          try {
            const numericValue = evaluateConstExpression(
              statement.initializer,
              new Map([...this.globalDefines, ...context.housing.defines]),
            );
            const symbol: DefineSymbol = {
              kind: "define",
              name: statement.name.name,
              value: formatConstNumber(numericValue),
              numericValue,
              declaration: statement,
              span: statement.name.span,
              housing: context.housing,
              references: [],
            };
            context.housing.defines.set(symbol.name, symbol);
            this.declarations.push({ name: symbol.name, span: symbol.span, symbol });
          } catch (cause) {
            const message = cause instanceof Error ? cause.message : String(cause);
            this.diagnostics.push(
              error(
                "ICX267",
                `Некорректное константное выражение: ${message}`,
                statement.initializer.span,
                context.housing.name,
              ),
            );
          }
          break;
        }
        case "VariableDeclaration": {
          this.checkReservedName(statement.name.name, statement.name.span, context.housing.name);
          const arrayLength =
            statement.initializer?.kind === "ArrayLiteral" ? statement.initializer.elements.length : undefined;
          if (arrayLength === 0) {
            this.diagnostics.push(
              error(
                "ICX250",
                "Массив должен содержать хотя бы один элемент",
                statement.initializer!.span,
                context.housing.name,
              ),
            );
          }
          if (arrayLength !== undefined && statement.pin) {
            this.diagnostics.push(
              error(
                "ICX251",
                "Массив размещается в памяти и не может закрепляться за регистром",
                statement.span,
                context.housing.name,
              ),
            );
          }
          if (arrayLength !== undefined && statement.shared) {
            this.diagnostics.push(
              error("ICX252", "shared var не поддерживает массивы", statement.span, context.housing.name),
            );
          }
          if (statement.shared && (!context.housing.statement || context.scope !== context.housing.scope)) {
            this.diagnostics.push(
              error(
                "ICX245",
                "shared var допустим только на верхнем уровне явного housing",
                statement.span,
                context.housing.name,
              ),
            );
          }
          if (statement.shared && statement.pin) {
            this.diagnostics.push(
              error(
                "ICX245",
                "shared var размещается в памяти и не может закрепляться за регистром",
                statement.span,
                context.housing.name,
              ),
            );
          }
          const existing = context.scope.symbols.get(statement.name.name);
          if (existing) {
            this.diagnostics.push(
              error(
                "ICX203",
                `Переменная ${statement.name.name} уже объявлена в этой области`,
                statement.name.span,
                context.housing.name,
              ),
            );
          }
          if (
            context.scope === context.housing.scope &&
            (context.housing.functions.has(statement.name.name) ||
              context.housing.defines.has(statement.name.name) ||
              context.housing.aliases.has(statement.name.name))
          ) {
            this.diagnostics.push(
              error("ICX216", `Имя ${statement.name.name} уже объявлено`, statement.name.span, context.housing.name),
            );
          }
          if (context.scope.parent) {
            const shadowed = this.resolveVariable(context.scope.parent, statement.name.name);
            if (shadowed) {
              this.diagnostics.push(
                information(
                  "ICX231",
                  `Переменная ${statement.name.name} скрывает внешнее объявление`,
                  statement.name.span,
                  context.housing.name,
                ),
              );
            }
          }
          const symbol: VariableSymbol = {
            kind: "variable",
            name: statement.name.name,
            declaration: statement,
            scope: context.scope,
            housing: context.housing,
            shared: statement.shared,
            pin: statement.pin,
            arrayLength,
            function: context.function,
            references: [],
          };
          context.scope.symbols.set(symbol.name, symbol);
          context.housing.variables.push(symbol);
          context.function?.variables.push(symbol);
          this.declarations.push({ name: symbol.name, span: statement.name.span, symbol });
          if (statement.initializer?.kind === "ArrayLiteral") {
            for (const element of statement.initializer.elements) this.walkExpression(element, context, "read");
          } else if (statement.initializer) {
            this.walkExpression(statement.initializer, context, "read");
          }
          break;
        }
        case "RawStatement":
          this.walkRaw(statement, context);
          break;
        case "ExpressionStatement":
          this.walkExpression(statement.expression, context, "statement");
          break;
        case "BlockStatement": {
          const scope = this.childScope(context.scope, statement.span);
          this.bodyScopes.set(statement.body, scope);
          this.walkStatements(statement.body, { ...context, scope });
          break;
        }
        case "IfStatement": {
          if (statement.test.kind === "BooleanLiteral") {
            this.diagnostics.push(
              information(
                "ICX233",
                `Условие всегда ${statement.test.value ? "истинно" : "ложно"}`,
                statement.test.span,
                context.housing.name,
              ),
            );
          }
          this.walkExpression(statement.test, context, "read");
          const thenScope = this.childScope(context.scope, statement.span);
          const elseScope = this.childScope(context.scope, statement.span);
          this.bodyScopes.set(statement.consequent, thenScope);
          this.bodyScopes.set(statement.alternate, elseScope);
          this.walkStatements(statement.consequent, { ...context, scope: thenScope });
          this.walkStatements(statement.alternate, { ...context, scope: elseScope });
          break;
        }
        case "WhileStatement": {
          this.walkExpression(statement.test, context, "read");
          if (
            statement.test.kind === "BooleanLiteral" &&
            statement.test.value &&
            !this.hasLoopBoundary(statement.body)
          ) {
            this.diagnostics.push(
              warning(
                "ICX234",
                "Бесконечный цикл не содержит yield, sleep или break",
                statement.test.span,
                context.housing.name,
              ),
            );
          }
          const scope = this.childScope(context.scope, statement.span);
          this.bodyScopes.set(statement.body, scope);
          this.walkStatements(statement.body, { housing: context.housing, scope, loopDepth: context.loopDepth + 1 });
          break;
        }
        case "ForStatement": {
          const scope = this.childScope(context.scope, statement.span);
          this.bodyScopes.set(statement.body, scope);
          const inner = { housing: context.housing, scope, loopDepth: context.loopDepth + 1 };
          if (statement.init) {
            if (statement.init.kind === "VariableDeclaration") this.walkStatements([statement.init], inner);
            else this.walkExpression(statement.init, inner, "statement");
          }
          if (statement.test) this.walkExpression(statement.test, inner, "read");
          if (statement.update) this.walkExpression(statement.update, inner, "statement");
          this.walkStatements(statement.body, inner);
          break;
        }
        case "ForOfStatement": {
          this.checkReservedName(statement.item.name, statement.item.span, context.housing.name);
          const array = this.resolveVariable(context.scope, statement.array.name);
          if (array) {
            this.addReference(array.name, statement.array.span, array);
            if (array.arrayLength === undefined) {
              this.diagnostics.push(
                error("ICX253", `${array.name} не является массивом`, statement.array.span, context.housing.name),
              );
            }
          } else {
            this.diagnostics.push(
              error("ICX206", `Неизвестное имя ${statement.array.name}`, statement.array.span, context.housing.name),
            );
          }
          const scope = this.childScope(context.scope, statement.span);
          this.bodyScopes.set(statement.body, scope);
          if (scope.symbols.has(statement.item.name)) {
            this.diagnostics.push(
              error(
                "ICX203",
                `Переменная ${statement.item.name} уже объявлена в этой области`,
                statement.item.span,
                context.housing.name,
              ),
            );
          }
          const shadowed = this.resolveVariable(context.scope, statement.item.name);
          if (shadowed) {
            this.diagnostics.push(
              information(
                "ICX231",
                `Переменная ${statement.item.name} скрывает внешнее объявление`,
                statement.item.span,
                context.housing.name,
              ),
            );
          }
          const itemDeclaration: VariableDeclaration = {
            kind: "VariableDeclaration",
            name: statement.item,
            span: statement.item.span,
          };
          const item: VariableSymbol = {
            kind: "variable",
            name: statement.item.name,
            declaration: itemDeclaration,
            scope,
            housing: context.housing,
            function: context.function,
            references: [],
          };
          const indexName = `__icx_index_${statement.span.start}`;
          const indexDeclaration: VariableDeclaration = {
            kind: "VariableDeclaration",
            name: { kind: "Identifier", name: indexName, span: statement.span },
            span: statement.span,
          };
          const index: VariableSymbol = {
            kind: "variable",
            name: indexName,
            declaration: indexDeclaration,
            scope,
            housing: context.housing,
            function: context.function,
            internal: true,
            references: [],
          };
          scope.symbols.set(item.name, item);
          scope.symbols.set(index.name, index);
          context.housing.variables.push(item, index);
          context.function?.variables.push(item, index);
          this.declarations.push({ name: item.name, span: statement.item.span, symbol: item });
          if (array?.arrayLength !== undefined) this.forOfLoops.set(statement, { item, index, array });
          this.walkStatements(statement.body, { housing: context.housing, scope, loopDepth: context.loopDepth + 1 });
          break;
        }
        case "BreakStatement":
        case "ContinueStatement":
          if (context.loopDepth === 0) {
            this.diagnostics.push(
              error(
                "ICX204",
                `${statement.kind === "BreakStatement" ? "break" : "continue"} допустим только внутри цикла`,
                statement.span,
                context.housing.name,
              ),
            );
          }
          break;
        case "FunctionDeclaration":
          if (context.function || context.scope !== context.housing.scope) {
            this.diagnostics.push(
              error(
                "ICX260",
                "Функция может быть объявлена только на верхнем уровне housing",
                statement.span,
                context.housing.name,
              ),
            );
          }
          break;
        case "ReturnStatement":
          if (!context.function) {
            this.diagnostics.push(
              error("ICX261", "return допустим только внутри функции", statement.span, context.housing.name),
            );
          }
          if (statement.argument) this.walkExpression(statement.argument, context, "read");
          break;
        case "RemoteStatement":
        case "UseStatement":
          break;
        case "HousingStatement":
          this.diagnostics.push(
            error("ICX205", "Housing не может быть вложенным", statement.span, context.housing.name),
          );
          break;
      }
      if (
        statement.kind === "BreakStatement" ||
        statement.kind === "ContinueStatement" ||
        statement.kind === "ReturnStatement"
      )
        unreachable = true;
    }
  }

  private walkExpression(expression: Expression, context: WalkContext, usage: ExpressionUsage): void {
    switch (expression.kind) {
      case "Identifier": {
        const symbol = this.resolveVariable(context.scope, expression.name);
        if (symbol) {
          this.addReference(expression.name, expression.span, symbol);
          if (symbol.arrayLength !== undefined && usage !== "console") {
            this.diagnostics.push(
              error(
                "ICX254",
                `Массив ${symbol.name} нельзя использовать как число; используйте индекс или .length`,
                expression.span,
                context.housing.name,
              ),
            );
          }
          return;
        }
        const alias = context.housing.aliases.get(expression.name);
        if (alias) {
          this.addReference(expression.name, expression.span, alias);
          if (usage === "read") {
            this.diagnostics.push(
              error(
                "ICX237",
                `Alias устройства ${expression.name} не является числовым значением`,
                expression.span,
                context.housing.name,
              ),
            );
          }
          return;
        }
        const define = context.housing.defines.get(expression.name) ?? this.globalDefines.get(expression.name);
        if (define) {
          this.addReference(expression.name, expression.span, define);
          return;
        }
        if (isDeviceName(expression.name) && usage === "read") {
          this.diagnostics.push(
            error(
              "ICX238",
              `Устройство ${expression.name} нельзя использовать как число; прочитайте его свойство`,
              expression.span,
              context.housing.name,
            ),
          );
          return;
        }
        if (
          !isDeviceName(expression.name) &&
          !isRegisterName(expression.name) &&
          !IC10_KEYWORDS.has(expression.name) &&
          !CONSTANT_SET.has(expression.name)
        ) {
          this.diagnostics.push(
            error("ICX206", `Неизвестное имя ${expression.name}`, expression.span, context.housing.name),
          );
        }
        return;
      }
      case "MemberExpression": {
        if (expression.object.kind === "Identifier") {
          const array = this.resolveVariable(context.scope, expression.object.name);
          if (array?.arrayLength !== undefined) {
            this.addReference(array.name, expression.object.span, array);
            if (expression.property.name !== "length") {
              this.diagnostics.push(
                error(
                  "ICX254",
                  `У массива ${array.name} доступны только [index] и .length`,
                  expression.property.span,
                  context.housing.name,
                ),
              );
            } else if (usage === "write" || usage === "call") {
              this.diagnostics.push(
                error(
                  "ICX255",
                  "Свойство массива .length доступно только для чтения",
                  expression.property.span,
                  context.housing.name,
                ),
              );
            }
            return;
          }
        }
        const fullName =
          expression.object.kind === "Identifier" ? `${expression.object.name}.${expression.property.name}` : "";
        if (fullName && CONSTANT_SET.has(fullName)) return;
        this.members.push(expression);
        if (expression.object.kind === "Identifier") {
          const object = expression.object;
          const variable = this.resolveVariable(context.scope, object.name);
          const alias = context.housing.aliases.get(object.name);
          const targetHousing = this.housings.find((housing) => housing.name === object.name);
          if (variable) this.addReference(object.name, object.span, variable);
          else if (alias) this.addReference(object.name, object.span, alias);
          else if (targetHousing) {
            this.sharedMembers.push({ expression, context, usage });
            return;
          } else if (!isDeviceName(object.name) && !isRegisterName(object.name)) {
            this.diagnostics.push(
              error("ICX207", `Неизвестное устройство ${object.name}`, object.span, context.housing.name),
            );
          }
        } else {
          this.walkExpression(expression.object, context, "read");
        }
        if (!isLogicName(expression.property.name)) {
          const suggestion = closestProperty(expression.property.name, LOGIC_NAMES);
          this.diagnostics.push(
            error(
              "ICX208",
              `Неизвестный LogicType ${expression.property.name}${suggestion ? `; возможно, ${suggestion}` : ""}`,
              expression.property.span,
              context.housing.name,
            ),
          );
          return;
        }
        if (expression.object.kind === "Identifier") {
          const binding = deviceBindingForName(context.housing, expression.object.name);
          if (binding)
            this.validateDeviceProperty(
              expression,
              binding,
              usage === "call" ? "write" : usage === "console" ? "read" : usage,
              context.housing,
            );
        }
        return;
      }
      case "IndexExpression": {
        if (expression.object.kind === "Identifier") {
          const array = this.resolveVariable(context.scope, expression.object.name);
          if (array) {
            this.addReference(array.name, expression.object.span, array);
            if (array.arrayLength === undefined) {
              this.diagnostics.push(
                error("ICX258", `${array.name} не является массивом`, expression.object.span, context.housing.name),
              );
            } else {
              const index = constantIndex(expression.index);
              if (index !== undefined && (!Number.isInteger(index) || index < 0 || index >= array.arrayLength)) {
                this.diagnostics.push(
                  error(
                    "ICX259",
                    `Индекс ${index} вне границ массива ${array.name} [0..${array.arrayLength - 1}]`,
                    expression.index.span,
                    context.housing.name,
                  ),
                );
              }
            }
          } else {
            this.walkExpression(expression.object, context, "read");
            this.diagnostics.push(
              error(
                "ICX258",
                "Индексирование поддерживается только для массивов",
                expression.object.span,
                context.housing.name,
              ),
            );
          }
        } else {
          this.walkExpression(expression.object, context, "read");
          this.diagnostics.push(
            error(
              "ICX258",
              "Индексирование поддерживается только для переменных-массивов",
              expression.object.span,
              context.housing.name,
            ),
          );
        }
        this.walkExpression(expression.index, context, "read");
        return;
      }
      case "CallExpression": {
        if (expression.callee.kind === "Identifier") {
          const name = expression.callee.name;
          if (isBuiltinCheckName(name)) {
            this.validateBuiltinCheck(expression, context, name);
            return;
          }
          const functionSymbol = context.housing.functions.get(name);
          if (functionSymbol) {
            this.addReference(name, expression.callee.span, functionSymbol);
            context.function?.calls.add(functionSymbol);
            if (expression.arguments.length !== functionSymbol.parameters.length) {
              this.diagnostics.push(
                error(
                  "ICX226",
                  `${name} ожидает аргументов: ${functionSymbol.parameters.length}, получено: ${expression.arguments.length}`,
                  expression.span,
                  context.housing.name,
                ),
              );
            }
            for (const argument of expression.arguments) this.walkExpression(argument, context, "read");
            return;
          }
          if (name === "HASH" || name === "STR") {
            if (expression.arguments.length !== 1 || expression.arguments[0]?.kind !== "StringLiteral") {
              this.diagnostics.push(
                error("ICX209", `${name} ожидает один строковый литерал`, expression.span, context.housing.name),
              );
            }
            return;
          }
          const arity = MATH_FUNCTION_ARITY[name];
          if (arity === undefined) {
            this.diagnostics.push(
              error("ICX210", `Неизвестная функция ${name}`, expression.callee.span, context.housing.name),
            );
          } else if (expression.arguments.length !== arity) {
            this.diagnostics.push(
              error(
                "ICX226",
                `${name} ожидает аргументов: ${arity}, получено: ${expression.arguments.length}`,
                expression.span,
                context.housing.name,
              ),
            );
          }
          for (const argument of expression.arguments) this.walkExpression(argument, context, "read");
          return;
        }
        if (expression.callee.kind === "MemberExpression") {
          const callee = expression.callee;
          const network = networkMethodCall(expression);
          if (network) {
            this.validateNetworkMethod(network, context, usage);
            return;
          }
          const batch = batchMethodCall(expression);
          if (batch) {
            this.validateBatchMethod(batch, context, usage);
            return;
          }
          if (callee.object.kind === "Identifier" && callee.object.name === "debug") {
            if (!["log", "warn", "error"].includes(callee.property.name)) {
              this.diagnostics.push(
                error(
                  "ICX264",
                  `Неизвестный метод debug.${callee.property.name}; используйте log, warn или error`,
                  callee.property.span,
                  context.housing.name,
                ),
              );
            }
            if (usage !== "statement") {
              this.diagnostics.push(
                error(
                  "ICX263",
                  "debug.log, debug.warn и debug.error допустимы только как отдельные инструкции",
                  expression.span,
                  context.housing.name,
                ),
              );
            }
            for (const argument of expression.arguments) {
              this.walkExpression(argument, context, "console");
              this.validateConsoleArgument(argument, context);
            }
            return;
          }
          this.walkExpression(expression.callee, context, "call");
          if (expression.arguments.length > 1) {
            this.diagnostics.push(
              error(
                "ICX211",
                "Команда устройства принимает не более одного аргумента",
                expression.span,
                context.housing.name,
              ),
            );
          }
          for (const argument of expression.arguments) this.walkExpression(argument, context, "read");
          if (usage === "read") {
            this.diagnostics.push(
              error(
                "ICX212",
                "Команда устройства не возвращает значение; используйте device.Property для чтения",
                expression.span,
                context.housing.name,
              ),
            );
          }
          return;
        }
        this.diagnostics.push(error("ICX213", "Такой вызов не поддерживается", expression.span, context.housing.name));
        return;
      }
      case "AssignmentExpression":
        this.validateTarget(expression.left, context);
        this.walkExpression(expression.right, context, "read");
        return;
      case "UpdateExpression":
        this.validateTarget(expression.argument, context);
        return;
      case "UnaryExpression":
        this.walkExpression(expression.argument, context, "read");
        return;
      case "BinaryExpression":
        if ((expression.operator === "/" || expression.operator === "%") && this.isZeroLiteral(expression.right)) {
          this.diagnostics.push(
            warning(
              "ICX235",
              `${expression.operator === "/" ? "Деление" : "Модуль"} с нулевым делителем имеет специальную численную семантику IC10`,
              expression.right.span,
              context.housing.name,
            ),
          );
        }
        if (expression.left.kind === "StringLiteral" || expression.right.kind === "StringLiteral") {
          this.diagnostics.push(
            error("ICX236", "Строки не поддерживаются бинарными операторами", expression.span, context.housing.name),
          );
        }
        this.walkExpression(expression.left, context, "read");
        this.walkExpression(expression.right, context, "read");
        return;
      case "ArrayLiteral":
        if (usage !== "console") {
          this.diagnostics.push(
            error(
              "ICX256",
              "Литерал массива допустим только при объявлении var",
              expression.span,
              context.housing.name,
            ),
          );
        }
        for (const element of expression.elements)
          this.walkExpression(element, context, usage === "console" ? "console" : "read");
        return;
      case "NumberLiteral":
      case "BooleanLiteral":
        return;
      case "StringLiteral":
        if (usage === "read") {
          this.diagnostics.push(
            error(
              "ICX239",
              "Строковый литерал допустим только в HASH() или STR()",
              expression.span,
              context.housing.name,
            ),
          );
        }
        return;
    }
  }

  private validateBuiltinCheck(
    expression: Extract<Expression, { kind: "CallExpression" }>,
    context: WalkContext,
    name: BuiltinCheckName,
  ): void {
    const expected = BUILTIN_CHECK_ARITY[name];
    if (expression.arguments.length !== expected) {
      this.diagnostics.push(
        error(
          "ICX226",
          `${name} ожидает аргументов: ${expected}, получено: ${expression.arguments.length}`,
          expression.span,
          context.housing.name,
        ),
      );
    }
    if (name === "isNaN" || name === "isNumber") {
      for (const argument of expression.arguments) this.walkExpression(argument, context, "read");
      return;
    }
    const device = expression.arguments[0];
    if (device) this.walkDeviceOperand(device, context);
    if (name === "isConnected") return;
    const logic = expression.arguments[1];
    if (!logic) return;
    if (logic.kind === "Identifier" && isLogicName(logic.name)) {
      if (device?.kind === "Identifier") {
        const binding = deviceBindingForName(context.housing, device.name);
        if (binding) {
          this.validateDeviceProperty(
            { kind: "MemberExpression", object: device, property: logic, span: expression.span },
            binding,
            name === "canRead" ? "read" : "write",
            context.housing,
          );
        }
      }
      return;
    }
    this.walkExpression(logic, context, "read");
  }

  private validateNetworkMethod(network: NetworkMethodCall, context: WalkContext, usage: ExpressionUsage): void {
    const targetArguments = network.target.arguments;
    if (targetArguments.length !== 2) {
      this.diagnostics.push(
        error(
          "ICX273",
          "network ожидает устройство и статический номер порта",
          network.target.span,
          context.housing.name,
        ),
      );
    }
    const device = targetArguments[0];
    if (device) this.walkDeviceOperand(device, context, true);
    const port = targetArguments[1];
    if (port) {
      this.walkExpression(port, context, "read");
      const value = this.networkConstant(port, context);
      if (value === undefined || !Number.isInteger(value) || value < 0) {
        this.diagnostics.push(
          error(
            "ICX274",
            "Порт сети должен быть целым неотрицательным compile-time числом",
            port.span,
            context.housing.name,
          ),
        );
      }
    }
    const method = network.method.name;
    if (!NETWORK_METHODS.includes(method as (typeof NETWORK_METHODS)[number])) {
      this.diagnostics.push(
        error(
          "ICX275",
          `network поддерживает только методы ${NETWORK_METHODS.join(", ")}`,
          network.method.span,
          context.housing.name,
        ),
      );
      return;
    }
    const expected = method === "write" ? 2 : 1;
    if (network.expression.arguments.length !== expected) {
      this.diagnostics.push(
        error(
          "ICX226",
          `network.${method} ожидает аргументов: ${expected}, получено: ${network.expression.arguments.length}`,
          network.expression.span,
          context.housing.name,
        ),
      );
    }
    if (method === "write" && usage !== "statement") {
      this.diagnostics.push(
        error(
          "ICX276",
          "network.write допустим только как отдельная инструкция",
          network.expression.span,
          context.housing.name,
        ),
      );
    }
    const channel =
      method === "read" || method === "write" || method === "isValid" ? network.expression.arguments[0] : undefined;
    if (channel) {
      this.walkExpression(channel, context, "read");
      const value = this.networkConstant(channel, context);
      if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > 7)) {
        this.diagnostics.push(
          error("ICX277", "Канал сети должен быть целым числом от 0 до 7", channel.span, context.housing.name),
        );
      }
    }
    if (method === "write" && network.expression.arguments[1]) {
      this.walkExpression(network.expression.arguments[1], context, "read");
    }
    if (method === "device" || method === "hasDevice") {
      const index = network.expression.arguments[0];
      if (index) this.walkExpression(index, context, "read");
    }
  }

  private networkConstant(expression: Expression, context: WalkContext): number | undefined {
    try {
      return evaluateConstExpression(expression, new Map([...this.globalDefines, ...context.housing.defines]));
    } catch {
      return undefined;
    }
  }

  private walkDeviceOperand(expression: Expression, context: WalkContext, network = false): void {
    if (expression.kind === "Identifier") {
      const variable = this.resolveVariable(context.scope, expression.name);
      if (variable) {
        this.addReference(variable.name, expression.span, variable);
        return;
      }
      const alias = context.housing.aliases.get(expression.name);
      if (alias) {
        this.addReference(alias.name, expression.span, alias);
        return;
      }
      if (isDeviceName(expression.name) || isRegisterName(expression.name)) return;
    }
    this.diagnostics.push(
      error(
        network ? "ICX273" : "ICX278",
        network
          ? "Сетевое устройство должно быть dN, db, drN или известным alias"
          : "Ожидается устройство, alias, косвенная ссылка или регистр с ReferenceId",
        expression.span,
        context.housing.name,
      ),
    );
  }

  private validateBatchMethod(batch: BatchMethodCall, context: WalkContext, usage: ExpressionUsage): void {
    const targetArguments = batch.target.arguments;
    if (targetArguments.length < 1 || targetArguments.length > 2) {
      this.diagnostics.push(
        error(
          "ICX269",
          "batch ожидает PrefabName и необязательное имя устройства",
          batch.target.span,
          context.housing.name,
        ),
      );
    }
    for (const argument of targetArguments) {
      if (argument.kind !== "StringLiteral") this.walkExpression(argument, context, "read");
    }
    if (batch.method.name !== "read" && batch.method.name !== "write") {
      this.diagnostics.push(
        error("ICX270", "batch поддерживает только методы read и write", batch.method.span, context.housing.name),
      );
      return;
    }
    if (batch.method.name === "write" && usage !== "statement") {
      this.diagnostics.push(
        error(
          "ICX272",
          "batch.write допустим только как отдельная инструкция",
          batch.expression.span,
          context.housing.name,
        ),
      );
    }
    if (batch.expression.arguments.length !== 2) {
      this.diagnostics.push(
        error(
          "ICX270",
          batch.method.name === "read"
            ? "batch.read ожидает режим агрегации и LogicType"
            : "batch.write ожидает LogicType и значение",
          batch.expression.span,
          context.housing.name,
        ),
      );
      return;
    }
    const [first, second] = batch.expression.arguments;
    const logic = batch.method.name === "read" ? second : first;
    if (batch.method.name === "read" && first) {
      if (first.kind === "Identifier" && isBatchMode(first.name)) {
        // Bare IC10 batch modes are operands, not variable references.
      } else if (first.kind === "Identifier" && !this.isKnownNumericIdentifier(first.name, context)) {
        this.diagnostics.push(
          error(
            "ICX271",
            `Неизвестный режим агрегации; используйте ${BATCH_MODES.join(", ")}`,
            first.span,
            context.housing.name,
          ),
        );
      } else {
        this.walkExpression(first, context, "read");
      }
    }
    if (logic && (logic.kind !== "Identifier" || !isLogicName(logic.name))) {
      this.walkExpression(logic, context, "read");
    }
    const prefab = targetArguments[0];
    if (prefab?.kind === "StringLiteral" && logic?.kind === "Identifier" && isLogicName(logic.name)) {
      this.validateDeviceProperty(
        { kind: "MemberExpression", object: batch.member.object, property: logic, span: batch.member.span },
        { prefabName: prefab.value },
        batch.method.name,
        context.housing,
      );
    }
    if (batch.method.name === "write" && second) this.walkExpression(second, context, "read");
  }

  private isKnownNumericIdentifier(name: string, context: WalkContext): boolean {
    return (
      this.resolveVariable(context.scope, name) !== undefined ||
      context.housing.defines.has(name) ||
      this.globalDefines.has(name) ||
      isRegisterName(name) ||
      CONSTANT_SET.has(name) ||
      IC10_KEYWORDS.has(name)
    );
  }

  private validateConsoleArgument(expression: Expression, context: WalkContext): void {
    switch (expression.kind) {
      case "AssignmentExpression":
      case "UpdateExpression":
        this.diagnostics.push(
          error("ICX265", "Аргументы debug должны быть read-only выражениями", expression.span, context.housing.name),
        );
        return;
      case "CallExpression": {
        const allowed =
          expression.callee.kind === "Identifier" &&
          (MATH_FUNCTION_ARITY[expression.callee.name] !== undefined ||
            expression.callee.name === "HASH" ||
            expression.callee.name === "STR");
        if (!allowed) {
          this.diagnostics.push(
            error("ICX265", "Аргументы debug должны быть read-only выражениями", expression.span, context.housing.name),
          );
          return;
        }
        for (const argument of expression.arguments) this.validateConsoleArgument(argument, context);
        return;
      }
      case "UnaryExpression":
        this.validateConsoleArgument(expression.argument, context);
        return;
      case "BinaryExpression":
        this.validateConsoleArgument(expression.left, context);
        this.validateConsoleArgument(expression.right, context);
        return;
      case "ArrayLiteral":
        for (const element of expression.elements) this.validateConsoleArgument(element, context);
        return;
      case "IndexExpression":
        this.validateConsoleArgument(expression.object, context);
        this.validateConsoleArgument(expression.index, context);
        return;
      case "MemberExpression":
        if (expression.object.kind !== "Identifier") this.validateConsoleArgument(expression.object, context);
        return;
      default:
        return;
    }
  }

  private validateTarget(expression: Expression, context: WalkContext): void {
    if (expression.kind === "Identifier") {
      const symbol = this.resolveVariable(context.scope, expression.name);
      if (symbol) {
        this.addReference(expression.name, expression.span, symbol);
        if (symbol.arrayLength !== undefined) {
          this.diagnostics.push(
            error(
              "ICX257",
              "Нельзя присвоить значение всему массиву; укажите индекс",
              expression.span,
              context.housing.name,
            ),
          );
        }
      } else {
        this.diagnostics.push(
          error(
            "ICX214",
            `Присваивание неизвестной переменной ${expression.name}`,
            expression.span,
            context.housing.name,
          ),
        );
      }
      return;
    }
    if (expression.kind === "IndexExpression") {
      this.walkExpression(expression, context, "write");
      return;
    }
    if (expression.kind === "MemberExpression") {
      this.walkExpression(expression, context, "write");
      return;
    }
    this.diagnostics.push(
      error(
        "ICX215",
        "Присваивание возможно только в переменную или свойство устройства",
        expression.span,
        context.housing.name,
      ),
    );
  }

  private walkRaw(statement: RawStatement, context: WalkContext): void {
    const text = statement.text;
    const code = text.replace(/#.*$/, "");
    const parts = code.trim().split(/\s+/);
    const opcode = parts[0]?.toLowerCase();
    const offset = statement.span.start + text.indexOf(code.trim());
    if (opcode === "alias" && parts[1] && parts[2]) {
      const name = parts[1];
      this.checkReservedName(name, statement.span, context.housing.name);
      const symbol: AliasSymbol = {
        kind: "alias",
        name,
        target: parts[2],
        span: { start: offset + code.trim().indexOf(name), end: offset + code.trim().indexOf(name) + name.length },
        housing: context.housing,
        references: [],
      };
      if (
        context.housing.aliases.has(name) ||
        context.housing.defines.has(name) ||
        context.housing.functions.has(name)
      ) {
        this.diagnostics.push(error("ICX216", `Имя ${name} уже объявлено`, symbol.span, context.housing.name));
      }
      context.housing.aliases.set(name, symbol);
      this.declarations.push({ name, span: symbol.span, symbol });
    } else if (opcode === "define" && parts[1]) {
      const name = parts[1];
      this.checkReservedName(name, statement.span, context.housing.name);
      const nameIndex = code.trim().indexOf(name);
      const symbol: DefineSymbol = {
        kind: "define",
        name,
        value: parts.slice(2).join(" "),
        span: { start: offset + nameIndex, end: offset + nameIndex + name.length },
        housing: context.housing,
        references: [],
      };
      if (
        context.housing.aliases.has(name) ||
        context.housing.defines.has(name) ||
        context.housing.functions.has(name)
      ) {
        this.diagnostics.push(error("ICX216", `Имя ${name} уже объявлено`, symbol.span, context.housing.name));
      }
      context.housing.defines.set(name, symbol);
      this.declarations.push({ name, span: symbol.span, symbol });
    }
    const references: SymbolReference[] = [];
    const identifier = /[A-Za-z_][A-Za-z0-9_]*/g;
    let match: RegExpExecArray | null;
    while ((match = identifier.exec(code)) !== null) {
      const name = match[0];
      if (name.toLowerCase() === opcode) continue;
      if (opcode === "alias" && name === parts[1]) continue;
      if (opcode === "define" && name === parts[1]) continue;
      const symbol =
        this.resolveVariable(context.scope, name) ??
        context.housing.aliases.get(name) ??
        context.housing.defines.get(name) ??
        this.globalDefines.get(name);
      if (!symbol) continue;
      const reference = this.addReference(
        name,
        { start: statement.span.start + match.index, end: statement.span.start + match.index + name.length },
        symbol,
        statement,
      );
      references.push(reference);
    }
    this.rawReferences.set(statement, references);
    const last = parts.at(-1);
    if (["j", "jal"].includes(opcode ?? "") && last && /^-?\d+$/.test(last)) {
      this.diagnostics.push(
        warning(
          "ICX217",
          "Числовой переход зависит от финальной раскладки строк",
          statement.span,
          context.housing.name,
        ),
      );
    }
    if ((opcode === "jr" || opcode?.startsWith("br")) && last && /^-?\d+$/.test(last)) {
      this.diagnostics.push(
        warning(
          "ICX218",
          "Относительный переход сохраняется как есть и безопасен только внутри непрерывного raw-блока",
          statement.span,
          context.housing.name,
        ),
      );
    }
  }

  private resolveRemotes(): void {
    const byName = new Map(this.housings.map((housing) => [housing.name, housing]));
    for (const housing of this.housings) {
      for (const statement of housing.body) {
        if (statement.kind !== "RemoteStatement") continue;
        const target = byName.get(statement.housing.name);
        if (!target) {
          this.diagnostics.push(
            error("ICX219", `Неизвестный housing ${statement.housing.name}`, statement.housing.span, housing.name),
          );
          continue;
        }
        if (target === housing) {
          this.diagnostics.push(
            error("ICX220", "Housing не может быть удалённой памятью самого себя", statement.span, housing.name),
          );
          continue;
        }
        const device = this.deviceName(statement.device, housing);
        if (!device) {
          this.diagnostics.push(
            error(
              "ICX221",
              "remote via ожидает d0–d5 или известный alias устройства",
              statement.device.span,
              housing.name,
            ),
          );
          continue;
        }
        housing.remotes.push({ declaration: statement, target, device });
      }
    }
    const visiting = new Set<HousingUnit>();
    const visited = new Set<HousingUnit>();
    const visit = (housing: HousingUnit): void => {
      if (visiting.has(housing)) {
        this.diagnostics.push(error("ICX222", "Циклическая зависимость remote-памяти", housing.span, housing.name));
        return;
      }
      if (visited.has(housing)) return;
      visiting.add(housing);
      for (const remote of housing.remotes) visit(remote.target);
      visiting.delete(housing);
      visited.add(housing);
    };
    for (const housing of this.housings) visit(housing);
  }

  private resolveSharedMembers(): void {
    for (const { expression, context, usage } of this.sharedMembers) {
      if (expression.object.kind !== "Identifier") continue;
      const object = expression.object;
      const target = this.housings.find((housing) => housing.name === object.name)!;
      const remote = context.housing.remotes.find((candidate) => candidate.target === target);
      if (!remote) {
        this.diagnostics.push(
          error(
            "ICX247",
            `Для доступа к ${target.name}.${expression.property.name} нужен remote ${target.name} via dN`,
            object.span,
            context.housing.name,
          ),
        );
        continue;
      }
      const symbol = target.scope.symbols.get(expression.property.name);
      if (!symbol) {
        this.diagnostics.push(
          error(
            "ICX246",
            `В housing ${target.name} нет общей переменной ${expression.property.name}`,
            expression.property.span,
            context.housing.name,
          ),
        );
        continue;
      }
      if (!symbol.shared) {
        this.diagnostics.push(
          error(
            "ICX248",
            `Переменная ${target.name}.${symbol.name} не объявлена как shared`,
            expression.property.span,
            context.housing.name,
          ),
        );
        continue;
      }
      if (usage === "call") {
        this.diagnostics.push(
          error("ICX249", "Общая переменная не является командой устройства", expression.span, context.housing.name),
        );
        continue;
      }
      this.addReference(symbol.name, expression.property.span, symbol);
    }
  }

  private deviceName(expression: Expression, housing: HousingUnit): string | undefined {
    if (expression.kind !== "Identifier") return undefined;
    if (isDeviceName(expression.name)) return expression.name;
    return housing.aliases.get(expression.name)?.target;
  }

  private validateDeviceProperty(
    expression: MemberExpression,
    binding: IcxDeviceBinding,
    usage: "read" | "statement" | "write",
    housing: HousingUnit,
  ): void {
    const definition = getDeviceDefinition(binding.prefabName);
    if (!definition) {
      this.diagnostics.push(
        error("ICX243", `Prefab ${binding.prefabName} отсутствует в каталоге устройств`, expression.span, housing.name),
      );
      return;
    }
    const property = definition.properties.find((candidate) => candidate.name === expression.property.name);
    if (!property) {
      const names = definition.properties.map((candidate) => candidate.name);
      const suggestion = closestProperty(expression.property.name, names);
      this.diagnostics.push(
        error(
          "ICX240",
          `${binding.prefabName} не поддерживает ${expression.property.name}${suggestion ? `; возможно, ${suggestion}` : ""}`,
          expression.property.span,
          housing.name,
        ),
      );
      return;
    }
    if (usage === "read" && !property.canRead) {
      this.diagnostics.push(
        error(
          "ICX241",
          `${binding.prefabName}.${property.name} доступен только для записи`,
          expression.property.span,
          housing.name,
        ),
      );
    }
    if (usage === "write" && !property.canWrite) {
      this.diagnostics.push(
        error(
          "ICX242",
          `${binding.prefabName}.${property.name} доступен только для чтения`,
          expression.property.span,
          housing.name,
        ),
      );
    }
  }

  private checkRecursiveCalls(): void {
    const visiting = new Set<FunctionSymbol>();
    const visited = new Set<FunctionSymbol>();
    const reported = new Set<FunctionSymbol>();
    const visit = (symbol: FunctionSymbol): void => {
      if (visited.has(symbol)) return;
      visiting.add(symbol);
      for (const callee of symbol.calls) {
        if (visiting.has(callee)) {
          if (!reported.has(symbol)) {
            this.diagnostics.push(
              error(
                "ICX262",
                `Рекурсивный вызов ${symbol.name} → ${callee.name} не поддерживается`,
                symbol.declaration.name.span,
                symbol.housing.name,
              ),
            );
            reported.add(symbol);
          }
          continue;
        }
        visit(callee);
      }
      visiting.delete(symbol);
      visited.add(symbol);
    };
    for (const housing of this.housings) {
      for (const symbol of housing.functions.values()) visit(symbol);
    }
  }

  private runStaticChecks(): void {
    for (const housing of this.housings) {
      for (const symbol of housing.variables) {
        if (!symbol.shared && !symbol.internal && symbol.references.length === 0 && !symbol.name.startsWith("_")) {
          this.diagnostics.push(
            information(
              "ICX230",
              `Переменная ${symbol.name} объявлена, но не используется`,
              symbol.declaration.name.span,
              housing.name,
            ),
          );
        }
      }
    }
  }

  private hasLoopBoundary(statements: Statement[]): boolean {
    for (const statement of statements) {
      if (statement.kind === "BreakStatement") return true;
      if (statement.kind === "RawStatement" && ["yield", "sleep"].includes(statement.opcode ?? "")) return true;
      if (statement.kind === "BlockStatement" && this.hasLoopBoundary(statement.body)) return true;
      if (
        statement.kind === "IfStatement" &&
        (this.hasLoopBoundary(statement.consequent) || this.hasLoopBoundary(statement.alternate))
      )
        return true;
    }
    return false;
  }

  private isZeroLiteral(expression: Expression): boolean {
    if (expression.kind !== "NumberLiteral") return false;
    const raw = expression.raw.replaceAll("_", "");
    if (raw.startsWith("$")) return Number.parseInt(raw.slice(1), 16) === 0;
    if (raw.startsWith("%")) return Number.parseInt(raw.slice(1), 2) === 0;
    return Number(raw) === 0;
  }

  private childScope(parent: Scope, sourceSpan: SourceSpan): Scope {
    return { parent, span: sourceSpan, symbols: new Map() };
  }

  private resolveVariable(scope: Scope, name: string): VariableSymbol | undefined {
    let current: Scope | undefined = scope;
    while (current) {
      const symbol = current.symbols.get(name);
      if (symbol) return symbol;
      current = current.parent;
    }
    return undefined;
  }

  private checkReservedName(name: string, span: SourceSpan, housing?: string): void {
    if (name === "debug") {
      this.diagnostics.push(error("ICX268", "Имя debug зарезервировано для отладочного вывода", span, housing));
    }
  }

  private addReference(name: string, sourceSpan: SourceSpan, symbol: Symbol, raw?: RawStatement): SymbolReference {
    const reference: SymbolReference = { name, span: sourceSpan, symbol, raw };
    this.references.push(reference);
    symbol.references.push(reference);
    return reference;
  }
}

export function deviceBindingForName(housing: HousingUnit, name: string): IcxDeviceBinding | undefined {
  const target = housing.aliases.get(name)?.target ?? name;
  return housing.environment?.devices[target.toLowerCase()];
}

export function closestProperty(name: string, candidates: string[]): string | undefined {
  const lower = name.toLowerCase();
  const exactCaseInsensitive = candidates.find((candidate) => candidate.toLowerCase() === lower);
  if (exactCaseInsensitive) return exactCaseInsensitive;
  let best: { name: string; distance: number } | undefined;
  for (const candidate of candidates) {
    const distance = editDistance(lower, candidate.toLowerCase());
    if (!best || distance < best.distance) best = { name: candidate, distance };
  }
  return best && best.distance <= Math.max(2, Math.floor(name.length / 3)) ? best.name : undefined;
}

function constantIndex(expression: Expression): number | undefined {
  if (
    expression.kind === "UnaryExpression" &&
    expression.operator === "-" &&
    expression.argument.kind === "NumberLiteral"
  ) {
    const value = numericLiteral(expression.argument.raw);
    return value === undefined ? undefined : -value;
  }
  if (expression.kind !== "NumberLiteral") return undefined;
  return numericLiteral(expression.raw);
}

function numericLiteral(raw: string): number | undefined {
  const normalized = raw.replaceAll("_", "");
  if (normalized.startsWith("$")) return Number.parseInt(normalized.slice(1), 16);
  if (normalized.startsWith("%")) return Number.parseInt(normalized.slice(1), 2);
  const value = Number(normalized);
  return Number.isNaN(value) ? undefined : value;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const previous = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = previous;
    }
  }
  return row[b.length]!;
}

export function findReferenceAt(analysis: AnalysisResult, offset: number): SymbolReference | undefined {
  return [...analysis.references, ...analysis.declarations].find(
    (reference) => reference.span.start <= offset && offset <= reference.span.end,
  );
}

export function visibleVariablesAt(analysis: AnalysisResult, housing: HousingUnit, offset: number): VariableSymbol[] {
  const belongsToHousing = (candidate: Scope): boolean => {
    let root = candidate;
    while (root.parent) root = root.parent;
    return root === housing.scope;
  };
  const candidates = [housing.scope, ...analysis.bodyScopes.values()].filter(
    (scope) => belongsToHousing(scope) && scope.span.start <= offset && offset <= scope.span.end,
  );
  candidates.sort((a, b) => a.span.end - a.span.start - (b.span.end - b.span.start));
  let scope: Scope | undefined = candidates[0] ?? housing.scope;
  const symbols = new Map<string, VariableSymbol>();
  while (scope) {
    for (const [name, symbol] of scope.symbols) {
      if (!symbol.internal && !symbols.has(name) && symbol.declaration.span.start <= offset) symbols.set(name, symbol);
    }
    scope = scope.parent;
  }
  return [...symbols.values()];
}

export function devicePropertyNames(): string[] {
  return LOGIC_NAMES;
}
