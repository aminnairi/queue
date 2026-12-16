import * as Queue from "@aminnairi/queue";
import * as SQLite from "@aminnairi/queue-sqlite";
import { tasks } from "./tasks";

// 1. Define the storage shared with the worker
const storage = SQLite.create("./queue.sqlite", tasks);

// 2. Define the queue (the client never handles tasks, it only sends them)
const queue = Queue.create({
  storage,
  tasks,
});

// 3. Send a few tasks, then exit
const sendEmail = async () => {
  const error = await queue.send("email", {
    body: "Thanks for signing up!",
    from: "amin@nairi.software",
    subject: "Registration",
    to: "customer@domain.com",
  });

  if (error instanceof Error) {
    console.error(`[client] Error while sending the email: ${error.reason}`);
  } else {
    console.log(`[client] Email queued`);
  }
};

const sendInvoice = async () => {
  const error = await queue.send("invoice", {
    amount: 123.45,
    id: "7b87b861-b80f-49e6-91eb-6ce30f23cb99",
  });

  if (error instanceof Error) {
    console.error(`[client] Error while sending the invoice: ${error.reason}`);
  } else {
    console.log(`[client] Invoice queued`);
  }
};

await sendEmail();
await sendInvoice();
await sendEmail();
