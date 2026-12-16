import { afterEach, describe, expect, test, vi } from "vitest";
import { number, object, string } from "../payload";
import { task } from "../queue/task";
import {
  FlakyQueueStorage,
  MemoryQueueStorage,
  QueueStorageFindError,
  QueueStorageParseError,
  QueueStorageRemoveError,
  QueueStorageRetryError,
  QueueStorageSendError,
  define,
  flaky,
  memory,
  type QueuedTask,
} from "./index";
import type { QueueStorage } from "./index";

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

const emailTask: AnyQueuedTask = { id: "email-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } };

describe("storage errors", () => {
  test("QueueStorageParseError carries the id and the reason", () => {
    const error = new QueueStorageParseError("corrupt-id", "payload does not match schema");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("QueueStorageParseError");
    expect(error.id).toBe("corrupt-id");
    expect(error.reason).toBe("payload does not match schema");
  });

  test("QueueStorageFindError carries the task and the reason", () => {
    const error = new QueueStorageFindError(emailTask, "not available");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("QueueStorageFindError");
    expect(error.task).toBe(emailTask);
    expect(error.reason).toBe("not available");
  });

  test("QueueStorageRetryError carries the reason", () => {
    const error = new QueueStorageRetryError("database is locked");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("QueueStorageRetryError");
    expect(error.reason).toBe("database is locked");
  });

  test("QueueStorageRemoveError carries the reason", () => {
    const error = new QueueStorageRemoveError("database is locked");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("QueueStorageRemoveError");
    expect(error.reason).toBe("database is locked");
  });

  test("QueueStorageSendError carries the reason", () => {
    const error = new QueueStorageSendError("disk full");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("QueueStorageSendError ");
    expect(error.reason).toBe("disk full");
  });
});

describe("define()", () => {
  test("returns the given storage unchanged", () => {
    const storage = memory(tasks);

    expect(define(tasks, storage)).toBe(storage);
  });
});

describe("memory storage", () => {
  test("memory() creates an empty MemoryQueueStorage", async () => {
    const storage = memory(tasks);

    expect(storage).toBeInstanceOf(MemoryQueueStorage);
    expect(await storage.find()).toBeUndefined();
  });

  test("find() returns the oldest queued task and removes it", async () => {
    const storage = new MemoryQueueStorage<Tasks>();

    await storage.send(emailTask);
    await storage.send({ id: "invoice-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "invoice", payload: { id: "1", amount: 12.5 } });

    expect(await storage.find()).toEqual(emailTask);
    expect(await storage.find()).toEqual({ id: "invoice-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "invoice", payload: { id: "1", amount: 12.5 } });
    expect(await storage.find()).toBeUndefined();
  });

  test("several pending tasks can share the same name", async () => {
    const storage = new MemoryQueueStorage<Tasks>();

    await storage.send({ id: "first-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "first@domain.com" } });
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });

    expect(await storage.find()).toEqual({ id: "first-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "first@domain.com" } });
    expect(await storage.find()).toEqual({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });
    expect(await storage.find()).toBeUndefined();
  });

  test("accepts a pre-populated task map", async () => {
    const map = new Map<string, AnyQueuedTask>([["email-task-id", emailTask]]);
    const storage = new MemoryQueueStorage<Tasks>(map);

    expect(await storage.find()).toEqual(emailTask);
    expect(map.size).toBe(0);
  });

  test("processed() removes the pending task with that name", async () => {
    const storage = new MemoryQueueStorage<Tasks>();

    await storage.send(emailTask);
    await storage.processed(emailTask);

    expect(await storage.find()).toBeUndefined();
  });

  test("retried() puts the task back at the end of the queue with attempts incremented", async () => {
    const storage = new MemoryQueueStorage<Tasks>();

    await storage.send(emailTask);
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });

    const first = await storage.find();
    await storage.retried(first as AnyQueuedTask, 3, 0, 0);

    expect(await storage.find()).toEqual({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });
    const retried = await storage.find();
    expect((retried as AnyQueuedTask)?.attempts).toBe(1);
    expect((retried as AnyQueuedTask)?.retriedAt).toBeTypeOf("number");
  });

  test("retried() parks the task instead of requeuing it once the attempts threshold is reached", async () => {
    const storage = memory(tasks);

    await storage.send(emailTask);
    const found = await storage.find();
    await storage.retried(found as AnyQueuedTask, 1, 0, 0);

    expect(await storage.find()).toBeUndefined();
  });

  test("retried() schedules eligibility in the future and find() skips the task until then", async () => {
    const storage = new MemoryQueueStorage<Tasks>();

    await storage.send(emailTask);

    const found = await storage.find();
    await storage.retried(found as AnyQueuedTask, 3, 1000, 1000);

    const listed = await storage.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.eligibleAt).toBeGreaterThanOrEqual((listed[0]?.retriedAt ?? 0) + 1000);
    expect(listed[0]?.eligibleAt).toBeLessThanOrEqual((listed[0]?.retriedAt ?? 0) + 2000);
    expect(await storage.find()).toBeUndefined();

    listed[0]!.eligibleAt = Date.now() - 1;
    expect((await storage.find() as AnyQueuedTask)?.attempts).toBe(1);
  });

  test("failed() lists dead-lettered tasks, retry() requeues them fresh, remove() deletes them", async () => {
    const storage = memory(tasks);

    expect(await storage.failed()).toEqual([]);

    await storage.send(emailTask);
    const found = await storage.find();
    await storage.retried(found as AnyQueuedTask, 1, 0, 0);

    const failed = await storage.failed();
    expect(failed).toHaveLength(1);
    expect(failed[0]?.attempts).toBe(1);
    expect(failed[0]?.failedAt).toBeTypeOf("number");

    await storage.retry(failed[0]!);

    expect(await storage.failed()).toEqual([]);
    const requeued = await storage.find();
    expect((requeued as AnyQueuedTask)?.attempts).toBe(0);
    expect((requeued as AnyQueuedTask)?.retriedAt).toBeNull();
    expect((requeued as AnyQueuedTask)?.failedAt).toBeNull();

    await storage.send(emailTask);
    const foundAgain = await storage.find();
    await storage.retried(foundAgain as AnyQueuedTask, 1, 0, 0);
    expect(await storage.failed()).toHaveLength(1);

    await storage.remove((await storage.failed())[0]!);

    expect(await storage.failed()).toEqual([]);
    expect(await storage.find()).toBeUndefined();
  });

  test("list() returns pending tasks in queue order, retried tasks last", async () => {
    const storage = new MemoryQueueStorage<Tasks>();

    await storage.send(emailTask);
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });

    expect((await storage.list()).map((task) => task.id)).toEqual(["email-task-id", "second-id"]);

    const first = await storage.find();
    await storage.retried(first as AnyQueuedTask, 3, 0, 0);

    const listed = await storage.list();
    expect(listed.map((task) => task.id)).toEqual(["second-id", "email-task-id"]);
    expect(listed[1]?.attempts).toBe(1);
  });
});

describe("flaky storage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("flaky() creates an empty FlakyQueueStorage", async () => {
    const storage = flaky(tasks);

    expect(storage).toBeInstanceOf(FlakyQueueStorage);
    expect(await storage.find()).toBeUndefined();
  });

  test("find() returns a QueueStorageFindError when the random failure hits", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9);

    const storage = new FlakyQueueStorage<Tasks>();
    await storage.send(emailTask);

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageFindError);
    expect((result as QueueStorageFindError).task).toEqual(emailTask);
    expect((result as QueueStorageFindError).reason).toBe("no reason, just for fun");
  });

  test("find() returns and removes the task when the random failure misses", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);

    const storage = new FlakyQueueStorage<Tasks>();
    await storage.send(emailTask);

    expect(await storage.find()).toEqual(emailTask);
    expect(await storage.find()).toBeUndefined();
  });

  test("accepts a pre-populated task map", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);

    const map = new Map<string, AnyQueuedTask>([["email-task-id", emailTask]]);
    const storage = new FlakyQueueStorage<Tasks>(map);

    expect(await storage.find()).toEqual(emailTask);
    expect(map.size).toBe(0);
  });

  test("processed() removes the pending task with that name", async () => {
    const storage = new FlakyQueueStorage<Tasks>();

    await storage.send(emailTask);
    await storage.processed(emailTask);

    expect(await storage.find()).toBeUndefined();
  });

  test("retried() puts the task back at the end of the queue", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);

    const storage = new FlakyQueueStorage<Tasks>();

    await storage.send(emailTask);
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });

    const first = await storage.find();
    await storage.retried(first as AnyQueuedTask, 3, 0, 0);

    expect((await storage.find() as AnyQueuedTask)?.id).toBe("second-id");
    expect((await storage.find() as AnyQueuedTask)?.attempts).toBe(1);
  });

  test("retried() parks the task once the attempts threshold is reached", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);

    const storage = flaky(tasks);

    await storage.send(emailTask);
    const found = await storage.find();
    await storage.retried(found as AnyQueuedTask, 1, 0, 0);

    expect(await storage.find()).toBeUndefined();
  });

  test("failed() lists, retry() requeues and remove() deletes dead-lettered tasks", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.1);

    const storage = flaky(tasks);

    await storage.send(emailTask);
    const found = await storage.find();
    await storage.retried(found as AnyQueuedTask, 1, 0, 0);

    const failed = await storage.failed();
    expect(failed).toHaveLength(1);
    expect(failed[0]?.failedAt).toBeTypeOf("number");

    await storage.retry(failed[0]!);
    expect(await storage.failed()).toEqual([]);
    expect((await storage.find() as AnyQueuedTask)?.attempts).toBe(0);

    await storage.send(emailTask);
    const foundAgain = await storage.find();
    await storage.retried(foundAgain as AnyQueuedTask, 1, 0, 0);
    await storage.remove((await storage.failed())[0]!);
    expect(await storage.failed()).toEqual([]);
  });

  test("list() returns pending tasks in queue order", async () => {
    const storage = new FlakyQueueStorage<Tasks>();

    await storage.send(emailTask);
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });

    expect((await storage.list()).map((task) => task.id)).toEqual(["email-task-id", "second-id"]);
  });

  test("satisfies the QueueStorage interface", () => {
    const storage: QueueStorage<Tasks> = flaky(tasks);

    expect(typeof storage.send).toBe("function");
    expect(typeof storage.find).toBe("function");
    expect(typeof storage.processed).toBe("function");
  });
});
