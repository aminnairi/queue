import { QueuedTask, QueueStorage, QueueStorageFindError, QueueStorageOptions } from ".";
import { Payload } from "../payload";
import { Task } from "../queue/task";

export class FlakyQueueStorage<T extends Task<string, Payload>> implements QueueStorage<T> {
  private readonly failed = new Map<string, QueuedTask<T>>();
  private readonly maxAttempts: number;

  public constructor(private readonly tasks: Map<string, QueuedTask<T>> = new Map, options: QueueStorageOptions = {}) {
    this.maxAttempts = options.maxAttempts ?? 3;
  }

  public async find(): Promise<QueuedTask<T> | QueueStorageFindError | undefined> {
    const task = this.tasks.values().next().value;

    if (task === undefined) {
      return task;
    }

    if (Math.random() > 0.5) {
      return new QueueStorageFindError(task, "no reason, just for fun")
    }

    this.tasks.delete(task.id);

    return task;
  }

  public async send(task: QueuedTask<T>) {
    this.tasks.set(task.id, task);
  }

  public async processed(task: QueuedTask<T>) {
    this.tasks.delete(task.id);
  }

  public async retried(task: QueuedTask<T>) {
    const retriedTask: QueuedTask<T> = { ...task, attempts: task.attempts + 1, retriedAt: Date.now() };

    this.tasks.delete(task.id);

    if (retriedTask.attempts >= this.maxAttempts) {
      this.failed.set(task.id, retriedTask);
      return;
    }

    this.tasks.set(task.id, retriedTask);
  }
}

export function flaky<T extends Task<string, Payload>>(tasks: Array<T>, options: QueueStorageOptions = {}) {
  void tasks;
  return new FlakyQueueStorage<T>(new Map(), options);
}
