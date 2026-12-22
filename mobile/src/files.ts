import { Directory, File, Paths } from "expo-file-system";
import { Alert, Share } from "react-native";
import { currentPc } from "./connection";

export async function shareFile(fileId: string, name: string) {
  const pc = currentPc();
  if (!pc) return;
  try {
    const folder = new Directory(Paths.cache, "files", fileId);
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, name.replace(/[/\\]/g, "_") || "file");
    if (!file.exists) await File.downloadFileAsync(`${pc.origin}/files/${fileId}`, file, { headers: { Authorization: `Bearer ${pc.token}` } });
    await Share.share({ url: file.uri });
  } catch {
    Alert.alert(`Can't open ${name}`, "Check that your PC is on and Tailscale is connected, then try again.");
  }
}
