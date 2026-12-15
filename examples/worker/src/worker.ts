import * as Queue from "@aminnairi/queue";
import { Table } from "console-table-printer";
import { exhaustive } from "exhaustive";
import { tasks } from "./tasks";

const storage = Queue.storage.sqlite.create("./queue.sqlite", tasks);

const queue = Queue.create({
  storage,
  tasks,
});

async function main() {
  const command = process.argv[2];
  const argument = process.argv[3];

  if (command === "failed") {
    const failed = await queue.failed();

    if (failed.length === 0) {
      return console.log("[worker] No failed tasks");
    }

    const table = new Table({
      title: "Failed tasks",
      columns: [
        { name: "id", title: "ID" },
        { name: "name", title: "Name" },
        { name: "payload", title: "Payload" },
        { name: "attempts", title: "Attempts", alignment: "right" },
        { name: "failedAt", title: "Failed at" },
      ],
    });

    for (const task of failed) {
      table.addRow({
        id: task.id,
        name: task.name,
        payload: JSON.stringify(task.payload),
        attempts: task.attempts,
        failedAt: task.failedAt === null ? "-" : new Date(task.failedAt).toISOString(),
      });
    }

    table.printTable();
    return;
  }

  if (command === "list") {
    const pending = await queue.list();

    if (pending.length === 0) {
      console.log("[worker] No pending tasks");
    }

    if (pending.length > 0) {
      const table = new Table({
        title: "Pending tasks",
        columns: [
          { name: "id", title: "ID" },
          { name: "name", title: "Name" },
          { name: "payload", title: "Payload" },
          { name: "attempts", title: "Attempts", alignment: "right" },
          { name: "retriedAt", title: "Retried at" },
        ],
      });

      for (const task of pending) {
        table.addRow({
          id: task.id,
          name: task.name,
          payload: JSON.stringify(task.payload),
          attempts: task.attempts,
          retriedAt: task.retriedAt === null ? "-" : new Date(task.retriedAt).toISOString(),
        });
      }

      table.printTable();
    }

    const failed = await queue.failed();
    return console.log(`[worker] ${pending.length} pending task(s), ${failed.length} failed task(s)`);
  }

  if (command === "retry") {
    if (argument === undefined) {
      console.error("[worker] Missing task id (or \"all\") for retry");
      return process.exit(1);
    }

    if (argument === "all") {
      const error = await queue.retryAll();

      if (error instanceof Error) {
        console.error(`[worker] Failed to retry all failed tasks: ${error.reason}`);
        return process.exit(1);
      }

      return console.log("[worker] Retried all failed tasks");
    }

    const error = await queue.retry({ id: argument });

    if (error instanceof Error) {
      console.error(`[worker] Failed to retry task ${argument}: ${error.reason}`);
      return process.exit(1);
    }

    return console.log(`[worker] Retried task ${argument}`);
  }

  if (command === "remove") {
    if (argument === undefined) {
      console.error("[worker] Missing task id for remove");
      return process.exit(1);
    }

    const error = await queue.remove({ id: argument });

    if (error instanceof Error) {
      console.error(`[worker] Failed to remove task ${argument}: ${error.reason}`);
      return process.exit(1);
    }

    return console.log(`[worker] Removed failed task ${argument}`);
  }

  if (command !== undefined) {
    console.error(`[worker] Unknown command "${command}". Usage: worker [list|failed|retry <id>|retry all|remove <id>]`);
    return process.exit(1);
  }

  const handler = queue.handle({
    email: async (email) => {
      console.log(`[worker] Sending email to ${email.to}`);
    },
    invoice: async (invoice) => {
      console.log(`[worker] Sending invoice ${invoice.id}...`);
    },
  });

  for await (const error of handler) {
    if (error instanceof Error) {
      exhaustive.tag(error, "name", {
        QueueStorageFindError: (findError) =>
          console.error(`[worker] Error while handling task (${JSON.stringify(findError.task)}): ${findError.reason}`),
        "": (handleError) => console.error(`[worker] Task failed: ${handleError.message}`),
        _: (corrupt) => console.error(`[worker] There has been an unknown error: ${String(corrupt)}`),
      });

      continue;
    }

    console.log(`[worker] Task succeeded`);
  }
}

await main();
