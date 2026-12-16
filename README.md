# queue

[![continuous-integration](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml/badge.svg)](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml)

**Declare a task once, then send it, store it, and handle it, fully type-checked, on any platform with any database.**

## 📦 Packages

| Package | Description |
| ------- | ----------- |
| [`@aminnairi/queue`](./packages/queue) | Core library: declare type-checked tasks, send them, and handle them in a worker |
| [`@aminnairi/queue-sqlite`](./packages/sqlite) | SQLite storage backend powered by Node's native `node:sqlite` library |
| [`@aminnairi/queue-indexeddb`](./packages/indexeddb) | IndexedDB storage backend for browsers & Web Workers |

## 📄 License

See [`LICENSE`](./LICENSE).

## 🤝 Code of Conduct

This project and everyone participating in it is governed by our [Code of Conduct](./CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code. Please report unacceptable behaviour to the project maintainers.

## 👥 Contributing

Contributions are welcome! Please read the [contributing guide](./CONTRIBUTING.md) for how to set up the project, build and test the packages, and open a pull request.

## 🔒 Security

Please do not report security vulnerabilities in public issues. Instead, follow our [security policy](./SECURITY.md) to report them privately.

## 📝 Changelog

See the [releases](https://github.com/aminnairi/queue/releases) page for the history of changes.
