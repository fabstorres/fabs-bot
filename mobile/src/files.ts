import { uuid } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { Alert, Share } from "react-native";
import { currentPairing, currentPc } from "./connection";
import { download, TooLarge } from "./http";

const SAFE_ID = /^[\w-]{1,80}$/;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const MAX_DESK_MB = 200;
const MAX_DESK_FILE = MAX_DESK_MB * 1024 * 1024;
const TOO_LARGE = `The iPhone opens files up to ${MAX_DESK_MB} MB. Open this one on your PC.`;
const sharing = new Map<string, () => boolean>();

const filesFolder = () => new Directory(Paths.cache, "files");

const safeFileName = (name: string) => name.replace(/[/\\\u0000-\u001f\u007f]/g, "_").replace(/^\.+$/, "").slice(0, 200) || "file";

const filePath = (fileId: string) => `/files/${encodeURIComponent(fileId)}`;

export const fileUrl = (origin: string, fileId: string) => `${origin}${filePath(fileId)}`;

export async function keep(picked: File) {
  const folder = new Directory(filesFolder(), uuid.v4());
  folder.create({ intermediates: true, idempotent: true });
  await picked.move(folder);
}

export function deleteCopy(uri: string) {
  try {
    new File(uri).delete();
  } catch {}
}

export function clearFiles() {
  try {
    const folder = filesFolder();
    if (folder.exists) folder.delete();
  } catch {}
}

async function share(path: string, name: string, wanted = () => true, maxBytes = Infinity) {
  const pc = currentPc();
  if (!pc || sharing.get(path)?.()) return;
  const same = currentPairing();
  const current = () => same() && wanted();
  sharing.set(path, current);
  const folder = new Directory(filesFolder(), uuid.v4());
  try {
    const res = await download(pc.origin, path, pc.token, DOWNLOAD_TIMEOUT_MS, maxBytes);
    if (!current()) return;
    if (res.status === 404) {
      Alert.alert(`Can't open ${name}`, "This file isn't on your PC anymore.");
      return "gone";
    }
    if (!res.ok) throw new Error(`Your PC answered ${res.status}.`);
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, safeFileName(name));
    await file.write(res.body);
    if (current()) await Share.share({ url: file.uri }).catch(() => null);
  } catch (e) {
    if (current()) Alert.alert(`Can't open ${name}`, e instanceof TooLarge ? TOO_LARGE : "Check that your PC is on and Tailscale is connected, then try again.");
  } finally {
    if (sharing.get(path) === current) sharing.delete(path);
    try {
      if (folder.exists) folder.delete();
    } catch {}
  }
}

export async function shareFile(fileId: string, name: string) {
  if (SAFE_ID.test(fileId)) return share(filePath(fileId), name);
  Alert.alert(`Can't open ${name}`, "This file can't be opened on the iPhone.");
}

export async function shareDeskFile(botId: string, { path, name, size }: { path: string; name: string; size: number }, wanted: () => boolean) {
  if (size <= MAX_DESK_FILE) return share(`/api/bots/${botId}/file?path=${encodeURIComponent(path)}`, name, wanted, MAX_DESK_FILE);
  Alert.alert(`Can't open ${name}`, TOO_LARGE);
}
