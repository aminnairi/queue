import { DatabaseSync } from "node:sqlite";
import { define, jitter, payload as QueuePayload, QueueStorageParseError, QueueStorageRemoveError, QueueStorageRetryError, type Payload, type QueuedTask, type Task } from "@aminnairi/queue";

interface Migration {
  readonly version: number;
  up(database: DatabaseSync): void;
}

const migrations: Array<Migration> = [
  {
    version: 1,
    up(database) {
      database.exec(`
        CREATE TABLE tasks (
          identifier TEXT PRIMARY KEY,
          data TEXT,
          created_at INTEGER,
          claimed_at INTEGER,
          processed_at INTEGER,
          attempts INTEGER NOT NULL DEFAULT 0,
          retried_at INTEGER,
          eligible_at INTEGER
        );
        CREATE TABLE failed_tasks (
          identifier TEXT PRIMARY KEY,
          data TEXT,
          created_at INTEGER,
          claimed_at INTEGER,
          processed_at INTEGER,
          attempts INTEGER NOT NULL DEFAULT 0,
          retried_at INTEGER,
          failed_at INTEGER
        );
        CREATE TABLE unprocessable_tasks (
          identifier TEXT PRIMARY KEY,
          data TEXT,
          created_at INTEGER,
          claimed_at INTEGER,
          processed_at INTEGER,
          attempts INTEGER NOT NULL DEFAULT 0,
          retried_at INTEGER,
          eligible_at INTEGER,
          unprocessable_at INTEGER
        )
      `);
    },
  },
  },
];

