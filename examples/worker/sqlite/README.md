# Worker example (SQLite)

A queue split across **two processes** over a shared SQLite file ([`@aminnairi/queue-sqlite`](../../../packages/sqlite/README.md), Node.js only):

- **Worker** ([`src/worker.ts`](./src/worker.ts)) runs `queue.handle(...)` forever and processes tasks as they arrive.
- **Client** ([`src/client.ts`](./src/client.ts)) only sends tasks (`queue.send(...)`) — with randomized recipients and invoice IDs — then exits.

Both sides share the same task declarations ([`src/tasks.ts`](./src/tasks.ts)) and the same `./queue.sqlite` file, so what the client may send is exactly what the worker's handlers receive. Start the worker first; clients can come and go freely.

## Run it

```bash
npm run build -w @aminnairi/queue-examples-worker-sqlite

# Worker and client together:
npm run start -w @aminnairi/queue-examples-worker-sqlite

# …or separately, in two terminals:
npm run start:worker -w @aminnairi/queue-examples-worker-sqlite
npm run start:client -w @aminnairi/queue-examples-worker-sqlite
```

Use `npm run dev -w @aminnairi/queue-examples-worker-sqlite` to rebuild on change instead.

## 👷 Worker CLI

The worker's entry point doubles as a small CLI for piloting the queue. It reads the same `./queue.sqlite` file, so it can be run while the worker is processing tasks. Run these from this directory (after building):

| Command                                        | Effect                        |
| ---------------------------------------------- | ----------------------------- |
| `npm run worker:list`                          | List pending tasks            |
| `npm run worker:failed`                        | List dead-lettered tasks      |
| `npm run worker:retry -- <id>` / `-- all`      | Requeue one / every failed task |
| `npm run worker:remove -- <id>`                | Delete one failed task        |

With no command, the worker handles tasks forever. Unknown commands print a usage message and exit with code 1:

```text
Usage: worker [list|failed|retry <id>|retry all|remove <id>]
```

`list` and `failed` print a table of tasks (id, name, payload, attempts, and the relevant timestamp) followed by a summary count.

## Learn more

See the [`@aminnairi/queue` documentation](../../../packages/queue/README.md) and the [`@aminnairi/queue-sqlite` documentation](../../../packages/sqlite/README.md).
