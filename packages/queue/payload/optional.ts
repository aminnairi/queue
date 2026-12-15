export type OptionalPayload = {
  kind: "optional";
};

export function optional(): OptionalPayload {
  return {
    kind: "optional",
  };
}
