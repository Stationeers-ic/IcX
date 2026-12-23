# IcX

IcX is a high-level language for Stationeers IC10. It adds named variables, expressions, user functions, device properties and commands, structured conditionals and loops, while allowing you to freely mix them with plain IC10.

The package includes:

- an IcX → IC10 compiler with source maps;
- the `icx` CLI;
- an editor-independent language server, `icx-lsp --stdio`;
- game metadata, validation, and execution tests based on `@stationeers-ic/ic10`.

## Installation and commands

Install the published package:

```bash
npm install @stationeers-ic/icx
```

Compile a single file:

```bash
npx icx compile program.icx --out-dir ic10-out
```

For development:

```bash
bun install
bun run typecheck
bun test
bun run build
bun run compile -- program.icx --out-dir ic10-out
```

A `<name>.ic10` file is generated for each housing. A single-file program without explicit `housing` blocks uses its source basename: `simplified_filtration.icx` produces `simplified_filtration.ic10`. `manifest.json` contains the list of outputs and a mapping from IC10 lines back to IcX positions. The `--housing Main` option selects a single output, `--no-validate` disables the final IC10 sandbox check, and `--lang en` or `--lang ru` selects the diagnostic language.

## First example

```icx
use alias
var a = 0
alias furnace d0

if true
  var a = 1
endif
```

Result:

```ic10
move r0 0
alias furnace d0
move r0 1
```

`if true` is resolved at compile time. The nested `var a` shadows the outer variable until the end of its block.

## Output directives

Directives are placed at the beginning of the file. In a multi-housing program they can also be placed at the beginning of a `housing` block. Combine multiple directives in one statement, for example `use comment defines`; the formatter uses the canonical order `use alias comment defines`.

- `use alias` keeps `alias name dN` declarations and alias operands in IC10, so the game can show the assigned device names. A direct `remote Storage via d5` declaration also emits `alias Storage d5` at the beginning of the program and uses `Storage` in `get`/`put`. Without this directive, the compiler removes device aliases and replaces their uses with physical pins.
- `use comment` preserves standalone and inline `#` comments and adds a device-connection header to each output. Without this directive, generated IC10 contains no comments.

```icx
use alias comment

# Furnace control
alias furnace d0
var temperature = furnace.Temperature # Current temperature
```

Result:

```ic10
# Device connections:
# d0: furnace
# Furnace control
alias furnace d0
l r0 furnace Temperature # Current temperature
```

The header also includes remote-memory connections and device names or prefabs supplied by the IC10 environment.

## Variables and expressions

```icx
var pressure = d0.Pressure
var result = pressure * 10 + 2
var fixed in r5 = 42

result += 1
result--
d0.Setting(result)
```

The `var name in rN` declaration pins a variable to register `r0–r13`. Without `in`, the compiler chooses the allocation itself. Supported features include:

- numbers, including `$FF`, `%1010`, `pi`, `nan`, `Color.Red`, and other IC10 constants;
- `true`/`false` with numeric representations `1`/`0`;
- `+`, `-`, `*`, `/`, `%` (IC10 `mod`);
- `==`, `!=`, `<`, `<=`, `>`, `>=`;
- `!`, `&&`, `||` with short-circuit evaluation;
- `&`, `|`, `^`, `~`, `<<`, `>>`;
- `=`, `+=`, `-=`, `*=`, `/=`, `%=`, `++`, `--`;
- parentheses and IC10 functions: `sqrt`, `pow`, `min`, `max`, `clamp`, `sin`, `cos`, `round`, and others;
- compile-time `HASH("text")` and `STR("text")`.

At runtime, all values are IC10 numbers. Arithmetic is performed by generated game instructions. Prefix `++x`/`--x` returns the updated value, while postfix `x++`/`x--` returns the value from before the update.

## Constants

Declare compile-time constants at the top level of a housing:

```icx
const factor = 10
const offset = pow(2, 3) + 1

var result = factor + offset
add r0 factor 2
```

By default, a constant has no runtime storage and its value is substituted everywhere during compilation. The example generates `move r0 19` and `add r0 10 2`. Raw IC10 operands are substituted too.

With `use defines`, the same declaration is emitted as IC10 `define` and references keep the constant name:

```icx
use defines
const factor = 10
```

```ic10
define factor 10
move r0 factor
add r0 factor 2
```

