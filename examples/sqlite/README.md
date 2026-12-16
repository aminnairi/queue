# SQLite example

A **single process** using the [`@aminnairi/queue-sqlite`](../../packages/sqlite/README.md) backend, so tasks are stored as JSON rows in a SQLite database file and **survive restarts** (Node.js only, via the native `node:sqlite` library).

The entry point ([`src/index.ts`](./src/index.ts)) declares two tasks (`email` and `invoice`), creates the storage with `SQLite.create(":memory:", tasks)`, handles tasks with `queue.handle(...)`, and sends new tasks on an interval. Swap `":memory:"` for a file path (e.g. `"./queue.sqlite"`) to persist tasks across restarts.

## Run it

```bash
npm run build -w @aminnairi/queue-examples-sqlite
npm run start -w @aminnairi/queue-examples-sqlite
```

Use `npm run dev -w @aminnairi/queue-examples-sqlite` to rebuild on change instead.

## Learn more

See the [`@aminnairi/queue-sqlite` documentation](../../packages/sqlite/README.md) and the [`@aminnairi/queue` documentation](../../packages/queue/README.md).
