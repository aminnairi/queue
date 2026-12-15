import * as Queue from "@aminnairi/queue";
import { tasks } from "./tasks";

// 1. Define the storage shared with the client
const storage = Queue.storage.sqlite.create("./queue.sqlite", tasks);

// 2. Define the queue (the worker never sends tasks, it only handles them)
const queue = Queue.create({
  storage,
  tasks,
});

// 3. Handle all tasks sent by clients
const handler = queue.handle({
  email: async (email) => {
    console.log(`[worker] Sending email (${JSON.stringify(email)})`);
  },
  invoice: async (invoice) => {
    console.log(`[worker] Sending invoice (${JSON.stringify(invoice)})...`);
  },
});

// 4. Report handler/storage errors
for await (const error of handler) {
  if (error instanceof Error) {
    switch (error.name) {
      case "QueueStorageFindError":
        console.error(`[worker] Error while handling task (${JSON.stringify(error.task)}): ${error.reason}`);
        break;

      default:
        console.error(`[worker] There has been an unknown error: ${error.message}`);
        break;
    }

    continue;
  }

  console.log(`[worker] Task succeeded`);
}
