import { Infer, Payload } from "../payload";
import { memory, MemoryQueueStorage, QueueStorage, QueueStorageFindError } from "../storage";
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
      name,
      payload,
    });
  }

  async function* handle(handlers: TaskHandlers<T>): AsyncGenerator<QueueStorageFindError | TaskHandleError | void> {
    const task = await storage.find();

    if (!task) {
      await seconds(interval);
      yield* handle(handlers);
      return;
    }

    if (task instanceof Error) {
      yield task;
      await seconds(interval);
      yield* handle(handlers);
      return;
    }

    yield handlers[task.name as T["name"]](task.payload as InferPayload<T>);
    await seconds(interval);
    yield* handle(handlers);
  }

  return {
    send,
    handle,
  };
}
