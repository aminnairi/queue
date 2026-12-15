import * as Queue from "@aminnairi/queue";
import { Table } from "console-table-printer";
import { tasks } from "./tasks";

// 1. Define the storage shared with the client
const storage = Queue.storage.sqlite.create("./queue.sqlite", tasks);

// 2. Define the queue
const queue = Queue.create({
  storage,
  tasks,
});

// 3. Act as a CLI when a command argument is given:
//    node dist/worker.js <command> [id]
//    (npm run worker:failed, npm run worker:retry -- <id>, ...)
const command = process.argv[2];
const argument = process.argv[3];

if (command === "failed") {
  const failed = await queue.failed();

  if (failed.length === 0) {
    console.log("[worker] No failed tasks");
  }

  if (failed.length > 0) {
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
  }
} else if (command === "list") {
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
  console.log(`[worker] ${pending.length} pending task(s), ${failed.length} failed task(s)`);
} else if (command === "retry") {
  if (argument === undefined) {
    console.error("[worker] Missing task id (or \"all\") for retry");
    process.exitCode = 1;
  } else if (argument === "all") {
    const error = await queue.retryAll();

    if (error instanceof Error) {
      console.error(`[worker] Failed to retry all failed tasks: ${error.reason}`);
      process.exitCode = 1;
    } else {
      console.log(`[worker] Retried all failed tasks`);
    }
  } else {
    const error = await queue.retry({ id: argument });

    if (error instanceof Error) {
      console.error(`[worker] Failed to retry task ${argument}: ${error.reason}`);
      process.exitCode = 1;
    } else {
      console.log(`[worker] Retried task ${argument}`);
    }
  }
} else if (command === "remove") {
  if (argument === undefined) {
    console.error("[worker] Missing task id for remove");
    process.exitCode = 1;
  } else {
    const error = await queue.remove({ id: argument });

    if (error instanceof Error) {
      console.error(`[worker] Failed to remove task ${argument}: ${error.reason}`);
      process.exitCode = 1;
    } else {
      console.log(`[worker] Removed failed task ${argument}`);
    }
  }
} else if (command !== undefined) {
  console.error(`[worker] Unknown command "${command}". Usage: worker [list|failed|retry <id>|retry all|remove <id>]`);
  process.exitCode = 1;
} else {
  // 4. No command: run as a worker and handle all tasks sent by clients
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
      switch (error.name) {
        case "QueueStorageFindError":
          console.error(`[worker] Error while handling task (${JSON.stringify(error.task)}): ${error.reason}`);
          break;

        default:
          console.error(`[worker] There has been an unknown error: ${error.message}`);
          break;
      }

      continue;
    }

    console.log(`[worker] Task succeeded`);
  }
}
