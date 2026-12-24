import { useEffect, useState } from "react";
import { type Choices, isEvening } from "./look";

/** Ekranı hafifçe sarartan ışık. */
export function WarmLight({ when }: { when: Choices["warm"] }) {
  const [evening, setEvening] = useState(() => isEvening(new Date()));
  useEffect(() => {
    if (when !== "evening") return;
    const read = () => setEvening(isEvening(new Date()));
    read();
    const timer = setInterval(read, 60_000);
    return () => clearInterval(timer);
  }, [when]);
  return when === "always" || (when === "evening" && evening) ? <div className="warm-light" aria-hidden /> : null;
}
