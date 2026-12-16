import { randomUUID } from "node:crypto";
import * as Queue from "@aminnairi/queue";
import * as SQLite from "@aminnairi/queue-sqlite";
import { pickRandom } from "./lib/random";
import { tasks } from "./tasks";

// 1. Define the storage shared with the worker
const storage = SQLite.create("./queue.sqlite", tasks);

// 2. Define the queue (the client never handles tasks, it only sends them)
const queue = Queue.create({
  storage,
  tasks,
});

const recipients = [
  "customer@domain.com",
  "alice@example.com",
  "bob@example.com",
  "carol@example.com",
  "david@example.com",
] as const;

const emailTemplates = [
  {
    from: "amin@nairi.software",
    subject: "Registration",
    body: "Thanks for signing up!",
  },
  {
    from: "noreply@nairi.software",
    subject: "Welcome",
    body: "Welcome aboard! Your account is ready.",
  },
  {
    from: "billing@nairi.software",
    subject: "Your receipt",
    body: "Thanks for your purchase. Your receipt is attached.",
  },
  {
    from: "support@nairi.software",
    subject: "We received your message",
    body: "Thanks for contacting us, we will get back to you shortly.",
  },
] as const;

// 3. Send a few tasks, then exit
const sendEmail = async () => {
  const template = pickRandom(emailTemplates);
  const to = pickRandom(recipients);

  const error = await queue.send("email", {
    ...template,
    to,
  });

  if (error instanceof Error) {
    console.error(`[client] Error while sending the email: ${error.reason}`);
  } else {
    console.log(`[client] Email queued to ${to} from ${template.from}`);
  }
};

const sendInvoice = async () => {
  const id = randomUUID();
  const amount = Number((Math.random() * 1000).toFixed(2));

  const error = await queue.send("invoice", {
    amount,
    id,
  });

  if (error instanceof Error) {
    console.error(`[client] Error while sending the invoice: ${error.reason}`);
  } else {
    console.log(`[client] Invoice ${id} queued`);
  }
};

await sendEmail();
await sendInvoice();
await sendEmail();
