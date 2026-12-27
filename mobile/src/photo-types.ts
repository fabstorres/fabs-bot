const NAMES: Record<string, string[]> = {
  "image/jpeg": [".jpg", ".jpeg", "image/jpg"],
  "image/png": [".png"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
};

export const PHOTO_TYPES = Object.keys(NAMES);

export const extensionOf = (type: string) => NAMES[type]![0]!;

export const wantedTypes = (accept: string) => accept.toLowerCase().split(",").map((a) => a.trim()).filter(Boolean);

export function takesType(accept: string, type: string) {
  const wanted = wantedTypes(accept);
  return !wanted.length || wanted.some((w) => w === "*/*" || w === "image/*" || w === type || NAMES[type]!.includes(w));
}
