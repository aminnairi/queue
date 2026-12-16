import * as Queue from "@aminnairi/queue";
import * as SQLite from "@aminnairi/queue-sqlite";
import { randomUUID } from "node:crypto";

// 1. Define a tasks
const tasks = [
  Queue.task({
    name: "email",
    payload: Queue.payload.object({
      id: Queue.payload.string(),
      from: Queue.payload.string(),
      to: Queue.payload.string(),
      subject: Queue.payload.string(),
      body: Queue.payload.string(),
    }),
  }),
  Queue.task({
    name: "invoice",
    payload: Queue.payload.object({
      id: Queue.payload.string(),
      amount: Queue.payload.number(),
    }),
  }),
];

// 2. Define the storage
const storage = SQLite.create(":memory:", tasks);

// 3. Define the queue
const queue = Queue.create({
  storage,
  tasks,
});

// 4. Handle all tasks sent
const handler = queue.handle({
  email: async (email) => {
    console.log(`Sending registration email (${JSON.stringify(email)})`);
  },
  invoice: async (invoice) => {
    console.log(`Sending invoice (${JSON.stringify(invoice)})...`);
  },
});

// 5. Send the tasks
setInterval(async () => {
  if (Math.random() > 0.5) {
    const error = await queue.send("email", {
      id: randomUUID(),
      body: "Thanks for signing up!",
      from: "amin@nairi.software",
      subject: "Registration",
      to: "customer@domain.com",
    });

    if (error instanceof Error) {
      console.error(`Error while sending a new task: ${error.reason}`);
    }

    return;
  }

  const error = await queue.send("invoice", {
    amount: 123.45,
    id: randomUUID(),
  });

  if (error instanceof Error) {
    console.error(`Error while sending the invoice: ${error.reason}`);
  }
}, 3000);

// 6. Handle any handler errors
for await (const error of handler) {
  if (error instanceof Error) {
    switch (error.name) {
      case "QueueStorageFindError":
        console.error(
          `There has been an error while handling task (${JSON.stringify(error.task)}): ${error.reason}`,
        );
        break;

      default:
        console.error(`There has been an unknown error: ${error.message}`);
        break;
    }

    continue;
  }

  console.log(`Task succeeded`);
}
