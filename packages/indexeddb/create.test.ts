import "fake-indexeddb/auto";
import { describe, expect, test } from "vitest";
import { payload, task, create as createQueue, QueueStorageParseError, QueueStorageRemoveError, QueueStorageRetryError, type QueuedTask } from "@aminnairi/queue";

const { object, string } = payload;
import { create } from "./create";
import { indexedDB as indexedDBStorage } from "./index";

const tasks = [
  task({
    name: "email",
    payload: object({ to: string() }),
  }),
];

type Tasks = typeof tasks[number];

function databaseName() {
  return `queue-test-${crypto.randomUUID()}`;
}

function queued(id: string, to: string): QueuedTask<Tasks> {
  return { id, attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to } };
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function openRaw(name: string, version?: number, upgrade?: (database: IDBDatabase) => void) {
  const request = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);

  if (upgrade !== undefined) {
    request.onupgradeneeded = () => upgrade(request.result);
  }

  return requestToPromise(request);
}

async function allRecords(name: string, storeName: string) {
  const database = await openRaw(name);
  const transaction = database.transaction(storeName, "readonly");
  const records = await requestToPromise(transaction.objectStore(storeName).getAll());

  database.close();

  return records as Array<Record<string, unknown>>;
}

describe("indexedDB storage", () => {
  test("exports the indexedDB namespace with create", () => {
    expect(indexedDBStorage.create).toBeTypeOf("function");
  });

  test("find() claims pending tasks in FIFO order, including several with the same name", async () => {
    const storage = create(databaseName(), tasks);

    await storage.send(queued("first-id", "first@domain.com"));
    await storage.send(queued("second-id", "second@domain.com"));

    expect(await storage.find()).toEqual(queued("first-id", "first@domain.com"));
    expect(await storage.find()).toEqual(queued("second-id", "second@domain.com"));
    expect(await storage.find()).toBeUndefined();
  });

  test("find() claims tasks by eligibility, then attempts, then insertion order (deterministic ties)", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    const database = await openRaw(name);
    const transaction = database.transaction("tasks", "readwrite");
    const store = transaction.objectStore("tasks");

    const record = (id: string, created_at: number, eligible_at: number | null, attempts: number) => ({
      identifier: id,
      data: JSON.stringify({ id, attempts, retriedAt: null, failedAt: null, eligibleAt: eligible_at, name: "email", payload: { to: "user@domain.com" } }),
      created_at,
      claimed_at: null,
      processed_at: null,
      attempts,
      retried_at: null,
      eligible_at,
    });

    await requestToPromise(store.add(record("r1", 100, 100, 2)));
    await requestToPromise(store.add(record("r2", 100, 100, 1)));
    await requestToPromise(store.add(record("r3", 100, 100, 1)));
    await requestToPromise(store.add(record("r4", 50, null, 9)));
    await new Promise<void>((resolve) => (transaction.oncomplete = () => resolve()));
    database.close();

    expect(((await storage.find()) as QueuedTask<Tasks> | undefined)?.id).toBe("r4");
    expect(((await storage.find()) as QueuedTask<Tasks> | undefined)?.id).toBe("r2");
    expect(((await storage.find()) as QueuedTask<Tasks> | undefined)?.id).toBe("r3");
    expect(((await storage.find()) as QueuedTask<Tasks> | undefined)?.id).toBe("r1");
    expect(await storage.find()).toBeUndefined();
  });

  test("processed() records processed_at and the task is no longer listed or claimed", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    const found = await storage.find();
    await storage.processed(found as QueuedTask<Tasks>);

    expect(await storage.list()).toEqual([]);
    expect(await storage.find()).toBeUndefined();
    expect((await allRecords(name, "tasks"))[0]?.["processed_at"]).toBeTypeOf("number");
  });

  test("processed() is a no-op for an unknown task id", async () => {
    const storage = create(databaseName(), tasks);

    await expect(storage.processed(queued("missing-id", "user@domain.com"))).resolves.toBeUndefined();
  });

  test("remove() is a no-op for an unknown failed task id", async () => {
    const storage = create(databaseName(), tasks);

    await expect(storage.remove(queued("missing-id", "user@domain.com"))).resolves.toBeUndefined();
  });

  test("queued tasks through queue.create get a generated uuid id", async () => {
    const storage = create(databaseName(), tasks);
    const queue = createQueue({ storage, tasks, intervalMilliseconds: 0 });

    await queue.send("email", { to: "user@domain.com" });

    const listed = (await queue.list()) as Array<QueuedTask<Tasks>>;
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  test("retried() schedules eligibility in the future and find() skips the task until then", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));

    const found = await storage.find();
    await storage.retried(found as QueuedTask<Tasks>, 3, 1000, 1000);

    const listed = (await storage.list()) as Array<QueuedTask<Tasks>>;
    expect(listed).toHaveLength(1);
    expect(listed[0]?.eligibleAt).toBeGreaterThanOrEqual((listed[0]?.retriedAt ?? 0) + 1000);
    expect(listed[0]?.eligibleAt).toBeLessThanOrEqual((listed[0]?.retriedAt ?? 0) + 2000);
    expect(await storage.find()).toBeUndefined();

    const database = await openRaw(name);
    const transaction = database.transaction("tasks", "readwrite");
    const store = transaction.objectStore("tasks");
    const key = (await requestToPromise(store.getAllKeys()))[0]!;
    const record = (await requestToPromise(store.get(key))) as Record<string, unknown>;
    await requestToPromise(store.put({ ...record, eligible_at: Date.now() - 1 }, key));
    await new Promise<void>((resolve) => (transaction.oncomplete = () => resolve()));
    database.close();

    expect(((await storage.find()) as QueuedTask<Tasks>)?.attempts).toBe(1);
  });

  test("retried() moves the task to failed_tasks once attempts are exhausted", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));

    const first = await storage.find();
    await storage.retried(first as QueuedTask<Tasks>, 2, 0, 0);
    const second = await storage.find();
    await storage.retried(second as QueuedTask<Tasks>, 2, 0, 0);

    expect(await storage.find()).toBeUndefined();

    const failed = (await storage.failed()) as Array<QueuedTask<Tasks>>;
    expect(failed).toHaveLength(1);
    expect(failed[0]?.id).toBe("task-id");
    expect(failed[0]?.attempts).toBe(2);
    expect(failed[0]?.failedAt).toBeTypeOf("number");
    expect(await allRecords(name, "tasks")).toHaveLength(0);
  });

  test("retried() is a no-op for an unknown task id", async () => {
    const storage = create(databaseName(), tasks);

    await expect(storage.retried(queued("missing-id", "user@domain.com"), 3, 0, 0)).resolves.toBeUndefined();
  });

  test("retry() requeues a failed task fresh and remove() deletes it", async () => {
    const storage = create(databaseName(), tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    const found = await storage.find();
    await storage.retried(found as QueuedTask<Tasks>, 1, 0, 0);

    const failed = (await storage.failed()) as Array<QueuedTask<Tasks>>;
    await storage.retry(failed[0]!);

    expect(await storage.failed()).toEqual([]);
    const requeued = await storage.find();
    expect((requeued as QueuedTask<Tasks>)?.attempts).toBe(0);
    expect((requeued as QueuedTask<Tasks>)?.eligibleAt).toBeNull();

    await storage.processed(requeued as QueuedTask<Tasks>);
    await storage.send(queued("second-task-id", "user@domain.com"));
    const foundToFail = await storage.find();
    await storage.retried(foundToFail as QueuedTask<Tasks>, 1, 0, 0);
    await storage.remove(((await storage.failed()) as Array<QueuedTask<Tasks>>)[0]!);

    expect(await storage.failed()).toEqual([]);
  });

  test("retry() returns a QueueStorageRetryError instead of throwing when requeueing fails", async () => {
    const storage = create(databaseName(), tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    const found = await storage.find();
    await storage.retried(found as QueuedTask<Tasks>, 1, 0, 0);
    await storage.send(queued("task-id", "user@domain.com"));

    const result = await storage.retry(((await storage.failed()) as Array<QueuedTask<Tasks>>)[0]!);

    expect(result).toBeInstanceOf(QueueStorageRetryError);
    expect((await storage.failed())).toHaveLength(1);
  });

  test("remove() returns a QueueStorageRemoveError instead of throwing when deleting fails", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    const found = await storage.find();
    await storage.retried(found as QueuedTask<Tasks>, 1, 0, 0);

    const upgraded = await openRaw(name, 2, (database) => {
      database.deleteObjectStore("failed_tasks");
    });
    upgraded.close();

    const result = await storage.remove({ ...queued("task-id", "user@domain.com"), attempts: 1, failedAt: Date.now() });

    expect(result).toBeInstanceOf(QueueStorageRemoveError);
  });

  test("list() sorts pending tasks by eligibility, then attempts, then insertion order", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    const database = await openRaw(name);
    const transaction = database.transaction("tasks", "readwrite");
    const store = transaction.objectStore("tasks");

    const record = (id: string, created_at: number, eligible_at: number | null, attempts: number) => ({
      identifier: id,
      data: JSON.stringify({ id, attempts, retriedAt: null, failedAt: null, eligibleAt: eligible_at, name: "email", payload: { to: "user@domain.com" } }),
      created_at,
      claimed_at: null,
      processed_at: null,
      attempts,
      retried_at: null,
      eligible_at,
    });

    await requestToPromise(store.add(record("r1", 100, 100, 2)));
    await requestToPromise(store.add(record("r2", 100, 100, 1)));
    await requestToPromise(store.add(record("r3", 100, 100, 1)));
    await requestToPromise(store.add(record("r4", 50, null, 9)));
    await new Promise<void>((resolve) => (transaction.oncomplete = () => resolve()));
    database.close();

    expect(((await storage.list()) as Array<QueuedTask<Tasks>>).map((task) => task.id)).toEqual(["r4", "r2", "r3", "r1"]);
  });

  test("failed() sorts by failed_at, treating null as oldest, then insertion order", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    const database = await openRaw(name);
    const transaction = database.transaction("failed_tasks", "readwrite");
    const store = transaction.objectStore("failed_tasks");

    const record = (id: string, failed_at: number | null) => ({
      identifier: id,
      data: JSON.stringify({ id, attempts: 3, retriedAt: null, failedAt: failed_at, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } }),
      created_at: 100,
      claimed_at: null,
      processed_at: null,
      attempts: 3,
      retried_at: null,
      eligible_at: null,
      failed_at,
    });

    await requestToPromise(store.add(record("f1", 300)));
    await requestToPromise(store.add(record("f2", null)));
    await requestToPromise(store.add(record("f3", 300)));
    await new Promise<void>((resolve) => (transaction.oncomplete = () => resolve()));
    database.close();

    const failed = (await storage.failed()) as Array<QueuedTask<Tasks>>;

    expect(failed.map((task) => task.id)).toEqual(["f2", "f1", "f3"]);
    expect(failed[0]?.retriedAt).toBeNull();
    expect(failed[0]?.failedAt).toBeNull();
    expect(failed[1]?.failedAt).toBe(300);
  });

  test("retry() is a no-op for an unknown failed task id", async () => {
    const storage = create(databaseName(), tasks);

    await expect(storage.retry(queued("missing-id", "user@domain.com"))).resolves.toBeUndefined();
  });

  async function corruptData(name: string, data: unknown) {
    const database = await openRaw(name);
    const transaction = database.transaction("tasks", "readwrite");
    const store = transaction.objectStore("tasks");
    const key = (await requestToPromise(store.getAllKeys()))[0]!;
    const record = (await requestToPromise(store.get(key))) as Record<string, unknown>;
    await requestToPromise(store.put({ ...record, data }, key));
    await new Promise<void>((resolve) => (transaction.oncomplete = () => resolve()));
    database.close();
  }

  test("find() quarantines a corrupt record whose data is not a string and returns a QueueStorageParseError", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    await corruptData(name, null);

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).id).toBe("task-id");
    expect((result as QueueStorageParseError).reason).toBe("stored data is not a string");
    expect(await allRecords(name, "tasks")).toHaveLength(0);
    expect(await allRecords(name, "unprocessable_tasks")).toHaveLength(1);
    expect(await storage.find()).toBeUndefined();
  });

  test("find() quarantines invalid JSON and returns a QueueStorageParseError", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    await corruptData(name, "{not json");

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toBe("stored data is not valid JSON");
    expect(await allRecords(name, "unprocessable_tasks")).toHaveLength(1);
  });

  test("find() quarantines non-object data and returns a QueueStorageParseError", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    await corruptData(name, "[1,2]");

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toBe("stored data is not an object");
  });

  test("find() quarantines data whose name matches no declared task", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    await corruptData(name, JSON.stringify({ ...queued("task-id", "user@domain.com"), name: "unknown" }));

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toBe("stored data does not match any declared task");
  });

  test("find() quarantines a payload that does not match the schema", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    await corruptData(name, JSON.stringify({ ...queued("task-id", "user@domain.com"), payload: { to: 42 } }));

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toContain('payload does not match the schema of task "email"');
    expect(await allRecords(name, "unprocessable_tasks")).toHaveLength(1);
  });

  test("find() strips undeclared keys from the stored payload", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    await corruptData(name, JSON.stringify({ ...queued("task-id", "user@domain.com"), payload: { to: "user@domain.com", injected: "corrupt" } }));

    expect(await storage.find()).toEqual(queued("task-id", "user@domain.com"));
  });

  test("list() returns a QueueStorageParseError when a pending record is corrupt", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    await corruptData(name, JSON.stringify({ ...queued("task-id", "user@domain.com"), payload: {} }));

    const result = await storage.list();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).id).toBe("task-id");
  });

  test("find() returns a QueueStorageParseError when the stored name is not a string", async () => {
    const name = databaseName();
    const storage = create(name, tasks);

    await storage.send(queued("task-id", "user@domain.com"));
    await corruptData(name, JSON.stringify({ ...queued("task-id", "user@domain.com"), name: 42 }));

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toBe("stored data does not match any declared task");
  });

});
