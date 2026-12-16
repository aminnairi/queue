# @aminnairi/queue

[![continuous-integration](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml/badge.svg)](https://github.com/aminnairi/queue/actions/workflows/continuous-integration.yaml)

**Declare a task once, then send it, store it, and handle it, fully type-checked, on any platform with any database.**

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
    console.log(`Sending email to ${email.to}`);
  },
  invoice: async (invoice) => {
    console.log(`Sending invoice ${invoice.id}...`);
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
import * as SQLite from "@aminnairi/queue-sqlite";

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
//    from the separate @aminnairi/queue-sqlite package
const storage = SQLite.create("./queue.sqlite", tasks);

// 3. Define the queue with this storage
const queue = Queue.create({ storage, tasks });

// 4. Handle and send tasks exactly as with the default storage
const handler = queue.handle({
  email: async (email) => {
    console.log(`Sending email to ${email.to}`);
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

`handle` polls the storage for the next task, waiting
`intervalMilliseconds` between two polls (and after every handled
task). It defaults to `1000` milliseconds (1 second):

```ts
const queue = Queue.create({
  tasks,
  intervalMilliseconds: 5000, // poll every 5 seconds
});
```

### Retries and dead-lettering (`attempts`)

When a handler fails — by returning a `TaskHandleError` or by throwing —
the failure is yielded and the task is **scheduled for a later retry**:
its `attempts` counter is incremented, `retriedAt` is stamped, and it
only becomes claimable again once its `eligibleAt` time has passed, in
fair order with the other waiting tasks. The worker slot is *not*
blocked while it waits. Once its attempts reach the configured
threshold it is instead parked in the dead-letter storage (the
`failed_tasks` table for SQLite), with `failedAt` stamped.

Both sides of this are configured on `Queue.create(...)`:

- `attempts` — the total number of times the handler runs before the
  task is dead-lettered. Defaults to `3`.
- `backoffMilliseconds` — the base retry delay, in milliseconds. After
  a failure the task becomes eligible again after
  `backoffMilliseconds * attempts ** 2` (attempts after increment):
  with the default `1000`, the first retry is scheduled 1s later, the
  next 4s later, and so on. Defaults to `1000`.
- `jitterMilliseconds` — an extra random delay, drawn uniformly from
  `[0, jitterMilliseconds]` and added to that schedule, so tasks that
  failed together do not all become eligible at the same instant.
  Defaults to `0` (no jitter).

```ts
const queue = Queue.create({
  tasks,
  attempts: 5, // dead-letter a task after 5 failed attempts
  backoffMilliseconds: 1000, // retry scheduling: 1s, 4s, 9s, 16s after failures
  jitterMilliseconds: 1000, // plus up to 1s of random spread per retry
});
```

Dead-lettered tasks can be inspected and managed through the queue
itself: `queue.failed()` lists them, `queue.retry({ id })` /
`queue.retryAll()` requeue them with a fresh attempt count, and
`queue.remove({ id })` deletes one permanently (the worker example
exposes the same operations as CLI commands).

## 📄 Defining tasks and payloads

Every queue is built from a list of tasks created with `Queue.task(...)`.
Each task has a unique `name` and a `payload` schema built from the
payload builders under `Queue.payload`:

| Builder                         | Inferred TypeScript type |
| ------------------------------- | ------------------------ |
| `Queue.payload.string()`        | `string`                 |
| `Queue.payload.number()`        | `number`                 |
| `Queue.payload.boolean()`       | `boolean`                |
| `Queue.payload.nullable()`      | `null`                   |
| `Queue.payload.optional()`      | `undefined`              |
| `Queue.payload.array(item)`     | `Array<Infer<item>>`     |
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
  retried(task: QueuedTask<T>, attempts: number, backoffMilliseconds: number, jitterMilliseconds: number): Promise<void>;
  failed(): Promise<Array<QueuedTask<T>>>;
  list(): Promise<Array<QueuedTask<T>>>;
  retry(task: QueuedTask<T>): Promise<void | QueueStorageRetryError>;
  remove(task: QueuedTask<T>): Promise<void | QueueStorageRemoveError>;
}
```

- `send` enqueues a task (or returns a `QueueStorageSendError`). Every
  queued task carries a unique `id`, generated with
  `crypto.randomUUID()` when sent through `queue.send(...)`, so
  several pending tasks can share the same name.
- `find` dequeues the next task, returns `undefined` when the queue is
  empty, or a `QueueStorageFindError` (carrying the task and a `reason`)
  when retrieval fails.
- `processed` is called by `queue.handle(...)` after a handler completes
  successfully, so the storage can delete the task or record when it was
  handled.
- `list` returns every pending task, in the order `find` would claim
  them; `failed` lists every dead-lettered task; `retry` requeues one with a
  fresh attempt count and returns a `QueueStorageRetryError` if the
  storage fails to move it (otherwise `void`); `remove` permanently
  deletes one and likewise returns a `QueueStorageRemoveError` on
  failure (otherwise `void`). They back the `queue.failed()`, `queue.list()`,
  `queue.retry({ id })`, `queue.retryAll()`, and `queue.remove({ id })`
  functions (there is intentionally no bulk-remove). `queue.retryAll()`
  likewise returns `void`, or the first `QueueStorageRetryError`
  encountered (stopping there).
- `retried` is called by `handle` when a handler fails (returns a
  `TaskHandleError` or throws): it increments `attempts`, stamps
  `retriedAt`, and schedules the next eligibility at
  `retriedAt + backoffMilliseconds * attempts ** 2 + jitter`, where the
  jitter is drawn uniformly from `[0, jitterMilliseconds]`. Once attempts reach
  the `attempts` threshold it parks the task in the dead-letter storage
  — the `failed_tasks` table for SQLite — with `failedAt` stamped.

Errors are **returned as values**, not thrown — always check for
`instanceof Error` after `send`, and inside the `handle` loop.

### Built-in backends

| Backend                            | Factory                                     | Notes                                                                 |
| ---------------------------------- | ------------------------------------------- | --------------------------------------------------------------------- |
| In-memory (default)                | `Queue.storage.memory(tasks)`               | Used automatically when no `storage` is given to `Queue.create`.     |
| SQLite (Node.js) — `@aminnairi/queue-sqlite` | `SQLite.create(path, tasks)`  | Persistent JSON rows in a `tasks` table; `":memory:"` can be used for quick tests or demos. |
| IndexedDB (browser & Web Workers) — `@aminnairi/queue-indexeddb` | `IndexedDB.create(name, tasks)` | Transactional object stores (`tasks` + `failed_tasks`) in the browser, usable from workers; atomic claims across tabs/workers. |
| Flaky (testing/demo)               | `Queue.storage.flaky(tasks)`                | Randomly fails `find` with a `QueueStorageFindError`.                |

The classes `MemoryQueueStorage` and `FlakyQueueStorage` are exported as
well, and `Queue.storage.define(tasks, storage)` types a custom backend
against a task list:

```ts
const storage = Queue.storage.define(tasks, {
  find: async () => undefined,
  send: async () => {},
  processed: async () => {},
  retried: async () => {},
  failed: async () => [],
  list: async () => [],
  retry: async () => {},
  remove: async () => {},
});

const queue = Queue.create({ storage, tasks });
```

## 👷 Workers and clients

A queue is typically used by **two kinds of processes** sharing the same
storage:

- a **worker**, which runs `queue.handle({...})` forever and processes
  every task it finds;
- one or more **clients**, which only call `queue.send(name, payload)` —
  possibly from a completely different process, machine, or runtime.

Both sides build the queue from the **same task declarations** and point
at the **same storage**, so the types checked when a client sends a task
are exactly the types the worker's handlers receive. With SQLite storage,
the shared storage is simply a database file both processes open:

```ts
// tasks.ts — shared by the worker and every client
import * as Queue from "@aminnairi/queue";

export const tasks = [
  Queue.task({
    name: "email",
    payload: Queue.payload.object({
      from: Queue.payload.string(),
      to: Queue.payload.string(),
      subject: Queue.payload.string(),
      body: Queue.payload.string(),
    }),
  }),
];
```

```ts
// worker.ts — runs indefinitely, handles every task
import * as Queue from "@aminnairi/queue";
import * as SQLite from "@aminnairi/queue-sqlite";
import { tasks } from "./tasks";

const storage = SQLite.create("./queue.sqlite", tasks);
const queue = Queue.create({ storage, tasks });

const handler = queue.handle({
  email: async (email) => {
    console.log(`Sending email to ${email.to}`);
  },
});

for await (const error of handler) {
  if (error instanceof Error) {
    console.error(error);
  }
}
```

```ts
// client.ts — sends tasks and exits; no handlers involved
import * as Queue from "@aminnairi/queue";
import * as SQLite from "@aminnairi/queue-sqlite";
import { tasks } from "./tasks";

const storage = SQLite.create("./queue.sqlite", tasks);
const queue = Queue.create({ storage, tasks });

const error = await queue.send("email", {
  body: "Thanks for signing up!",
  from: "amin@nairi.software",
  subject: "Registration",
  to: "customer@domain.com",
});

if (error instanceof Error) {
  console.error(`Error while sending the email: ${error.reason}`);
}
```

Run the worker first, then any number of clients; clients can come and
go while the worker keeps draining the queue. A complete, runnable
version of this setup lives in [`examples/worker`](./examples/worker)
(`npm run build`, then `npm start` — or `npm run start:worker` and
`npm run start:client` in separate terminals).

The worker entry point also doubles as a small CLI for piloting the
queue (inspecting and replaying dead-lettered tasks), via npm scripts
that forward their argument to it:

| Command                                             | Effect                                       |
| --------------------------------------------------- | -------------------------------------------- |
| `npm run worker:list`                               | List pending tasks via `queue.list()` (with failed count) |
| `npm run worker:failed`                             | List dead-lettered (`failed_tasks`) tasks    |
| `npm run worker:retry -- <id>`                      | Requeue one failed task (fresh attempts)     |
| `npm run worker:retry -- all`                       | Requeue every failed task                    |
| `npm run worker:remove -- <id>`                     | Permanently remove one failed task           |

Run from `examples/worker/` (or with `-w @aminnairi/queue-examples-worker`).
With no argument, `worker.ts` runs the worker loop as usual.

## 🧪 Examples

Runnable examples live in [`examples/`](./examples). Each can be built
and run with its `dev` / `build` scripts (Rolldown for the Node examples,
Vite for the web-worker example):

| Example                              | Description                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------- |
| [`examples/simple`](./examples/simple)   | Single process, default in-memory storage                                   |
| [`examples/sqlite`](./examples/sqlite)   | Single process, persistent SQLite storage                                   |
| [`examples/worker`](./examples/worker)   | Separate worker and client processes sharing one SQLite storage             |
| [`examples/web-worker`](./examples/web-worker) | Browser page (client) + Web Worker sharing one IndexedDB storage      |

## 📄 License

See [`LICENSE`](./LICENSE).
