import type { Ic10Locale } from "../lsp/ic10-shared";

export interface DiagnosticDescription {
  messageKey: string;
  params: Record<string, string>;
}

interface MessageRule {
  code: string;
  key: string;
  en: string;
  ru: string;
  pattern: RegExp;
}

const rules: MessageRule[] = [];

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fixed(code: string, key: string, en: string, ru: string): void {
  rules.push({ code, key, en, ru, pattern: new RegExp(`^${escape(ru)}$`) });
}

function dynamic(code: string, key: string, en: string, ru: string, pattern: string): void {
  rules.push({ code, key, en, ru, pattern: new RegExp(`^${pattern}$`) });
}

fixed(
  "ICX001",
  "parser.unexpectedBlockEnd",
  "Unexpected block terminator: {code}",
  "Неожиданное закрытие блока: {code}",
);
dynamic(
  "ICX001",
  "parser.unexpectedBlockEnd",
  "Unexpected block terminator: {code}",
  "Неожиданное закрытие блока: {code}",
  "Неожиданное закрытие блока: (?<code>.*)",
);
fixed("ICX002", "parser.unclosedIf", "The if block is not closed", "Блок if не закрыт");
fixed("ICX002", "parser.expectedBrace", "Expected }", "Ожидалась }");
fixed("ICX002", "parser.invalidIfEnd", "Invalid if block terminator", "Некорректное окончание блока if");
dynamic(
  "ICX002",
  "parser.unclosedNamedBlock",
  "The {name} block is not closed; expected {expected}",
  "Блок {name} не закрыт; ожидалось {expected}",
  "Блок (?<name>.*) не закрыт; ожидалось (?<expected>.*)",
);
dynamic(
  "ICX002",
  "parser.expectedBlockEnd",
  "Expected {expected} for {name}",
  "Ожидалось {expected} для {name}",
  "Ожидалось (?<expected>.*) для (?<name>.*)",
);
fixed(
  "ICX003",
  "parser.forSyntax",
  "for expects: initialization; condition; update or item in [reverse] array",
  "for ожидает: инициализация; условие; шаг или item in [reverse] array",
);
fixed(
  "ICX004",
  "parser.housingSyntax",
  "Expected housing Name [loop] { ... }",
  "Ожидается housing Name [loop] { ... }",
);
fixed("ICX005", "parser.remoteSyntax", "Expected remote Housing via dN", "Ожидается remote Housing via dN");
fixed(
  "ICX006",
  "parser.variableSyntax",
  "Expected [shared] var name [in rN] [= expression]",
  "Ожидается [shared] var name [in rN] [= expression]",
);
fixed(
  "ICX007",
  "parser.useSyntax",
  "Expected use followed by one or more directives: alias, comment, defines",
  "Ожидается use с одной или несколькими директивами: alias, comment, defines",
);
fixed(
  "ICX008",
  "parser.functionSyntax",
  "Expected func name(args) { ... } or func name(args) begin ... end",
  "Ожидается func name(args) { ... } или func name(args) begin ... end",
);
dynamic(
  "ICX009",
  "parser.functionParameter",
  "Invalid function parameter: {parameter}",
  "Некорректный параметр функции: {parameter}",
  "Некорректный параметр функции: (?<parameter>.*)",
);
fixed(
  "ICX010",
  "parser.constSyntax",
  "Expected const name = constantExpression",
  "Ожидается const name = constantExpression",
);
dynamic(
  "ICX101",
  "parser.unexpectedToken",
  "Unexpected token {token}",
  "Неожиданный токен {token}",
  "Неожиданный токен (?<token>.*)",
);
dynamic(
  "ICX102",
  "parser.expressionAfter",
  "Expected an expression after {token}",
  "После {token} ожидается выражение",
  "После (?<token>.*) ожидается выражение",
);
fixed("ICX103", "parser.expectedParen", "Expected )", "Ожидалась )");
dynamic(
  "ICX104",
  "parser.expectedExpression",
  "Expected an expression, got {token}",
  "Ожидалось выражение, получено {token}",
  "Ожидалось выражение, получено (?<token>.*)",
);
fixed("ICX105", "parser.expectedProperty", "Expected a property name after .", "После . ожидается имя свойства");
fixed("ICX106", "parser.expectedBracket", "Expected ]", "Ожидалась ]");

