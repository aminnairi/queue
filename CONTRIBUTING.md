# Contributing

Thanks for your interest in contributing to `queue`! This repository is a npm-workspaces monorepo containing the packages in [`packages/`](./packages) (`@aminnairi/queue`, `@aminnairi/queue-sqlite`, `@aminnairi/queue-indexeddb`) and the runnable examples in [`examples/`](./examples).

## Getting started

You need Node.js **>= 22.24.0** (the SQLite backend relies on the built-in `node:sqlite` module).

```bash
npm ci            # install every workspace
```

## Building, linting, and testing

Each package is built, linted, type-checked, and tested independently:

```bash
npm run build -w @aminnairi/queue            # lint + rolldown build + types
npm run typecheck -w @aminnairi/queue        # strict TypeScript check
npm test -w @aminnairi/queue                 # vitest (+ coverage)
npm test -w @aminnairi/queue-sqlite
npm test -w @aminnairi/queue-indexeddb
```

Examples can be built and run the same way, e.g. `npm run build -w @aminnairi/queue-examples-worker-sqlite` or `npm run dev -w @aminnairi/queue-examples-worker-web`.

Please make sure the package you touched builds, type-checks, and passes its tests before opening a pull request — CI runs the same commands across a matrix of Node.js versions.

## Guidelines

- **Type safety first**: the codebase uses strict TypeScript. Prefer type-safe solutions over loosening types (e.g. avoid `any` and unsafe casts) whenever possible.
- **Errors are values**: storage backends and `queue.send` return errors instead of throwing. Keep that contract when adding new operations.
- **Tests**: add or update tests (`*.test.ts`, Vitest) for behaviour changes. Packages enforce 100% statement/branch/function/line coverage, so new branches need covering tests.
- **Keep changes focused**: one logical change per pull request, with a clear description of what changed and why.
- **Documentation**: update the relevant package `README.md` when you change a package's behaviour or API.

## Code of Conduct

Please note that this project is released with a [Code of Conduct](./CODE_OF_CONDUCT.md). By participating, you agree to abide by its terms.

## Security issues

Please do **not** report security vulnerabilities in public issues — follow the [security policy](./SECURITY.md) instead.
