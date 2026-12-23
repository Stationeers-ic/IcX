import {
  CodeAction,
  CodeActionKind,
  CompletionItemKind,
  DiagnosticSeverity,
  DocumentSymbol,
  Location,
  MarkupKind,
  Range,
  SemanticTokensBuilder,
  SymbolKind,
  TextEdit,
  type CompletionItem,
  type Diagnostic,
  type Hover,
  type TextDocumentPositionParams,
  type WorkspaceEdit,
} from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import {
  findReferenceAt,
  closestProperty,
  deviceBindingForName,
  type FunctionSymbol,
  visibleVariablesAt,
  type AnalysisResult,
  type HousingUnit,
  type SymbolReference,
} from "../analysis/analyzer";
import type { CompileResult } from "../compiler";
import { CONSTANT_NAMES, INSTRUCTION_SET, isDeviceName, isRegisterName, LOGIC_NAMES } from "../ic10-metadata";
import {
  getDeviceDefinition,
  getDevicePrefabNames,
  type IcxDeviceBinding,
  type IcxDeviceProperty,
} from "../environment";
import { BATCH_MODES } from "../core/batch";
import { BUILTIN_CHECK_ARITY, isBuiltinCheckName } from "../core/checks";
import { NETWORK_METHODS } from "../core/network";
import type { MemberExpression } from "../syntax/ast";
import { formatIcx, type IcxFormatOptions } from "../formatting/formatter";
import { rawIc10Completions, rawIc10Hover, type Ic10Locale, type RawIc10Analysis } from "./ic10-shared";

const keywords = [
  "use",
  "alias",
  "comment",
  "defines",
  "debug",
  "const",
  "var",
  "shared",
  "in",
  "if",
  "else",
  "endif",
  "while",
  "endwhile",
  "for",
  "endfor",
  "reverse",
  "break",
  "continue",
  "func",
  "begin",
  "end",
  "return",
  "housing",
  "loop",
  "remote",
  "via",
  "true",
  "false",
];
const providerText = {
  en: {
    arrayLength: "Number of elements",
    sharedVariable: "Shared variable in housing",
    constant: "IC10 constant",
    device: "device",
    housing: "housing",
    deviceAlias: "Device alias",
    unknownPrefab: "Unknown prefab",
    unsupported: "does not support",
    read: "Read",
    write: "Write",
    writesOne: "writes 1",
    debugDescription: "Prints values to the VS Code Debug Console.",
    debugNoCodegen:
      "Generates no IC10 instructions. Arrays are formatted as lists and shared values include their housing.",
    network:
      "Selects the network attached to a physical device port. Use read/write for channels and device/hasDevice for discovery.",
    networkRead:
      "Reads channel 0–7 through `l result device:port ChannelN`. Dynamic channels use `LogicType.Channel0 + channel`.",
    networkWrite: "Writes a value to channel 0–7 through `s device:port ChannelN value`.",
    networkDevice:
      "Returns the ReferenceId at a network index through `get result device:port index`, or `-1` when absent.",
    networkIsValid:
      "Returns `1` when the channel contains a number, including an infinity, and `0` for `NaN`. Uses `l` + `snanz`.",
    networkHasDevice:
      "Returns `1` when a device exists at the network index. Uses `get` and compares the result with `-1`.",
    isConnected:
      "Returns `1` when the device is assigned through `sdse`. Accepts pins, aliases, indirect references, and ReferenceId values.",
    canRead: "Returns `1` when the device supports reading the LogicType. Uses `bdnvl`.",
    canWrite: "Returns `1` when the device supports writing the LogicType. Uses `bdnvs`.",
    isNaN: "Returns `1` when the numeric expression evaluates to `NaN`. Uses `snan`.",
    isNumber: "Returns `1` for any number, including infinities, and `0` for `NaN`. Uses `snanz`.",
  },
  ru: {
    arrayLength: "Количество элементов",
    sharedVariable: "Общая переменная в housing",
    constant: "Константа IC10",
    device: "устройство",
    housing: "housing",
    deviceAlias: "Псевдоним устройства",
    unknownPrefab: "Неизвестный prefab",
    unsupported: "не поддерживает",
    read: "Чтение",
    write: "Запись",
    writesOne: "записывает 1",
    debugDescription: "Выводит значения в Debug Console VS Code.",
    debugNoCodegen: "Не создаёт инструкций IC10. Массивы выводятся списком, а shared-значения отмечаются housing.",
    network:
      "Выбирает сеть на физическом порту устройства. Методы read/write работают с каналами, device/hasDevice — с обнаружением устройств.",
    networkRead:
      "Читает канал 0–7 через `l result device:port ChannelN`. Динамический канал вычисляется как `LogicType.Channel0 + channel`.",
    networkWrite: "Записывает значение в канал 0–7 через `s device:port ChannelN value`.",
    networkDevice:
      "Возвращает ReferenceId по сетевому индексу через `get result device:port index` либо `-1` при отсутствии устройства.",
    networkIsValid:
      "Возвращает `1`, если канал содержит число, включая бесконечности, и `0` для `NaN`. Использует `l` + `snanz`.",
    networkHasDevice:
      "Возвращает `1`, если устройство с сетевым индексом существует. Использует `get` и сравнение результата с `-1`.",
    isConnected:
      "Возвращает `1` для назначенного устройства через `sdse`. Принимает пины, alias, косвенные ссылки и ReferenceId.",
    canRead: "Возвращает `1`, если устройство поддерживает чтение LogicType. Использует `bdnvl`.",
    canWrite: "Возвращает `1`, если устройство поддерживает запись LogicType. Использует `bdnvs`.",
    isNaN: "Возвращает `1`, если числовое выражение вычисляется в `NaN`. Использует `snan`.",
    isNumber: "Возвращает `1` для любого числа, включая бесконечности, и `0` для `NaN`. Использует `snanz`.",
  },
} as const;