fixed(
  "ICX201",
  "analysis.codeOutsideHousing",
  "In a multi-housing program, code must be inside a housing block",
  "В multi-housing программе код должен находиться внутри housing",
);
dynamic(
  "ICX202",
  "analysis.duplicateHousing",
  "Housing {name} is declared more than once",
  "Housing {name} объявлен повторно",
  "Housing (?<name>.*) объявлен повторно",
);
dynamic(
  "ICX203",
  "analysis.duplicateVariable",
  "Variable {name} is already declared in this scope",
  "Переменная {name} уже объявлена в этой области",
  "Переменная (?<name>.*) уже объявлена в этой области",
);
dynamic(
  "ICX204",
  "analysis.loopControlOutsideLoop",
  "{name} is only valid inside a loop",
  "{name} допустим только внутри цикла",
  "(?<name>break|continue) допустим только внутри цикла",
);
fixed("ICX205", "analysis.nestedHousing", "Housing blocks cannot be nested", "Housing не может быть вложенным");
dynamic(
  "ICX206",
  "analysis.unknownName",
  "Unknown name {name}",
  "Неизвестное имя {name}",
  "Неизвестное имя (?<name>.*)",
);
dynamic(
  "ICX207",
  "analysis.unknownDevice",
  "Unknown device {name}",
  "Неизвестное устройство {name}",
  "Неизвестное устройство (?<name>.*)",
);
dynamic(
  "ICX208",
  "analysis.unknownLogic",
  "Unknown LogicType {name}{suggestion}",
  "Неизвестный LogicType {name}{suggestion}",
  "Неизвестный LogicType (?<name>[^;]+)(?<suggestion>; возможно, .*)?",
);
dynamic(
  "ICX209",
  "analysis.stringFunctionArgument",
  "{name} expects one string literal",
  "{name} ожидает один строковый литерал",
  "(?<name>.*) ожидает один строковый литерал",
);
dynamic(
  "ICX210",
  "analysis.unknownFunction",
  "Unknown function {name}",
  "Неизвестная функция {name}",
  "Неизвестная функция (?<name>.*)",
);
fixed(
  "ICX211",
  "analysis.commandArgumentCount",
  "A device command accepts at most one argument",
  "Команда устройства принимает не более одного аргумента",
);
fixed(
  "ICX212",
  "analysis.commandReturnValue",
  "A device command does not return a value; use device.Property to read",
  "Команда устройства не возвращает значение; используйте device.Property для чтения",
);
fixed("ICX213", "analysis.unsupportedCall", "This call is not supported", "Такой вызов не поддерживается");
dynamic(
  "ICX214",
  "analysis.unknownAssignment",
  "Cannot assign to unknown variable {name}",
  "Присваивание неизвестной переменной {name}",
  "Присваивание неизвестной переменной (?<name>.*)",
);
fixed(
  "ICX215",
  "analysis.invalidAssignmentTarget",
  "Assignment target must be a variable or device property",
  "Присваивание возможно только в переменную или свойство устройства",
);
dynamic(
  "ICX216",
  "analysis.duplicateName",
  "The name {name} is already declared",
  "Имя {name} уже объявлено",
  "Имя (?<name>.*) уже объявлено",
);
fixed(
  "ICX217",
  "analysis.numericJump",
  "A numeric jump depends on the final line layout",
  "Числовой переход зависит от финальной раскладки строк",
);
fixed(
  "ICX218",
  "analysis.relativeJump",
  "A relative jump is preserved and is safe only inside a contiguous raw block",
  "Относительный переход сохраняется как есть и безопасен только внутри непрерывного raw-блока",
);
dynamic(
  "ICX219",
  "analysis.unknownHousing",
  "Unknown housing {name}",
  "Неизвестный housing {name}",
  "Неизвестный housing (?<name>.*)",
);
fixed(
  "ICX220",
  "analysis.selfRemote",
  "A housing cannot be its own remote memory",
  "Housing не может быть удалённой памятью самого себя",
);
fixed(
  "ICX221",
  "analysis.invalidRemotePort",
  "remote via expects d0–d5 or a known device alias",
  "remote via ожидает d0–d5 или известный alias устройства",
);
fixed("ICX222", "analysis.cyclicRemote", "Cyclic remote-memory dependency", "Циклическая зависимость remote-памяти");
dynamic(
  "ICX226",
  "analysis.functionArity",
  "{name} expects {expected} argument(s), got {actual}",
  "{name} ожидает аргументов: {expected}, получено: {actual}",
  "(?<name>.*) ожидает аргументов: (?<expected>\\d+), получено: (?<actual>\\d+)",
);
dynamic(
  "ICX230",
  "analysis.unusedVariable",
  "Variable {name} is declared but never used",
  "Переменная {name} объявлена, но не используется",
  "Переменная (?<name>.*) объявлена, но не используется",
);
dynamic(
  "ICX231",
  "analysis.shadowedVariable",
  "Variable {name} shadows an outer declaration",
  "Переменная {name} скрывает внешнее объявление",
  "Переменная (?<name>.*) скрывает внешнее объявление",
);
fixed(
  "ICX232",
  "analysis.unreachable",
  "Code is unreachable after break, continue, or return",
  "Код недостижим после break, continue или return",
);
dynamic(
  "ICX233",
  "analysis.constantCondition",
  "Condition is always {value}",
  "Условие всегда {value}",
  "Условие всегда (?<value>истинно|ложно)",
);
fixed(
  "ICX234",
  "analysis.infiniteLoop",
  "Infinite loop has no yield, sleep, or break",
  "Бесконечный цикл не содержит yield, sleep или break",
);
dynamic(
  "ICX235",
  "analysis.zeroDivisor",
  "{operation} with a zero divisor has special IC10 numeric semantics",
  "{operation} с нулевым делителем имеет специальную численную семантику IC10",
  "(?<operation>Деление|Модуль) с нулевым делителем имеет специальную численную семантику IC10",
);
fixed(
  "ICX236",
  "analysis.stringBinaryOperator",
  "Strings are not supported by binary operators",
  "Строки не поддерживаются бинарными операторами",
);
dynamic(
  "ICX237",
  "analysis.aliasAsNumber",
  "Device alias {name} is not a numeric value",
  "Alias устройства {name} не является числовым значением",
  "Alias устройства (?<name>.*) не является числовым значением",
);
dynamic(
  "ICX238",
  "analysis.deviceAsNumber",
  "Device {name} cannot be used as a number; read one of its properties",
  "Устройство {name} нельзя использовать как число; прочитайте его свойство",
  "Устройство (?<name>.*) нельзя использовать как число; прочитайте его свойство",
);
fixed(
  "ICX239",
  "analysis.stringLiteral",
  "A string literal is valid only in HASH() or STR()",
  "Строковый литерал допустим только в HASH() или STR()",
);
dynamic(
  "ICX240",
  "analysis.unsupportedProperty",
  "{prefab} does not support {name}{suggestion}",
  "{prefab} не поддерживает {name}{suggestion}",
  "(?<prefab>\\S+) не поддерживает (?<name>[^;]+)(?<suggestion>; возможно, .*)?",
);
dynamic(
  "ICX241",
  "analysis.writeOnlyProperty",
  "{prefab}.{name} is write-only",
  "{prefab}.{name} доступен только для записи",
  "(?<prefab>\\S+)\\.(?<name>\\S+) доступен только для записи",
);
dynamic(
  "ICX242",
  "analysis.readOnlyProperty",
  "{prefab}.{name} is read-only",
  "{prefab}.{name} доступен только для чтения",
  "(?<prefab>\\S+)\\.(?<name>\\S+) доступен только для чтения",
);
dynamic(
  "ICX243",
  "analysis.unknownPrefab",
  "Prefab {prefab} is missing from the device catalog",
  "Prefab {prefab} отсутствует в каталоге устройств",
  "Prefab (?<prefab>\\S+) отсутствует в каталоге устройств",
);
fixed(
  "ICX245",
  "analysis.sharedPlacement",
  "shared var is valid only at the top level of an explicit housing",
  "shared var допустим только на верхнем уровне явного housing",
);
fixed(
  "ICX245",
  "analysis.sharedPin",
  "shared var resides in memory and cannot be pinned to a register",
  "shared var размещается в памяти и не может закрепляться за регистром",
);
dynamic(
  "ICX246",
  "analysis.unknownShared",
  "Housing {housing} has no shared variable {name}",
  "В housing {housing} нет общей переменной {name}",
  "В housing (?<housing>\\S+) нет общей переменной (?<name>.*)",
);
dynamic(
  "ICX247",
  "analysis.missingRemote",
  "Accessing {housing}.{name} requires remote {housing} via dN",
  "Для доступа к {housing}.{name} нужен remote {housing} via dN",
  "Для доступа к (?<housing>\\S+)\\.(?<name>\\S+) нужен remote (?<housing2>\\S+) via dN",
);
dynamic(
  "ICX248",
  "analysis.privateSharedAccess",
  "Variable {housing}.{name} is not declared as shared",
  "Переменная {housing}.{name} не объявлена как shared",
  "Переменная (?<housing>\\S+)\\.(?<name>\\S+) не объявлена как shared",
);
fixed(
  "ICX249",
  "analysis.sharedNotCommand",
  "A shared variable is not a device command",
  "Общая переменная не является командой устройства",
);
fixed(
  "ICX250",
  "analysis.emptyArray",
  "An array must contain at least one element",
  "Массив должен содержать хотя бы один элемент",
);
fixed(
  "ICX251",
  "analysis.arrayPin",
  "An array resides in memory and cannot be pinned to a register",
  "Массив размещается в памяти и не может закрепляться за регистром",
);
fixed("ICX252", "analysis.sharedArray", "shared var does not support arrays", "shared var не поддерживает массивы");
dynamic(
  "ICX253",
  "analysis.forOfNotArray",
  "{name} is not an array",
  "{name} не является массивом",
  "(?<name>.*) не является массивом",
);
dynamic(
  "ICX254",
  "analysis.arrayAsNumber",
  "Array {name} cannot be used as a number; use an index or .length",
  "Массив {name} нельзя использовать как число; используйте индекс или .length",
  "Массив (?<name>.*) нельзя использовать как число; используйте индекс или \\.length",
);
dynamic(
  "ICX254",
  "analysis.arrayMember",
  "Array {name} supports only [index] and .length",
  "У массива {name} доступны только [index] и .length",
  "У массива (?<name>.*) доступны только \\[index\\] и \\.length",
);
fixed(
  "ICX255",
  "analysis.readonlyLength",
  "The array .length property is read-only",
  "Свойство массива .length доступно только для чтения",
);
fixed(
  "ICX256",
  "analysis.arrayLiteralPlacement",
  "An array literal is valid only in a var declaration",
  "Литерал массива допустим только при объявлении var",
);
fixed(
  "ICX257",
  "analysis.arrayAssignment",
  "Cannot assign a value to the whole array; specify an index",
  "Нельзя присвоить значение всему массиву; укажите индекс",
);
dynamic(
  "ICX258",
  "analysis.indexNotArray",
  "{name} is not an array",
  "{name} не является массивом",
  "(?<name>.*) не является массивом",
);
fixed(
  "ICX258",
  "analysis.indexOnlyArrays",
  "Indexing is supported only for arrays",
  "Индексирование поддерживается только для массивов",
);
fixed(
  "ICX258",
  "analysis.indexOnlyArrayVariables",
  "Indexing is supported only for array variables",
  "Индексирование поддерживается только для переменных-массивов",
);
dynamic(
  "ICX259",
  "analysis.arrayIndexOutOfRange",
  "Index {index} is outside array {name} [0..{max}]",
  "Индекс {index} вне границ массива {name} [0..{max}]",
  "Индекс (?<index>-?\\d+) вне границ массива (?<name>.*) \\[0\\.\\.(?<max>\\d+)\\]",
);
fixed(
  "ICX260",
  "analysis.nestedFunction",
  "Functions can be declared only at the top level of a housing",
  "Функция может быть объявлена только на верхнем уровне housing",
);
fixed(
  "ICX261",
  "analysis.returnOutsideFunction",
  "return is valid only inside a function",
  "return допустим только внутри функции",
);
dynamic(
  "ICX262",
  "analysis.recursiveCall",
  "Recursive call {caller} → {callee} is not supported",
  "Рекурсивный вызов {caller} → {callee} не поддерживается",
  "Рекурсивный вызов (?<caller>.*) → (?<callee>.*) не поддерживается",
);
fixed(
  "ICX263",
  "analysis.consoleStatement",
  "debug.log, debug.warn, and debug.error are valid only as standalone statements",
  "debug.log, debug.warn и debug.error допустимы только как отдельные инструкции",
);
dynamic(
  "ICX264",
  "analysis.consoleMethod",
  "Unknown debug.{method} method; use log, warn, or error",
  "Неизвестный метод debug.{method}; используйте log, warn или error",
  "Неизвестный метод debug.(?<method>.*); используйте log, warn или error",
);
fixed(
  "ICX265",
  "analysis.consoleReadonly",
  "Debug arguments must be read-only expressions",
  "Аргументы debug должны быть read-only выражениями",
);
fixed(
  "ICX266",
  "analysis.constPlacement",
  "const can be declared only at the top level of a housing",
  "const может быть объявлен только на верхнем уровне housing",
);
dynamic(
  "ICX267",
  "analysis.constExpression",
  "Invalid constant expression: {message}",
  "Некорректное константное выражение: {message}",
  "Некорректное константное выражение: (?<message>.*)",
);
fixed(
  "ICX268",
  "analysis.reservedDebug",
  "The name debug is reserved for debug output",
  "Имя debug зарезервировано для отладочного вывода",
);

