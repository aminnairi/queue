import * as Queue from "@aminnairi/queue";
import * as IndexedDB from "@aminnairi/queue-indexeddb";
import { tasks } from "./tasks";
import type { WorkerMessage } from "./worker";

const logElement = document.querySelector<HTMLUListElement>("#log");

function log(message: string) {
  const item = document.createElement("li");
  item.textContent = message;
  logElement?.appendChild(item);
}

// 1. Start the web worker that will handle the tasks
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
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
const recipients = [
  "customer@domain.com",
  "alice@example.com",
  "bob@example.com",
  "carol@example.com",
  "dave@example.com",
];

setInterval(async () => {
  if (Math.random() > 0.5) {
    const recipient = recipients[Math.floor(Math.random() * recipients.length)]!;
    const error = await queue.send("email", {
      body: "Thanks for signing up!",
      from: "amin@nairi.software",
      subject: "Registration",
      to: recipient,
    });

    if (error instanceof Error) {
      log(`[client] Error while sending the email: ${error.reason}`);
    } else {
      log(`[client] Email to ${recipient} queued`);
    }

    return;
  }

  const invoiceId = crypto.randomUUID();
  const error = await queue.send("invoice", {
    amount: 123.45,
    id: invoiceId,
  });

  if (error instanceof Error) {
    log(`[client] Error while sending the invoice: ${error.reason}`);
  } else {
    log(`[client] Invoice ${invoiceId} queued`);
  }
}, 3000);
