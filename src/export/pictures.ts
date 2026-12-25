import { fileUrl, type Attachment, type TextFile } from "../store/backend";
import type { StoredBlock } from "../editor/format";
import type { Paper } from "./gather";

/** Dışa aktarılacak resim. Her program açabilsin diye hepsi PNG ya da JPEG'e çevrilir; fotoğraftaki konum bilgisi de böylece gitmez. */
export interface Picture {
  /** Piksel olarak kendi boyutu. */
  width: number;
  height: number;
  type: "png" | "jpeg" | "gif";
  from: { id: string } | { base64: string };
}
export type Pictures = ReadonlyMap<string, Picture>;

/** `backend.exportZip`'e verilecek paket; .docx, .pptx ve .xlsx de birer zip'tir. */
export interface Package {
  texts: TextFile[];
  attachments: Attachment[];
}


const load = (src: string) =>
  new Promise<HTMLImageElement | undefined>((done) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => done(image);
    image.onerror = () => done(undefined);
    image.src = src;
  });

const base64Of = (blob: Blob) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done((reader.result as string).split(",")[1] ?? "");
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(blob);
  });

export function* imagesIn(blocks: readonly StoredBlock[]): Generator<{ file: string; name: string }> {
  for (const { type, props, children } of blocks) {
    if (type === "image" && typeof props?.file === "string") yield { file: props.file, name: typeof props.name === "string" ? props.name : "" };
    if (children) yield* imagesIn(children);
  }
}

/** Sayfadaki resimleri okur. Okunamayan resim atlanır. */
export async function loadPictures({ blocks, drawings }: Pick<Paper, "blocks" | "drawings">, mostSide = 2000): Promise<Map<string, Picture>> {
  const pictures = new Map<string, Picture>();
  for (const { file, name } of imagesIn(blocks)) {
    if (pictures.has(file)) continue;
    const svg = drawings.get(file);
    const address = svg === undefined ? fileUrl(file) : URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const image = await load(address);
    const { naturalWidth: width = 0, naturalHeight: height = 0 } = image ?? {};
    if (image && width && height) {
      // Çizgiler büyütülünce de keskin kalsın diye çizim iki kat ayrıntıyla alınır.
      const scale = Math.min(svg === undefined ? 1 : 2, mostSide / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
      const type = svg === undefined && /\.(jpe?g|heic|heif)$/i.test(name) ? "jpeg" : "png";
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, `image/${type}`, 0.9));
      if (blob) pictures.set(file, { width, height, type, from: { base64: await base64Of(blob) } });
    }
    if (svg !== undefined) URL.revokeObjectURL(address);
  }
  return pictures;
}
