import { uuid } from "expo";
import { Directory, File, Paths } from "expo-file-system";
import { Alert, Share } from "react-native";
import { currentPairing, currentPc } from "./connection";
import { download } from "./http";

const SAFE_ID = /^[\w-]{1,80}$/;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const sharing = new Map<string, () => boolean>();

const filesFolder = () => new Directory(Paths.cache, "files");

const safeFileName = (name: string) => name.replace(/[/\\\u0000-\u001f\u007f]/g, "_").replace(/^\.+$/, "").slice(0, 200) || "file";

const filePath = (fileId: string) => `/files/${encodeURIComponent(fileId)}`;

export const fileUrl = (origin: string, fileId: string) => `${origin}${filePath(fileId)}`;

export function clearFiles() {
  try {
    const folder = filesFolder();
    if (folder.exists) folder.delete();
  } catch {}
}

export async function shareFile(fileId: string, name: string) {
  const pc = currentPc();
  if (!pc || sharing.get(fileId)?.()) return;
  if (!SAFE_ID.test(fileId)) return Alert.alert(`Can't open ${name}`, "This file can't be opened on the iPhone.");
  const same = currentPairing();
  sharing.set(fileId, same);
  const folder = new Directory(filesFolder(), uuid.v4());
  try {
    const res = await download(pc.origin, filePath(fileId), pc.token, DOWNLOAD_TIMEOUT_MS);
    if (!same()) return;
    if (!res.ok) throw new Error(`Your PC answered ${res.status}.`);
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, safeFileName(name));
    await file.write(res.body);
    if (same()) await Share.share({ url: file.uri }).catch(() => null);
  } catch {
    if (same()) Alert.alert(`Can't open ${name}`, "Check that your PC is on and Tailscale is connected, then try again.");
  } finally {
    if (sharing.get(fileId) === same) sharing.delete(fileId);
    try {
      if (folder.exists) folder.delete();
    } catch {}
  }
}
