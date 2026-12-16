# @aminnairi/queue-sqlite

[![continuous-integration](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml/badge.svg)](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml)

**SQLite storage backend for [`@aminnairi/queue`](../queue/README.md), powered by Node's native `node:sqlite` library.**

Tasks are stored as JSON rows in a SQLite database file, so they survive restarts. Because it relies on the built-in `node:sqlite` module, this package is **Node.js only**.

## 📦 Install

```bash
npm i @aminnairi/queue-sqlite
```

Requires Node.js `>=22.24.0` (for `node:sqlite`).

## 🚀 Usage

```ts
import * as Queue from "@aminnairi/queue";
import * as SQLite from "@aminnairi/queue-sqlite";

// 1. Declare the tasks your queue accepts
const tasks = [
  Queue.task({
    name: "email",
    payload: Queue.payload.object({ to: Queue.payload.string() }),
  }),
];

// 2. Define the storage (a SQLite file on disk, shared by clients and workers)
const storage = SQLite.create("./queue.sqlite", tasks);

// 3. Define the queue with this storage
const queue = Queue.create({ storage, tasks });
```

See the [`@aminnairi/queue` documentation](../queue/README.md) for how to declare tasks, send them, and handle them — the SQLite backend is a drop-in `storage` for `Queue.create(...)`.

## 🧪 Examples

- [`examples/sqlite`](../../examples/sqlite/README.md) — single process, persistent SQLite storage
- [`examples/worker/sqlite`](../../examples/worker/sqlite/README.md) — worker + client processes over a shared SQLite file

## 📄 License

See [`LICENSE`](../../LICENSE).

## 🤝 Code of Conduct

This project and everyone participating in it is governed by our [Code of Conduct](../../CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code. Please report unacceptable behaviour to the project maintainers.

## 👥 Contributing

Contributions are welcome! Please read the [contributing guide](../../CONTRIBUTING.md) for how to set up the project, build and test the packages, and open a pull request.

## 🔒 Security

Please do not report security vulnerabilities in public issues. Instead, follow our [security policy](../../SECURITY.md) to report them privately.

## 📝 Changelog

See the [releases](https://github.com/aminnairi/queue/releases) page for the history of changes.
