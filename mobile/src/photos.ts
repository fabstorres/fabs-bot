import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import type { Photo } from "./chat";
import { deleteCopy, keep } from "./files";
import { extensionOf, PHOTO_TYPES } from "./photo-types";

export const PICKER: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 0.8,
  exif: false,
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
};

export function readPhotos(assets: ImagePicker.ImagePickerAsset[]) {
  return assets
    .filter((a) => PHOTO_TYPES.includes(a.mimeType ?? ""))
    .map((a, i): Photo => {
      const type = a.mimeType!;
      const base = (a.fileName ?? `photo-${Date.now()}-${i}`).replace(/\.[^.]*$/, "");
      return { key: `${a.uri}#${i}`, uri: a.uri, name: `${base}${extensionOf(type)}`, type, width: a.width, height: a.height };
    });
}

export const isPhoto = (p: Photo) => PHOTO_TYPES.includes(p.type);

export async function pickFiles() {
  const { result } = await File.pickFileAsync({ multipleFiles: true });
  const files = result ?? [];
  try {
    for (const f of files) await keep(f);
  } catch (e) {
    for (const f of files) deleteCopy(f.uri);
    throw e;
  }
  return files.map((f, i) => ({ size: f.size, photo: { key: `${f.uri}#${i}`, uri: f.uri, name: f.name, type: f.type || "application/octet-stream", width: 0, height: 0 } satisfies Photo }));
}

export const pickPhotos = (limit: number) => ImagePicker.launchImageLibraryAsync({ ...PICKER, allowsMultipleSelection: limit !== 1, selectionLimit: limit, orderedSelection: true });