const NETWORK_METHOD_SIGNATURES = {
  read: "network.read(channel) → value",
  write: "network.write(channel, value)",
  device: "network.device(index) → ReferenceId | -1",
  isValid: "network.isValid(channel) → 0 | 1",
  hasDevice: "network.hasDevice(index) → 0 | 1",
} as const;

const NETWORK_METHOD_TEXT = {
  read: "networkRead",
  write: "networkWrite",
  device: "networkDevice",
  isValid: "networkIsValid",
  hasDevice: "networkHasDevice",
} as const;

const BUILTIN_CHECK_SIGNATURES: Record<keyof typeof BUILTIN_CHECK_ARITY, string> = {
  isNaN: "isNaN(value) → 0 | 1",
  isNumber: "isNumber(value) → 0 | 1",
  isConnected: "isConnected(device) → 0 | 1",
  canRead: "canRead(device, logic) → 0 | 1",
  canWrite: "canWrite(device, logic) → 0 | 1",
};

const tokenTypes = [
  "keyword",
  "variable",
  "function",
  "property",
  "number",
  "comment",
  "string",
  "operator",
  "type",
  "register",
  "device",
  "constant",
  "registerAlias",
  "deviceAlias",
  "builtin",
];
const tokenModifiers = ["declaration", "definition", "readonly", "writeonly", "deprecated"];

export const semanticTokensLegend = { tokenTypes, tokenModifiers };

export function toLspDiagnostics(document: TextDocument, result: CompileResult): Diagnostic[] {
  return result.diagnostics.map((diagnostic) => ({
    severity:
      diagnostic.severity === "error"
        ? DiagnosticSeverity.Error
        : diagnostic.severity === "warning"
          ? DiagnosticSeverity.Warning
          : DiagnosticSeverity.Information,
    code: diagnostic.code,
    source: diagnostic.housing ? `icx/${diagnostic.housing}` : "icx",
    range: Range.create(document.positionAt(diagnostic.span.start), document.positionAt(diagnostic.span.end)),
    message: diagnostic.message,
  }));
}

export function codeActions(
  document: TextDocument,
  result: CompileResult,
  range?: Range,
  locale: Ic10Locale = "en",
): CodeAction[] {
  const diagnostics = toLspDiagnostics(document, result);
  return result.diagnostics.flatMap((diagnostic, index) => {
    if (range && !rangesOverlap(document, diagnostic.span.start, diagnostic.span.end, range)) return [];
    const replacement = quickFixReplacement(document, result, diagnostic);
    if (!replacement) return [];
    const action = CodeAction.create(
      locale === "ru" ? `Заменить на ${replacement}` : `Replace with ${replacement}`,
      {
        changes: {
          [document.uri]: [
            TextEdit.replace(
              Range.create(document.positionAt(diagnostic.span.start), document.positionAt(diagnostic.span.end)),
              replacement,
            ),
          ],
        },
      },
      CodeActionKind.QuickFix,
    );
    action.diagnostics = [diagnostics[index]!];
    action.isPreferred = true;
    return [action];
  });
}

function quickFixReplacement(
  document: TextDocument,
  result: CompileResult,
  diagnostic: CompileResult["diagnostics"][number],
): string | undefined {
  const source = document.getText();
  const current = source.slice(diagnostic.span.start, diagnostic.span.end);
  if (diagnostic.code === "ICX206") {
    const suggestion = closestProperty(current, LOGIC_NAMES);
    return suggestion ? `LogicType.${suggestion}` : undefined;
  }
  if (diagnostic.code === "ICX207") {
    const housing = housingAt(result.analysis, diagnostic.span.start);
    return closestProperty(current, [...(housing?.aliases.keys() ?? []), "d0", "d1", "d2", "d3", "d4", "d5", "db"]);
  }
  if (diagnostic.code === "ICX208") return closestProperty(current, LOGIC_NAMES);
  if (diagnostic.code === "ICX210") return closestProperty(current, Object.keys(BUILTIN_CHECK_ARITY));
  if (diagnostic.code === "ICX240") {
    const prefabName = diagnostic.params.prefab;
    const definition = prefabName ? getDeviceDefinition(prefabName) : undefined;
    return definition
      ? closestProperty(
          current,
          definition.properties.map((property) => property.name),
        )
      : undefined;
  }
  if (diagnostic.code === "ICX264") return closestProperty(current, ["log", "warn", "error"]);
  if (diagnostic.code === "ICX270" && diagnostic.messageKey === "analysis.batchMethod") {
    return closestProperty(current, ["read", "write"]);
  }
  if (diagnostic.code === "ICX275" && diagnostic.messageKey === "analysis.networkMethod") {
    return closestProperty(current, [...NETWORK_METHODS]);
  }
  if (diagnostic.code === "ICX271") return closestProperty(current, [...BATCH_MODES]);
  return undefined;
}

function rangesOverlap(document: TextDocument, start: number, end: number, range: Range): boolean {
  return start <= document.offsetAt(range.end) && end >= document.offsetAt(range.start);
}

