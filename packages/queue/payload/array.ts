import { Payload } from ".";

export type ArrayPayload<Items extends Payload = Payload> = {
  kind: "array";
  items: Items;
};

export function array<Items extends Payload>(items: Items): ArrayPayload<Items> {
  return {
    kind: "array",
    items,
  };
}
