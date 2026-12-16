import { DatabaseSync } from "node:sqlite";
import { define, QueueStorageRemoveError, QueueStorageRetryError } from "..";
import { Task } from "../../queue";
import { Payload } from "../../payload";
import { jitter } from "../../library/jitter";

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
        )
      `);
    },
  },
];

function migrate(database: DatabaseSync) {
  for (const migration of migrations) {
    const row = database.prepare("PRAGMA user_version").get();
    const current = Number(row?.["user_version"] ?? 1);

    if (current >= migration.version) {
      continue;
    }

    database.exec("BEGIN IMMEDIATE");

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

  migrate(database);

  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA busy_timeout = 5000");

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
          RETURNING data, attempts, retried_at, eligible_at
        `)
        .get(Date.now(), Date.now());

      if (row === undefined) {
        return undefined;
      }

      const data = row["data"];

      if (typeof data !== "string") {
        return undefined;
      }

      return {
        ...JSON.parse(data),
        attempts: Number(row["attempts"]),
        retriedAt: row["retried_at"] === null ? null : Number(row["retried_at"]),
        failedAt: null,
        eligibleAt: row["eligible_at"] === null ? null : Number(row["eligible_at"]),
      };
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
          SELECT data, attempts, retried_at, eligible_at
          FROM tasks
          WHERE claimed_at IS NULL AND processed_at IS NULL
          ORDER BY COALESCE(eligible_at, created_at) ASC, attempts ASC, rowid ASC
        `)
        .all();

      return rows.map((row) => ({
        ...JSON.parse(row["data"] as string),
        attempts: Number(row["attempts"]),
        retriedAt: row["retried_at"] === null ? null : Number(row["retried_at"]),
        failedAt: null,
        eligibleAt: row["eligible_at"] === null ? null : Number(row["eligible_at"]),
      }));
    },
    failed: async () => {
      const rows = database
        .prepare(`
          SELECT data, attempts, retried_at, failed_at
          FROM failed_tasks
          ORDER BY failed_at ASC, rowid ASC
        `)
        .all();

      return rows.map((row) => ({
        ...JSON.parse(row["data"] as string),
        attempts: Number(row["attempts"]),
        retriedAt: row["retried_at"] === null ? null : Number(row["retried_at"]),
        failedAt: row["failed_at"] === null ? null : Number(row["failed_at"]),
        eligibleAt: null,
      }));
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