export function completions(
  document: TextDocument,
  position: TextDocumentPositionParams["position"],
  result: CompileResult,
  locale: Ic10Locale = "en",
): CompletionItem[] {
  const offset = document.offsetAt(position);
  const before = document.getText(Range.create(position.line, 0, position.line, position.character));
  const housing = housingAt(result.analysis, offset);
  const rawAnalysis = rawIc10Analysis(document, result.analysis, housing);
  const raw = rawIc10Completions(document, position, rawAnalysis, locale);
  const useItems = useDirectiveCompletions(before);
  if (useItems) return useItems;
  const hashItems = hashCompletions(before, result);
  if (hashItems) return hashItems;
  const batchItems = batchCompletions(before, result, offset);
  if (batchItems) return batchItems;
  const networkItems = networkCompletions(before, result, offset, locale);
  if (networkItems) return networkItems;
  const checkItems = checkCompletions(before, result, offset, locale);
  if (checkItems) return checkItems;
  if (isRawIc10Line(before)) return raw;
  const memberMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*|d[0-5]|db)\.[A-Za-z0-9_]*$/);
  if (memberMatch) {
    if (memberMatch[1] === "debug") {
      return ["log", "warn", "error"].map((method) => ({
        label: method,
        kind: CompletionItemKind.Method,
        detail: `debug.${method}(...values)`,
        documentation: {
          kind: MarkupKind.Markdown,
          value: `${providerText[locale].debugDescription}\n\n${providerText[locale].debugNoCodegen}`,
        },
      }));
    }
    const array = housing
      ? visibleVariablesAt(result.analysis, housing, offset).find(
          (symbol) => symbol.name === memberMatch[1] && symbol.arrayLength !== undefined,
        )
      : undefined;
    if (array) {
      return [
        {
          label: "length",
          kind: CompletionItemKind.Property,
          detail: `number · ${array.arrayLength}`,
          documentation: {
            kind: MarkupKind.Markdown,
            value: `${providerText[locale].arrayLength} \`${array.name}\`: **${array.arrayLength}**`,
          },
        },
      ];
    }
    const binding = housing ? deviceBindingForName(housing, memberMatch[1]!) : undefined;
    const definition = binding ? getDeviceDefinition(binding.prefabName) : undefined;
    if (binding && definition) {
      return definition.properties.map((property) => propertyCompletion(memberMatch[1]!, binding, property, locale));
    }
    const remote = housing?.remotes.find((candidate) => candidate.target.name === memberMatch[1]);
    if (remote) {
      return [...remote.target.scope.symbols.values()]
        .filter((symbol) => symbol.shared)
        .map((symbol) => ({
          label: symbol.name,
          kind: CompletionItemKind.Variable,
          detail: `${locationText(symbol)} via ${remote.device}`,
          documentation: {
            kind: MarkupKind.Markdown,
            value: `${providerText[locale].sharedVariable} \`${remote.target.name}\``,
          },
        }));
    }
    return LOGIC_NAMES.map((name) => ({
      label: name,
      kind: CompletionItemKind.Property,
      detail: `LogicType.${name}`,
      documentation: {
        kind: MarkupKind.Markdown,
        value: `\`\`\`ic10\nl r14 d0 ${name}\ns d0 ${name} r14\n\`\`\``,
      },
    }));
  }
  const items: CompletionItem[] = [
    ...raw,
    ...keywords.map((keyword) => ({
      label: keyword,
      kind: CompletionItemKind.Keyword,
    })),
  ];
  items.push({
    label: "debug",
    kind: CompletionItemKind.Module,
    detail: "debug.log / debug.warn / debug.error",
    documentation: {
      kind: MarkupKind.Markdown,
      value: providerText[locale].debugDescription,
    },
  });
  items.push({
    label: "batch",
    kind: CompletionItemKind.Function,
    detail: 'batch("PrefabName"[, "DeviceName"]).read/write',
  });
  items.push({
    label: "network",
    kind: CompletionItemKind.Function,
    detail: "network(device, port).read/write/device/isValid/hasDevice",
    documentation: { kind: MarkupKind.Markdown, value: providerText[locale].network },
  });
  for (const name of Object.keys(BUILTIN_CHECK_ARITY) as (keyof typeof BUILTIN_CHECK_ARITY)[]) {
    items.push({
      label: name,
      kind: CompletionItemKind.Function,
      detail: BUILTIN_CHECK_SIGNATURES[name],
      documentation: { kind: MarkupKind.Markdown, value: providerText[locale][name] },
    });
  }
  for (const name of CONSTANT_NAMES) {
    items.push({
      label: name,
      kind: CompletionItemKind.Constant,
      detail: providerText[locale].constant,
    });
  }
  if (housing) {
    for (const symbol of visibleVariablesAt(result.analysis, housing, offset)) {
      items.push({
        label: symbol.name,
        kind: CompletionItemKind.Variable,
        detail: locationText(symbol),
        sortText: `0_${symbol.name}`,
      });
    }
    for (const symbol of housing.functions.values()) {
      items.push({
        label: symbol.name,
        kind: CompletionItemKind.Function,
        detail: functionSignature(symbol),
        documentation: {
          kind: MarkupKind.Markdown,
          value: `\`\`\`icx\n${functionSignature(symbol)}\n\`\`\``,
        },
        sortText: `0_${symbol.name}`,
      });
    }
    for (const define of new Map([...result.analysis.globalDefines, ...housing.defines]).values()) {
      items.push({
        label: define.name,
        kind: CompletionItemKind.Constant,
        detail: define.value,
        sortText: `0_${define.name}`,
      });
    }
    for (const alias of housing.aliases.values()) {
      items.push({
        label: alias.name,
        kind: CompletionItemKind.Reference,
        detail: `${providerText[locale].device} ${alias.target}`,
      });
    }
  }
  return uniqueCompletions(items);
}

