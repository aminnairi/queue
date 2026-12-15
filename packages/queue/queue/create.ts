import { Infer, Payload } from "../payload";
import { memory, QueuedTask, QueueStorage, QueueStorageFindError } from "../storage";
import { InferPayload, Task } from "./task";
import { seconds } from "../library/seconds";

export class TaskHandleError extends Error {
  public override readonly name = "TaskHandleError";
}

export interface CreateOptions<T extends Task<string, Payload>> {
  /**
   * Storage strategy used to store tasks and retrive them at interval. Default to memory storage strategy.
   */
  storage?: QueueStorage<T>;
  /*
   * Number of seconds to wait before find a new task. Default to 1.
   */
  interval?: number;
  /**
   * Number of attempts after which a failing task is parked in the
   * dead-letter storage instead of being retried again. Default to 3.
   */
  maxAttempts?: number;
  tasks: Array<T>;
}

export type TaskHandlers<T extends Task<string, Payload>> = {
  [Name in T["name"]]: (
    payload: InferPayload<Extract<T, { name: Name }>>,
  ) => Promise<void | TaskHandleError>;
};

export function create<T extends Task<string, Payload>>(options: CreateOptions<T>) {
  const storage = options.storage ?? memory(options.tasks);
  const interval = options.interval ?? 1;
  const maxAttempts = options.maxAttempts ?? 3;

  void options;

  function send<N extends T["name"], P extends Infer<Extract<T, { name: N }>["payload"]>>(
    name: N,
    payload: P,
  ) {
    return storage.send({
      id: crypto.randomUUID(),
      attempts: 0,
      retriedAt: null,
      failedAt: null,
      name,
      payload,
    });
  }

  async function* handle(handlers: TaskHandlers<T>): AsyncGenerator<QueueStorageFindError | TaskHandleError | void> {
    while (true) {
      const task = await storage.find();

      if (!task) {
        await seconds(interval);
        continue;
      }

      if (task instanceof Error) {
        yield task;
        await seconds(interval);
        continue;
      }

      let result: void | TaskHandleError;

      try {
        result = await handlers[task.name as T["name"]](task.payload as InferPayload<T>);
      } catch (error) {
        result =
          error instanceof TaskHandleError
            ? error
            : new TaskHandleError(error instanceof Error ? error.message : String(error));
      }

      if (result instanceof Error) {
        await storage.retried(task as QueuedTask<T>, maxAttempts);
      } else {
        await storage.processed(task as QueuedTask<T>);
      }

      yield result;
      await seconds(interval);
    }
  }

  async function failed() {
    return storage.failed();
  }

  async function list() {
    return storage.list();
  }

  async function retry({ id }: { id: string }) {
    const task = (await storage.failed()).find((candidate) => candidate.id === id);

    if (task === undefined) {
      return;
    }

    return storage.retry(task);
  }

  async function retryAll() {
    const tasks = await storage.failed();

    for (const task of tasks) {
      const error = await storage.retry(task);

      if (error instanceof Error) {
        return error;
      }
    }
  }

  async function remove({ id }: { id: string }) {
    const task = (await storage.failed()).find((candidate) => candidate.id === id);

    if (task === undefined) {
      return;
    }

    return storage.remove(task);
  }

  return {
    send,
    handle,
    failed,
    list,
    retry,
    retryAll,
    remove,
  };
}
