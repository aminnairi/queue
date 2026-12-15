export type BooleanPayload = {
  kind: "boolean";
};

export function boolean(): BooleanPayload {
  return {
    kind: "boolean",
  };
}
