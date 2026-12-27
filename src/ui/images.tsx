import { useEffect, useRef, useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { backend, MAX_FILE_SIZE } from "../store/backend";
import { errorKind, type FileInfo } from "../store/types";

const invalid = (message: string) => ({ kind: "invalid", message });

export async function saveImage(file: Blob): Promise<FileInfo> {
  if (file.size > MAX_FILE_SIZE) throw invalid("dosya 25 MB sınırını aşıyor");
  return backend.addImage(file);
}

const ICON_SIZE = 128;

/** Simge küçük görünür; büyük resmin kendisi değil, kare küçültülmüşü saklanır. */
export async function saveIcon(file: Blob): Promise<FileInfo> {
  const image = await createImageBitmap(file).catch(() => {
    throw invalid("dosya bir resim değil");
  });
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(side, ICON_SIZE);
  const paint = canvas.getContext("2d")!;
  paint.imageSmoothingQuality = "high";
  paint.drawImage(
    image,
    (image.width - side) / 2,
    (image.height - side) / 2,
    side,
    side,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  image.close();
  const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!small) throw invalid("resim küçültülemedi");
  return backend.addImage(small);
}

const REASONS: Partial<Record<ReturnType<typeof errorKind>, MessageKey>> = { invalid: "image.invalid", full: "save.full", accountFull: "image.accountFull", serverFull: "image.serverFull" };
/** Eklenemeyen dosyanın adıyla söylenecek nedeni. */
export function addProblem(error: unknown): MessageKey {
  const kind = errorKind(error);
  return kind === "invalid" ? "file.tooBig" : kind === "accountFull" ? "file.accountFull" : kind === "serverFull" ? "file.serverFull" : "file.addFailed";
}

/** Resim ekleme işinin durumu. Pencere kapanırsa geç gelen sonuç kullanılmaz. */
export function useImageJob(onDone: (file: string) => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const start = async (job: () => Promise<FileInfo>, otherwise: MessageKey) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { id } = await job();
      if (alive.current) onDone(id);
    } catch (error) {
      if (alive.current) setProblem(REASONS[errorKind(error)] ?? otherwise);
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  return { busy, problem, start };
}

export function ImageButton({ disabled, onFile }: { disabled: boolean; onFile: (file: File) => void }) {
  const t = useTranslate();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/heic"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      <button type="button" className="button" disabled={disabled} onClick={() => input.current!.click()}>
        {t("image.choose")}
      </button>
    </>
  );
}
