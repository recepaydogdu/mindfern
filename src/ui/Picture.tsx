import type { ComponentProps, ReactNode } from "react";
import { fileUrl } from "../store/backend";
import { useFile } from "./useFile";

/** Saklanan resim. `lost`: dosya yoksa yerine çizilen; verilmezse tarayıcının kendi boş resmi kalır. */
export function Picture({ file, lost, ...more }: { file: string; lost?: ReactNode } & Omit<ComponentProps<"img">, "src" | "onError">) {
  const { key, onError, lost: isLost } = useFile(file);
  if (isLost && lost !== undefined) return lost;
  return <img key={key} src={fileUrl(file)} draggable={false} onError={isLost ? undefined : onError} {...more} />;
}
