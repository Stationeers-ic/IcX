import {
  CONSTS,
  DEVICES,
  INSTRUCTIONS,
  instructions,
} from "@stationeers-ic/ic10";
import {
  CompletionItemKind,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type TextDocumentPositionParams,
} from "vscode-languageserver/node";

export type Ic10Locale = "en" | "ru";

export interface RawIc10Analysis {
  aliases: Record<string, string>;
  defines: Record<string, string>;
  labels: Record<string, number>;
}

export interface RawIc10Document {
  getText(): string;
}

export const REGISTERS = Array.from(
  { length: 18 },
  (_, index) => `r${index}`,
).concat(["sp", "ra"]);
export const DEVICE_PINS = ["d0", "d1", "d2", "d3", "d4", "d5", "db"];
export const INSTRUCTIONS_MAP = INSTRUCTIONS as Record<
  string,
  { name: string; description: string; example: string }
>;
export const INSTRUCTION_SET = new Set(Object.keys(INSTRUCTIONS));
export const ALL_LOGIC_TYPES: string[] = (() => {
  const properties = new Set<string>();
  for (const device of Object.values(DEVICES)) {
    for (const logic of device.logics ?? []) properties.add(logic.name);
  }
  return [...properties].sort();
})();
export const PROPERTIES_SET = new Set(
  ALL_LOGIC_TYPES.map((name) => name.toLowerCase()),
);

export type ArgCalc =
  | "registerLink"
  | "devicePin"
  | "deviceId"
  | "devicePinOrId"
  | "deviceHash"
  | "logic"
  | "logicSlot"
  | "logicBatchMethod"
  | "logicReagentMode"
  | "reagentHash"
  | "anyNumber"
  | "jumpTarget"
  | "custom";

export const INSTRUCTION_ARG_CALCS = new Map<string, ArgCalc[]>();

