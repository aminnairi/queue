# @aminnairi/queue

[![continuous-integration](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml/badge.svg)](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml)

**Declare a task once, then send it, store it, and handle it, fully type-checked, on any platform with any database.**

## 📦 Install

```bash
npm i @aminnairi/queue
```

Persistent backends live in separate packages: `@aminnairi/queue-sqlite` (Node.js) and `@aminnairi/queue-indexeddb` (browser & Web Workers).

## 🚀 Quick start

```ts
import * as Queue from "@aminnairi/queue";

// 1. Declare the tasks your queue accepts
const queue = Queue.create({
  tasks: [
    Queue.task({
      name: "email",
      payload: Queue.payload.object({
        from: Queue.payload.string(),
        to: Queue.payload.string(),
        subject: Queue.payload.string(),
        body: Queue.payload.string(),
      }),
    }),
  ],
});

// 2. Handle tasks as they arrive
const handler = queue.handle({
  email: async (email) => {
    console.log(`Sending email to ${email.to}`);
  },
});

// 3. Send a task (errors are returned as values, not thrown)
const error = await queue.send("email", {
  body: "Thanks for signing up!",
  from: "amin@nairi.software",
  subject: "Registration",
  to: "customer@domain.com",
});
if (error instanceof Error) console.error(error.reason);

// 4. Report handler failures (the loop polls forever — run it in the background)
for await (const error of handler) {
  if (error instanceof Error) console.error(error);
}
```

That's the whole model: **declare** tasks once, **send** them from anywhere, **handle** them in a worker. A complete version is in [`examples/simple`](../../examples/simple).

## ⚙️ Options & retries

`Queue.create(...)` options:

