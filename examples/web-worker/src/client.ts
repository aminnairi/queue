import * as Queue from "@aminnairi/queue";
import * as IndexedDB from "@aminnairi/queue-indexeddb";
import { tasks } from "./tasks";

const logElement = document.querySelector<HTMLUListElement>("#log");

function log(message: string) {
  const item = document.createElement("li");
  item.textContent = message;
  logElement?.appendChild(item);
}

// 1. Start the web worker that will handle the tasks
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
worker.onmessage = (event: MessageEvent<{ type: string; message: string }>) => {
  if (event.data.type === "log") {
    log(`[worker] ${event.data.message}`);
  }
};
log("[client] Worker started");

// 2. Define the storage shared with the worker (IndexedDB, per origin)
const storage = IndexedDB.create("queue-web-worker-example", tasks);

// 3. Define the queue (the client never handles tasks, it only sends them)
const queue = Queue.create({
  storage,
  tasks,
});

// 4. Send tasks periodically
setInterval(async () => {
  if (Math.random() > 0.5) {
    const error = await queue.send("email", {
      body: "Thanks for signing up!",
      from: "amin@nairi.software",
      subject: "Registration",
      to: "customer@domain.com",
    });

    if (error instanceof Error) {
      log(`[client] Error while sending the email: ${error.reason}`);
    } else {
      log("[client] Email queued");
    }

    return;
  }

  const error = await queue.send("invoice", {
    amount: 123.45,
    id: "7b87b861-b80f-49e6-91eb-6ce30f23cb99",
  });

  if (error instanceof Error) {
    log(`[client] Error while sending the invoice: ${error.reason}`);
  } else {
    log("[client] Invoice queued");
  }
}, 3000);
