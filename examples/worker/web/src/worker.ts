import * as Queue from "@aminnairi/queue";
import * as IndexedDB from "@aminnairi/queue-indexeddb";
import { tasks } from "./tasks";

export interface WorkerMessage {
  type: "log";
  message: string;
}

function log(message: string) {
  const messageData: WorkerMessage = { type: "log", message };

  postMessage(messageData);
}

// 1. Define the storage shared with the client (IndexedDB, per origin)
const storage = IndexedDB.create("queue-web-worker-example", tasks);

// 2. Define the queue (the worker never sends tasks, it only handles them)
const queue = Queue.create({
  storage,
  tasks,
});

// 3. Handle all tasks sent by the client
const handler = queue.handle({
  email: async (email) => {
    log(`Sending email to ${email.to}`);
  },
  invoice: async (invoice) => {
    log(`Sending invoice ${invoice.id}...`);
  },
});

// 4. Report handler/storage errors back to the page
for await (const error of handler) {
  if (error instanceof Error) {
    switch (error.name) {
      case "QueueStorageFindError":
        log(`Error while handling task (${JSON.stringify(error.task)}): ${error.reason}`);
        break;

      case "TaskHandleError":
        log(`Task failed: ${error.message}`);
        break;

      default:
        log(`There has been an unknown error: ${String(error)}`);
        break;
    }

    continue;
  }

  log(`Task succeeded`);
}