| Option                | Default  | Meaning                                                                 |
| --------------------- | -------- | ----------------------------------------------------------------------- |
| `tasks`               | —        | Task declarations (required)                                            |
| `storage`             | in-memory | Storage backend (see [Storage backends](#storage-backends))            |
| `intervalMilliseconds` | `1000`  | Delay between storage polls in `handle`                                 |
| `attempts`            | `3`      | Handler runs before a failing task is dead-lettered                     |
| `backoffMilliseconds` | `1000`   | Base retry delay; a failed task becomes eligible again after `backoffMilliseconds × attempts²` |
| `jitterMilliseconds`  | `0`      | Extra random delay in `[0, jitterMilliseconds]` added to that schedule, so simultaneous failures don't all retry at once |

When a handler fails (returns a `TaskHandleError` or throws), `handle` yields the error and the task is scheduled for a later retry — it does not block the worker. After `attempts` failures it is parked in dead-letter storage instead. Manage dead-lettered tasks with `queue.failed()`, `queue.retry({ id })` / `queue.retryAll()` (requeue with a fresh attempt count; both return `void` or the first `QueueStorageRetryError`), and `queue.remove({ id })` (delete one; no bulk-remove).

## 📄 Task payloads

Every property of a payload is itself a payload, so objects and arrays nest freely:

| Builder                  | Inferred type            |
| ------------------------ | ------------------------ |
| `Queue.payload.string()` | `string`                 |
| `Queue.payload.number()` | `number`                 |
| `Queue.payload.boolean()`| `boolean`                |
| `Queue.payload.nullable()`| `null`                  |
| `Queue.payload.optional()`| `undefined`             |
| `Queue.payload.array(x)` | `Array<Infer<x>>`        |
| `Queue.payload.object({...})` | `{ /* inferred per property */ }` |

Payloads are **type-level only** for `send` (no runtime validation), but backends must validate stored payloads against them when fetching — use `Queue.payload.parse(payload, value)`, which returns the value projected onto the schema (undeclared keys stripped) or `undefined` when it does not match. A payload that fails to parse (e.g. corrupted by an external system) is never delivered to a handler: `find` returns a `QueueStorageParseError` and quarantines the task, and `list`/`failed` return the parse error as a value.

## 🗄️ Storage backends

| Backend                              | Notes                          |
| ------------------------------------ | ------------------------------ |
| Memory (default)                     | In-memory                        |
| Flaky                                | Randomly fails from time to time (test only) |
| [SQLite](../sqlite)          | Node's native `node:sqlite` library |
| [IndexedDB](../indexeddb)    | Browser & Web Workers          |

```ts
import * as Queue from "@aminnairi/queue";
import * as SQLite from "@aminnairi/queue-sqlite";

const storage = SQLite.create("./queue.sqlite", tasks); // survives restarts
const queue = Queue.create({ storage, tasks });
```

### 🛠️ Writing your own backend

Implement `QueueStorage<T>` — every method is async, and errors are **returned as values**, never thrown:

```ts
interface QueueStorage<T extends Task<string, Payload>> {
  send(task: QueuedTask<T>): Promise<void | QueueStorageSendError>;
  find(): Promise<QueuedTask<T> | QueueStorageFindError | QueueStorageParseError | undefined>;
  processed(task: QueuedTask<T>): Promise<void>;
  retried(task: QueuedTask<T>, attempts: number, backoffMilliseconds: number, jitterMilliseconds: number): Promise<void>;
  list(): Promise<Array<QueuedTask<T>> | QueueStorageParseError>;
  failed(): Promise<Array<QueuedTask<T>> | QueueStorageParseError>;
  retry(task: QueuedTask<T>): Promise<void | QueueStorageRetryError>;
  remove(task: QueuedTask<T>): Promise<void | QueueStorageRemoveError>;
}
```

Semantics your implementation must preserve:

- **`send`** — enqueue the task (`queue.send` already generated its unique `id` via `crypto.randomUUID()`, plus `attempts: 0` and null timestamps, so several pending tasks may share a name).
- **`find`** — claim the next *eligible* task atomically and return it, or `undefined` if none is claimable right now. A task is claimable when it is pending (not claimed, not processed) and its `eligibleAt` (if any) has passed; claim in order of `eligibleAt ?? createdAt`, then `attempts`, then insertion order. On retrieval failure return a `QueueStorageFindError` carrying the task and a `reason` — `handle` yields it and keeps polling.
- **`processed`** — called after a handler succeeds: delete the task, or stamp when it was handled.
- **`retried`** — called when a handler fails: increment `attempts`, stamp `retriedAt`, clear the claim, and set `eligibleAt = retriedAt + backoffMilliseconds × attempts² + jitter` (jitter drawn uniformly from `[0, jitterMilliseconds]`), so the task becomes pending again behind other waiting tasks. Once `attempts` reaches the threshold, park it in dead-letter storage instead of making it pending, with `failedAt` stamped.
- **`list` / `failed`** — return all pending tasks (in claim order) / all dead-lettered tasks (oldest failure first), or a `QueueStorageParseError` if a stored payload no longer matches its schema.
- **`retry`** — move a dead-lettered task back to pending with a fresh attempt count (`attempts: 0`, retry/eligible timestamps cleared); return a `QueueStorageRetryError` instead of throwing if the move fails.
- **`remove`** — permanently delete one dead-lettered task; likewise return `QueueStorageRemoveError` on failure.

To type a custom backend against a task list, wrap it with `Queue.storage.define(tasks, storage)` (the `MemoryQueueStorage`/`FlakyQueueStorage` classes are also exported for reference/extending).

## 👷 Workers and clients

A queue is usually split across processes: a **worker** runs `queue.handle(...)` forever, while **clients** (another process, a page, a cron job…) only call `queue.send(...)`. Both sides are built from the *same* task declarations and point at the *same* storage — so what a client may send is exactly what the worker's handlers receive. Start the worker first; clients can come and go freely.

Runnable versions: [`examples/worker/sqlite`](../../examples/worker/sqlite) (Node, SQLite file shared by two processes) and [`examples/worker/web`](../../examples/worker/web) (browser page + Web Worker, shared IndexedDB).

The Node worker example's entry point doubles as a small CLI for piloting the queue — see its [documentation](../../examples/worker/sqlite/README.md#worker-cli).

## 🧪 Examples

| Example                                          | Description                                                |
| ------------------------------------------------ | ---------------------------------------------------------- |
| [`examples/simple`](../../examples/simple)           | Single process, in-memory storage                          |
| [`examples/sqlite`](../../examples/sqlite)           | Single process, persistent SQLite storage                  |
| [`examples/worker/sqlite`](../../examples/worker/sqlite) | Worker + client processes over a shared SQLite file                |
| [`examples/worker/web`](../../examples/worker/web)       | Browser page + Web Worker over shared IndexedDB            |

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
