# Changelog

## [0.4.1] - 2026-12-23

### Added

- Context-aware completion for network devices, channels, numeric arguments, and LogicType access checks
- English and Russian hover documentation for `network`, its methods, and all built-in predicates

## [0.4.0] - 2026-12-23

### Added

- Network channel reads/writes and device discovery through `network(device, port)`, including dynamic channels, `isValid`, and `hasDevice`
- Boolean checks `isConnected`, `canRead`, `canWrite`, `isNaN`, and `isNumber`, with diagnostics, completion, semantic tokens, and English/Russian documentation

## [0.3.0] - 2026-12-20

### Added

- `housing Name loop { ... }` repeats the complete housing body and supports `break` and `continue`
- Regression coverage for optimized output and equivalent IC10 sandbox execution

### Changed

- Generated control-flow labels are replaced with numeric line addresses after final layout
- `while true` omits its condition, and `if` without `else` branches directly past its body
- Arithmetic, comparisons, assignments, device commands, and function arguments use direct IC10 operands where possible
- Contiguous local array initializers use `push` when shorter than separate `move`/`poke` sequences

### Fixed

- Binary assignment preserves the original right operand when its register is also the assignment target

## [0.2.1] - 2026-12-20

### Fixed

- Include per-housing `memUsage` in the LSP `icx/compile` response

## [0.2.0] - 2026-12-20

### Added

- Per-housing `memUsage` compilation statistics for generated IC10 lines, user registers, and statically allocated stack slots, including configurable limits and remaining capacity
- `IcX` object API with asynchronous compilation, `getIc10()`, `getMemUsage()`, and access to the full compilation result

## [0.1.8] - 2026-12-19

### Added

- Batch device reads and writes through `batch()`, including named-device selection, aggregation modes, and numeric expressions
- Completion for prefab and device names inside `HASH()` and quick fixes for missing `LogicType.` prefixes and close typos
- Semantic token types for registers, devices, aliases, constants, and `HASH`/`STR` builtins

### Changed

- Debug output statements now use `debug.log`, `debug.warn`, and `debug.error`; `console` remains available as a device alias
- Multiple output directives can be combined in one `use` statement and are formatted in canonical order
- Updated `@stationeers-ic/ic10` to 0.3.17

## [0.1.7] - 2026-12-19

### Changed

- Build the library, CLI, and language server with Bun 1.5 library mode and publish the generated `dist` package
- Replace TypeScript build commands with Bun linting, formatting, and type checking
- Updated `@stationeers-ic/ic10` to 0.3.16

## [0.1.6] - 2026-12-18

### Changed

- Updated `@stationeers-ic/ic10` to 0.3.15 with the latest Stationeers devices, constants, items, and translations

## [0.1.5] - 2026-12-16

### Changed

- Updated `@stationeers-ic/ic10` to 0.3.14

### Fixed

- Environment initialization preserves initial device and chip state through the updated IC10 emulator

## [0.1.4] - 2026-12-15

### Added

- User-defined functions with parameters, return values, local variables, nested calls, and recursion diagnostics
- Compile-time `const` declarations, including global constants, constant expressions, and optional IC10 `define` output through `use defines`
- Debug console events for `console.log`, `console.warn`, and `console.error`, stored in compilation manifests without generating IC10 instructions
- Constant and console completion, hover, symbols, semantic tokens, diagnostics, and English/Russian documentation

### Changed

- The formatter groups top-level `use`, `const`, and `var` declarations while preserving declaration order and attached comments
- Updated `@stationeers-ic/ic10` to 0.3.13

## [0.1.3] - 2026-12-13

### Fixed

- Compilation and final IC10 validation work on Node.js 20 through `@stationeers-ic/ic10` 0.3.12

## [0.1.2] - 2026-12-13

### Added

- Public npm package entry points and TypeScript declarations
- Automated tests, npm publication, and GitHub releases through GitHub Actions
- Public raw IC10 completion and hover exports for editor integrations

### Fixed

- The published CLI now uses a Node.js shebang and the package loads compiler and language-server code from `dist`

## [0.1.1] - 2026-12-13

### Added

- English and Russian compiler, CLI, and LSP diagnostics with stable diagnostic codes and source spans
- Locale-aware raw IC10 completion and hover providers shared with the VS Code extension
- Environment-aware device validation, completion, hover, and semantic tokens
- Shared variables between housings through remote memory
- Arrays with indexed access, length, iteration, and stack allocation
- Token-aware IcX formatting and compile-on-save/debugger integration support
- Compatibility coverage for raw IC10 instructions and operand preservation

### Fixed

- Array and shared-memory code generation, allocation, and execution edge cases

### Changed

- Updated `@stationeers-ic/ic10` to 0.3.11
