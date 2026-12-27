import type { ComponentProps, ReactNode } from "react";
import { fileUrl } from "../store/backend";
import { useFile } from "./useFile";

/** Saklanan resim. `lost`: dosya yoksa yerine çizilen; verilmezse tarayıcının kendi boş resmi kalır. `away`: bağlantı yokken çizilen. */
export function Picture({ file, lost, away = lost, ...more }: { file: string; lost?: ReactNode; away?: ReactNode } & Omit<ComponentProps<"img">, "src" | "onError">) {
  const { key, onError, lost: isLost, offline } = useFile(file);
  const instead = offline ? away : lost;
  if (isLost && instead !== undefined) return instead;
  return <img key={key} src={fileUrl(file)} draggable={false} onError={isLost ? undefined : onError} {...more} />;
}