export function hover(
  document: TextDocument,
  position: TextDocumentPositionParams["position"],
  result: CompileResult,
  locale: Ic10Locale = "en",
): Hover | undefined {
  const offset = document.offsetAt(position);
  const housing = housingAt(result.analysis, offset);
  const line = document.getText().split(/\r\n|\n|\r/)[position.line] ?? "";
  if (isRawIc10Line(line)) {
    return rawIc10Hover(document, position, rawIc10Analysis(document, result.analysis, housing), locale);
  }
  const debugMethod = /debug\.(log|warn|error)\s*\(/.exec(line);
  if (debugMethod) {
    const start = debugMethod.index;
    const end = start + debugMethod[0].length - 1;
    if (position.character >= start && position.character <= end) {
      const method = debugMethod[1]!;
      return {
        contents: {
          kind: MarkupKind.Markdown,
          value: `### debug.${method}(...values)\n\n${providerText[locale].debugDescription}\n\n${providerText[locale].debugNoCodegen}`,
        },
        range: Range.create(position.line, start, position.line, end),
      };
    }
  }
  const builtin = builtinHover(line, position.line, position.character, locale);
  if (builtin) return builtin;
  const member = housing
    ? result.analysis.members.find((candidate) => candidate.span.start <= offset && offset <= candidate.span.end)
    : undefined;
  if (member && housing && member.object.kind === "Identifier") {
    const binding = deviceBindingForName(housing, member.object.name);
    if (binding) {
      return {
        contents: {
          kind: MarkupKind.Markdown,
          value: deviceHoverMarkdown(member, binding, locale),
        },
        range: Range.create(document.positionAt(member.span.start), document.positionAt(member.span.end)),
      };
    }
  }
  const reference = findReferenceAt(result.analysis, offset);
  if (!reference) return undefined;
  const symbol = reference.symbol;
  let contents: string;
  if (symbol.kind === "variable") {
    contents = `### ${symbol.name}\n\n**${locationText(symbol)}** · ${providerText[locale].housing} \`${symbol.housing.name}\``;
  } else if (symbol.kind === "function") {
    contents = `### ${symbol.name}\n\n\`\`\`icx\n${functionSignature(symbol)}\n\`\`\`\n${providerText[locale].housing} \`${symbol.housing.name}\``;
  } else if (symbol.kind === "alias") {
    contents = `### ${symbol.name}\n\n${providerText[locale].deviceAlias} → \`${symbol.target}\``;
  } else {
    contents = `### ${symbol.name}\n\n\`${symbol.value}\``;
  }
  const fragment = generatedFragment(result, reference);
  if (fragment) contents += `\n\n\`\`\`ic10\n${fragment}\n\`\`\``;
  return {
    contents: { kind: MarkupKind.Markdown, value: contents },
    range: Range.create(document.positionAt(reference.span.start), document.positionAt(reference.span.end)),
  };
}

export function definition(
  document: TextDocument,
  position: TextDocumentPositionParams["position"],
  result: CompileResult,
): Location | undefined {
  const reference = findReferenceAt(result.analysis, document.offsetAt(position));
  if (!reference) return undefined;
  const declaration = declarationReference(result.analysis, reference);
  return Location.create(
    document.uri,
    Range.create(document.positionAt(declaration.span.start), document.positionAt(declaration.span.end)),
  );
}

export function references(
  document: TextDocument,
  position: TextDocumentPositionParams["position"],
  result: CompileResult,
  includeDeclaration: boolean,
): Location[] {
  const reference = findReferenceAt(result.analysis, document.offsetAt(position));
  if (!reference) return [];
  const all = includeDeclaration
    ? [declarationReference(result.analysis, reference), ...reference.symbol.references]
    : reference.symbol.references;
  return all.map((item) =>
    Location.create(
      document.uri,
      Range.create(document.positionAt(item.span.start), document.positionAt(item.span.end)),
    ),
  );
}

export function rename(
  document: TextDocument,
  position: TextDocumentPositionParams["position"],
  newName: string,
  result: CompileResult,
): WorkspaceEdit | undefined {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)) return undefined;
  const reference = findReferenceAt(result.analysis, document.offsetAt(position));
  if (!reference) return undefined;
  const declaration = declarationReference(result.analysis, reference);
  const edits = [declaration, ...reference.symbol.references].map((item) =>
    TextEdit.replace(Range.create(document.positionAt(item.span.start), document.positionAt(item.span.end)), newName),
  );
  return { changes: { [document.uri]: edits } };
}

export function documentSymbols(document: TextDocument, result: CompileResult): DocumentSymbol[] {
  const symbols: DocumentSymbol[] = [];
  for (const define of result.analysis.globalDefines.values()) {
    symbols.push(
      symbol(
        define.name,
        SymbolKind.Constant,
        document,
        define.declaration?.span ?? define.span,
        define.span,
        define.value,
      ),
    );
  }
  for (const housing of result.analysis.housings) {
    const children: DocumentSymbol[] = [];
    for (const variable of housing.variables) {
      if (variable.internal || variable.function) continue;
      children.push(
        symbol(
          variable.name,
          variable.arrayLength !== undefined ? SymbolKind.Array : SymbolKind.Variable,
          document,
          variable.declaration.span,
          variable.declaration.name.span,
          locationText(variable),
        ),
      );
    }
    for (const functionSymbol of housing.functions.values()) {
      const functionChildren: DocumentSymbol[] = [];
      for (const variable of functionSymbol.variables) {
        if (variable.internal) continue;
        functionChildren.push(
          symbol(
            variable.name,
            variable.arrayLength !== undefined ? SymbolKind.Array : SymbolKind.Variable,
            document,
            variable.declaration.span,
            variable.declaration.name.span,
            locationText(variable),
          ),
        );
      }
      children.push({
        ...symbol(
          functionSymbol.name,
          SymbolKind.Function,
          document,
          functionSymbol.declaration.span,
          functionSymbol.declaration.name.span,
          functionSignature(functionSymbol),
        ),
        children: functionChildren,
      });
    }
    for (const alias of housing.aliases.values()) {
      children.push(symbol(alias.name, SymbolKind.Interface, document, alias.span, alias.span, alias.target));
    }
    for (const define of housing.defines.values()) {
      children.push(symbol(define.name, SymbolKind.Constant, document, define.span, define.span, define.value));
    }
    if (housing.statement) {
      symbols.push({
        ...symbol(housing.name, SymbolKind.Module, document, housing.span, housing.statement.name.span, "housing"),
        children,
      });
    } else {
      symbols.push(...children);
    }
  }
  return symbols;
}

