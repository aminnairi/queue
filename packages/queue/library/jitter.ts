export function jitter(milliseconds: number) {
  if (milliseconds === 0) {
    return 0;
  }

  return Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * (milliseconds + 1));
}
