export type StringPayload = {
  kind: "string";
};

export function string(): StringPayload {
  return {
    kind: "string",
  };
}
