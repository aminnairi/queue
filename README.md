# @aminnairi/queue

> **Plateform‑agnostic queue system** – a tiny, type‑safe queue that can be used in Node, browser or any JavaScript runtime.

## 📦 Install

```bash
npm i @aminnairi/queue
```

## 🚀 Usage Examples

### Basic usage

```ts
import { defineQueue } from "@aminnairi/queue";

interface Task {
  kind: "user-registered";
  payload: { email: string };
}

const { queue, start, stop } = defineQueue<Task>({
  onTask: async (task) => {
    console.log(`Handling task ${task.kind}`);
    // …do real work here…
  },
});

// Add a task
queue({
  kind: "user-registered",
  payload: { email: "user@domain.com" },
});

// Start processing
start();

// Stop after 10 s (just for demo)
setTimeout(stop, 10_000);
```

### Handling retries

```ts
import { defineQueue } from "@aminnairi/queue";

interface Task {
  kind: "user-registered";
  payload: { email: string };
}

const { queue } = defineQueue<Task>({
  onTask: async (task) => {
    if (Math.random() > 0.5) {
      // Simulate a failure on the first two attempts
      throw new Error("Transient error");
    }

    console.log("Task succeeded after retries");
  },
  onRetry: async (task, error, attempts) => {
    console.warn(`Retry ${attempts} for task ${task.kind}: ${error}`);
  },
});
```

### Handling errors (dead‑letter)

```ts
import { defineQueue } from "@aminnairi/queue";

interface Task {
  kind: "user-registered";
  payload: { email: string };
}

const { queue } = defineQueue<Task>({
  onTask: async () => {
    throw new Error("Permanent failure");
  },
  onFail: async (task, error, attempts) => {
    console.error(
      `Task ${task.kind} failed after ${attempts} attempts: ${error}`,
    );
    // e.g., alert the user
  },
});
```

### Using custom storage (default memory storage)

```ts
import { MemoryQueueStorage, defineQueue } from "@aminnairi/queue";

interface Task {
  kind: "user-registered";
  payload: { email: string };
}

const storage = new MemoryQueueStorage<Task>();

const { queue, start } = defineQueue<Task>({
  storage,
  onTask: async (task) => {
    console.log(`Processing ${task.kind} from custom storage`);
  },
});
```

## 📄 License

See [`LICENSE`](./LICENSE).
