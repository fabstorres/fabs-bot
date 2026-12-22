import { Directory, File, Paths } from "expo-file-system";
import { Alert, Share } from "react-native";
import { currentPc } from "./connection";

const SAFE_ID = /^[\w-]{1,80}$/;
const sharing = new Set<string>();

const filesFolder = () => new Directory(Paths.cache, "files");

const safeFileName = (name: string) => name.replace(/[/\\\u0000-\u001f\u007f]/g, "_").replace(/^\.+$/, "").slice(0, 200) || "file";

export const fileUrl = (origin: string, fileId: string) => `${origin}/files/${encodeURIComponent(fileId)}`;

export function clearFiles() {
  try {
    const folder = filesFolder();
    if (folder.exists) folder.delete();
  } catch {}
}

export async function shareFile(fileId: string, name: string) {
  const pc = currentPc();
  if (!pc || sharing.has(fileId)) return;
  if (!SAFE_ID.test(fileId)) return Alert.alert(`Can't open ${name}`, "This file can't be opened on the iPhone.");
  sharing.add(fileId);
  const folder = new Directory(filesFolder(), fileId);
  try {
    folder.create({ intermediates: true, idempotent: true });
    const file = await File.downloadFileAsync(fileUrl(pc.origin, fileId), new File(folder, safeFileName(name)), { headers: { Authorization: `Bearer ${pc.token}` }, idempotent: true });
    await Share.share({ url: file.uri });
  } catch {
    Alert.alert(`Can't open ${name}`, "Check that your PC is on and Tailscale is connected, then try again.");
  } finally {
    sharing.delete(fileId);
    try {
      if (folder.exists) folder.delete();
    } catch {}
  }
}