fixed(
  "ICX269",
  "analysis.batchTarget",
  "batch expects PrefabName and an optional device name",
  "batch ожидает PrefabName и необязательное имя устройства",
);
fixed(
  "ICX270",
  "analysis.batchMethod",
  "batch supports only read and write methods",
  "batch поддерживает только методы read и write",
);
fixed(
  "ICX270",
  "analysis.batchReadArguments",
  "batch.read expects a batch mode and LogicType",
  "batch.read ожидает режим агрегации и LogicType",
);
fixed(
  "ICX270",
  "analysis.batchWriteArguments",
  "batch.write expects LogicType and a value",
  "batch.write ожидает LogicType и значение",
);
fixed("ICX270", "analysis.batchLogic", "Expected LogicType", "Ожидается LogicType");
fixed(
  "ICX271",
  "analysis.batchMode",
  "Unknown batch mode; use Average, Sum, Minimum, Maximum, Count",
  "Неизвестный режим агрегации; используйте Average, Sum, Minimum, Maximum, Count",
);
fixed(
  "ICX272",
  "analysis.batchWriteStatement",
  "batch.write is valid only as a standalone statement",
  "batch.write допустим только как отдельная инструкция",
);
fixed(
  "ICX273",
  "analysis.networkTarget",
  "network expects a device and a static port number",
  "network ожидает устройство и статический номер порта",
);
fixed(
  "ICX273",
  "analysis.networkDevice",
  "Network device must be dN, db, drN, or a known alias",
  "Сетевое устройство должно быть dN, db, drN или известным alias",
);
fixed(
  "ICX274",
  "analysis.networkPort",
  "Network port must be a non-negative compile-time integer",
  "Порт сети должен быть целым неотрицательным compile-time числом",
);
fixed(
  "ICX275",
  "analysis.networkMethod",
  "network supports only read, write, device, isValid, hasDevice methods",
  "network поддерживает только методы read, write, device, isValid, hasDevice",
);
fixed(
  "ICX276",
  "analysis.networkWriteStatement",
  "network.write is valid only as a standalone statement",
  "network.write допустим только как отдельная инструкция",
);
fixed(
  "ICX277",
  "analysis.networkChannel",
  "Network channel must be an integer from 0 to 7",
  "Канал сети должен быть целым числом от 0 до 7",
);
fixed(
  "ICX278",
  "analysis.checkDevice",
  "Expected a device, alias, indirect reference, or register with ReferenceId",
  "Ожидается устройство, alias, косвенная ссылка или регистр с ReferenceId",
);

