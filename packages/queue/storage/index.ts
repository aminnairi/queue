import { Infer, Payload } from "../payload";
import { Task } from "../queue";

export class QueueStorageFindError extends Error {
  public override readonly name = "QueueStorageFindError";

  public constructor(public readonly task: QueuedTask<any>, public readonly reason: string) {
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
  name: T["name"]
  payload: Infer<Extract<T, { name: T["name"] }>["payload"]>
}

export interface QueueStorage<T extends Task<string, Payload>> {
  send(task: QueuedTask<T>): Promise<void | QueueStorageSendError>
  find(): Promise<QueuedTask<T> | QueueStorageFindError | undefined>
  /**
   * Mark a task previously returned by `find` as processed, e.g. by
   * deleting it or by recording when it was successfully handled.
   */
  processed(task: QueuedTask<T>): Promise<void>
}

export function define<T extends Task<string, Payload>>(tasks: T[], storage: QueueStorage<T>): QueueStorage<T> {
  void tasks;
  return storage;
}

export * from "./memory";
export * from "./flaky";
export * as sqlite from "./sqlite";