Constant initializers are evaluated at compile time and can use numeric and Boolean literals, IC10 constants, earlier `const` declarations, arithmetic and bitwise operators, `HASH()`/`STR()`, and deterministic built-in numeric functions. Arrays, variables, devices, `rand`, assignments, and user-function calls are not constant expressions. Constants cannot be reassigned.

In a multi-housing program, `const` may also be declared outside all housings at file level. With `use defines`, each global definition is emitted only into housings that reference it, including definitions required by other used constants. Unused global constants are omitted. A housing-level `const` with the same name shadows the global one; without `use defines`, global values are inlined as usual.

## Functions

Declare a function at the top level of a housing with either braces or `begin`/`end`:

```icx
func add(a, b) {
  return a + b
}

func normalize(value) begin
  if value < 0 {
    return 0
  }
  return add(value, value)
end

var result = normalize(3) # 6
normalize(4)              # The return value may be ignored
```

Parameters can also be separated by whitespace in a declaration (`func add(a b)`). Call arguments are comma-separated expressions and are evaluated once from left to right. Functions are visible throughout their housing, so calls may appear before the declaration. Each housing has its own function namespace; nested declarations and cross-housing calls are not supported.

`return expression` produces a numeric result. A bare `return` and reaching the end of the function both return `0`, so every call can be used as an expression. Functions can read and assign outer housing variables, use devices and constants, and call built-in or user functions.

Parameters and ordinary local variables use static memory in the owning housing. A local `var name in rN` keeps explicit register allocation and is saved and restored by the function. Return addresses are preserved on the stack, allowing nested calls of different functions. Direct and mutual recursion is rejected during analysis because recursive invocations would overwrite static parameters and locals.

## Debug console

Use `debug.log`, `debug.warn`, or `debug.error` as standalone statements. The name `debug` is reserved and cannot be declared; `console` remains available for device aliases:

```icx
var a = 555
var values = [1, 2, 3]

debug.log("Message", a)
debug.warn("Array", values, values[1], values.length)
debug.error("Sum", a + values[2])
```

During VS Code debugging these produce `Message 555`, `Array [1, 2, 3] 2 3`, and `Sum 558`. Log messages use normal program output; warnings and errors use error output. Each message includes its original IcX source location and repeats normally inside loops.

Arguments can be strings, numbers, booleans, array literals and variables, array elements and lengths, shared values, device properties, registers, constants, arithmetic expressions, and built-in numeric functions. Multiple arguments are separated by spaces. Shared values are prefixed with their housing, for example `[shared Storage] 20`. Passing a device such as `d0` prints its current properties.

Debug statements generate no IC10 instructions and do not change program state. The compiler stores debug events, resolved constants, and expression ASTs in the manifest, and the VS Code debugger evaluates them when execution reaches the following generated instruction. Arguments must be read-only: assignments, updates, user-function calls, and device commands are rejected. Use `debug.log()` with no arguments for a blank line.

## Arrays

```icx
var values = [10, 20, 30]
var index = 1

var first = values[0]
var selected = values[index]
values[index + 1] = selected * 2
values[0] += 5
values[2]++
var count = values.length

var sum = 0
for value in values {
  sum += value
}

var backwards = 0
for value in reverse values
  backwards = backwards * 10 + value
endfor
```

Arrays contain IC10 numbers and occupy consecutive local memory cells. Initializer expressions are evaluated once, in declaration order. Indices are zero-based; constant out-of-range indices are diagnosed at compile time, while dynamic expressions must produce a valid index at runtime.

`for item in array` visits elements from first to last, and `for item in reverse array` visits them from last to first. Both brace-delimited and `endfor` forms support nesting, `break`, and `continue`. The loop variable receives a copy of the current element; use `array[index] = value` to change the array itself. Arrays cannot be pinned to registers or declared as `shared var`.

## Devices

```icx
use alias
alias furnace d0

var temperature = furnace.Temperature
var pressure = d0.Pressure * 10 + 2

furnace.Activate()
furnace.On = true
d0.Setting(pressure)
```

`device.Property` reads a `LogicType` through `l`. Assigning to a property generates `s`. A command without an argument writes `1`; a command with one argument writes its value:

```ic10
s furnace Activate 1
s d0 Setting r0
```

