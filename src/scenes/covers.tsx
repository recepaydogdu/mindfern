import { useId } from "react";
import type { Area } from "./draw";

/*
 * Kapakların yüzeyi: İş bez dokulu ve kurdeleli, Eğitim çapraz çizgili, Kişisel dalga pullu kâğıttır. Kendim kurarım'ın kapağı yoktur.
 * Yazılar burada değildir; onu koyan sayfa üstüne yazar. Etiket solda, kapağın üçte ikisi enindedir.
 */
export type CoverArea = Exclude<Area, "learn" | "teach" | "blank"> | "study";
const W = 300;
const H = 420;
export const COVER = { w: W, h: H, label: { x: 34, y: 23, w: 190, h: 92 } };

/** `id`, desenin sayfadaki adıdır; verilmezse React verir. Düz HTML'de iki kapak aynı adı kullanamaz. */
export function CoverPattern({ area, id, label = true }: { area: CoverArea; id?: string; label?: boolean }) {
  const own = useId();
  const name = id ?? `s-${own.replace(/\W/g, "")}`;
  const { x, y, w, h } = COVER.label;
  return (
    <svg className="s-cover" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        {area === "study" ? (
          <pattern id={name} width="15.6" height="15.6" patternUnits="userSpaceOnUse">
            <path className="s-cover-light" d="M-1 1 1-1M-1 16.600 16.600-1M14.600 16.600l2-2" />
            <path className="s-cover-dark" d="M-1-1l17.600 17.600M14.600-1l2 2M-1 14.600l2 2" />
          </pattern>
        ) : area === "personal" ? (
          <pattern id={name} width="18" height="10" patternUnits="userSpaceOnUse">
            <path className="s-cover-light s-cover-thin" d="M2 10a7 7 0 0 1 14 0" />
          </pattern>
        ) : (
          <pattern id={name} width="3" height="3" patternUnits="userSpaceOnUse">
            <path className="s-cover-light s-cover-thin" d="M0 .5h3" />
            <path className="s-cover-dark s-cover-thin" d="M.5 0v3" />
          </pattern>
        )}
      </defs>
      <rect className="s-cover-ground" width={W} height={H} />
      <rect width={W} height={H} fill={`url(#${name})`} />
      <rect className="s-cover-spine" width={area === "work" ? 16 : 7} height={H} />
      {area === "work" && <path className="s-cover-ribbon" d="M252 0h15v71l-7.500-10-7.500 10z" />}
      {label && area !== "work" && (
        <>
          <rect className="s-label" x={x} y={y} width={w} height={h} rx="3" />
          <rect className="s-label-line" x={x + 4.5} y={y + 4.5} width={w - 9} height={h - 9} rx="1" />
        </>
      )}
    </svg>
  );
}
