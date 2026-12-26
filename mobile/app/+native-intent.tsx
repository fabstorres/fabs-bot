export function redirectSystemPath({ initial }: { initial: boolean }) {
  return initial ? "/" : null;
}
