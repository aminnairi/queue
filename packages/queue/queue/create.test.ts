import { describe, expect, test, vi } from "vitest";
import { number, object, string } from "../payload";
import { QueueStorageFindError, QueueStorageParseError, QueueStorageRemoveError, QueueStorageRetryError, type QueuedTask, type QueueStorage } from "../storage";
import { TaskHandleError, create, type TaskHandlers } from "./create";
import { task } from "./task";

const tasks = [
  task({
    name: "email",
    payload: object({ to: string() }),
  }),
  task({
    name: "invoice",
    payload: object({ id: string(), amount: number() }),
  }),
];

type Tasks = typeof tasks[number];
type AnyQueuedTask = QueuedTask<Tasks>;

function stubStorage(findResults: Array<AnyQueuedTask | QueueStorageFindError | QueueStorageParseError | undefined>) {
  const storage: QueueStorage<Tasks> = {
    find: vi.fn(async () => findResults.shift()),
    send: vi.fn(async () => undefined),
    processed: vi.fn(async () => undefined),
    retried: vi.fn(async () => undefined),
    failed: vi.fn(async () => [] as Array<AnyQueuedTask>),
    list: vi.fn(async () => [] as Array<AnyQueuedTask>),
    retry: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
  };

  return storage;
}

describe("create()", () => {
  test("uses the in-memory storage and the default interval when none is given", async () => {
    const queue = create({ tasks });

    await queue.send("email", { to: "user@domain.com" });
    await queue.send("invoice", { id: "1", amount: 12.5 });

    const handled: Array<string> = [];
    const handler = queue.handle({
      email: async ({ to }) => {
        handled.push(to);
      },
      invoice: async ({ id }) => {
        handled.push(id);
      },
    });

    const first = await handler.next();
    const second = await handler.next();
    await handler.return(undefined);

    expect(first.done).toBe(false);
    expect(second.done).toBe(false);
    expect(handled).toEqual(["user@domain.com", "1"]);
  });

  test("waits and retries when find() returns nothing, then handles the task", async () => {
    const storage = stubStorage([
      undefined,
      { id: "invoice-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "invoice", payload: { id: "1", amount: 42 } },
      { id: "email-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } },
    ]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    const handled: Array<unknown> = [];
    const handler = queue.handle({
      email: async () => {},
      invoice: async (invoice) => {
        handled.push(invoice);
      },
    });

    await handler.next();
    await handler.next();
    await handler.return(undefined);

    expect(storage.find).toHaveBeenCalledTimes(3);
    expect(handled).toEqual([{ id: "1", amount: 42 }]);
    expect(storage.processed).toHaveBeenCalledWith({ id: "invoice-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "invoice", payload: { id: "1", amount: 42 } });
  });

  test("yields find errors and keeps polling", async () => {
    const failedTask: AnyQueuedTask = { id: "email-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } };
    const error = new QueueStorageFindError(failedTask, "storage unavailable");
    const storage = stubStorage([error, failedTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    const handlers: TaskHandlers<Tasks> = {
      email: async () => {},
      invoice: async () => {},
    };
    const handler = queue.handle(handlers);

    const first = await handler.next();
    const second = await handler.next();
    await handler.return(undefined);

    expect(first.value).toBe(error);
    expect(second.value).toBeUndefined();
  });

  test("yields parse errors and keeps polling", async () => {
    const error = new QueueStorageParseError("corrupt-id", "payload does not match schema");
    const storage = stubStorage([error]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    const handler = queue.handle({ email: async () => {}, invoice: async () => {} });
    const first = await handler.next();
    await handler.return(undefined);

    expect(first.value).toBe(error);
    expect(storage.processed).not.toHaveBeenCalled();
    expect(storage.retried).not.toHaveBeenCalled();
  });

  test("yields a TaskHandleError returned by the handler and retries the task via storage", async () => {
    const emailTask = { id: "email-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } } as const;
    const storage = stubStorage([emailTask, emailTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0, backoffMilliseconds: 0 });
    const failure = new TaskHandleError("could not send");

    let calls = 0;
    const handler = queue.handle({
      email: async () => (calls++ === 0 ? failure : undefined),
      invoice: async () => {},
    });

    const first = await handler.next();
    const second = await handler.next();
    await handler.return(undefined);

    expect(first.value).toBe(failure);
    expect(second.value).toBeUndefined();
    expect(storage.retried).toHaveBeenCalledTimes(1);
    expect(storage.retried).toHaveBeenCalledWith(emailTask, 3, 0, 0);
    expect(storage.processed).toHaveBeenCalledTimes(1);
  });

  test("forwards the attempts, backoffMilliseconds and jitterMilliseconds options from create() to storage.retried()", async () => {
    const emailTask = { id: "email-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } } as const;
    const storage = stubStorage([emailTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0, attempts: 5, backoffMilliseconds: 250, jitterMilliseconds: 100 });

    let calls = 0;
    const handler = queue.handle({
      email: async () => {
        calls += 1;
        return new TaskHandleError("could not send");
      },
      invoice: async () => {},
    });

    const step = await handler.next();
    await handler.return(undefined);

    expect((step.value as TaskHandleError).message).toBe("could not send");
    expect(calls).toBe(1);
    expect(storage.retried).toHaveBeenCalledWith(emailTask, 5, 250, 100);
    expect(storage.processed).not.toHaveBeenCalled();
  });

  test("yields handler exceptions as TaskHandleError instead of throwing, retrying each claim", async () => {
    const emailTask = { id: "email-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } } as const;
    const storage = stubStorage([emailTask, emailTask, emailTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0, backoffMilliseconds: 0 });
    const thrown = new TaskHandleError("already a handle error");

    const failures: Array<unknown> = [new Error("smtp down"), thrown, "plain string failure"];
    let attempts = 0;

    const handler = queue.handle({
      email: async () => {
        throw failures[attempts++];
      },
      invoice: async () => {},
    });

    const first = await handler.next();
    const second = await handler.next();
    const third = await handler.next();
    await handler.return(undefined);

    expect(first.value).toBeInstanceOf(TaskHandleError);
    expect((first.value as TaskHandleError).message).toBe("smtp down");
    expect(second.value).toBe(thrown);
    expect(third.value).toBeInstanceOf(TaskHandleError);
    expect((third.value as TaskHandleError).message).toBe("plain string failure");
    expect(storage.retried).toHaveBeenCalledTimes(3);
    expect(storage.processed).not.toHaveBeenCalled();
  });

});

describe("failed task management", () => {
  const failedTask: AnyQueuedTask = { id: "failed-id", attempts: 3, retriedAt: 123, failedAt: 456, eligibleAt: 789, name: "email", payload: { to: "user@domain.com" } };
  const otherFailedTask: AnyQueuedTask = { id: "other-failed-id", attempts: 3, retriedAt: 123, failedAt: 457, eligibleAt: 790, name: "email", payload: { to: "other@domain.com" } };

  test("failed() lists the dead-lettered tasks from storage", async () => {
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask, otherFailedTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.failed()).resolves.toEqual([failedTask, otherFailedTask]);
  });

  test("list() returns the pending tasks from storage", async () => {
    const storage = stubStorage([]);
    storage.list = vi.fn(async () => [failedTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.list()).resolves.toEqual([failedTask]);
  });

  test("retry({id}) requeues the matching failed task via storage.retry and resolves void", async () => {
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.retry({ id: "failed-id" })).resolves.toBeUndefined();
    expect(storage.retry).toHaveBeenCalledWith(failedTask);
  });

  test("retry({id}) returns the error encountered by storage.retry instead of throwing", async () => {
    const failure = new QueueStorageRetryError("database is locked");
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask]);
    storage.retry = vi.fn(async () => failure);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.retry({ id: "failed-id" })).resolves.toBe(failure);
  });

  test("retry({id}) resolves void and does not call storage.retry when nothing matches", async () => {
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.retry({ id: "missing-id" })).resolves.toBeUndefined();
    expect(storage.retry).not.toHaveBeenCalled();
  });

  test("retryAll() retries every failed task and resolves void", async () => {
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask, otherFailedTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.retryAll()).resolves.toBeUndefined();
    expect(storage.retry).toHaveBeenCalledTimes(2);
    expect(storage.retry).toHaveBeenCalledWith(failedTask);
    expect(storage.retry).toHaveBeenCalledWith(otherFailedTask);
  });

  test("retryAll() returns the first error encountered by storage.retry and stops there", async () => {
    const failure = new QueueStorageRetryError("database is locked");
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask, otherFailedTask]);
    storage.retry = vi.fn(async () => failure);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.retryAll()).resolves.toBe(failure);
    expect(storage.retry).toHaveBeenCalledTimes(1);
    expect(storage.retry).toHaveBeenCalledWith(failedTask);
  });

  test("retryAll() resolves void when there are no failed tasks", async () => {
    const storage = stubStorage([]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.retryAll()).resolves.toBeUndefined();
    expect(storage.retry).not.toHaveBeenCalled();
  });

  test("remove({id}) removes exactly the matching failed task via storage.remove and resolves void", async () => {
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask, otherFailedTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.remove({ id: "other-failed-id" })).resolves.toBeUndefined();
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).toHaveBeenCalledWith(otherFailedTask);
  });

  test("remove({id}) returns the error encountered by storage.remove instead of throwing", async () => {
    const failure = new QueueStorageRemoveError("database is locked");
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask]);
    storage.remove = vi.fn(async () => failure);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.remove({ id: "failed-id" })).resolves.toBe(failure);
  });

  test("remove({id}) resolves void and does not call storage.remove when nothing matches", async () => {
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => [failedTask]);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.remove({ id: "missing-id" })).resolves.toBeUndefined();
    expect(storage.remove).not.toHaveBeenCalled();
  });
});

