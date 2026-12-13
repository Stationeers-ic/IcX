# IcX

IcX is a high-level language for Stationeers IC10. It adds named variables, expressions, device properties and commands, structured conditionals and loops, while allowing you to freely mix them with plain IC10.

The package includes:

- an IcX → IC10 compiler with source maps;
- the `icx` CLI;
- an editor-independent language server, `icx-lsp --stdio`;
- game metadata, validation, and execution tests based on `@stationeers-ic/ic10`.

## Installation and commands

```bash
bun install
bun run typecheck
bun test
bun run build
```

Compile a single file:

```bash
bun run compile -- program.icx --out-dir ic10-out
# or after building:
bun dist/cli.js compile program.icx --out-dir ic10-out
```

A `<name>.ic10` file is generated for each housing. A single-file program without explicit `housing` blocks uses its source basename: `simplified_filtration.icx` produces `simplified_filtration.ic10`. `manifest.json` contains the list of outputs and a mapping from IC10 lines back to IcX positions. The `--housing Main` option selects a single output, while `--no-validate` disables the final IC10 sandbox check.

## First example

```icx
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

At runtime, all values are IC10 numbers. Arithmetic is performed by generated game instructions.

## Devices

```icx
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

## Multiple housings and remote memory

```icx
housing Main {
  remote Storage via d5

  var a = 1
  var b = 2
  var result = a + b
}

housing Storage {
  # IcX or IC10 for the second chip.
}
```

The result is `Main.ic10` and `Storage.ic10`. `remote Storage via d5` means that the second housing is accessible from `Main` through port `d5`. When registers and local memory run out, the compiler places spilled variables in free `Storage` cells and generates `get/put d5`.

Each housing's own static cells are reserved before remote cells. Cyclic relationships, unknown names, and memory overflow produce diagnostics. Code is split between chips at the boundaries of explicit `housing` blocks.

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
- context-aware completion;
- hover with register/memory allocation and generated IC10;
- definition, references, rename, and document symbols;
- IcX formatting that preserves raw lines;
- the custom `icx/compile` request, which returns all output programs and source maps.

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
- checks pinned registers, stack/remote memory, and game limits;
- builds semantic tokens, document symbols, references, and safe rename from a shared symbol table.

## Formatting

**Format Document** (`Shift+Alt+F`) formats IcX through the language server:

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

const result = await compile("var a = d0.Pressure * 10 + 2");
for (const output of result.outputs) {
  console.log(output.fileName, output.code);
}
console.log(result.diagnostics);
```

`compile` returns `analysis`, `outputs`, and `diagnostics`. For tests or other target profiles, you can override `limits` (`variableRegisters`, `stackSize`, `maxLines`, `maxLineLength`, `maxBytes`).
