export function seconds(value: number) {
  return new Promise<void>(resolve => {
    setTimeout(() => {
      resolve();
    }, value * 1000);
  });
}