The LSP suggests `LogicType` names after a dot. An alias from an ordinary IC10 line is also available to high-level code.

## Batch device access

Use `batch("PrefabName")` to address every device of a type on the network. `read` takes an aggregation mode and a `LogicType`; `write` takes a `LogicType` and a value:

```icx
var average = batch("StructureFurnace").read(Average, Temperature)
var total = batch("StructureFurnace").read(Sum, Temperature)
batch("StructureFurnace").write(Activate, 1)
```

The available modes are `Average`, `Sum`, `Minimum`, `Maximum`, and `Count`. Reads compile to `lb`; writes compile to `sb`.

Add a device name as the second string to select only devices with both the requested prefab and name. These forms compile to `lbn` and `sbn`:

```icx
var average = batch("StructureFurnace", "Furnace").read(Average, Temperature)
batch("StructureFurnace", "Furnace").write(Activate, 1)
```

Targets, modes, logic types, and values accept numeric expressions: variables, constants, registers, numeric literals, and `HASH()`/`STR()` calls. String targets are shorthand for `HASH("...")`; `batch.write` is a standalone statement. When an environment is loaded, completion uses the prefab's actual properties and Read/Write permissions. Inside `HASH("...")`, the LSP suggests catalog prefab names and device names from `.ic.json`.

## Network ports, discovery and checks

Use `network(device, port)` to select the network attached to a physical device port. The device can be `d0`–`d5`, `db`, an indirect reference such as `dr2`, or a device alias. The port must be a non-negative compile-time integer, including a `const` expression:

```icx
const dataPort = 0
var request = network(db, dataPort).read(3)
network(db, dataPort).write(3, 42)

var index = 1
var deviceId = network(db, dataPort).device(index)
var found = network(db, dataPort).hasDevice(index)
var initialized = network(db, dataPort).isValid(3)
```

| IcX                                        | Generated IC10 operation                 |
| ------------------------------------------ | ---------------------------------------- |
| `network(dev, port).read(channel)`         | `l result dev:port ChannelN`             |
| `network(dev, port).write(channel, value)` | `s dev:port ChannelN value`              |
| `network(dev, port).device(index)`         | `get result dev:port index`              |
| `network(dev, port).isValid(channel)`      | Channel read followed by `snanz`         |
| `network(dev, port).hasDevice(index)`      | `get` followed by `sne result result -1` |

Channels are numbered `0`–`7`. Constant channels are checked at compile time and emitted as `Channel0`–`Channel7`. A dynamic channel is a numeric expression; the compiler adds `LogicType.Channel0` before the operation. Device indices and values can also be numeric expressions. `write` is a standalone statement, while the other methods return numbers.

`device(index)` returns a `ReferenceId`, or `-1` when no device has that index. Enumeration order can change with network topology. `isValid(channel)` checks the channel value, returning `0` for `NaN` and `1` for any number, including infinities. Channels initially contain `NaN`, so a protocol should initialize them and check values before use.

Aliases in network references are always expanded to their physical targets because IC10 does not support `alias:port` operands. This also applies with `use alias`:

```icx
use alias
alias cable d0
var value = network(cable, 0).read(0)  # l r0 d0:0 Channel0
```

General-purpose checks return `0` or `1` and can be used in expressions and conditions:

```icx
if isConnected(d0) && canRead(d0, Temperature) {
  var temperature = d0.Temperature
}

var writable = canWrite(d1, On)
var invalid = isNaN(value)
var numeric = isNumber(value)
```

- `isConnected(device)` emits `sdse`; use `!isConnected(device)` for the inverse check.
- `canRead(device, logic)` and `canWrite(device, logic)` use `bdnvl` and `bdnvs` to produce a Boolean result.
- `isNaN(value)` and `isNumber(value)` emit `snan` and `snanz`.

Device checks accept pins, aliases, indirect references, registers, and variables containing a `ReferenceId`.

The LSP provides localized hover documentation and context-aware completion for network targets, methods, channels, device indices, numeric arguments, and LogicType access checks.

## Conditionals and loops

Curly braces are supported:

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

Terminators are also supported:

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

Add `loop` to a housing header to repeat its entire body without writing an explicit `while true`:

```icx
housing Main loop {
  d0.On = true
  yield
  d0.On = false
  yield
}
```

