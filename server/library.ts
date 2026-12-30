import type { SharedItem } from "../shared/types";
import { listShared } from "./db";

const label = ({ type, name, size }: SharedItem) => JSON.stringify([type, name, size]);

const contentOf = (path: string) =>
  Bun.file(path)
    .bytes()
    .then((bytes) => String(Bun.hash(bytes)))
    .catch(() => path);

export async function library(threadId: string): Promise<SharedItem[]> {
  const shared = listShared(threadId);
  const items = new Map<string, SharedItem>();
  for (const { path, ...item } of shared) {
    const looksTheSame = shared.filter((other) => label(other) === label(item)).length > 1;
    const key = looksTheSame ? `${label(item)} ${await contentOf(path)}` : label(item);
    if (!items.has(key)) items.set(key, item);
  }
  return [...items.values()];
}
