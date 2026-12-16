import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { payload, task, create as createQueue } from "@aminnairi/queue";

const { object, string } = payload;
import { create } from "./create";
import { QueueStorageParseError, QueueStorageRemoveError, QueueStorageRetryError, type QueuedTask } from "@aminnairi/queue";
import { sqlite } from "./index";

const tasks = [
  task({
    name: "email",
    payload: object({
      to: string(),
    }),
  }),
];

const directories: Array<string> = [];

function databasePath() {
  const directory = mkdtempSync(join(tmpdir(), "aminnairi-queue-"));

  directories.push(directory);

  return join(directory, "queue.sqlite");
}

function rows(path: string) {
  const database = new DatabaseSync(path, { readOnly: true });
  const result = database.prepare("SELECT identifier, data, created_at, claimed_at, processed_at FROM tasks ORDER BY rowid").all();
  const version = database.prepare("PRAGMA user_version").get();

  database.close();

  return { result, version };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("sqlite storage", () => {
  test("exports the sqlite namespace with create", () => {
    expect(sqlite.create).toBeTypeOf("function");
  });

  test("creates a version 1 database with timestamps on a fresh file", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });

    const { result, version } = rows(path);

    expect(version?.["user_version"]).toEqual(1);
    expect(result).toHaveLength(1);
    expect(result[0]?.["created_at"]).toBeTypeOf("number");
    expect(result[0]?.["claimed_at"]).toBeNull();
    expect(result[0]?.["processed_at"]).toBeNull();
  });

  test("creates the failed_tasks DLQ table alongside tasks in the genesis migration", async () => {
    const path = databasePath();

    create(path, tasks);

    const database = new DatabaseSync(path, { readOnly: true });
    const columnsOf = (table: string) =>
      database
        .prepare(`SELECT name FROM pragma_table_info('${table}') ORDER BY cid`)
        .all()
        .map((column) => column["name"]);
    const failed = database.prepare("SELECT COUNT(*) AS count FROM failed_tasks").get();
    const tasksColumns = columnsOf("tasks");
    const failedColumns = columnsOf("failed_tasks");

    database.close();

    expect(tasksColumns).toEqual([
      "identifier",
      "data",
      "created_at",
      "claimed_at",
      "processed_at",
      "attempts",
      "retried_at",
      "eligible_at",
    ]);
    expect(failedColumns).toEqual([
      "identifier",
      "data",
      "created_at",
      "claimed_at",
      "processed_at",
      "attempts",
      "retried_at",
      "failed_at",
    ]);
    expect(failed?.["count"]).toBe(0);
  });

  test("claims the oldest pending task, then records processed_at", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "first-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "first@domain.com" } });
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });

    const found = await storage.find();

    expect(found).toEqual({ id: "first-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "first@domain.com" } });
    expect(rows(path).result[0]?.["claimed_at"]).toBeTypeOf("number");
    expect(rows(path).result[0]?.["processed_at"]).toBeNull();

    // A claimed task is not handed out twice.
    expect(await storage.find()).toEqual({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });
    expect(await storage.find()).toBeUndefined();

    await storage.processed({ id: "first-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "first@domain.com" } });

    expect(rows(path).result[0]?.["processed_at"]).toBeTypeOf("number");
    expect(rows(path).result[1]?.["processed_at"]).toBeNull();
  });

  test("the genesis migration fails without destroying an existing tasks table", async () => {
    const path = databasePath();

    const existing = new DatabaseSync(path);
    existing.exec(`
      CREATE TABLE tasks (
        identifier TEXT PRIMARY KEY,
        data TEXT,
        created_at INTEGER,
        claimed_at INTEGER,
        processed_at INTEGER
      )
    `);
    existing
      .prepare("INSERT INTO tasks(identifier, data, created_at) VALUES(?, ?, ?)")
      .run("existing-identifier", JSON.stringify({ id: "existing-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "existing@domain.com" } }), Date.now());
    existing.close();

    // The genesis migration is a plain CREATE TABLE: if the table
    // already exists (at user_version 0), it fails and rolls back,
    // leaving the existing rows untouched.
    expect(() => create(path, tasks)).toThrow("table tasks already exists");

    const { result, version } = rows(path);

    expect(version?.["user_version"]).toEqual(0);
    expect(result).toHaveLength(1);
    expect(result[0]?.["data"]).toEqual(
      JSON.stringify({ id: "existing-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "existing@domain.com" } }),
    );
  });

  test("queue.handle records processed_at after a successful handler", async () => {
    const path = databasePath();
    const queue = createQueue({ storage: create(path, tasks), tasks, intervalMilliseconds: 0 });

    await queue.send("email", { to: "user@domain.com" });

    const handled: Array<string> = [];
    const handler = queue.handle({
      email: async (email) => {
        handled.push(email.to);
      },
    });

    const step = await handler.next();
    await handler.return(undefined);

    expect(step.value).toBeUndefined();
    expect(handled).toEqual(["user@domain.com"]);
    expect(rows(path).result[0]?.["claimed_at"]).toBeTypeOf("number");
    expect(rows(path).result[0]?.["processed_at"]).toBeTypeOf("number");
  });

  test("find() returns a QueueStorageParseError for a row whose data is not a string", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    const database = new DatabaseSync(path);
    database
      .prepare("INSERT INTO tasks(identifier, data, created_at) VALUES(?, NULL, ?)")
      .run("null-data", Date.now());
    database.close();

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).id).toBe("null-data");
    expect((result as QueueStorageParseError).reason).toBe("stored data is not a string");
  });

  test("retried() sends the task to the back of the queue", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "first-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "first@domain.com" } });
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });

    const first = await storage.find();
    await storage.retried(first as QueuedTask<typeof tasks[number]>, 3, 0, 0);

    expect((await storage.find() as QueuedTask<typeof tasks[number]>)?.id).toBe("second-id");

    const retried = await storage.find();
    expect((retried as QueuedTask<typeof tasks[number]>)?.id).toBe("first-id");
    expect((retried as QueuedTask<typeof tasks[number]>)?.attempts).toBe(1);
    expect((retried as QueuedTask<typeof tasks[number]>)?.retriedAt).toBeTypeOf("number");
  });

  test("retried() moves the task to failed_tasks once the attempts threshold is reached", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });

    const first = await storage.find();
    await storage.retried(first as QueuedTask<typeof tasks[number]>, 2, 0, 0);
    expect(rows(path).result).toHaveLength(1);

    const second = await storage.find();
    await storage.retried(second as QueuedTask<typeof tasks[number]>, 2, 0, 0);

    expect(await storage.find()).toBeUndefined();

    const listed = (await storage.failed()) as Array<QueuedTask<typeof tasks[number]>>;
    expect(listed).toHaveLength(1);
    expect(listed[0]?.retriedAt).toBeTypeOf("number");

    const database = new DatabaseSync(path, { readOnly: true });
    const failed = database
      .prepare("SELECT identifier, attempts, failed_at FROM failed_tasks")
      .all();
    const remaining = database.prepare("SELECT COUNT(*) AS count FROM tasks").get();
    database.close();

    expect(remaining?.["count"]).toBe(0);
    expect(failed).toHaveLength(1);
    expect(failed[0]?.["identifier"]).toBe("task-id");
    expect(failed[0]?.["attempts"]).toBe(2);
    expect(failed[0]?.["failed_at"]).toBeTypeOf("number");
  });

  test("failed() lists dead-lettered tasks, retry() requeues them fresh and remove() deletes them", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });

    const found = await storage.find();
    await storage.retried(found as QueuedTask<typeof tasks[number]>, 1, 0, 0);

    const failed = (await storage.failed()) as Array<QueuedTask<typeof tasks[number]>>;
    expect(failed).toHaveLength(1);
    expect(failed[0]?.id).toBe("task-id");
    expect(failed[0]?.attempts).toBe(1);
    expect(failed[0]?.failedAt).toBeTypeOf("number");

    await storage.retry(failed[0]!);

    expect(await storage.failed()).toEqual([]);
    const requeued = await storage.find();
    expect((requeued as QueuedTask<typeof tasks[number]>)?.attempts).toBe(0);
    expect((requeued as QueuedTask<typeof tasks[number]>)?.retriedAt).toBeNull();
    expect((requeued as QueuedTask<typeof tasks[number]>)?.failedAt).toBeNull();

    await storage.retried(requeued as QueuedTask<typeof tasks[number]>, 1, 0, 0);
    expect(await storage.failed()).toHaveLength(1);

    await storage.remove(((await storage.failed()) as Array<QueuedTask<typeof tasks[number]>>)[0]!);

    expect(await storage.failed()).toEqual([]);
    expect(await storage.find()).toBeUndefined();
  });

  test("failed() maps nullable retried_at and failed_at columns", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    const database = new DatabaseSync(path);
    database
      .prepare("INSERT INTO failed_tasks(identifier, data, created_at, attempts, retried_at, failed_at) VALUES(?, ?, ?, ?, NULL, NULL)")
      .run(
        "manual-id",
        JSON.stringify({ id: "manual-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } }),
        Date.now(),
        0,
      );
    database.close();

    const failed = (await storage.failed()) as Array<QueuedTask<typeof tasks[number]>>;

    expect(failed).toHaveLength(1);
    expect(failed[0]?.retriedAt).toBeNull();
    expect(failed[0]?.failedAt).toBeNull();
  });

  test("retry() rolls back and returns a QueueStorageRetryError when requeueing fails", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    const found = await storage.find();
    await storage.retried(found as QueuedTask<typeof tasks[number]>, 1, 0, 0);
    const failed = (await storage.failed()) as Array<QueuedTask<typeof tasks[number]>>;

    const database = new DatabaseSync(path);
    database.exec("DROP TABLE tasks");
    database.close();

    const result = await storage.retry(failed[0]!);

    expect(result).toBeInstanceOf(QueueStorageRetryError);
    expect((result as QueueStorageRetryError).name).toBe("QueueStorageRetryError");
    expect((result as QueueStorageRetryError).reason).toContain("no such table");
    expect(await storage.failed()).toHaveLength(1);
  });

  test("list() returns pending tasks in queue order, excluding claimed and processed ones", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "first-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "first@domain.com" } });
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "second@domain.com" } });

    expect(((await storage.list()) as Array<QueuedTask<typeof tasks[number]>>).map((task) => task.id)).toEqual(["first-id", "second-id"]);

    const first = await storage.find();
    await storage.retried(first as QueuedTask<typeof tasks[number]>, 3, 0, 0);

    // The retried task goes back behind the other pending task.
    const listed = (await storage.list()) as Array<QueuedTask<typeof tasks[number]>>;
    expect(listed.map((task) => task.id)).toEqual(["second-id", "first-id"]);
    expect(listed[1]?.attempts).toBe(1);
    expect(listed[1]?.retriedAt).toBeTypeOf("number");

    // Claimed and processed tasks are not pending.
    const second = await storage.find();
    await storage.processed(second as QueuedTask<typeof tasks[number]>);
    expect(((await storage.list()) as Array<QueuedTask<typeof tasks[number]>>).map((task) => task.id)).toEqual(["first-id"]);
  });

  test("remove() returns a QueueStorageRemoveError instead of throwing when deleting fails", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    const database = new DatabaseSync(path);
    database.exec("DROP TABLE failed_tasks");
    database.close();

    const result = await storage.remove({ id: "task-id", attempts: 3, retriedAt: null, failedAt: 123, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });

    expect(result).toBeInstanceOf(QueueStorageRemoveError);
    expect((result as QueueStorageRemoveError).name).toBe("QueueStorageRemoveError");
    expect((result as QueueStorageRemoveError).reason).toContain("no such table");
  });

  test("retried() schedules eligible_at in the future and find() skips the task until then", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });

    const found = await storage.find();
    await storage.retried(found as QueuedTask<typeof tasks[number]>, 3, 1000, 1000);

    const listed = (await storage.list()) as Array<QueuedTask<typeof tasks[number]>>;
    expect(listed).toHaveLength(1);
    expect(listed[0]?.eligibleAt).toBeGreaterThanOrEqual((listed[0]?.retriedAt ?? 0) + 1000);
    expect(listed[0]?.eligibleAt).toBeLessThanOrEqual((listed[0]?.retriedAt ?? 0) + 2000);
    expect(await storage.find()).toBeUndefined();

    const database = new DatabaseSync(path);
    database.prepare("UPDATE tasks SET eligible_at = ? WHERE identifier = ?").run(Date.now() - 1, "task-id");
    database.close();

    expect((await storage.find() as QueuedTask<typeof tasks[number]>)?.attempts).toBe(1);
  });

  test("retried() rolls back and rethrows when moving a task to failed_tasks fails", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    const found = await storage.find();

    const database = new DatabaseSync(path);
    database.exec("DROP TABLE failed_tasks");
    database.close();

    await expect(storage.retried(found as QueuedTask<typeof tasks[number]>, 1, 0, 0)).rejects.toThrow();
    expect(rows(path).result).toHaveLength(1);
  });

  test("retried() is a no-op for an unknown task id", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await expect(
      storage.retried({ id: "missing-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } }, 3, 0, 0),
    ).resolves.toBeUndefined();
  });

  test("falls back to version 1 when PRAGMA user_version returns no row", () => {
    const path = databasePath();
    const original = DatabaseSync.prototype.prepare;

    vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (this: DatabaseSync, sql: string) {
      if (sql.includes("PRAGMA user_version")) {
        return { get: () => undefined } as unknown as ReturnType<typeof original>;
      }

      return original.call(this, sql);
    });

    try {
      expect(() => create(path, tasks)).not.toThrow();
    } finally {
      vi.restoreAllMocks();
    }
  });

  test("rolls back and rethrows when a migration fails", () => {
    const path = databasePath();

    const broken = new DatabaseSync(path);
    broken.exec("CREATE TABLE real_tasks(identifier TEXT)");
    broken.exec("CREATE INDEX tasks ON real_tasks(identifier)");
    broken.close();

    expect(() => create(path, tasks)).toThrow();

    const database = new DatabaseSync(path, { readOnly: true });
    expect(database.prepare("PRAGMA user_version").get()?.["user_version"]).toBe(0);
    database.close();
  });

  test("migration is idempotent when the database is reopened", async () => {
    const path = databasePath();

    await create(path, tasks).send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    await create(path, tasks).send({ id: "other-task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "other@domain.com" } });

    const { result, version } = rows(path);

    expect(version?.["user_version"]).toEqual(1);
    expect(result).toHaveLength(2);
  });

  // --- Corrupt stored data -------------------------------------------------

  const corruptTask = (path: string, data: string | null) => {
    const database = new DatabaseSync(path);
    database.prepare("UPDATE tasks SET data = ? WHERE identifier = ?").run(data, "task-id");
    database.close();
  };

  const unprocessableRows = (path: string) => {
    const database = new DatabaseSync(path, { readOnly: true });
    const result = database.prepare("SELECT identifier, data, unprocessable_at FROM unprocessable_tasks ORDER BY rowid").all();
    database.close();
    return result;
  };

  test("find() returns a QueueStorageParseError and quarantines invalid JSON", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, "{not json");

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).id).toBe("task-id");
    expect((result as QueueStorageParseError).reason).toBe("stored data is not valid JSON");

    const quarantined = unprocessableRows(path);
    expect(quarantined).toHaveLength(1);
    expect(quarantined[0]?.["identifier"]).toBe("task-id");
    expect(quarantined[0]?.["data"]).toBe("{not json");
    expect(quarantined[0]?.["unprocessable_at"]).toBeTypeOf("number");
    expect(rows(path).result).toHaveLength(0);
    expect(await storage.find()).toBeUndefined();
  });

  test("find() returns a QueueStorageParseError when data is not a string", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, null);

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toBe("stored data is not a string");
  });

  test("find() returns a QueueStorageParseError when stored data is not an object", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, "[1,2]");

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toBe("stored data is not an object");
  });

  test("find() returns a QueueStorageParseError when the task name matches no declared task", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, JSON.stringify({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "unknown", payload: { to: "user@domain.com" } }));

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toBe("stored data does not match any declared task");
  });

  test("find() returns a QueueStorageParseError when the payload does not match the schema", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, JSON.stringify({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: 42 } }));

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toContain('payload does not match the schema of task "email"');
    expect(unprocessableRows(path)).toHaveLength(1);
  });

  test("find() strips undeclared keys from the stored payload", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, JSON.stringify({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com", injected: "corrupt" } }));

    expect(await storage.find()).toEqual({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
  });

  test("list() returns a QueueStorageParseError when a pending row is corrupt", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, JSON.stringify({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: {} }));

    const result = await storage.list();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).id).toBe("task-id");
  });

  test("failed() returns a QueueStorageParseError when a dead-lettered row is corrupt", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    const database = new DatabaseSync(path);
    database.prepare("INSERT INTO failed_tasks(identifier, data, created_at, attempts, failed_at) VALUES (?, ?, ?, ?, ?)").run("bad-id", "{not json", 1, 3, 2);
    database.close();

    const result = await storage.failed();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).id).toBe("bad-id");
  });

  test("find() rolls back and rethrows when quarantining a corrupt row fails", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, "{not json");

    const database = new DatabaseSync(path);
    database.exec("DROP TABLE unprocessable_tasks");
    database.close();

    await expect(storage.find()).rejects.toThrowError(/no such table/);
    expect(rows(path).result).toHaveLength(1);
  });

  test("find() returns a QueueStorageParseError when the stored name is not a string", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null, name: "email", payload: { to: "user@domain.com" } });
    corruptTask(path, JSON.stringify({ id: "task-id", payload: { to: "user@domain.com" } }));

    const result = await storage.find();

    expect(result).toBeInstanceOf(QueueStorageParseError);
    expect((result as QueueStorageParseError).reason).toBe("stored data does not match any declared task");
  });
});
