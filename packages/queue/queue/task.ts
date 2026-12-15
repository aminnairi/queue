import { Infer, Payload } from "../payload";

export interface Task<Name extends string, P extends Payload> {
  name: Name
  payload: P
}

export type InferPayload<T extends Task<string, Payload>> = Infer<T["payload"]>

export function task<Name extends string, T extends Task<Name, Payload>>(task: T): T {
  return task;
}
