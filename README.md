# @aminnairi/queue

[![continuous-integration](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml/badge.svg)](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml)

> **Platform-agnostic queue system** – a tiny, type-safe queue that can be used
> in Node, the browser, or any JavaScript runtime.

Tasks are declared once, with a **name** and a **typed payload**, and that
single declaration drives everything else: it determines what
`queue.send(name, payload)` accepts (checked at compile time), what each
handler passed to `queue.handle({...})` receives, and what a storage backend
must persist. Storage is pluggable, too — an in-memory backend is used by
default, a SQLite backend (Node.js only) ships with the library, and custom
backends only need to implement `send` / `find`.

## 📦 Install

```bash
npm i @aminnairi/queue
```

## 🚀 Usage

### Basic usage (in-memory storage)

```ts
import * as Queue from "@aminnairi/queue";

// 1. Define the tasks accepted by the queue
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
    Queue.task({
      name: "invoice",
      payload: Queue.payload.object({
        id: Queue.payload.string(),
        amount: Queue.payload.number(),
      }),
    }),
  ],
});

// 2. Handle every task sent to the queue
const handler = queue.handle({
  email: async (email) => {
    console.log(`Sending email (${JSON.stringify(email)})`);
  },
  invoice: async (invoice) => {
    console.log(`Sending invoice (${JSON.stringify(invoice)})...`);
  },
});

// 3. Send tasks (errors are returned as values, not thrown)
const error = await queue.send("email", {
  body: "Thanks for signing up!",
  from: "amin@nairi.software",
  subject: "Registration",
  to: "customer@domain.com",
});

if (error instanceof Error) {
  console.error(`Error while sending a new task: ${error.reason}`);
}

// 4. Consume the handler errors
for await (const error of handler) {
  if (error instanceof Error) {
    console.error(error);
    continue;
  }

  console.log("Task succeeded");
}
```

