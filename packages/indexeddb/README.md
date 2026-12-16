# @aminnairi/queue-indexeddb

[![continuous-integration](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml/badge.svg)](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml)

**IndexedDB storage backend for [`@aminnairi/queue`](../queue/README.md), for browsers and Web Workers.**

Tasks are stored in IndexedDB (per origin), so they survive page reloads, and claims are atomic across tabs and workers. This package is for the **browser & Web Workers** — on Node.js, use [`@aminnairi/queue-sqlite`](../sqlite/README.md) instead.

## 📦 Install

```bash
npm i @aminnairi/queue-indexeddb
```

## 🚀 Usage

```ts
import * as Queue from "@aminnairi/queue";
import * as IndexedDB from "@aminnairi/queue-indexeddb";

// 1. Declare the tasks your queue accepts
const tasks = [
  Queue.task({
    name: "email",
    payload: Queue.payload.object({ to: Queue.payload.string() }),
  }),
];

// 2. Define the storage (an IndexedDB database, shared by pages and workers)
const storage = IndexedDB.create("queue", tasks);

// 3. Define the queue with this storage
const queue = Queue.create({ storage, tasks });
```

See the [`@aminnairi/queue` documentation](../queue/README.md) for how to declare tasks, send them, and handle them — the IndexedDB backend is a drop-in `storage` for `Queue.create(...)`.

## 🧪 Examples

- [`examples/worker/web`](../../examples/worker/web/README.md) — browser page + Web Worker over shared IndexedDB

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
