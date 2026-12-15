import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { define } from "..";
import { Task } from "../../queue";
import { Payload } from "../../payload";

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
          processed_at INTEGER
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

  return define(tasks, {
    find: async () => {
      const row = database
        .prepare(`
          UPDATE tasks
          SET claimed_at = ?
          WHERE identifier = (
            SELECT identifier
            FROM tasks
            WHERE claimed_at IS NULL AND processed_at IS NULL
            ORDER BY created_at ASC, rowid ASC
            LIMIT 1
          )
          RETURNING data
        `)
        .get(Date.now());

      if (row === undefined) {
        return undefined;
      }

      const data = row["data"];

      if (typeof data !== "string") {
        return undefined;
      }

      return JSON.parse(data);
    },
    send: async (task) => {
      const query = database.prepare(`
        INSERT INTO tasks(identifier, data, created_at, claimed_at, processed_at)
        VALUES(?, ?, ?, NULL, NULL)
      `);
      query.run(randomUUID(), JSON.stringify(task), Date.now());
    },
    processed: async (task) => {
      const query = database.prepare(`
        UPDATE tasks
        SET processed_at = ?
        WHERE identifier = (
          SELECT identifier
          FROM tasks
          WHERE data = ? AND processed_at IS NULL
          ORDER BY rowid ASC
          LIMIT 1
        )
      `);
      query.run(Date.now(), JSON.stringify(task));
    },
  });
};