function migrate(database: DatabaseSync) {
  for (const migration of migrations) {
    database.exec("BEGIN IMMEDIATE");

    const row = database.prepare("PRAGMA user_version").get();
    const current = Number(row?.["user_version"] ?? 1);

    if (current >= migration.version) {
      database.exec("COMMIT");
      continue;
    }

    try {
      migration.up(database);
      database.exec(`PRAGMA user_version = ${migration.version}`);
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }
}

export const create = <Name extends string, T extends Task<Name, Payload>>(
  path: string,
  tasks: T[],
) => {
  const database = new DatabaseSync(path);

  database.exec("PRAGMA busy_timeout = 5000");
  migrate(database);
  database.exec("PRAGMA journal_mode = WAL");

  const tasksByName = new Map<string, T>(tasks.map((task): [string, T] => [task.name, task]));

  // The envelope columns (identifier, attempts, timestamps) are typed by
  // the database schema; only the serialized payload is parsed, against
  // the schema of the task named by the row.
  const parseRow = (
    row: Record<string, unknown>,
    failedAt: number | null,
    eligibleAt: number | null,
  ): QueuedTask<T> | QueueStorageParseError => {
    const identifier = String(row["identifier"]);

    const data = row["data"];

    if (typeof data !== "string") {
      return new QueueStorageParseError(identifier, "stored data is not a string");
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(data);
    } catch {
      return new QueueStorageParseError(identifier, "stored data is not valid JSON");
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return new QueueStorageParseError(identifier, "stored data is not an object");
    }

    const record = parsed as Record<string, unknown>;
    const name = record["name"];
    const definition = typeof name === "string" ? tasksByName.get(name) : undefined;

    if (definition === undefined) {
      return new QueueStorageParseError(identifier, "stored data does not match any declared task");
    }

    const parsedPayload = QueuePayload.parse(definition.payload, record["payload"]);

    if (parsedPayload === undefined) {
      return new QueueStorageParseError(identifier, `payload does not match the schema of task "${definition.name}"`);
    }

    return {
      id: identifier,
      attempts: Number(row["attempts"]),
      retriedAt: row["retried_at"] === null ? null : Number(row["retried_at"]),
      failedAt,
      eligibleAt,
      name: definition.name,
      payload: parsedPayload,
    } as QueuedTask<T>;
  };

  const parseRows = (
    rows: Array<Record<string, unknown>>,
    failedAt: (row: Record<string, unknown>) => number | null,
    eligibleAt: (row: Record<string, unknown>) => number | null,
  ): Array<QueuedTask<T>> | QueueStorageParseError => {
    const tasks: Array<QueuedTask<T>> = [];

    for (const row of rows) {
      const parsed = parseRow(row, failedAt(row), eligibleAt(row));

      if (parsed instanceof QueueStorageParseError) {
        return parsed;
      }

      tasks.push(parsed);
    }

    return tasks;
  };

  const quarantine = (identifier: string) => {
    database.exec("BEGIN IMMEDIATE");

    try {
      database
        .prepare(`
          INSERT INTO unprocessable_tasks(identifier, data, created_at, claimed_at, processed_at, attempts, retried_at, eligible_at, unprocessable_at)
          SELECT identifier, data, created_at, claimed_at, processed_at, attempts, retried_at, eligible_at, ?
          FROM tasks
          WHERE identifier = ?
        `)
        .run(Date.now(), identifier);
      database.prepare("DELETE FROM tasks WHERE identifier = ?").run(identifier);
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  };

  return define(tasks, {
    find: async () => {
      const row = database
        .prepare(`
          UPDATE tasks
          SET claimed_at = ?
          WHERE identifier = (
            SELECT identifier
            FROM tasks
            WHERE claimed_at IS NULL AND processed_at IS NULL AND (eligible_at IS NULL OR eligible_at <= ?)
            ORDER BY COALESCE(eligible_at, created_at) ASC, attempts ASC, rowid ASC
            LIMIT 1
          )
          RETURNING identifier, data, attempts, retried_at, eligible_at
        `)
        .get(Date.now(), Date.now());

      if (row === undefined) {
        return undefined;
      }

      const parsed = parseRow(
        row as Record<string, unknown>,
        null,
        row["eligible_at"] === null ? null : Number(row["eligible_at"]),
      );

      if (parsed instanceof QueueStorageParseError) {
        quarantine(parsed.id);
        return parsed;
      }

      return parsed;
    },
    send: async (task) => {
      const query = database.prepare(`
        INSERT INTO tasks(identifier, data, created_at, claimed_at, processed_at)
        VALUES(?, ?, ?, NULL, NULL)
      `);
      query.run(task.id, JSON.stringify(task), Date.now());
    },
    processed: async (task) => {
      const query = database.prepare(`
        UPDATE tasks
        SET processed_at = ?
        WHERE identifier = ? AND processed_at IS NULL
      `);
      query.run(Date.now(), task.id);
    },
    retried: async (task, attempts, backoffMilliseconds, jitterMilliseconds) => {
      const row = database
        .prepare("SELECT attempts FROM tasks WHERE identifier = ?")
        .get(task.id);

      if (row === undefined) {
        return;
      }

      const newAttempts = task.attempts + 1;
      const now = Date.now();

      if (newAttempts >= attempts) {
        database.exec("BEGIN IMMEDIATE");

        try {
          database
            .prepare(`
              INSERT INTO failed_tasks(identifier, data, created_at, claimed_at, processed_at, attempts, retried_at, failed_at)
              SELECT identifier, data, created_at, claimed_at, processed_at, ?, retried_at, ?
              FROM tasks
              WHERE identifier = ?
            `)
            .run(newAttempts, now, task.id);
          database
            .prepare("DELETE FROM tasks WHERE identifier = ?")
            .run(task.id);
          database.exec("COMMIT");
        } catch (error) {
          database.exec("ROLLBACK");
          throw error;
        }

        return;
      }

      database
        .prepare(`
          UPDATE tasks
          SET attempts = ?, retried_at = ?, eligible_at = ?, claimed_at = NULL
          WHERE identifier = ?
        `)
        .run(newAttempts, now, now + backoffMilliseconds * newAttempts ** 2 + jitter(jitterMilliseconds), task.id);
    },
    list: async () => {
      const rows = database
        .prepare(`
          SELECT identifier, data, attempts, retried_at, eligible_at
          FROM tasks
          WHERE claimed_at IS NULL AND processed_at IS NULL
          ORDER BY COALESCE(eligible_at, created_at) ASC, attempts ASC, rowid ASC
        `)
        .all();

      return parseRows(
        rows as Array<Record<string, unknown>>,
        () => null,
        (row) => row["eligible_at"] === null ? null : Number(row["eligible_at"]),
      );
    },
    failed: async () => {
      const rows = database
        .prepare(`
          SELECT identifier, data, attempts, retried_at, failed_at
          FROM failed_tasks
          ORDER BY failed_at ASC, rowid ASC
        `)
        .all();

      return parseRows(
        rows as Array<Record<string, unknown>>,
        (row) => row["failed_at"] === null ? null : Number(row["failed_at"]),
        () => null,
      );
    },
    retry: async (task) => {
      database.exec("BEGIN IMMEDIATE");

      try {
        database
          .prepare(`
            INSERT INTO tasks(identifier, data, created_at, claimed_at, processed_at, attempts, retried_at, eligible_at)
            SELECT identifier, data, created_at, NULL, NULL, 0, NULL, NULL
            FROM failed_tasks
            WHERE identifier = ?
          `)
          .run(task.id);
        database
          .prepare("DELETE FROM failed_tasks WHERE identifier = ?")
          .run(task.id);
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        return new QueueStorageRetryError(String(error));
      }
    },
    remove: async (task) => {
      try {
        database
          .prepare("DELETE FROM failed_tasks WHERE identifier = ?")
          .run(task.id);
      } catch (error) {
        return new QueueStorageRemoveError(String(error));
      }
    },
  });
};
