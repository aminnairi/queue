import { Infer, Payload } from "../payload";
import { memory, QueuedTask, QueueStorage, QueueStorageFindError } from "../storage";
import { InferPayload, Task } from "./task";
import { seconds } from "../library/seconds";

export class TaskHandleError extends Error {
  public override readonly name = "";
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

  void options;

  function send<N extends T["name"], P extends Infer<Extract<T, { name: N }>["payload"]>>(
    name: N,
    payload: P,
  ) {
    return storage.send({
      id: crypto.randomUUID(),
      attempts: 0,
      retriedAt: null,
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
        await storage.retried(task as QueuedTask<T>);
      } else {
        await storage.processed(task as QueuedTask<T>);
      }

      yield result;
      await seconds(interval);
    }
  }

  return {
    send,
    handle,
  };
}
