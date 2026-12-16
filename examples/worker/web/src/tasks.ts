import * as Queue from "@aminnairi/queue";

export const tasks = [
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
];
