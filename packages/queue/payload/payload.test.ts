import { describe, expect, expectTypeOf, test } from "vitest";
import { array, boolean, nullable, number, object, optional, string, type Infer, type Payload } from "./index";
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

  test("boolean() describes a boolean payload", () => {
    expect(boolean()).toEqual({ kind: "boolean" });
    expectTypeOf<Infer<ReturnType<typeof boolean>>>().toEqualTypeOf<boolean>();
  });

  test("nullable() describes a null payload", () => {
    expect(nullable()).toEqual({ kind: "nullable" });
    expectTypeOf<Infer<ReturnType<typeof nullable>>>().toEqualTypeOf<null>();
  });

  test("optional() describes an undefined payload", () => {
    expect(optional()).toEqual({ kind: "optional" });
    expectTypeOf<Infer<ReturnType<typeof optional>>>().toEqualTypeOf<undefined>();
  });

  test("array() describes an array of another payload", () => {
    const payload = array(string());

    expect(payload).toEqual({ kind: "array", items: { kind: "string" } });
    expectTypeOf<Infer<typeof payload>>().toEqualTypeOf<Array<string>>();
  });

  test("all payload kinds compose inside objects and arrays", () => {
    const example = task({
      name: "profile-updated",
      payload: object({
        active: boolean(),
        deletedAt: nullable(),
        nickname: optional(),
        scores: array(number()),
        previous: array(object({ id: string() })),
      }),
    });

    expectTypeOf<InferPayload<typeof example>>().toEqualTypeOf<{
      active: boolean;
      deletedAt: null;
      nickname: undefined;
      scores: Array<number>;
      previous: Array<{ id: string }>;
    }>();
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
