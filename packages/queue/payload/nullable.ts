export type NullablePayload = {
  kind: "nullable";
};

export function nullable(): NullablePayload {
  return {
    kind: "nullable",
  };
}
