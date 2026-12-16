import { Infer, Payload } from "../payload";
import { memory, QueuedTask, QueueStorage, QueueStorageFindError, QueueStorageParseError } from "../storage";
import { InferPayload, Task } from "./task";
import { milliseconds } from "../library/milliseconds";

export class TaskHandleError extends Error {
  public override readonly name = "TaskHandleError";
}

export interface CreateOptions<T extends Task<string, Payload>> {
  /**
   * Storage strategy used to store tasks and retrive them at interval. Default to memory storage strategy.
   */
  storage?: QueueStorage<T>;
  /*
   * Number of milliseconds to wait before find a new task. Default to 1000.
   */
  intervalMilliseconds?: number;
  /**
   * Number of attempts after which a failing task is parked in the
   * dead-letter storage instead of being retried again. Default to 3.
   */
  attempts?: number;
  /**
   * Base delay in milliseconds used to schedule a failed task's next
   * attempt: it becomes eligible again after
   * `backoffMilliseconds * attempts ** 2` (attempts after increment),
   * and is not claimed by any worker before then. Default to 1000.
   */
  backoffMilliseconds?: number;
  /**
   * Extra random delay in milliseconds, drawn uniformly from
   * `[0, jitterMilliseconds]` and added to the schedule when a task is
   * retried, so tasks that failed together do not become eligible
   * again at the same instant. Default to 0 (no jitter).
   */
  jitterMilliseconds?: number;
  tasks: Array<T>;
}

export type TaskHandlers<T extends Task<string, Payload>> = {
  [Name in T["name"]]: (
    payload: InferPayload<Extract<T, { name: Name }>>,
  ) => Promise<void | TaskHandleError>;
};

export function create<T extends Task<string, Payload>>(options: CreateOptions<T>) {
  const storage = options.storage ?? memory(options.tasks);
  const intervalMilliseconds = options.intervalMilliseconds ?? 1000;
  const attempts = options.attempts ?? 3;
  const backoffMilliseconds = options.backoffMilliseconds ?? 1000;
  const jitterMilliseconds = options.jitterMilliseconds ?? 0;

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
      eligibleAt: null,
      name,
      payload,
    });
  }

  async function* handle(handlers: TaskHandlers<T>): AsyncGenerator<QueueStorageFindError | QueueStorageParseError | TaskHandleError | void> {
    while (true) {
      const task = await storage.find();

      if (!task) {
        await milliseconds(intervalMilliseconds);
        continue;
      }

      if (task instanceof Error) {
        yield task;
        await milliseconds(intervalMilliseconds);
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
        await storage.retried(task as QueuedTask<T>, attempts, backoffMilliseconds, jitterMilliseconds);
      } else {
        await storage.processed(task as QueuedTask<T>);
      }

      yield result;
      await milliseconds(intervalMilliseconds);
    }
  }

  async function failed() {
    return storage.failed();
  }

  async function list() {
    return storage.list();
  }

  async function retry({ id }: { id: string }) {
    const failed = await storage.failed();

    if (failed instanceof Error) {
      return failed;
    }

    const task = failed.find((candidate) => candidate.id === id);

    if (task === undefined) {
      return;
    }

    return storage.retry(task);
  }

  async function retryAll() {
    const tasks = await storage.failed();

    if (tasks instanceof Error) {
      return tasks;
    }

    for (const task of tasks) {
      const error = await storage.retry(task);

      if (error instanceof Error) {
        return error;
      }
    }
  }

  async function remove({ id }: { id: string }) {
    const failed = await storage.failed();

    if (failed instanceof Error) {
      return failed;
    }

    const task = failed.find((candidate) => candidate.id === id);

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
