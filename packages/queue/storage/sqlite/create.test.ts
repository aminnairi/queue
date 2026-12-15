import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { task } from "../../queue/task";
import { object, string } from "../../payload";
import { create as createQueue } from "../../queue/create";
import { create } from "./create";
import type { QueuedTask } from "..";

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
  test("creates a version 1 database with timestamps on a fresh file", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "user@domain.com" } });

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

    await storage.send({ id: "first-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "first@domain.com" } });
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "second@domain.com" } });

    const found = await storage.find();

    expect(found).toEqual({ id: "first-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "first@domain.com" } });
    expect(rows(path).result[0]?.["claimed_at"]).toBeTypeOf("number");
    expect(rows(path).result[0]?.["processed_at"]).toBeNull();

    // A claimed task is not handed out twice.
    expect(await storage.find()).toEqual({ id: "second-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "second@domain.com" } });
    expect(await storage.find()).toBeUndefined();

    await storage.processed({ id: "first-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "first@domain.com" } });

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
      .run("existing-identifier", JSON.stringify({ id: "existing-task-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "existing@domain.com" } }), Date.now());
    existing.close();

    // The genesis migration is a plain CREATE TABLE: if the table
    // already exists (at user_version 0), it fails and rolls back,
    // leaving the existing rows untouched.
    expect(() => create(path, tasks)).toThrow("table tasks already exists");

    const { result, version } = rows(path);

    expect(version?.["user_version"]).toEqual(0);
    expect(result).toHaveLength(1);
    expect(result[0]?.["data"]).toEqual(
      JSON.stringify({ id: "existing-task-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "existing@domain.com" } }),
    );
  });

  test("queue.handle records processed_at after a successful handler", async () => {
    const path = databasePath();
    const queue = createQueue({ storage: create(path, tasks), tasks, interval: 0 });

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

  test("find() returns undefined for a row whose data is not a string", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    const database = new DatabaseSync(path);
    database
      .prepare("INSERT INTO tasks(identifier, data, created_at) VALUES(?, NULL, ?)")
      .run("null-data", Date.now());
    database.close();

    expect(await storage.find()).toBeUndefined();
  });

  test("retried() sends the task to the back of the queue", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await storage.send({ id: "first-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "first@domain.com" } });
    await storage.send({ id: "second-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "second@domain.com" } });

    const first = await storage.find();
    await storage.retried(first as QueuedTask<typeof tasks[number]>);

    expect((await storage.find() as QueuedTask<typeof tasks[number]>)?.id).toBe("second-id");

    const retried = await storage.find();
    expect((retried as QueuedTask<typeof tasks[number]>)?.id).toBe("first-id");
    expect((retried as QueuedTask<typeof tasks[number]>)?.attempts).toBe(1);
    expect((retried as QueuedTask<typeof tasks[number]>)?.retriedAt).toBeTypeOf("number");
  });

  test("retried() moves the task to failed_tasks once maxAttempts is reached", async () => {
    const path = databasePath();
    const storage = create(path, tasks, { maxAttempts: 2 });

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "user@domain.com" } });

    const first = await storage.find();
    await storage.retried(first as QueuedTask<typeof tasks[number]>);
    expect(rows(path).result).toHaveLength(1);

    const second = await storage.find();
    await storage.retried(second as QueuedTask<typeof tasks[number]>);

    expect(await storage.find()).toBeUndefined();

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

  test("retried() rolls back and rethrows when moving a task to failed_tasks fails", async () => {
    const path = databasePath();
    const storage = create(path, tasks, { maxAttempts: 1 });

    await storage.send({ id: "task-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "user@domain.com" } });
    const found = await storage.find();

    const database = new DatabaseSync(path);
    database.exec("DROP TABLE failed_tasks");
    database.close();

    await expect(storage.retried(found as QueuedTask<typeof tasks[number]>)).rejects.toThrow();
    expect(rows(path).result).toHaveLength(1);
  });

  test("retried() is a no-op for an unknown task id", async () => {
    const path = databasePath();
    const storage = create(path, tasks);

    await expect(
      storage.retried({ id: "missing-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "user@domain.com" } }),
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

    await create(path, tasks).send({ id: "task-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "user@domain.com" } });
    await create(path, tasks).send({ id: "other-task-id", attempts: 0, retriedAt: null, name: "email", payload: { to: "other@domain.com" } });

    const { result, version } = rows(path);

    expect(version?.["user_version"]).toEqual(1);
    expect(result).toHaveLength(2);
  });
});
