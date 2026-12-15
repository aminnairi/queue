export interface NumberPayload {
  kind: "number"
}

export function number(): NumberPayload {
  return {
    kind: "number",
  };
}