fixed(
  "ICX301",
  "analysis.sharedMemoryExhausted",
  "Not enough memory for shared variable {name}",
  "Недостаточно памяти для общей переменной {name}",
);
dynamic(
  "ICX301",
  "analysis.sharedMemoryExhausted",
  "Not enough memory for shared variable {name}",
  "Недостаточно памяти для общей переменной {name}",
  "Недостаточно памяти для общей переменной (?<name>.*)",
);
dynamic(
  "ICX301",
  "analysis.arrayMemoryExhausted",
  "Not enough memory for array {name}",
  "Недостаточно памяти для массива {name}",
  "Недостаточно памяти для массива (?<name>.*)",
);
dynamic(
  "ICX301",
  "analysis.variableMemoryExhausted",
  "Not enough memory for variable {name}",
  "Недостаточно памяти для переменной {name}",
  "Недостаточно памяти для переменной (?<name>.*)",
);
dynamic(
  "ICX302",
  "analysis.rawSpilledVariable",
  "Variable {name} resides in the stack and cannot be a raw IC10 operand; use var {name} in rN",
  "Переменная {name} размещена в стеке и не может быть операндом raw IC10; используйте var {name} in rN",
  "Переменная (?<name>.*) размещена в стеке и не может быть операндом raw IC10; используйте var .* in rN",
);
dynamic(
  "ICX303",
  "analysis.reservedPin",
  "{pin} is reserved; variables can be pinned only to r0–r13",
  "{pin} зарезервирован; закрепление возможно только в r0–r13",
  "(?<pin>\\S+) зарезервирован; закрепление возможно только в r0–r13",
);
dynamic(
  "ICX304",
  "analysis.duplicatePin",
  "{pin} is already pinned to {name}",
  "{pin} уже закреплён за {name}",
  "(?<pin>\\S+) уже закреплён за (?<name>.*)",
);