Initializers run again on every iteration. `continue` starts the next iteration, and `break` leaves the housing loop. As with `while true`, include `yield`, `sleep`, or `break` to let the chip finish a game tick.

The backend emits direct IC10 operands where possible, resolves generated labels to numeric line addresses after final layout, and uses `push` for contiguous local array initialization when that is shorter than separate `poke` instructions.

A standalone `{ ... }` creates a lexical scope. `yield`, `sleep`, and other special operations can be inserted as raw IC10.

## IC10 inline code

A line beginning with an official IC10 mnemonic is preserved as IC10. `name:` labels and `#` comments are also supported.

```icx
var a in r0 = 1
add a a 2
move r1 a
```

The compiler replaces `a` with `r0` in raw operands. An additional `alias a r0` is unnecessary. If a variable has been spilled to memory, accessing it from raw code produces diagnostic `ICX302`; pin it with `in rN` for this kind of access.

Raw IC10 operates on physical registers and the stack. A direct `move r0 5` really does change the value of a variable allocated to `r0`. For manual control, use the variable hover: it shows the register or memory address.

Symbolic absolute labels are resolved after final layout. Numeric `j 10` and relative `jr`/`br*` depend on physical lines; the LSP warns about this. Relative jumps should be kept within a contiguous raw block.

## Registers and memory

- `r0–r13` — named variables;
- `r14–r15` — temporary expression values;
- `sp` and `ra` are reserved by IC10;
- when registers run out, variables receive static memory cells;
- local reads/writes use `get db` and `poke`;
- the compiler initializes `sp` if the generated code needs a stack area.

Each output is checked against game limits: 512 cells, 128 lines, 90 characters per line, and 4096 bytes.

## Multiple housings, shared data and remote memory

Each `housing` block becomes a separate IC10 program. The programs run on separate chips and can exchange numeric values through memory cells.

### What `remote` does

```icx
remote Storage via d5
```

This declares that the current housing can access the memory of `Storage` through port `d5`. It enables two related mechanisms:

- **Explicit communication:** a variable declared as `shared var` in `Storage` can be read and written as `Storage.variable` from another housing.
- **Automatic spill storage:** when registers and local memory run out, the compiler can place ordinary private variables in free `Storage` cells.

A plain `var` is private and cannot be accessed as `Storage.variable`. Use `shared var` for data exchanged between programs.

### Two-way request and response

In this example, `Main` sends a command to `Storage`, and `Storage` sends a response back:

```icx
housing Main {
  remote Storage via d5

  while Storage.ready == 0 {
    yield
  }

  Storage.command = 20

  while Storage.response == 0 {
    yield
  }

  var received = Storage.response
  # received = 22
}

housing Storage {
  shared var ready = 0
  shared var command = 0
  shared var response = 0

  ready = 1

  while command == 0 {
    yield
  }

  response = command + 2
}
```

The result is `Main.ic10` and `Storage.ic10`. Connect `Main.d5` to the chip running `Storage.ic10`.

The exchange works as follows:

1. `Storage` initializes its shared cells and sets `ready = 1`.
2. `Main` waits for `ready`, then writes `20` to `Storage.command`.
3. `Storage` reads the local `command`, calculates `command + 2`, and writes the local `response`.
4. `Main` reads `Storage.response` into its private `received` variable.

`Storage` accesses its own variables directly as `command` and `response`; it does not need `remote Main`. Only the housing accessing memory through a physical port declares `remote`.

The compiler assigns `ready`, `command`, and `response` to cells `0`, `1`, and `2`. The important generated operations are:

| IcX operation                             | Generated IC10                 |
| ----------------------------------------- | ------------------------------ |
| `Main`: `Storage.command = 20`            | `move r14 20` + `put d5 1 r14` |
| `Main`: `var received = Storage.response` | `get r0 d5 2`                  |
| `Storage`: read local `command`           | `get r14 db 1`                 |
| `Storage`: write local `response`         | `poke 2 r14`                   |

Registers can differ after allocation, but the owning housing always uses local memory and the client uses the port from its `remote` declaration.

The `ready` flag matters because both chips start independently. Initializers such as `shared var command = 0` run on the owning chip; without synchronization, an early write from another chip could be overwritten during startup. `yield` lets the other chip run while a program waits.

### More than two communicating housings