describe("parse errors from failed()", () => {
  test("retry({id}) returns the parse error instead of throwing", async () => {
    const failure = new QueueStorageParseError("corrupt-id", "payload does not match schema");
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => failure);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.retry({ id: "x" })).resolves.toBe(failure);
    expect(storage.retry).not.toHaveBeenCalled();
  });

  test("retryAll() returns the parse error instead of throwing", async () => {
    const failure = new QueueStorageParseError("corrupt-id", "payload does not match schema");
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => failure);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.retryAll()).resolves.toBe(failure);
    expect(storage.retry).not.toHaveBeenCalled();
  });

  test("remove({id}) returns the parse error instead of throwing", async () => {
    const failure = new QueueStorageParseError("corrupt-id", "payload does not match schema");
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => failure);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.remove({ id: "x" })).resolves.toBe(failure);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  test("failed() and list() surface storage parse errors as values", async () => {
    const failure = new QueueStorageParseError("corrupt-id", "payload does not match schema");
    const storage = stubStorage([]);
    storage.failed = vi.fn(async () => failure);
    storage.list = vi.fn(async () => failure);
    const queue = create({ tasks, storage, intervalMilliseconds: 0 });

    await expect(queue.failed()).resolves.toBe(failure);
    await expect(queue.list()).resolves.toBe(failure);
  });
});

describe("TaskHandleError", () => {
  test("is an Error carrying the given message", () => {
    const error = new TaskHandleError("could not send");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("TaskHandleError");
    expect(error.message).toBe("could not send");
  });
});