fixed(
  "ICX401",
  "generator.stringLiteral",
  "A string is valid only in HASH() or STR()",
  "Строка допустима только в HASH() или STR()",
);
dynamic(
  "ICX402",
  "generator.unsupportedOperator",
  "Operator {operator} is not supported by the backend",
  "Оператор {operator} не поддерживается backend",
  "Оператор (?<operator>.*) не поддерживается backend",
);
fixed(
  "ICX403",
  "generator.commandAsValue",
  "A device command cannot be used as a value",
  "Команда устройства не может использоваться как значение",
);
dynamic(
  "ICX404",
  "generator.functionArity",
  "{name} expects {expected} argument(s)",
  "{name} ожидает аргументов: {expected}",
  "(?<name>.*) ожидает аргументов: (?<expected>\\d+)",
);
fixed(
  "ICX405",
  "generator.invalidDevice",
  "Device must be dN, a register with ReferenceId, or an alias",
  "Устройство должно быть dN, регистром с ReferenceId или alias",
);
dynamic(
  "ICX406",
  "generator.unknownDevice",
  "Unknown device {name}",
  "Неизвестное устройство {name}",
  "Неизвестное устройство (?<name>.*)",
);
dynamic(
  "ICX407",
  "generator.remoteAliasConflict",
  "Automatic alias {name} conflicts with alias {target}",
  "Автоматический alias {name} конфликтует с alias {target}",
  "Автоматический alias (?<name>.*) конфликтует с alias (?<target>.*)",
);

