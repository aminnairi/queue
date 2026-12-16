import { Infer, Payload } from "../payload";
import { Task } from "../queue";

export class QueueStorageFindError extends Error {
  public override readonly name = "QueueStorageFindError";

  public constructor(public readonly task: QueuedTask<any>, public readonly reason: string) {
    super();
  }
}

/**
 * A stored task could not be parsed against its declared schema (e.g. it
 * was corrupted by an external system). Carries the raw task `id` and a
 * `reason`; `find` quarantines such tasks instead of delivering them.
 */
export class QueueStorageParseError extends Error {
  public override readonly name = "QueueStorageParseError";

  public constructor(public readonly id: string, public readonly reason: string) {
    super();
  }
}

export class QueueStorageRetryError extends Error {
  public override readonly name = "QueueStorageRetryError";

  public constructor(public readonly reason: string) {
    super();
  }
}

export class QueueStorageRemoveError extends Error {
  public override readonly name = "QueueStorageRemoveError";

  public constructor(public readonly reason: string) {
    super();
  }
}

export class QueueStorageSendError extends Error {
  public override readonly name = "QueueStorageSendError ";

  public constructor(public readonly reason: string) {
    super();
  }
}

export interface QueuedTask<T extends Task<string, Payload>> {
  id: string
  attempts: number
  retriedAt: number | null
  failedAt: number | null
  eligibleAt: number | null
  name: T["name"]
  payload: Infer<Extract<T, { name: T["name"] }>["payload"]>
}

export interface QueueStorage<T extends Task<string, Payload>> {
  send(task: QueuedTask<T>): Promise<void | QueueStorageSendError>
  find(): Promise<QueuedTask<T> | QueueStorageFindError | QueueStorageParseError | undefined>
  /**
   * Mark a task previously returned by `find` as processed, e.g. by
   * deleting it or by recording when it was successfully handled.
   */
  processed(task: QueuedTask<T>): Promise<void>
  /**
   * Requeue a task whose handler failed: increment its attempts, stamp
   * `retriedAt`, and make it pending again behind the other tasks. Once
   * its attempts reach `attempts`, park it in the dead-letter
   * storage instead of making it pending again.
   */
  retried(task: QueuedTask<T>, attempts: number, backoffMilliseconds: number, jitterMilliseconds: number): Promise<void>
  /**
   * List every task parked in the dead-letter storage, oldest failure
   * first.
   */
  failed(): Promise<Array<QueuedTask<T>> | QueueStorageParseError>
  /**
   * List every pending task, in the order `find` would claim them.
   */
  list(): Promise<Array<QueuedTask<T>> | QueueStorageParseError>
  /**
   * Requeue a dead-lettered task with a fresh attempt count.
   */
  retry(task: QueuedTask<T>): Promise<void | QueueStorageRetryError>
  /**
   * Permanently remove a dead-lettered task.
   */
  remove(task: QueuedTask<T>): Promise<void | QueueStorageRemoveError>
}

export function define<T extends Task<string, Payload>>(tasks: T[], storage: QueueStorage<T>): QueueStorage<T> {
  void tasks;
  return storage;
}

export * from "./memory";
export * from "./flaky";
