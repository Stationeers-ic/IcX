# AGENTS.md - IcX Compiler

## Checks

- Run `bun run lint`, `bun run format:check`, `bun test`, `bun run typecheck`, and `bun run build` before releasing.
- Keep the compiler, CLI, LSP, English and Russian documentation, and tests consistent when changing public behavior.

## Release Rules

- Update `version` in `package.json` according to Semantic Versioning and keep the LSP `serverInfo.version` in `src/lsp/server.ts` synchronized.
- Add a dated entry for the same version at the top of `CHANGELOG.md`, grouped under `Added`, `Changed`, and `Fixed` as applicable. Include all user-visible changes since the previous release.
- When updating `@stationeers-ic/ic10`, first confirm that the requested version is published, then run `bun install` to refresh `bun.lock`.
- Build with `bun build --library` and verify the publishable artifact with `npm pack --dry-run ./dist`; it must contain the compiled JavaScript, CLI/LSP entry points, source maps, TypeScript declarations, and the generated package manifest.
- Commit source, tests, documentation, package metadata, changelog, workflow, and lockfile changes together, then push `main`.
- `CI and Release` runs tests and the build on every matching push. It publishes a missing `@stationeers-ic/icx` version to npm using `NPM_TOKEN`, waits up to 15 minutes for npm staged validation and verifies that the version is publicly readable, then creates a GitHub release when the `v<version>` tag is absent. Bump the version before each release; the npm action skips an already-published version.
- After the npm version becomes available, update the `@stationeers-ic/icx` dependency in `vscode-ic10`, refresh both lockfiles, and run the extension's full build.