dynamic(
  "ICX501",
  "limits.tooManyLines",
  "{name}: {actual} lines, limit is {limit}",
  "{name}: {actual} строк при пределе {limit}",
  "(?<name>.*): (?<actual>\\d+) строк при пределе (?<limit>\\d+)",
);
dynamic(
  "ICX502",
  "limits.lineTooLong",
  "{name}:{line}: line exceeds {limit} characters",
  "{name}:{line}: строка длиннее {limit} символов",
  "(?<name>.*):(?<line>\\d+): строка длиннее (?<limit>\\d+) символов",
);
dynamic(
  "ICX503",
  "limits.tooManyBytes",
  "{name}: {actual} bytes, limit is {limit}",
  "{name}: {actual} байт при пределе {limit}",
  "(?<name>.*): (?<actual>\\d+) байт при пределе (?<limit>\\d+)",
);
dynamic(
  "ICX504",
  "limits.linesRemaining",
  "{name}: {count} IC10 lines remaining",
  "{name}: осталось {count} строк IC10",
  "(?<name>.*): осталось (?<count>\\d+) строк IC10",
);

export function describeDiagnosticMessage(code: string, message: string): DiagnosticDescription {
  const rule = rules.find((candidate) => candidate.code === code && candidate.pattern.test(message));
  if (!rule) return { messageKey: `unmapped.${code}`, params: { message } };
  return {
    messageKey: rule.key,
    params: { ...(rule.pattern.exec(message)?.groups ?? {}) },
  };
}

export function localizeDiagnosticMessage(
  locale: Ic10Locale,
  code: string,
  originalMessage: string,
  description?: DiagnosticDescription,
): string {
  const resolved = description ?? describeDiagnosticMessage(code, originalMessage);
  const rule = rules.find((candidate) => candidate.key === resolved.messageKey);
  if (!rule) return originalMessage;
  return rule[locale].replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    let value = resolved.params[name];
    if (locale === "en" && name === "value") value = value === "истинно" ? "true" : value === "ложно" ? "false" : value;
    if (locale === "en" && name === "operation")
      value = value === "Деление" ? "Division" : value === "Модуль" ? "Modulo" : value;
    if (locale === "en" && name === "suggestion" && value) value = value.replace("; возможно, ", "; did you mean ");
    return value ?? placeholder;
  });
}

export function diagnosticCatalogKeys(): string[] {
  return [...new Set(rules.map((rule) => rule.key))].sort();
}
