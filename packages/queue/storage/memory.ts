import { QueuedTask, QueueStorage, QueueStorageFindError, QueueStorageSendError } from ".";
import { Payload } from "../payload";
import { Task } from "../queue";

export class MemoryQueueStorage<T extends Task<string, Payload>> implements QueueStorage<T> {
  public constructor(private readonly tasks: Map<string, QueuedTask<T>> = new Map) {}

  public async find(): Promise<QueuedTask<T> | QueueStorageFindError | undefined> {
    const task = this.tasks.values().next().value;

    if (task === undefined) {
      return task;
    }

    this.tasks.delete(task.name);

    return task;
  }

  public async send(task: QueuedTask<T>): Promise<void | QueueStorageSendError> {
    this.tasks.set(task.name, task);
  }

  public async processed(task: QueuedTask<T>) {
    this.tasks.delete(task.name);
  }
}

export function memory<T extends Task<string, Payload>>(tasks: Array<T>) {
  void tasks;
  return new MemoryQueueStorage<T>();
}
