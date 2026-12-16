import { QueuedTask, QueueStorage, QueueStorageFindError } from ".";
import { jitter } from "../library/jitter";
import { Payload } from "../payload";
import { Task } from "../queue/task";

export class FlakyQueueStorage<T extends Task<string, Payload>> implements QueueStorage<T> {
  private readonly deadLettered = new Map<string, QueuedTask<T>>();

  public constructor(private readonly tasks: Map<string, QueuedTask<T>> = new Map) {}

  public async find(): Promise<QueuedTask<T> | QueueStorageFindError | undefined> {
    const now = Date.now();
    const task = [...this.tasks.values()].find((candidate) => candidate.eligibleAt === null || candidate.eligibleAt <= now);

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

  public async retried(task: QueuedTask<T>, attempts: number, backoffMilliseconds: number, jitterMilliseconds: number) {
    const now = Date.now();
    const nextAttempts = task.attempts + 1;
    const retriedTask: QueuedTask<T> = {
      ...task,
      attempts: nextAttempts,
      retriedAt: now,
      eligibleAt: now + backoffMilliseconds * nextAttempts ** 2 + jitter(jitterMilliseconds),
    };

    this.tasks.delete(task.id);

    if (retriedTask.attempts >= attempts) {
      this.deadLettered.set(task.id, { ...retriedTask, failedAt: now, eligibleAt: null });
      return;
    }

    this.tasks.set(task.id, retriedTask);
  }

  public async failed() {
    return [...this.deadLettered.values()];
  }

  public async list() {
    return [...this.tasks.values()];
  }

  public async retry(task: QueuedTask<T>) {
    this.deadLettered.delete(task.id);
    this.tasks.set(task.id, { ...task, attempts: 0, retriedAt: null, failedAt: null, eligibleAt: null });
  }

  public async remove(task: QueuedTask<T>) {
    this.deadLettered.delete(task.id);
  }
}

export function flaky<T extends Task<string, Payload>>(tasks: Array<T>) {
  void tasks;
  return new FlakyQueueStorage<T>();
}
