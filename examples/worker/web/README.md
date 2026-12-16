# Worker example (Web)

A queue split across a **browser page and a Web Worker**, sharing an IndexedDB database ([`@aminnairi/queue-indexeddb`](../../../packages/indexeddb/README.md)):

- **Page / client** ([`src/client.ts`](./src/client.ts)) starts the Web Worker, sends tasks with `queue.send(...)`, and displays worker log messages in the page.
- **Worker** ([`src/worker.ts`](./src/worker.ts)) runs `queue.handle(...)` forever inside the Web Worker and reports progress back to the page with `postMessage` (`WorkerMessage`).

Both sides share the same task declarations ([`src/tasks.ts`](./src/tasks.ts)) and the same IndexedDB database (`queue-web-worker-example`, per origin), so tasks survive page reloads and claims are atomic across tabs and workers.

## Run it

```bash
npm run dev -w @aminnairi/queue-examples-worker-web
```

Then open the URL printed by Vite in your browser. To produce a static build instead:

```bash
npm run build -w @aminnairi/queue-examples-worker-web
npm run preview -w @aminnairi/queue-examples-worker-web
```

## Learn more

See the [`@aminnairi/queue` documentation](../../../packages/queue/README.md) and the [`@aminnairi/queue-indexeddb` documentation](../../../packages/indexeddb/README.md).
