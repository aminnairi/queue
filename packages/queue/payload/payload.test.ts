import { describe, expect, expectTypeOf, test } from "vitest";
import { number, object, string, type Infer, type Payload } from "./index";
import { task, type InferPayload } from "../queue/task";

describe("payload builders", () => {
  test("string() describes a string payload", () => {
    expect(string()).toEqual({ kind: "string" });
    expectTypeOf<InferPayload<typeof emailTask>>().toEqualTypeOf<{ to: string }>();
  });

  test("number() describes a number payload", () => {
    expect(number()).toEqual({ kind: "number" });
    expectTypeOf<Infer<ReturnType<typeof number>>>().toEqualTypeOf<number>();
  });

  test("object() describes nested payload properties", () => {
    const payload = object({
      to: string(),
      invoice: object({
        id: string(),
        amount: number(),
      }),
    });

    expect(payload).toEqual({
      kind: "object",
      properties: {
        to: { kind: "string" },
        invoice: {
          kind: "object",
          properties: {
            id: { kind: "string" },
            amount: { kind: "number" },
          },
        },
      },
    });

    expectTypeOf<Infer<typeof payload>>().toEqualTypeOf<{
      to: string;
      invoice: { id: string; amount: number };
    }>();
    expectTypeOf<Payload>().toMatchTypeOf<object>();
  });
});

const emailTask = task({
  name: "email",
  payload: object({
    to: string(),
  }),
});

describe("task()", () => {
  test("returns the task declaration unchanged", () => {
    expect(emailTask).toEqual({
      name: "email",
      payload: { kind: "object", properties: { to: { kind: "string" } } },
    });
  });
});
