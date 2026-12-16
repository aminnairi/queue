export const pickRandom = <T>(values: readonly T[]): T => {
  const index = Math.floor(Math.random() * values.length);
  const value = values[index];

  if (value === undefined) {
    throw new Error("Cannot pick a random value from an empty array");
  }

  return value;
};
