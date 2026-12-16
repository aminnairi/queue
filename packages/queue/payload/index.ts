import { ArrayPayload } from "./array";
import { BooleanPayload } from "./boolean";
import { NullablePayload } from "./nullable";
import { NumberPayload } from "./number";
import { ObjectPayload } from "./object";
import { StringPayload } from "./string";
import { OptionalPayload } from "./optional";

export type Payload =
  | ObjectPayload<any>
  | ArrayPayload<any>
  | StringPayload
  | NumberPayload
  | BooleanPayload
  | NullablePayload
  | OptionalPayload;

export type Infer<P extends Payload> =
  P extends ObjectPayload<infer Properties>
  ? { [Key in keyof Properties]: Infer<Properties[Key]> }
  : P extends ArrayPayload<infer Items>
  ? Array<Infer<Items>>
  : P extends StringPayload
  ? string
  : P extends NumberPayload
  ? number
  : P extends BooleanPayload
  ? boolean
  : P extends NullablePayload
  ? null
  : P extends OptionalPayload
  ? undefined
  : never;

export * from "./string";
export * from "./number";
export * from "./boolean";
export * from "./nullable";
export * from "./optional";
export * from "./array";
export * from "./object";
export * from "./parse";
