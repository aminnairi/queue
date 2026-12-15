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
  name: T["name"]
  payload: Infer<Extract<T, { name: T["name"] }>["payload"]>
}

export interface QueueStorage<T extends Task<string, Payload>> {
  send(task: QueuedTask<T>): Promise<void | QueueStorageSendError>
  find(): Promise<QueuedTask<T> | QueueStorageFindError | undefined>
}

export function define<T extends Task<string, Payload>>(tasks: T[], storage: QueueStorage<T>): QueueStorage<T> {
  void tasks;
  return storage;
}

export * from "./memory";
export * from "./flaky";
export * as sqlite from "./sqlite";