> ⚠️ The `for await...of handler` loop never ends on its own: `handle`
> polls the storage forever (see [Polling interval](#polling-interval)).
> Run it in the background, or consume it with a single `next()` per task.

### Persistent storage with SQLite (Node.js)

The SQLite backend stores tasks as JSON rows in a database file, so they
survive restarts. For quick demos or tests, `":memory:"` can be passed
instead of a file path to use a transient, in-memory database:

```ts
import * as Queue from "@aminnairi/queue";

// 1. Define the tasks
const tasks = [
  Queue.task({
    name: "email",
    payload: Queue.payload.object({
      id: Queue.payload.string(),
      from: Queue.payload.string(),
      to: Queue.payload.string(),
      subject: Queue.payload.string(),
      body: Queue.payload.string(),
    }),
  }),
];

// 2. Define the storage (the same task list that defines the queue)
const storage = Queue.storage.sqlite.create("./database.sqlite", tasks);

// 3. Define the queue with this storage
const queue = Queue.create({ storage, tasks });

// 4. Handle and send tasks exactly as with the default storage
const handler = queue.handle({
  email: async (email) => {
    console.log(`Sending email (${JSON.stringify(email)})`);
  },
});

await queue.send("email", {
  id: "7b87b861-b80f-49e6-91eb-6ce30f23cb99",
  body: "Thanks for signing up!",
  from: "amin@nairi.software",
  subject: "Registration",
  to: "customer@domain.com",
});
```

> The SQLite backend relies on the built-in `node:sqlite` and
> `node:crypto` modules, so it is only available in Node.js (it is not
> bundled for the browser; see the
> [`examples/sqlite`](./examples/sqlite) example for the required
> bundler externals).

### Polling interval

`handle` polls the storage for the next task, waiting `interval` seconds
between two polls (and after every handled task). It defaults to `1`
second:

```ts
const queue = Queue.create({
  tasks,
  interval: 5, // poll every 5 seconds
});
```

## 📄 Defining tasks and payloads

Every queue is built from a list of tasks created with `Queue.task(...)`.
Each task has a unique `name` and a `payload` schema built from the
payload builders under `Queue.payload`:

| Builder                         | Inferred TypeScript type |
| ------------------------------- | ------------------------ |
| `Queue.payload.string()`        | `string`                 |
| `Queue.payload.number()`        | `number`                 |
| `Queue.payload.object({...})`   | `{ /* inferred properties */ }` |

Objects can be nested, since every property is itself a payload:

```ts
Queue.task({
  name: "user-registered",
  payload: Queue.payload.object({
    user: Queue.payload.object({
      id: Queue.payload.string(),
      age: Queue.payload.number(),
    }),
  }),
});
// handler receives: { user: { id: string; age: number } }
```

Payload schemas are **type-level only**: they shape the types accepted by
`send` and received by handlers, but no runtime validation is performed on
the payloads before they are stored or handled.

## 🗄️ Storage backends

A storage backend implements the `QueueStorage<T>` interface:

```ts
interface QueueStorage<T extends Task<string, Payload>> {
  send(task: QueuedTask<T>): Promise<void | QueueStorageSendError>;
  find(): Promise<QueuedTask<T> | QueueStorageFindError | undefined>;
  processed(task: QueuedTask<T>): Promise<void>;
}
```

- `send` enqueues a task (or returns a `QueueStorageSendError`).
- `find` dequeues the next task, returns `undefined` when the queue is
  empty, or a `QueueStorageFindError` (carrying the task and a `reason`)
  when retrieval fails.
- `processed` is called by `queue.handle(...)` after a handler completes
  successfully, so the storage can delete the task or record when it was
  handled.

Errors are **returned as values**, not thrown — always check for
`instanceof Error` after `send`, and inside the `handle` loop.

### Built-in backends

| Backend                            | Factory                                     | Notes                                                                 |
| ---------------------------------- | ------------------------------------------- | --------------------------------------------------------------------- |
| In-memory (default)                | `Queue.storage.memory(tasks)`               | Used automatically when no `storage` is given to `Queue.create`.     |
| SQLite (Node.js)                   | `Queue.storage.sqlite.create(path, tasks)`  | Persistent JSON rows in a `tasks` table; `":memory:"` can be used for quick tests or demos. |
| Flaky (testing/demo)               | `Queue.storage.flaky(tasks)`                | Randomly fails `find` with a `QueueStorageFindError`.                |

The classes `MemoryQueueStorage` and `FlakyQueueStorage` are exported as
well, and `Queue.storage.define(tasks, storage)` types a custom backend
against a task list:

```ts
const storage = Queue.storage.define(tasks, {
  find: async () => undefined,
  send: async () => {},
  processed: async () => {},
});

const queue = Queue.create({ storage, tasks });
```

## ⚠️ Current limitations

Please be aware of the behaviour of the current implementation:

- **No retries or dead-letter handling.** A task is removed from storage
  as soon as it is found by `find`, _before_ its handler runs. If the
  handler fails, the task is lost — implement retries inside your handler
  if you need them.
- **In-memory storage keeps one pending task per task name.** Tasks are
  keyed by name, so sending two tasks with the same name before handling
  overwrites the first one. Use the SQLite backend if you need several
  pending tasks with the same name.
- **No `start` / `stop`.** Processing is driven by consuming the async
  generator returned by `queue.handle(...)`, which polls indefinitely.
- **Handler errors are surfaced, not thrown.** `handle` yields whatever
  the handler returns, `void` on success; handler exceptions are not
  caught by the library.

## 🧪 Examples

Runnable examples live in [`examples/`](./examples):

- [`examples/simple`](./examples/simple) — default in-memory storage.
- [`examples/sqlite`](./examples/sqlite) — persistent SQLite storage.

Each example can be built and run with its `dev` / `build` / `start`
scripts (Rolldown).

## 📄 License

See [`LICENSE`](./LICENSE).
