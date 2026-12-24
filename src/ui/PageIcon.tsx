import { useState } from "react";
import { fileUrl } from "../store/backend";
import { PAGE_ICONS, readIcon } from "./icons";

export function PageIcon({ value }: { value: unknown }) {
  const [lost, setLost] = useState<string>();
  const icon = readIcon(value);
  if ("emoji" in icon) {
    return (
      <span className="page-icon page-icon-emoji" aria-hidden>
        {icon.emoji}
      </span>
    );
  }
  if ("file" in icon && icon.file !== lost) {
    return (
      <img
        className="page-icon"
        src={fileUrl(icon.file)}
        alt=""
        draggable={false}
        onError={() => setLost(icon.file)}
      />
    );
  }
  const { name, color } = "name" in icon ? icon : { name: "file", color: "gray" };
  const [Icon] = PAGE_ICONS[name]!;
  return (
    <span className="page-icon page-icon-drawn" style={{ background: `var(--tag-${color}-fill)` }} aria-hidden>
      <Icon weight="bold" />
    </span>
  );
}