export function semanticTokens(document: TextDocument, result: CompileResult): { data: number[] } {
  const builder = new SemanticTokensBuilder();
  const source = document.getText();
  const lines = source.split(/\r\n|\n|\r/);
  let sourceOffset = 0;
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line]!;
    const pattern =
      /#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\$[A-Fa-f0-9_]+|%[01_]+|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|[A-Za-z_][A-Za-z0-9_]*|&&|\|\||==|!=|>=|<=|<<|>>|[+\-*/%<>=!~&|^]/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const value = match[0];
      let type: number | undefined;
      let modifier = 0;
      if (value.startsWith("#")) type = tokenTypes.indexOf("comment");
      else if (value.startsWith('"') || value.startsWith("'")) type = tokenTypes.indexOf("string");
      else if (/^(?:\$|%|\d)/.test(value)) type = tokenTypes.indexOf("number");
      else if (/^[A-Za-z_]/.test(value)) {
        const offset = sourceOffset + match.index;
        const reference = findReferenceAt(result.analysis, offset);
        const before = text.slice(0, match.index).trimEnd();
        if (/^(?:HASH|STR)$/.test(value)) type = tokenTypes.indexOf("builtin");
        else if (
          value === "batch" ||
          value === "network" ||
          isBuiltinCheckName(value) ||
          INSTRUCTION_SET.has(value.toLowerCase())
        )
          type = tokenTypes.indexOf("function");
        else if (keywords.includes(value)) type = tokenTypes.indexOf("keyword");
        else if (reference?.symbol.kind === "variable") {
          type = tokenTypes.indexOf("variable");
          if (reference.symbol.declaration.name.span.start === offset) modifier = 1;
        } else if (reference?.symbol.kind === "function") {
          type = tokenTypes.indexOf("function");
          if (reference.symbol.declaration.name.span.start === offset) modifier = 1;
        } else if (reference?.symbol.kind === "alias") {
          type = isRegisterName(reference.symbol.target)
            ? tokenTypes.indexOf("registerAlias")
            : isDeviceName(reference.symbol.target)
              ? tokenTypes.indexOf("deviceAlias")
              : tokenTypes.indexOf("type");
          if (reference.symbol.span.start === offset) modifier = 1;
        } else if (reference?.symbol.kind === "define") {
          type = tokenTypes.indexOf("constant");
          if (reference.symbol.declaration?.name.span.start === offset) modifier = 1;
        } else if (before.endsWith(".")) {
          type = tokenTypes.indexOf("property");
          modifier = propertyTokenModifiers(result, offset);
        } else if (isRegisterName(value)) type = tokenTypes.indexOf("register");
        else if (isDeviceName(value)) type = tokenTypes.indexOf("device");
        else type = tokenTypes.indexOf("variable");
      } else type = tokenTypes.indexOf("operator");
      if (type >= 0) builder.push(line, match.index, value.length, type, modifier);
      if (value.startsWith("#")) break;
    }
    sourceOffset +=
      text.length + (source.slice(sourceOffset + text.length, sourceOffset + text.length + 2) === "\r\n" ? 2 : 1);
  }
  return builder.build();
}

export function formatting(document: TextDocument, _result: CompileResult, options: IcxFormatOptions = {}): TextEdit[] {
  const source = document.getText();
  const formatted = formatIcx(source, options);
  if (formatted === source) return [];
  return [TextEdit.replace(Range.create(document.positionAt(0), document.positionAt(source.length)), formatted)];
}

function builtinHover(line: string, lineNumber: number, character: number, locale: Ic10Locale): Hover | undefined {
  const identifier = /[A-Za-z_][A-Za-z0-9_]*/g;
  let match: RegExpExecArray | null;
  while ((match = identifier.exec(line)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (character < start || character > end) continue;
    const name = match[0];
    let signature: string | undefined;
    let description: string | undefined;
    if (name === "network") {
      signature = "network(device, port)";
      description = providerText[locale].network;
    } else if (isBuiltinCheckName(name)) {
      signature = BUILTIN_CHECK_SIGNATURES[name];
      description = providerText[locale][name];
    } else {
      const method = NETWORK_METHODS.find((candidate) => candidate === name);
      if (method && /\bnetwork\s*\([^)]*\)\s*\.\s*$/.test(line.slice(0, start))) {
        signature = NETWORK_METHOD_SIGNATURES[method];
        description = providerText[locale][NETWORK_METHOD_TEXT[method]];
      }
    }
    if (!signature || !description) return undefined;
    return {
      contents: { kind: MarkupKind.Markdown, value: `### ${signature}\n\n${description}` },
      range: Range.create(lineNumber, start, lineNumber, end),
    };
  }
  return undefined;
}

