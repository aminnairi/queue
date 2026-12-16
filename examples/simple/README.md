# Simple example

The smallest possible queue: a **single process** with the default **in-memory storage** — no database, no configuration.

The entry point ([`src/index.ts`](./src/index.ts)) declares two tasks (`email` and `invoice`), handles them with `queue.handle(...)`, and sends new tasks on an interval. Handlers just log what they received. Everything lives in memory, so queued tasks disappear when the process exits.

## Run it

```bash
npm run build -w @aminnairi/queue-examples-simple
npm run start -w @aminnairi/queue-examples-simple
```

Use `npm run dev -w @aminnairi/queue-examples-simple` to rebuild on change instead.

## Learn more

See the [`@aminnairi/queue` documentation](../../packages/queue/README.md) for how tasks, payloads, and handlers work.
