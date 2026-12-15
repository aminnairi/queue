import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { define } from "..";
import { Task } from "../../queue";
import { Payload } from "../../payload";

export const create = <Name extends string, T extends Task<Name, Payload>>(path: string, tasks: T[]) => {
  const database = new DatabaseSync(path);
  database.exec("CREATE TABLE IF NOT EXISTS tasks(identifier TEXT PRIMARY KEY, data TEXT)");

  return define(tasks, {
    find: async () => {
      const query = database.prepare("SELECT identifier, data FROM tasks LIMIT 1");
      const row = query.get();

      if (row === undefined) {
        return row;
      }

      const data = row["data"];

      if (typeof data !== "string") {
        return undefined;
      }

      {
        const query = database.prepare("DELETE FROM tasks WHERE identifier = ?");
        query.run(row["identifier"]);
      }

      return JSON.parse(data);
    },
    send: async (task) => {
      const query = database.prepare("INSERT INTO tasks(identifier, data) VALUES(?, ?)");
      query.run(randomUUID(), JSON.stringify(task));
    },
  });
};