Several housings can connect to the same shared storage. Each declares its own physical route and accesses the same named cells:

```icx
housing Ventilation {
  remote Bus via d5

  while true {
    Bus.ventilationPressure = d0.Pressure
    var target = Bus.targetPressure
    d0.Setting(target)
    yield
  }
}

housing Filtration {
  remote Bus via d5

  while true {
    Bus.filtrationRatio = d0.Ratio
    yield
  }
}

housing Controller {
  remote Bus via d5

  while true {
    var pressure = Bus.ventilationPressure
    var ratio = Bus.filtrationRatio
    Bus.targetPressure = 101
    if pressure > 150 || ratio < 50 {
      Bus.targetPressure = 100
    }
    yield
  }
}

housing Bus {
  shared var ventilationPressure = 0
  shared var filtrationRatio = 0
  shared var targetPressure = 101
}
```

The data routes are `Ventilation → Bus → Controller`, `Filtration → Bus → Controller`, and `Controller → Bus → Ventilation`. The compiler gives all three clients the same cell addresses in `Bus`; no manual address constants are needed.

### Shared-variable rules

- Declare `shared var` at the top level of an explicit `housing` block.
- Shared variables always occupy local memory in their owning housing and cannot be pinned with `in rN`.
- A client must declare `remote Owner via dN` before using `Owner.variable`. The port can also be a device alias.
- Reads, writes, compound assignments, and updates are supported: `Storage.value`, `Storage.value = x`, `Storage.value += x`, and `Storage.value++`.
- Shared cells are reserved before ordinary local and spilled cells. Their declaration order determines their addresses.
- `get` and `put` transfer one IC10 number. Programs must provide their own synchronization when several values form one logical message.

### Automatic spill storage

Ordinary variables remain private even when the compiler stores them remotely:

```icx
housing Main {
  remote PrimaryStorage via d4
  remote SecondaryStorage via d5

  var pressureSum = 0
  var temperatureSum = 0
}

housing PrimaryStorage {
}

housing SecondaryStorage {
}
```

Registers and local memory are used first. After they are exhausted, private spilled variables use free cells in `PrimaryStorage`, then `SecondaryStorage`, following declaration order. These compiler-managed locations are an implementation detail; use `shared var` instead of relying on them for communication.

### Diagnostics

- `ICX219`: unknown housing in `remote`;
- `ICX220`: a housing declares itself as remote;
- `ICX221`: invalid remote port or alias;
- `ICX222`: cyclic remote-memory dependency;
- `ICX245`: invalid `shared var` placement or register pin;
- `ICX246`: unknown shared variable;
- `ICX247`: shared access without a matching `remote` declaration;
- `ICX248`: attempt to access a private variable through a housing name;
- `ICX249`: attempt to call a shared variable as a device command;
- `ICX301`: local, shared, and remote memory is exhausted.

## Language server

Run it with:

```bash
bun run lsp
# or
bun dist/lsp/server.js --stdio
```

Features:

- IcX and final IC10 diagnostics;
- semantic tokens;
- context-aware completion shared with raw IC10, including argument-type hints;
- quick fixes for missing `LogicType.` prefixes and close typos in logic names, device aliases, batch modes, and `debug`/`batch` methods;
- hover with register/memory allocation and generated IC10;
- English and Russian diagnostics, completion details, and hover text (`initializationOptions.locale`);
- definition, references, rename, and document symbols;
- IcX formatting that preserves raw lines;
- the custom `icx/compile` request, which returns all output programs and source maps.

The VS Code extension reuses the IC10 snippet file and raw-language providers for IcX. Pressing F5 on `.icx` compiles the current buffer, launches the IC10 debugger, and maps breakpoints and stack frames back to IcX. A `.ic.json` environment is required; multi-housing launches accept a `housing` property.

Example Neovim configuration:

```lua
vim.filetype.add({ extension = { icx = "icx" } })
vim.lsp.start({
  name = "icx",
  cmd = { "bun", "/path/to/IcX/src/lsp/server.ts", "--stdio" },
  root_dir = vim.fn.getcwd(),
})
```

## IC10 environment and property access

When `main.icx` is opened, the language server looks for `main.ic.json`, then checks environments in parent directories by chip filename. The housing `pins` determine the prefab at each `dN` and `db`. For multi-housing projects, the names `Main.ic10` and `Storage.ic10` are matched to the `housing Main` and `housing Storage` blocks.

