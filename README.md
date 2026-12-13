# IcX

IcX — высокоуровневый язык для Stationeers IC10. Он добавляет именованные переменные, формулы, свойства и команды устройств, структурные условия и циклы, но позволяет свободно смешивать их с обычным IC10.

Пакет содержит:

- компилятор IcX → IC10 с source maps;
- CLI `icx`;
- редакторо-независимый языковой сервер `icx-lsp --stdio`;
- игровые метаданные, валидацию и execution-тесты на базе `@stationeers-ic/ic10`.

## Установка и команды

```bash
bun install
bun run typecheck
bun test
bun run build
```

Компиляция одного файла:

```bash
bun run compile -- program.icx --out-dir ic10-out
# или после build:
bun dist/cli.js compile program.icx --out-dir ic10-out
```

Для каждого housing создаётся `<имя>.ic10`. `manifest.json` содержит список выходов и отображение строк IC10 обратно в позиции IcX. Опция `--housing Main` выбирает один выход, `--no-validate` отключает финальную sandbox-проверку IC10.

## Первый пример

```icx
var a = 0
alias furnace d0

if true
  var a = 1
endif
```

Результат:

```ic10
move r0 0
alias furnace d0
move r0 1
```

`if true` разрешается при компиляции. Вложенный `var a` скрывает внешнюю переменную до конца своего блока.

## Переменные и выражения

```icx
var pressure = d0.Pressure
var result = pressure * 10 + 2
var fixed in r5 = 42

result += 1
result--
d0.Setting(result)
```

Объявление `var name in rN` закрепляет переменную за регистром `r0–r13`. Без `in` компилятор выбирает размещение самостоятельно. Поддерживаются:

- числа, включая `$FF`, `%1010`, `pi`, `nan`, `Color.Red` и другие константы IC10;
- `true`/`false` с числовым представлением `1`/`0`;
- `+`, `-`, `*`, `/`, `%` (`mod` IC10);
- `==`, `!=`, `<`, `<=`, `>`, `>=`;
- `!`, `&&`, `||` с коротким вычислением;
- `&`, `|`, `^`, `~`, `<<`, `>>`;
- `=`, `+=`, `-=`, `*=`, `/=`, `%=`, `++`, `--`;
- скобки и функции IC10: `sqrt`, `pow`, `min`, `max`, `clamp`, `sin`, `cos`, `round` и другие;
- compile-time `HASH("text")` и `STR("text")`.

Во время выполнения все значения являются числами IC10. Арифметика выполняется сгенерированными игровыми инструкциями.

## Устройства

```icx
alias furnace d0

var temperature = furnace.Temperature
var pressure = d0.Pressure * 10 + 2

furnace.Activate()
furnace.On = true
d0.Setting(pressure)
```

`device.Property` читает `LogicType` через `l`. Присваивание свойству создаёт `s`. Команда без аргумента записывает `1`, команда с одним аргументом записывает его значение:

```ic10
s furnace Activate 1
s d0 Setting r0
```

LSP предлагает имена `LogicType` после точки. Alias из обычной строки IC10 доступен и высокоуровневому коду.

## Условия и циклы

Допустимы фигурные скобки:

```icx
if value >= 100 {
  d0.On = false
} else if value > 50 {
  d0.On = true
} else {
  d0.On = false
}

while value > 0 {
  value--
  if value == 2 {
    continue
  }
  if value < 0 {
    break
  }
}

for var i = 0; i < 10; i++ {
  d0.Setting(i)
}
```

И терминаторы:

```icx
if value > 0
  value--
else
  value = 0
endif

while value < 10
  value++
endwhile

for var i = 0; i < 10; i++
  d0.Setting(i)
endfor
```

Отдельный `{ ... }` создаёт лексическую область видимости. `yield`, `sleep` и другие специальные операции можно вставлять как raw IC10.

## Вставки IC10

Строка, начинающаяся с официальной мнемоники IC10, сохраняется как IC10. Метки `name:` и комментарии `#` также поддерживаются.

```icx
var a in r0 = 1
add a a 2
move r1 a
```

Компилятор заменит `a` на `r0` в raw-операндах. Дополнительный `alias a r0` не требуется. Если переменная разлита в память, raw-обращение к ней вызывает диагностику `ICX302`; для такого обращения нужно закрепить её через `in rN`.

Raw IC10 работает с физическими регистрами и стеком. Прямая запись `move r0 5` действительно меняет значение переменной, размещённой в `r0`. Для ручного управления используйте hover переменной: он показывает регистр или адрес памяти.

Символические абсолютные метки разрешаются после финальной компоновки. Числовые `j 10` и относительные `jr`/`br*` зависят от физических строк; LSP предупреждает об этом. Относительные переходы следует держать внутри непрерывного raw-блока.

## Регистры и память

- `r0–r13` — именованные переменные;
- `r14–r15` — временные значения выражений;
- `sp` и `ra` зарезервированы IC10;
- при нехватке регистров переменные получают статические ячейки памяти;
- локальное чтение/запись использует `get db` и `poke`;
- компилятор инициализирует `sp`, если сгенерированному коду нужна стековая область.

Каждый выход проверяется по игровым ограничениям: 512 ячеек, 128 строк, 90 символов на строку и 4096 байт.

## Несколько housing и удалённая память

```icx
housing Main {
  remote Storage via d5

  var a = 1
  var b = 2
  var result = a + b
}

housing Storage {
  # IcX или IC10 второго чипа.
}
```

Результат — `Main.ic10` и `Storage.ic10`. `remote Storage via d5` означает, что второй housing доступен с `Main` на входе `d5`. Когда регистров и локальной памяти не хватает, компилятор размещает spill-переменные в свободных ячейках `Storage` и генерирует `get/put d5`.

Собственные статические ячейки каждого housing резервируются до удалённых. Циклические связи, неизвестные имена и переполнение памяти выдают диагностики. Разбиение кода между чипами задаётся границами явных `housing`-блоков.

## Языковой сервер

Запуск:

```bash
bun run lsp
# или
bun dist/lsp/server.js --stdio
```

Возможности:

- диагностика IcX и финального IC10;
- semantic tokens;
- контекстное автодополнение;
- hover с регистром/памятью и сгенерированным IC10;
- definition, references, rename и document symbols;
- форматирование IcX с сохранением raw-строк;
- custom request `icx/compile`, возвращающий все выходные программы и source maps.

Пример настройки Neovim:

```lua
vim.filetype.add({ extension = { icx = "icx" } })
vim.lsp.start({
  name = "icx",
  cmd = { "bun", "/path/to/IcX/src/lsp/server.ts", "--stdio" },
  root_dir = vim.fn.getcwd(),
})
```

## API

```ts
import { compile } from "./src/index";

const result = await compile("var a = d0.Pressure * 10 + 2");
for (const output of result.outputs) {
  console.log(output.fileName, output.code);
}
console.log(result.diagnostics);
```

`compile` возвращает `analysis`, `outputs` и `diagnostics`. Для тестов или других целевых профилей можно переопределить `limits` (`variableRegisters`, `stackSize`, `maxLines`, `maxLineLength`, `maxBytes`).