function extractArgTypes(cls: {
  prototype: { argumentList: { toString(): string } };
}): ArgCalc[] {
  const source = cls.prototype.argumentList.toString();
  const types: ArgCalc[] = [];
  const matches = [...source.matchAll(/K\.(\w+)\(/g)];
  if (matches.length) {
    for (const match of matches) types.push(match[1] as ArgCalc);
  } else if (source.includes("canBeAlias") || source.includes("canBeLabel")) {
    types.push("custom");
  }
  return types;
}

for (const [name, instruction] of Object.entries(instructions) as Array<
  [
    string,
    { prototype?: { argumentList?: { toString(): string } } } | undefined,
  ]
>) {
  if (!instruction?.prototype?.argumentList) continue;
  try {
    INSTRUCTION_ARG_CALCS.set(
      name,
      extractArgTypes(
        instruction as { prototype: { argumentList: { toString(): string } } },
      ),
    );
  } catch {
    // Some custom argument parsers have no statically inspectable signature.
  }
}

export function normalizeIc10Locale(locale?: string): Ic10Locale {
  return locale?.toLowerCase().startsWith("ru") ? "ru" : "en";
}

const ui = {
  en: {
    register: "Register",
    device: "Device",
    constant: "Constant",
    mode: "Mode",
    logicType: "Logic type",
    instruction: "Instruction",
    label: "Label",
    arguments: "Arguments",
    devicePin: "Device pin",
    line: "line",
    value: "Value",
    hex: "Hex",
    property: "property",
    access: "Access",
    type: "Type",
    range: "Range",
    alias: "Alias",
  },
  ru: {
    register: "Регистр",
    device: "Устройство",
    constant: "Константа",
    mode: "Режим",
    logicType: "Тип логики",
    instruction: "Инструкция",
    label: "Метка",
    arguments: "Аргументы",
    devicePin: "Пин устройства",
    line: "строка",
    value: "Значение",
    hex: "Шестнадцатеричное значение",
    property: "свойство",
    access: "Доступ",
    type: "Тип",
    range: "Диапазон",
    alias: "Псевдоним",
  },
} as const;

function text(locale: Ic10Locale, key: keyof typeof ui.en): string {
  return ui[locale][key] ?? ui.en[key];
}

export function parseLineContext(
  lineText: string,
  character: number,
): {
  instruction: string | null;
  argIndex: number;
  partialWord: string;
} {
  const beforeCursor = lineText.substring(0, character);
  const trimmed = beforeCursor.trimStart();
  if (/^\w+\s*:/.test(trimmed)) {
    const afterLabel = trimmed.replace(/^\s*\w+\s*:\s*/, "");
    if (!afterLabel) return { instruction: null, argIndex: 0, partialWord: "" };
    return parseLineContext(afterLabel, afterLabel.length);
  }
  const parts = trimmed.split(/\s+/);
  if (
    !parts.length ||
    (parts.length === 1 &&
      !beforeCursor.endsWith(" ") &&
      !trimmed.endsWith(" "))
  ) {
    return { instruction: null, argIndex: 0, partialWord: parts[0] || "" };
  }
  const instruction = parts[0]?.toLowerCase() ?? "";
  const argIndex =
    beforeCursor.endsWith(" ") || trimmed.endsWith(" ")
      ? parts.length - 1
      : parts.length - 2;
  return {
    instruction,
    argIndex: Math.max(1, argIndex),
    partialWord:
      beforeCursor.endsWith(" ") || trimmed.endsWith(" ")
        ? ""
        : parts.at(-1) || "",
  };
}

export function getWordAtPosition(
  line: string,
  character: number,
): { start: number; end: number } | null {
  if (character < 0 || character > line.length) return null;
  let start = character;
  let end = character;
  while (start > 0 && /[a-zA-Z0-9_.]/.test(line[start - 1] ?? "")) start--;
  while (end < line.length && /[a-zA-Z0-9_.]/.test(line[end] ?? "")) end++;
  return start === end ? null : { start, end };
}

function parseExampleArgs(
  example: string,
): { name: string; types: string[] }[] {
  const parts = example.trim().split(/\s+/);
  if (parts.length < 2) return [];
  const args: { name: string; types: string[] }[] = [];
  for (let index = 1; index < parts.length; index++) {
    const part = parts[index] ?? "";
    const match = part.match(/^([a-zA-Z_]\w*)?\((.+)\)$/);
    if (match) {
      args.push({
        name: match[1] || `arg${index}`,
        types: (match[2] ?? "").split("|"),
      });
    } else {
      args.push({ name: part, types: [] });
    }
  }
  return args;
}

export function buildInstructionMarkdown(
  name: string,
  locale: Ic10Locale = "en",
): string | null {
  const instruction = INSTRUCTIONS_MAP[name.toLowerCase()];
  if (!instruction) return null;
  const lines = [
    `**${instruction.name}**`,
    "",
    instruction.description,
    "",
    "```ic10",
    instruction.example,
    "```",
  ];
  const args = parseExampleArgs(instruction.example);
  if (args.length) {
    lines.push("", `**${text(locale, "arguments")}:**`);
    for (const arg of args)
      lines.push(
        `- \`${arg.name}\`${arg.types.length ? ` — ${arg.types.join(" | ")}` : ""}`,
      );
  }
  return lines.join("\n");
}

let instructionItems: CompletionItem[] | undefined;

function getInstructionItems(locale: Ic10Locale): CompletionItem[] {
  instructionItems ??= Object.entries(INSTRUCTIONS_MAP).map(
    ([name, instruction]) => ({
      label: name,
      kind: CompletionItemKind.Keyword,
      detail: "Instruction",
      documentation: instruction.description,
    }),
  );
  return instructionItems.map((item) => ({
    ...item,
    detail: text(locale, "instruction"),
  }));
}

function aliasItems(
  analysis: RawIc10Analysis | undefined,
  target: RegExp,
): CompletionItem[] {
  return Object.entries(analysis?.aliases ?? {})
    .filter(([, value]) => target.test(value))
    .map(([name, value]) => ({
      label: name,
      kind: CompletionItemKind.Variable,
      detail: `Alias → ${value}`,
    }));
}

function registerItems(locale: Ic10Locale): CompletionItem[] {
  return REGISTERS.map((label) => ({
    label,
    kind: CompletionItemKind.Variable,
    detail: text(locale, "register"),
  }));
}

function deviceItems(locale: Ic10Locale): CompletionItem[] {
  return DEVICE_PINS.map((label) => ({
    label,
    kind: CompletionItemKind.Variable,
    detail: text(locale, "device"),
  }));
}

function constantItems(locale: Ic10Locale): CompletionItem[] {
  return Object.keys(CONSTS).map((label) => ({
    label,
    kind: CompletionItemKind.Constant,
    detail: text(locale, "constant"),
  }));
}

function fallbackItems(
  analysis: RawIc10Analysis | undefined,
  locale: Ic10Locale,
): CompletionItem[] {
  return [
    ...registerItems(locale),
    ...deviceItems(locale),
    ...constantItems(locale),
    ...ALL_LOGIC_TYPES.map((label) => ({
      label,
      kind: CompletionItemKind.Property,
      detail: "LogicType",
    })),
    ...aliasItems(analysis, /.*/),
  ];
}

function completionsForCalc(
  calc: ArgCalc,
  analysis: RawIc10Analysis | undefined,
  locale: Ic10Locale,
): CompletionItem[] {
  switch (calc) {
    case "registerLink":
      return [
        ...registerItems(locale),
        ...aliasItems(analysis, /^(?:r\d+|sp|ra)$/),
      ];
    case "devicePin":
    case "devicePinOrId":
      return [...deviceItems(locale), ...aliasItems(analysis, /^(?:d\d+|db)$/)];
    case "deviceId":
      return deviceItems(locale);
    case "deviceHash":
    case "reagentHash":
      return constantItems(locale);
    case "logic":
    case "logicSlot":
      return ALL_LOGIC_TYPES.map((label) => ({
        label,
        kind: CompletionItemKind.Property,
        detail: "LogicType",
      }));
    case "logicBatchMethod":
    case "logicReagentMode":
      return [0, 1, 2].map((value) => ({
        label: String(value),
        kind: CompletionItemKind.Value,
        detail: text(locale, "mode"),
      }));
    case "anyNumber":
      return [
        ...registerItems(locale),
        ...constantItems(locale),
        ...aliasItems(analysis, /.*/),
        ...Object.entries(analysis?.defines ?? {}).map(([name, value]) => ({
          label: name,
          kind: CompletionItemKind.Constant,
          detail: `Define → ${value}`,
        })),
      ];
    case "jumpTarget":
      return Object.keys(analysis?.labels ?? {}).map((label) => ({
        label,
        kind: CompletionItemKind.Function,
        detail: text(locale, "label"),
      }));
    case "custom":
      return [];
  }
}

export function rawIc10Completions(
  document: RawIc10Document,
  position: TextDocumentPositionParams["position"],
  analysis?: RawIc10Analysis,
  locale: Ic10Locale = "en",
): CompletionItem[] {
  const lineText = document.getText().split(/\r\n|\n|\r/)[position.line] ?? "";
  const context = parseLineContext(lineText, position.character);
  if (context.argIndex === 0) return getInstructionItems(locale);
  if (context.instruction === "alias") {
    if (context.argIndex === 2)
      return [...registerItems(locale), ...deviceItems(locale)];
    return [];
  }
  if (context.instruction === "define")
    return context.argIndex === 2 ? constantItems(locale) : [];
  const calculators = INSTRUCTION_ARG_CALCS.get(context.instruction ?? "");
  if (!calculators?.length) return fallbackItems(analysis, locale);
  const calc = calculators[context.argIndex - 1];
  return calc
    ? completionsForCalc(calc, analysis, locale)
    : fallbackItems(analysis, locale);
}

function isPropertyContext(lineText: string, character: number): boolean {
  const context = parseLineContext(lineText, character);
  if (!context.instruction || context.argIndex === 0) return false;
  const calculators = INSTRUCTION_ARG_CALCS.get(context.instruction);
  const calc = calculators?.[context.argIndex - 1];
  return calc === "logic" || calc === "logicSlot";
}

function markdown(value: string): Hover {
  return { contents: { kind: MarkupKind.Markdown, value } };
}

function constantHover(
  name: string,
  allowSuffix: boolean,
  locale: Ic10Locale,
): Hover | undefined {
  const lower = name.toLowerCase();
  const exact = Object.keys(CONSTS).find((key) => key.toLowerCase() === lower);
  const names = exact
    ? [exact]
    : allowSuffix
      ? Object.keys(CONSTS).filter((key) =>
          key.toLowerCase().endsWith(`.${lower}`),
        )
      : [];
  if (!names.length) return undefined;
  return markdown(
    names
      .map((key) => {
        const value = (CONSTS as Record<string, number>)[key] ?? 0;
        return `**constant** \`${key}\`\n\n${text(locale, "value")}: \`${value}\`\n\n${text(locale, "hex")}: \`0x${value.toString(16).toUpperCase()}\``;
      })
      .join("\n\n---\n\n"),
  );
}

function propertyHover(name: string, locale: Ic10Locale): Hover | undefined {
  const lower = name.toLowerCase();
  for (const device of Object.values(DEVICES)) {
    const property = device.logics?.find(
      (logic) => logic.name.toLowerCase() === lower,
    );
    if (!property) continue;
    const lines = [`**${text(locale, "property")}** \`${property.name}\``];
    if (property.permissions.length)
      lines.push(
        "",
        `${text(locale, "access")}: \`${property.permissions.join(" | ")}\``,
      );
    return markdown(lines.join("\n"));
  }
  return undefined;
}

export function rawIc10Hover(
  document: RawIc10Document,
  position: TextDocumentPositionParams["position"],
  analysis?: RawIc10Analysis,
  locale: Ic10Locale = "en",
): Hover | undefined {
  const lines = document.getText().split(/\r\n|\n|\r/);
  const line = lines[position.line];
  if (line === undefined) return undefined;
  const range = getWordAtPosition(line, position.character);
  if (!range) return undefined;
  const word = line.slice(range.start, range.end);
  const instruction = buildInstructionMarkdown(word, locale);
  if (instruction) return markdown(instruction);
  const constant = constantHover(
    word,
    isPropertyContext(line, range.start),
    locale,
  );
  const property = propertyHover(word, locale);
  if (constant && property) {
    return markdown(
      `${(constant.contents as { value: string }).value}\n\n---\n\n${(property.contents as { value: string }).value}`,
    );
  }
  if (constant) return constant;
  if (property) return property;
  const aliasName = Object.keys(analysis?.aliases ?? {}).find(
    (name) => name.toLowerCase() === word.toLowerCase(),
  );
  if (aliasName && analysis) {
    const target = analysis.aliases[aliasName] ?? "";
    const kind = /^(?:d\d+|db)$/.test(target)
      ? text(locale, "devicePin")
      : /^(?:r\d+|sp|ra)$/.test(target)
        ? text(locale, "register")
        : "";
    return markdown(
      `**alias** \`${aliasName}\`\n\n→ \`${target}\`${kind ? `\n\n*${kind}*` : ""}`,
    );
  }
  const defineName = Object.keys(analysis?.defines ?? {}).find(
    (name) => name.toLowerCase() === word.toLowerCase(),
  );
  if (defineName && analysis)
    return markdown(
      `**define** \`${defineName}\`\n\n→ \`${analysis.defines[defineName]}\``,
    );
  const labelName = Object.keys(analysis?.labels ?? {}).find(
    (name) => name.toLowerCase() === word.toLowerCase(),
  );
  if (labelName && analysis)
    return markdown(
      `**label** \`${labelName}\`\n\n→ ${text(locale, "line")} ${(analysis.labels[labelName] ?? 0) + 1}`,
    );
  if (/^(?:r\d+|sp|ra)$/i.test(word)) {
    const alias = Object.entries(analysis?.aliases ?? {}).find(
      ([, target]) => target.toLowerCase() === word.toLowerCase(),
    );
    return markdown(
      `**register** \`${word}\`${alias ? `\n\n${text(locale, "alias")}: \`${alias[0]}\`` : ""}`,
    );
  }
  return undefined;
}