If an environment is found:

- diagnostics check whether a specific prefab has a property;
- reading a write-only property or writing a read-only property produces errors;
- a device alias resolves to the same prefab;
- completion shows only supported properties with `Read`/`Write` access;
- hover shows the prefab, access permissions, and valid read/write forms;
- semantic tokens mark `readonly`, `writeonly`, and invalid properties.

Changing `.ic.json` invalidates the analysis cache for open IcX files.

A write command without an argument is equivalent to writing `1`:

```icx
d0.Activate()       # s d0 Activate 1
d0.Activate(true)   # writes 1 through a temporary register
d0.Activate = 1     # property assignment
```

All three forms are valid if `Activate` is writable on the device from the environment. The short `d0.Activate()` form is preferred for activation; use `d0.Activate = 1` or `d0.Activate = 0` for an explicit state. Reading uses no parentheses: `var state = d0.Activate`.

## Static and semantic analysis

The analyzer runs during editing and before IC10 generation:

- resolves lexical scopes, aliases/defines, and references in raw IC10;
- checks unknown names, duplicate declarations, assignments, and function arity;
- detects common device and string-literal errors;
- warns about zero divisors, unreachable code, and infinite loops without `yield`, `sleep`, or `break`;
- reports unused and shadowing variables;
- checks pinned registers, shared/stack/remote memory, and game limits;
- builds semantic tokens, document symbols, references, and safe rename from a shared symbol table.

## Formatting

**Format Document** (`Shift+Alt+F`) formats IcX through the language server:

- moves top-level `use` directives to the beginning and sorts them by directive name, then places `const` declarations before `var` declarations while preserving their original order inside each group;
- keeps declarations inside housings, functions, and nested blocks in place, moves leading comments with their declarations, and allows at most one empty line between declarations;
- indents nested `{}`, `if/endif`, `while/endwhile`, and `for/endfor`;
- handles `else`, `else if`, and `housing`;
- adds spaces around binary operators and after commas/semicolons;
- preserves unary operators, calls, strings, and member access;
- does not rewrite raw IC10;
- respects `tabSize`, `insertSpaces`, and line endings.

Format-on-save is also available:

```json
{
  "icx.formatOnSave": true
}
```

This option is disabled by default. The standard VS Code `editor.formatOnSave` setting is also supported through the LSP.

## API

```ts
import { compile } from "./src/index";

const result = await compile("var a = d0.Pressure * 10 + 2", { locale: "en" });
for (const output of result.outputs) {
  console.log(output.fileName, output.code);
}
console.log(result.diagnostics);
```

`compile` returns `analysis`, `outputs`, and `diagnostics`. Each output also contains `memUsage`. The optional `locale` is `"en"` by default and also accepts `"ru"`; diagnostic codes and source spans are stable across languages. For tests or other target profiles, you can override `limits` (`variableRegisters`, `stackSize`, `maxLines`, `maxLineLength`, `maxBytes`).

The `IcX` class provides direct access to the generated code and resource usage:

```ts
import { IcX } from "./src/index";

const program = await new IcX("var a = d0.Pressure * 10 + 2", {
  limits: { maxLines: 128, variableRegisters: 14, stackSize: 512 },
}).compile();

console.log(program.getIc10());
console.log(program.getMemUsage());
```

`getIc10(name?)` and `getMemUsage(name?)` use the first output by default; pass a housing name to select another output. `getResult()` returns the full `CompileResult`. Call `compile()` before these getters. Memory usage has the following shape:

```ts
{
  lines: { used: 12, limit: 128, remaining: 116 },
  registers: { used: 3, limit: 14, remaining: 11 },
  stack: { used: 2, limit: 512, remaining: 510 }
}
```

`lines` counts the final IC10 lines, including generated aliases, definitions, comments, and stack initialization. `registers` counts distinct user registers `r0`–`r13`, including registers in raw IC10 and excluding scratch registers `r14`/`r15`, `sp`, and `ra`. `stack` counts statically reserved variable and array slots, including slots provided to remote housings; it does not measure runtime `push`/`pop` depth. `remaining` is `limit - used` and becomes negative when a limit is exceeded. Defaults come from `STATIONEERS_GAME_LIMITS`; `options.limits` overrides them.
