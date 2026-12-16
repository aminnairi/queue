import { describe, expect, expectTypeOf, test } from "vitest";
import { array, boolean, nullable, number, object, optional, parse, string, type Infer, type Payload } from "./index";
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

describe("parse()", () => {
  test("parses primitives and rejects mismatched types", () => {
    expect(parse(string(), "a")).toBe("a");
    expect(parse(string(), 1)).toBeUndefined();
    expect(parse(number(), 1.5)).toBe(1.5);
    expect(parse(number(), "1")).toBeUndefined();
    expect(parse(boolean(), true)).toBe(true);
    expect(parse(boolean(), 0)).toBeUndefined();
  });

  test("rejects non-finite numbers", () => {
    expect(parse(number(), Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(parse(number(), Number.NaN)).toBeUndefined();
  });

  test("parses nullable and optional markers", () => {
    expect(parse(nullable(), null)).toBeNull();
    expect(parse(nullable(), "x")).toBeUndefined();
    expect(parse(optional(), undefined)).toBeUndefined();
    expect(parse(optional(), "x")).toBeUndefined();
  });

  test("parses arrays element by element", () => {
    expect(parse(array(number()), [1, 2])).toEqual([1, 2]);
    expect(parse(array(number()), [])).toEqual([]);
    expect(parse(array(number()), [1, "x"])).toBeUndefined();
    expect(parse(array(number()), "nope")).toBeUndefined();
  });

  test("parses objects, strips undeclared keys, and rejects missing or mistyped properties", () => {
    const schema = object({ to: string(), amount: number(), meta: optional(), deletedAt: nullable() });

    expect(parse(schema, { to: "a@b.c", amount: 1, deletedAt: null, extra: "corrupt" })).toEqual({ to: "a@b.c", amount: 1, meta: undefined, deletedAt: null });
    expect(parse(schema, { amount: 1, deletedAt: null })).toBeUndefined();
    expect(parse(schema, { to: "a@b.c", amount: "1", deletedAt: null })).toBeUndefined();
    expect(parse(schema, null)).toBeUndefined();
    expect(parse(schema, [1])).toBeUndefined();
    expect(parse(schema, "nope")).toBeUndefined();
  });

  test("parses nested objects and arrays of objects", () => {
    const schema = object({ invoice: object({ id: string() }), lines: array(object({ id: string() })) });

    expect(parse(schema, { invoice: { id: "1" }, lines: [{ id: "2" }] })).toEqual({ invoice: { id: "1" }, lines: [{ id: "2" }] });
    expect(parse(schema, { invoice: { id: 1 }, lines: [] })).toBeUndefined();
  });
});
