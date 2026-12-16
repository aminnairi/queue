import { describe, expect, test } from "vitest";
import * as Queue from "./index";

describe("public API", () => {
  test("exposes the payload, storage and queue namespaces", () => {
    expect(Queue.payload.string).toBeTypeOf("function");
    expect(Queue.payload.number).toBeTypeOf("function");
    expect(Queue.payload.object).toBeTypeOf("function");
    expect(Queue.storage.memory).toBeTypeOf("function");
    expect(Queue.storage.flaky).toBeTypeOf("function");
    expect(Queue.storage.sqlite.create).toBeTypeOf("function");
    expect(Queue.storage.indexedDB.create).toBeTypeOf("function");
    expect(Queue.storage.MemoryQueueStorage).toBeTypeOf("function");
    expect(Queue.storage.FlakyQueueStorage).toBeTypeOf("function");
    expect(Queue.storage.QueueStorageFindError).toBeTypeOf("function");
    expect(Queue.storage.QueueStorageSendError).toBeTypeOf("function");
    expect(Queue.create).toBeTypeOf("function");
    expect(Queue.task).toBeTypeOf("function");
    expect(Queue.TaskHandleError).toBeTypeOf("function");
  });

  test("queues and handles a task end to end with the default storage", async () => {
    const queue = Queue.create({
      tasks: [
        Queue.task({
          name: "user-registered",
          payload: Queue.payload.object({
            email: Queue.payload.string(),
          }),
        }),
      ],
      intervalMilliseconds: 0,
    });

    await queue.send("user-registered", { email: "user@domain.com" });

    const handled: Array<string> = [];
    const handler = queue.handle({
      "user-registered": async ({ email }) => {
        handled.push(email);
      },
    });

    const step = await handler.next();
    await handler.return(undefined);

    expect(step.value).toBeUndefined();
    expect(handled).toEqual(["user@domain.com"]);
  });
});