function propertyTokenModifiers(result: CompileResult, offset: number): number {
  const housing = housingAt(result.analysis, offset);
  const member = result.analysis.members.find((candidate) => candidate.property.span.start === offset);
  let modifiers = 0;
  if (housing && member?.object.kind === "Identifier") {
    const binding = deviceBindingForName(housing, member.object.name);
    const definition = binding ? getDeviceDefinition(binding.prefabName) : undefined;
    const property = definition?.properties.find((candidate) => candidate.name === member.property.name);
    if (binding && !property) modifiers |= 1 << 4;
    if (property?.canRead && !property.canWrite) modifiers |= 1 << 2;
    if (property?.canWrite && !property.canRead) modifiers |= 1 << 3;
  }
  if (
    result.diagnostics.some(
      (diagnostic) => diagnostic.span.start === offset && ["ICX240", "ICX241", "ICX242"].includes(diagnostic.code),
    )
  ) {
    modifiers |= 1 << 4;
  }
  return modifiers;
}

function propertyCompletion(
  device: string,
  binding: IcxDeviceBinding,
  property: IcxDeviceProperty,
  locale: Ic10Locale,
): CompletionItem {
  const permissions = [
    property.canRead ? providerText[locale].read : "",
    property.canWrite ? providerText[locale].write : "",
  ]
    .filter(Boolean)
    .join(" | ");
  return {
    label: property.name,
    kind: CompletionItemKind.Property,
    detail: `${binding.prefabName} · ${permissions}`,
    labelDetails: { detail: ` ${permissions}` },
    documentation: {
      kind: MarkupKind.Markdown,
      value: propertyMarkdown(device, binding, property, locale),
    },
    sortText: `${property.canWrite ? 0 : 1}_${property.name}`,
  };
}

function deviceHoverMarkdown(member: MemberExpression, binding: IcxDeviceBinding, locale: Ic10Locale): string {
  const definition = getDeviceDefinition(binding.prefabName);
  if (!definition)
    return `### ${member.object.kind === "Identifier" ? member.object.name : "device"}\n\n${providerText[locale].unknownPrefab} \`${binding.prefabName}\``;
  const property = definition.properties.find((candidate) => candidate.name === member.property.name);
  const device = member.object.kind === "Identifier" ? member.object.name : "device";
  if (!property) {
    return `### ${device} → ${definition.title}\n\n\`${binding.prefabName}\` ${providerText[locale].unsupported} \`${member.property.name}\`.`;
  }
  return `### ${definition.title}.${property.name}\n\nPrefab: \`${binding.prefabName}\`\n\n${propertyMarkdown(device, binding, property, locale)}`;
}

function propertyMarkdown(
  device: string,
  binding: IcxDeviceBinding,
  property: IcxDeviceProperty,
  locale: Ic10Locale,
): string {
  const permissions = [
    property.canRead ? `**${providerText[locale].read}**` : "",
    property.canWrite ? `**${providerText[locale].write}**` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const examples: string[] = [];
  if (property.canRead) examples.push(`var value = ${device}.${property.name}`);
  if (property.canWrite) {
    examples.push(`${device}.${property.name}(value)`);
    examples.push(`${device}.${property.name} = value`);
    examples.push(`${device}.${property.name}()  # ${providerText[locale].writesOne}`);
  }
  return `${binding.prefabName} · ${permissions}\n\n\`\`\`icx\n${examples.join("\n")}\n\`\`\``;
}

function useDirectiveCompletions(before: string): CompletionItem[] | undefined {
  const match = before.match(/^\s*use\s+((?:(?:alias|comment|defines)\s+)*)([A-Za-z]*)$/);
  if (!match) return undefined;
  const used = new Set(match[1]!.trim().split(/\s+/).filter(Boolean));
  if (["alias", "comment", "defines"].includes(match[2]!)) used.add(match[2]!);
  return ["alias", "comment", "defines"]
    .filter((feature) => !used.has(feature))
    .map((label) => ({ label, kind: CompletionItemKind.Keyword }));
}

function hashCompletions(before: string, result: CompileResult): CompletionItem[] | undefined {
  if (!/\bHASH\s*\(\s*(?:"[^"]*|'[^']*)$/.test(before)) return undefined;
  const items: CompletionItem[] = (result.analysis.environment?.devices ?? [])
    .filter((device) => device.name)
    .map((device) => ({
      label: device.name!,
      kind: CompletionItemKind.Value,
      detail: `Device name · ${device.prefabName}`,
      sortText: `0_${device.name}`,
    }));
  return uniqueCompletions([...items, ...prefabCompletions(result)]);
}

function prefabCompletions(result: CompileResult): CompletionItem[] {
  const environmentPrefabs = new Set((result.analysis.environment?.devices ?? []).map((device) => device.prefabName));
  const prefabs = new Set([...getDevicePrefabNames(), ...environmentPrefabs]);
  return [...prefabs].map((prefabName) => ({
    label: prefabName,
    kind: CompletionItemKind.Class,
    detail: "Device PrefabName",
    sortText: `${environmentPrefabs.has(prefabName) ? "1" : "2"}_${prefabName}`,
  }));
}

