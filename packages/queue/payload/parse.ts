import { Infer, Payload } from ".";

const failure: unique symbol = Symbol("parse-failure");

type ParseResult = unknown | typeof failure;

function parseValue(payload: Payload, value: unknown): ParseResult {
  switch (payload.kind) {
    case "string":
      return typeof value === "string" ? value : failure;

    case "number":
      return typeof value === "number" && Number.isFinite(value) ? value : failure;

    case "boolean":
      return typeof value === "boolean" ? value : failure;

    case "nullable":
      return value === null ? null : failure;

    case "optional":
      return value === undefined ? undefined : failure;

    case "array": {
      if (!Array.isArray(value)) {
        return failure;
      }

      const items: Array<unknown> = [];

      for (const item of value) {
        const parsed = parseValue(payload.items, item);

        if (parsed === failure) {
          return failure;
        }

        items.push(parsed);
      }

      return items;
    }

    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return failure;
      }

      const record = value as Record<string, unknown>;
      const result: Record<string, unknown> = {};

      for (const key of Object.keys(payload.properties)) {
        const property = payload.properties[key] as Payload;
        const parsed = parseValue(property, record[key]);

        if (parsed === failure) {
          return failure;
        }

        result[key] = parsed;
      }

      return result;
    }
  }
}

/**
 * Parse an unknown value against a payload schema, at runtime.
 *
 * Returns the value — projected onto the schema, so keys that are not
 * declared in the schema are stripped — when it matches, or `undefined`
 * when it does not. Missing keys reject unless the property is
 * `optional()`, and numbers must be finite.
 */
export function parse<P extends Payload>(payload: P, value: unknown): Infer<P> | undefined {
  const parsed = parseValue(payload, value);

  return parsed === failure ? undefined : (parsed as Infer<P>);
}
