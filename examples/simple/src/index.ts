import * as Queue from "@aminnairi/queue";

// 1. Define the queue
const queue = Queue.create({
  tasks: [
    Queue.task({
      name: "email",
      payload: Queue.payload.object({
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
  ],
});

// 2. Handle all tasks sent
const handler = queue.handle({
  email: async (email) => {
    console.log(`Sending registration email (${JSON.stringify(email)})`);
  },
  invoice: async (invoice) => {
    console.log(`Sending invoice (${JSON.stringify(invoice)})...`);
  }
});

// 3. Send the tasks
setInterval(async () => {
  if (Math.random() > 0.5) {
    const error = await queue.send("email", {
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
    id: "7b87b861-b80f-49e6-91eb-6ce30f23cb99",
  });

  if (error instanceof Error) {
    console.error(`Error while sending the invoice: ${error.reason}`);
  }
}, 3000);

// 4. Handle any handler errors
for await (const error of handler) {
  if (error instanceof Error) {
    switch (error.name) {
      case "QueueStorageFindError":
        console.error(`There has been an error while handling task (${JSON.stringify(error.task)}): ${error.reason}`);
        break;

      default:
        console.error(`There has been an unknown error: ${error.message}`);
        break;

    }

    continue;
  }

  console.log(`Task succeeded`);
}