function networkCompletions(
  before: string,
  result: CompileResult,
  offset: number,
  locale: Ic10Locale,
): CompletionItem[] | undefined {
  if (/\bnetwork\s*\([^)]*\)\s*\.\s*[A-Za-z]*$/.test(before)) {
    return NETWORK_METHODS.map((label) => ({
      label,
      kind: CompletionItemKind.Method,
      detail: NETWORK_METHOD_SIGNATURES[label],
      documentation: { kind: MarkupKind.Markdown, value: providerText[locale][NETWORK_METHOD_TEXT[label]] },
    }));
  }
  const target = before.match(/\bnetwork\s*\(([^)]*)$/);
  if (target) {
    const index = callArgumentIndex(target[1]!);
    if (index === 0) return deviceExpressionCompletions(result, offset, locale);
    if (index === 1) return batchExpressionCompletions(result, offset);
    return [];
  }
  const method = before.match(/\bnetwork\s*\([^)]*\)\s*\.\s*(read|write|device|isValid|hasDevice)\s*\((.*)$/);
  if (!method) return undefined;
  const index = callArgumentIndex(method[2]!);
  const expressions = batchExpressionCompletions(result, offset);
  if (["read", "write", "isValid"].includes(method[1]!) && index === 0) {
    return uniqueCompletions([
      ...Array.from({ length: 8 }, (_, channel) => ({
        label: String(channel),
        kind: CompletionItemKind.Value,
        detail: `Channel${channel}`,
      })),
      ...expressions,
    ]);
  }
  return expressions;
}

function checkCompletions(
  before: string,
  result: CompileResult,
  offset: number,
  locale: Ic10Locale,
): CompletionItem[] | undefined {
  const deviceCheck = before.match(/\b(isConnected|canRead|canWrite)\s*\(([^)]*)$/);
  if (deviceCheck) {
    const index = callArgumentIndex(deviceCheck[2]!);
    if (index === 0) return deviceExpressionCompletions(result, offset, locale);
    if (index === 1 && deviceCheck[1] !== "isConnected") {
      return logicAccessCompletions(result, offset, deviceCheck[1]!, deviceCheck[2]!);
    }
    return [];
  }
  if (/\b(?:isNaN|isNumber)\s*\([^)]*$/.test(before)) return batchExpressionCompletions(result, offset);
  return undefined;
}

function deviceExpressionCompletions(result: CompileResult, offset: number, locale: Ic10Locale): CompletionItem[] {
  const housing = housingAt(result.analysis, offset);
  if (!housing) return [];
  const items: CompletionItem[] = ["d0", "d1", "d2", "d3", "d4", "d5", "db"].map((label) => ({
    label,
    kind: CompletionItemKind.Reference,
    detail: providerText[locale].device,
  }));
  for (const alias of housing.aliases.values()) {
    items.push({
      label: alias.name,
      kind: CompletionItemKind.Reference,
      detail: `${providerText[locale].deviceAlias} → ${alias.target}`,
    });
  }
  for (const symbol of visibleVariablesAt(result.analysis, housing, offset)) {
    items.push({ label: symbol.name, kind: CompletionItemKind.Variable, detail: locationText(symbol) });
  }
  for (const register of Array.from({ length: 18 }, (_, index) => `r${index}`)) {
    items.push({ label: register, kind: CompletionItemKind.Variable, detail: "ReferenceId register" });
  }
  return uniqueCompletions(items);
}

function logicAccessCompletions(result: CompileResult, offset: number, method: string, args: string): CompletionItem[] {
  const housing = housingAt(result.analysis, offset);
  const device = args.split(",", 1)[0]?.trim() ?? "";
  const binding = housing && device ? deviceBindingForName(housing, device) : undefined;
  const definition = binding ? getDeviceDefinition(binding.prefabName) : undefined;
  const properties = definition?.properties ?? LOGIC_NAMES.map((name) => ({ name, canRead: true, canWrite: true }));
  return uniqueCompletions([
    ...properties
      .filter((property) => (method === "canRead" ? property.canRead : property.canWrite))
      .map((property) => ({
        label: property.name,
        kind: CompletionItemKind.Property,
        detail: binding ? `LogicType · ${binding.prefabName}` : "LogicType",
      })),
    ...batchExpressionCompletions(result, offset),
  ]);
}

function callArgumentIndex(args: string): number {
  let index = 0;
  let depth = 0;
  let quote = "";
  for (let offset = 0; offset < args.length; offset++) {
    const char = args[offset]!;
    if ((char === '"' || char === "'") && args[offset - 1] !== "\\") quote = quote === char ? "" : quote || char;
    if (quote) continue;
    if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth = Math.max(0, depth - 1);
    else if (char === "," && depth === 0) index++;
  }
  return index;
}

function batchCompletions(before: string, result: CompileResult, offset: number): CompletionItem[] | undefined {
  if (/\bbatch\s*\(\s*"[^"]*$/.test(before)) return prefabCompletions(result);
  const namedTarget = before.match(/\bbatch\s*\(\s*"([^"]+)"\s*,\s*"[^"]*$/);
  if (namedTarget) {
    const names = new Set(
      (result.analysis.environment?.devices ?? [])
        .filter((device) => device.prefabName === namedTarget[1] && device.name)
        .map((device) => device.name!),
    );
    return [...names].map((label) => ({
      label,
      kind: CompletionItemKind.Value,
      detail: `Device name · ${namedTarget[1]}`,
    }));
  }
  if (/\bbatch\s*\([^)]*\)\s*\.\s*[A-Za-z]*$/.test(before)) {
    return ["read", "write"].map((label) => ({ label, kind: CompletionItemKind.Method }));
  }
  const match = before.match(/\bbatch\s*\(\s*"([^"]+)"(?:\s*,\s*"[^"]*")?\s*\)\s*\.\s*(read|write)\s*\((.*)$/);
  if (!match) return undefined;
  const [, prefabName, method, args] = match;
  const commaCount = args!.split(",").length - 1;
  const expressions = batchExpressionCompletions(result, offset);
  if (method === "read" && commaCount === 0) {
    return uniqueCompletions([
      ...BATCH_MODES.map((label) => ({ label, kind: CompletionItemKind.EnumMember })),
      ...expressions,
    ]);
  }
  if (method === "read" && commaCount > 1) return [];
  if (commaCount > 0 || method === "write") {
    if (commaCount > 0 && method === "write") return undefined;
    const definition = getDeviceDefinition(prefabName!);
    const properties = (definition?.properties ?? LOGIC_NAMES.map((name) => ({ name, canRead: true, canWrite: true })))
      .filter((property) => (method === "read" ? property.canRead : property.canWrite))
      .map((property) => ({
        label: property.name,
        kind: CompletionItemKind.Property,
        detail: `LogicType · ${prefabName}`,
      }));
    return uniqueCompletions([...properties, ...expressions]);
  }
  return [];
}

