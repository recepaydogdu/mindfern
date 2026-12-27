import { Check } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import type { Json } from "../store/types";
import { Layer } from "../ui/Layer";
import { type Acts, BranchView, type Handle, newMemory } from "./BranchView";
import { ROOT, type Source } from "./branches";
import { Ferni } from "./Ferni";

type Leaf = { id: string; parent: string; title?: string; icon?: [string, string] };
const FIRST: Leaf[] = [
  { id: "garden", parent: ROOT, icon: ["plant", "green"] },
  { id: "trip", parent: ROOT, icon: ["tent", "blue"] },
  { id: "kitchen", parent: ROOT, icon: ["recipe", "amber"] },
  { id: "tomato", parent: "garden" },
  { id: "mint", parent: "garden" },
  { id: "camp", parent: "trip" },
  { id: "bread", parent: "trip" },
  { id: "soup", parent: "kitchen" },
  { id: "jam", parent: "kitchen" },
];
const STEPS = ["map.lesson.open", "map.lesson.add", "map.lesson.move", "map.lesson.done"] as const;

/** "Zihin haritası nedir?": üç iş, gerçek haritanın küçük bir örneğinde yapılarak öğrenilir. Deftere dokunmaz. */
export function Lesson({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const map = useRef<Handle>(null);
  // Dar ekranda harita aşağı doğru uzar; örnek de sığacak kadar kısa tutulur.
  const [leaves, setLeaves] = useState(() => (matchMedia("(width < 560px)").matches ? FIRST.filter(({ id }) => id !== "mint" && id !== "jam") : FIRST));
  const [step, setStep] = useState(0);
  const memory = useMemo(() => ({ ...newMemory(), open: new Set(["trip"]), sides: new Map([[ROOT, new Map<string, 1 | -1>([["trip", -1], ["garden", 1], ["kitchen", 1]])]]) }), []);
  const source = useMemo<Source>(() => ({ children: (id) => leaves.filter(({ parent }) => parent === id).map((leaf) => leaf.id) }), [leaves]);
  const byId = new Map(leaves.map((leaf) => [leaf.id, leaf]));
  const inside = (id: string, above: string) => {
    for (let at: string | undefined = id; at; at = byId.get(at)?.parent) if (at === above) return true;
    return false;
  };
  const go = (from: number) => setStep((now) => (now === from ? now + 1 : now));
  const last = step === STEPS.length - 1;
  const touch = useMemo(() => matchMedia("(pointer: coarse)").matches, []);

  // İkinci adımda sayfa eklenecek dal seçili gelir; aranacak bir şey kalmaz.
  useEffect(() => {
    if (step === 1) map.current?.choose("kitchen");
  }, [step]);

  const acts: Acts = {
    canAdd: (id) => step === 1 && id !== ROOT,
    add: (parent, index, title) => {
      const id = `own ${leaves.length}`;
      const siblings = leaves.filter((leaf) => leaf.parent === parent);
      const next = siblings[index];
      const at = next ? leaves.indexOf(next) : leaves.length;
      setLeaves(leaves.toSpliced(at, 0, { id, parent, title }));
      go(1);
      return id;
    },
    canCarry: (id) => step > 1 && !!byId.get(id),
    canDrop: (id, over) => !inside(over, id) && byId.get(id)?.parent !== over,
    carry: (id, over) => {
      const leaf = byId.get(id)!;
      setLeaves([...leaves.filter((each) => each !== leaf), { ...leaf, parent: over }]);
      go(2);
    },
    turned: (_, open) => open && go(0),
  };
  return (
    <Layer label={t("map.help")} className="map-lesson" onClose={onClose}>
      <h2>{t("map.help")}</h2>
      <p className="map-lesson-what">{t("map.lesson.what")}</p>
      <div className="map-lesson-field">
        <BranchView
          ref={map}
          small
          source={source}
          name={t("map.lesson.root")}
          pageOf={(id) => {
            const leaf = byId.get(id);
            return leaf && { title: leaf.title ?? t(`map.lesson.${id}` as MessageKey), icon: (leaf.icon ? { name: leaf.icon[0], color: leaf.icon[1] } : null) as Json };
          }}
          parentOf={(id) => byId.get(id)?.parent}
          links={NONE}
          memory={memory}
          acts={acts}
          label={t("map.help")}
        />
      </div>
      <div className="map-lesson-end">
        <Ferni happy={last} />
        <p aria-live="polite">
          <span className="map-lesson-steps" role="img" aria-label={last ? undefined : t("map.lesson.step", { now: String(step + 1), all: String(STEPS.length - 1) })} aria-hidden={last || undefined}>
            {STEPS.slice(0, -1).map((each, i) => (
              <i key={each} data-done={i < step ? "" : undefined} data-now={i === step ? "" : undefined}>
                {i < step && <Check weight="bold" />}
              </i>
            ))}
          </span>
          <span key={step} className="map-lesson-say">
            {t(step === 2 && touch ? "map.lesson.moveTouch" : STEPS[step]!)}
          </span>
        </p>
        <button type="button" className={last ? "button-main" : "button"} onClick={onClose}>
          {t(last ? "map.lesson.go" : "map.lesson.skip")}
        </button>
      </div>
    </Layer>
  );
}
const NONE: [string, string][] = [];
