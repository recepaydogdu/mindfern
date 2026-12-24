import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Layer } from "../ui/Layer";
import { type Anchor, usePlace } from "../ui/Menu";
import type { Editor } from "./schema";

/** Bir bloğun yanında açılan küçük kutu. */
export function Popover(props: { label: string; anchor: Anchor; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const place = usePlace(box, props.anchor);
  return (
    <Layer label={props.label} className="menu" style={{ left: place.x, top: place.y }} onClose={props.onClose}>
      <div ref={box}>{props.children}</div>
    </Layer>
  );
}

/** Küçük pencere kapanınca imleç, açan düğmede kalmaz; yazıda bırakıldığı yere döner. */
export function KeepCaret({ editor }: { editor: Editor }) {
  // Pencere odağı aynı anda geri verir; tarayıcı imleci oynatmadan hemen ardından düzeltilir.
  useLayoutEffect(() => () => queueMicrotask(() => editor.focus()), [editor]);
  return null;
}
