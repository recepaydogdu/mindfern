import { useEffect, useState } from "react";

export interface ToastMessage {
  text: string;
  action?: { label: string; run: () => void };
}

/** Bildirim, açık bir pencerenin ya da görüntüleyicinin de önünde durur. */
const raise = (box: HTMLElement | null) => box?.showPopover?.();

/**
 * Pencere açıkken bildirim önde görünür ama tarayıcı ona tıklatmaz; tıklama pencerenin
 * dışına sayılır. O nokta bildirimdeyse düğmesine burada basılır.
 */
export function pressNotice(x: number, y: number): boolean {
  const holds = (part: Element | null | undefined) => {
    const box = part?.getBoundingClientRect();
    return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  };
  const notice = document.querySelector(".toast-place .notice");
  if (!holds(notice)) return false;
  const button = notice!.querySelector("button");
  if (holds(button)) button!.click();
  return true;
}

/** Kısa bildirim şeridi. Üzerinde durulurken kapanmaz. */
export function Toast({ message, onClose }: { message: ToastMessage | undefined; onClose: () => void }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!message || held) return;
    const timer = setTimeout(onClose, message.action ? 7000 : 2200);
    return () => clearTimeout(timer);
  }, [message, held, onClose]);
  useEffect(() => setHeld(false), [message]);
  return (
    <div role="status" className="toast-place">
      {message && (
        // Her yeni bildirim yeniden en öne gelsin.
        <div
          key={message.text}
          ref={raise}
          popover="manual"
          className="notice"
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
        >
          <span>{message.text}</span>
          {message.action && (
            <button
              type="button"
              className="button"
              onClick={() => {
                message.action?.run();
                onClose();
              }}
            >
              {message.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
