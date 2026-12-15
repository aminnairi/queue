import { Payload } from ".";

export type ObjectPayload<Properties extends Record<PropertyKey, Payload>> = {
  kind: "object";
  properties: Properties;
};

export function object<Properties extends Record<string, Payload>>(
  properties: Properties,
): ObjectPayload<Properties> {
  return {
    kind: "object",
    properties,
  };
}

