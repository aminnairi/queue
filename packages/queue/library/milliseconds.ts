export function milliseconds(value: number) {
  return new Promise<void>(resolve => {
    setTimeout(() => {
      resolve();
    }, value);
  });
}
