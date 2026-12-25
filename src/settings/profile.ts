import type { Json } from "../store/types";

/** Yalnız bu bilgisayarda duran ad ve fotoğraf. */
export const PROFILE = "profile";
export interface Profile {
  name: string;
  /** Küçültülmüş resim, `data:` adresi olarak. */
  photo?: string;
}
const SIDE = 192;

export function readProfile(value: Json | undefined): Profile {
  const { name, photo } = (typeof value === "object" && value ? value : {}) as Record<string, unknown>;
  return { name: typeof name === "string" ? name : "", ...(typeof photo === "string" && photo.startsWith("data:image/") && { photo }) };
}

/** Fotoğrafın ortasını kare olarak küçültür. */
export async function smallPhoto(file: Blob): Promise<string> {
  const image = await createImageBitmap(file);
  const canvas = Object.assign(document.createElement("canvas"), { width: SIDE, height: SIDE });
  const size = Math.min(image.width, image.height);
  canvas.getContext("2d")!.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, SIDE, SIDE);
  image.close();
  return canvas.toDataURL("image/jpeg", 0.86);
}
