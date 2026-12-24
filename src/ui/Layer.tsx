import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";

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
  useEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      dialog.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      role={role}
      className={className}
      aria-label={label}
      style={style}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onPointerDown={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
