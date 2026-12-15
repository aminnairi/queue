import { QueuedTask, QueueStorage, QueueStorageFindError } from ".";
import { Payload } from "../payload";
import { Task } from "../queue/task";

export class FlakyQueueStorage<T extends Task<string, Payload>> implements QueueStorage<T> {
  public constructor(private readonly tasks: Map<string, QueuedTask<T>> = new Map) {}

  public async find(): Promise<QueuedTask<T> | QueueStorageFindError | undefined> {
    const task = this.tasks.values().next().value;

    if (task === undefined) {
      return task;
    }

    if (Math.random() > 0.5) {
      return new QueueStorageFindError(task, "no reason, just for fun")
    }

    this.tasks.delete(task.name);

    return task;
  }

  public async send(task: QueuedTask<T>) {
    this.tasks.set(task.name, task);
  }

  public async processed(task: QueuedTask<T>) {
    this.tasks.delete(task.name);
  }
}

export function flaky<T extends Task<string, Payload>>(tasks: Array<T>) {
  void tasks;
  return new FlakyQueueStorage<T>();
}
