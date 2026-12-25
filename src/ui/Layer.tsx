import { type CSSProperties, type ReactNode, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { pressNotice } from "./Toast";

interface Props {
  label: string;
  className: string;
  role?: "dialog" | "alertdialog";
  style?: CSSProperties;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Her şeyin üstünde açılan katman. Odağı içinde tutar, kapanınca eski yerine verir;
 * Esc yalnız en üsttekini kapatır.
 */
export function Layer({ label, className, role = "dialog", style, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  // Katman, içindeki kutu ölçülmeden önce açılmalı; kapalı katmanın boyu sıfırdır.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      dialog.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  // Yazı alanının içinden açılan kutu, oranın biçimini ve tuşlarını almasın.
  return createPortal(
    <dialog
      ref={ref}
      role={role}
      className={className}
      aria-label={label}
      style={style}
      onCancel={(event) => {
        // Dosya seçme penceresinden vazgeçmek de bu olayı gönderir; katman açık kalmalı.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        const outside = x < box.left || x > box.right || y < box.top || y > box.bottom;
        if (outside && !pressNotice(x, y)) onClose();
      }}
    >
      {children}
    </dialog>,
    document.body,
  );
}
