import * as ImagePicker from "expo-image-picker";
import type { Photo } from "./chat";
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

export const pickPhotos = (limit: number) => ImagePicker.launchImageLibraryAsync({ ...PICKER, allowsMultipleSelection: limit !== 1, selectionLimit: limit, orderedSelection: true });
