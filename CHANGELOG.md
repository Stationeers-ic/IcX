# Changelog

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
