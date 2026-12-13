# AGENTS.md - IcX Compiler

## Checks

- Run `bun test`, `bun run typecheck`, and `bun run build` before releasing.
- Keep the compiler, CLI, LSP, English and Russian documentation, and tests consistent when changing public behavior.

## Release Rules

- Update `version` in `package.json` according to Semantic Versioning and keep the LSP `serverInfo.version` in `src/lsp/server.ts` synchronized.
- Add a dated entry for the same version at the top of `CHANGELOG.md`, grouped under `Added`, `Changed`, and `Fixed` as applicable. Include all user-visible changes since the previous release.
- When updating `@stationeers-ic/ic10`, first confirm that the requested version is published, then run `bun install` to refresh `bun.lock`.
- Commit source, tests, documentation, package metadata, changelog, and lockfile changes together, then push `main`.
- The package is private and currently has no automated release workflow. A Git push does not publish it; downstream `vscode-ic10` consumes the local `link:../IcX` dependency and bundles it during its own build.
- After pushing IcX, update and test `vscode-ic10` so the extension includes the new compiler and language-server behavior.
