import { NumberPayload } from "./number";
import { ObjectPayload } from "./object";
import { StringPayload } from "./string";

export type Payload = ObjectPayload<any> | StringPayload | NumberPayload;

export type Infer<P extends Payload> =
  P extends ObjectPayload<infer Properties>
  ? { [Key in keyof Properties]: Infer<Properties[Key]> }
  : P extends StringPayload
  ? string
  : P extends NumberPayload
  ? number
  : never;

export * from "./string";
export * from "./object";
export * from "./number";