function batchExpressionCompletions(result: CompileResult, offset: number): CompletionItem[] {
  const housing = housingAt(result.analysis, offset);
  if (!housing) return [];
  const items: CompletionItem[] = visibleVariablesAt(result.analysis, housing, offset).map((symbol) => ({
    label: symbol.name,
    kind: CompletionItemKind.Variable,
    detail: locationText(symbol),
  }));
  for (const define of new Map([...result.analysis.globalDefines, ...housing.defines]).values()) {
    items.push({ label: define.name, kind: CompletionItemKind.Constant, detail: define.value });
  }
  for (const register of [...Array.from({ length: 18 }, (_, index) => `r${index}`), "sp", "ra"]) {
    items.push({ label: register, kind: CompletionItemKind.Variable, detail: "Register" });
  }
  return items;
}

function isRawIc10Line(line: string): boolean {
  const opcode = line.trim().split(/\s+/, 1)[0]?.toLowerCase();
  return opcode ? INSTRUCTION_SET.has(opcode) : false;
}

function rawIc10Analysis(document: TextDocument, analysis: AnalysisResult, housing?: HousingUnit): RawIc10Analysis {
  const aliases = Object.fromEntries(
    [...(housing?.aliases.values() ?? [])].map((symbol) => [symbol.name, symbol.target]),
  );
  const defines = Object.fromEntries(
    [...analysis.globalDefines.values(), ...(housing?.defines.values() ?? [])].map((symbol) => [
      symbol.name,
      symbol.value,
    ]),
  );
  const labels: Record<string, number> = {};
  const visit = (statements: AnalysisResult["ast"]["body"]): void => {
    for (const statement of statements) {
      if (statement.kind === "RawStatement" && !statement.opcode) {
        const name = statement.text.trim().match(/^([A-Za-z_]\w*)\s*:/)?.[1];
        if (name) labels[name] = document.positionAt(statement.span.start).line;
      }
      if ("body" in statement && Array.isArray(statement.body)) visit(statement.body);
      if (statement.kind === "IfStatement") {
        visit(statement.consequent);
        visit(statement.alternate);
      }
    }
  };
  visit(housing?.body ?? analysis.ast.body);
  return { aliases, defines, labels };
}

function housingAt(analysis: AnalysisResult, offset: number): HousingUnit | undefined {
  return (
    analysis.housings.find((housing) => housing.span.start <= offset && offset <= housing.span.end) ??
    analysis.housings[0]
  );
}

function functionSignature(symbol: FunctionSymbol): string {
  return `func ${symbol.name}(${symbol.parameters.map((parameter) => parameter.name).join(", ")})`;
}

function locationText(symbol: Extract<SymbolReference["symbol"], { kind: "variable" }>): string {
  if (!symbol.location) return `variable ${symbol.name}`;
  if (symbol.location.kind === "register") return `${symbol.name} → ${symbol.location.register}`;
  const remote = symbol.location.device ? ` via ${symbol.location.device}` : "";
  const range =
    symbol.arrayLength !== undefined
      ? `${symbol.location.address}..${symbol.location.address + symbol.arrayLength - 1}`
      : `${symbol.location.address}`;
  const type = symbol.arrayLength !== undefined ? `array[${symbol.arrayLength}] ` : "";
  return `${symbol.name} ${type}→ ${symbol.location.provider.name}.stack[${range}]${remote}`;
}

function declarationReference(analysis: AnalysisResult, reference: SymbolReference): SymbolReference {
  return analysis.declarations.find((candidate) => candidate.symbol === reference.symbol) ?? reference;
}

function generatedFragment(result: CompileResult, reference: SymbolReference): string | undefined {
  for (const output of result.outputs) {
    const indexes = output.sourceMap
      .filter((entry) => entry.sourceStart <= reference.span.start && reference.span.end <= entry.sourceEnd)
      .map((entry) => entry.outputLine);
    if (indexes.length) return indexes.map((index) => output.lines[index]?.text ?? "").join("\n");
  }
  return undefined;
}

function uniqueCompletions(items: CompletionItem[]): CompletionItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.label}:${item.kind}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function symbol(
  name: string,
  kind: SymbolKind,
  document: TextDocument,
  full: { start: number; end: number },
  selection: { start: number; end: number },
  detail?: string,
): DocumentSymbol {
  return {
    name,
    kind,
    detail,
    range: Range.create(document.positionAt(full.start), document.positionAt(full.end)),
    selectionRange: Range.create(document.positionAt(selection.start), document.positionAt(selection.end)),
  };
}
