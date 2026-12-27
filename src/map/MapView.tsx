import "./map.css";
import { CornersOut, MagnifyingGlass, TreeStructure } from "@phosphor-icons/react";
import { type ComponentProps, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type Camera, fit, toWorld, zoomAt } from "../board/camera";
import { useTranslate } from "../i18n";
import { backend } from "../store/backend";
import { isSample } from "../samples/mark";
import type { Page } from "../store/types";
import { SYNCED, type Workspace } from "../store/workspace";
import { readIcon } from "../ui/icons";
import { fold } from "../ui/Menu";
import { lookInto, PreviewCard, WAIT_MS } from "../shell/LinkPreview";
import { PageIcon } from "../ui/PageIcon";
import { followPinch } from "../ui/pinch";
import { PLAIN_TYPING } from "../ui/plain";
import { around, buildGraph, Layout } from "./layout";
import { commandKey } from "../actions/modifier";

interface Props {
  space: Workspace;
  tools: ReactNode;
  /** Çevresiyle birlikte öne çıkarılacak sayfa. */
  chosen?: string;
  onOpen: (id: string) => void;
  onBeside: (id: string) => void;
}

const SETTING = "map";
const PULL = 4;
const MOST_FOUND = 8;
/** Uzaktan bakınca yalnız en çok bağlı sayfaların adı yazılır. */
const NAMES_FROM = 0.62;
const MOST_HUBS = 12;
/** Bu kadar sayfaya dek bütün adlar her uzaklıkta yazılır. */
const FEW = 60;
const LONGEST_NAME = 26;

/** Son yerleşim; haritaya dönünce sayfalar yerinde bulunur. */
const lastPlaces = new Map<string, { x: number; y: number }>();

const keepPlaces = ({ graph, x, y }: Layout) => {
  lastPlaces.clear();
  graph.ids.forEach((id, i) => lastPlaces.set(id, { x: x[i]!, y: y[i]! }));
};

/** Çizim yüzeyi CSS değişkenlerini bilmez; renkleri hesaplanmış hâlleriyle alırız. */
function readColors(canvas: HTMLElement) {
  const probe = document.createElement("i");
  // Azaltılmış harekette her öğenin çok kısa bir geçişi vardır; o sürerken hep önceki renk okunur.
  probe.style.setProperty("transition", "none", "important");
  canvas.parentElement!.append(probe);
  const read = (name: string) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };
  const known = new Map<string, string>();
  const colors = { text: read("--text"), quiet: read("--text-2"), line: read("--text-3"), ink: read("--ink"), paper: read("--paper"), font: getComputedStyle(canvas).fontFamily };
  const tag = (color: string) => {
    if (!known.has(color)) {
      canvas.parentElement!.append(probe);
      known.set(color, read(`--tag-${color}-fill`));
      probe.remove();
    }
    return known.get(color)!;
  };
  probe.remove();
  return { ...colors, tag };
}

export function MapView({ space, tools, chosen, onOpen, onBeside }: Props) {
  const t = useTranslate();
  const [links, setLinks] = useState<[string, string][]>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(chosen);
  const moved = useRef(false);
  const dropWork = useRef<() => void>(undefined);
  const canvas = useRef<HTMLCanvasElement>(null);
  const saved = (space.setting(SETTING) ?? {}) as { children?: unknown; loose?: unknown };
  const children = saved.children !== false;
  const loose = saved.loose === true;
  const set = (change: { children?: boolean; loose?: boolean }) => space.putSetting(SETTING, { children, loose, ...change });

  useEffect(() => {
    let current = true;
    void space.saver
      .flush()
      .then(() => backend.graph())
      .then(
        (found) => current && setLinks(found),
        () => current && setFailed(true),
      );
    return () => void (current = false);
  }, [space]);
  useEffect(() => setPicked(chosen), [chosen]);

  const pages = useMemo(() => {
    if (!links) return [];
    // Eşzamanlı içerik ağaçta görünmez ama sayfaları birbirine bağlar.
    const shared = new Set(links.flat().filter((id) => space.page(id)?.kind === SYNCED));
    return [...space.livePages().filter((page) => !page.template && !isSample(page)), ...[...shared].map((id) => space.page(id)!)];
  }, [links, space, space.version]);
  // Sayfa adı değişince yerleşim baştan kurulmasın diye yalnız kimlik ve üst sayfa izlenir.
  const shape = useMemo(() => pages.map(({ id, parent }) => `${id}>${parent}`).join(), [pages]);
  const graph = useMemo(() => buildGraph({ pages, links: links ?? [], children, loose, always: picked }), [shape, links, children, loose, picked]);
  const shownLayout = useRef<Layout>(undefined);
  const layout = useMemo(() => {
    // Süzgeç değişince sayfalar kabaca yerinde kalsın.
    if (shownLayout.current) keepPlaces(shownLayout.current);
    return (shownLayout.current = new Layout(graph, lastPlaces));
  }, [graph]);
  const nameOf = (page: Page) => (page.kind === SYNCED ? t("block.synced") : page.title || t("page.untitled"));

  const wanted = fold(query.trim());
  const found = useMemo(
    () => (wanted ? new Set(graph.ids.flatMap((id, i) => (fold(nameOf(space.page(id)!)).includes(wanted) ? [i] : []))) : undefined),
    [wanted, graph],
  );
  const pick = picked === undefined ? undefined : graph.ids.indexOf(picked);
  const near = useMemo(() => (pick !== undefined && pick >= 0 ? around(graph, pick) : undefined), [graph, pick]);

  const state = useRef({ camera: { x: 0, y: 0, z: 1 } as Camera, follow: true, over: undefined as number | undefined });
  const latest = useRef({ layout, found, near, nameOf, onOpen });
  latest.current = { layout, found, near, nameOf, onOpen };
  const wake = useRef(() => {});

  useEffect(() => {
    const surface = canvas.current!;
    const pen = surface.getContext("2d");
    if (!pen) return;
    let frame = 0;
    let colors = readColors(surface);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let overSet: { at: number; set: Set<number>; graph: unknown } | undefined;

    let hubsOf: unknown;
    let hubs = new Set<number>();

    const draw = () => {
      const { layout, found, near, nameOf } = latest.current;
      const { graph, x, y } = layout;
      const now = state.current;
      const { clientWidth: w, clientHeight: h } = surface;
      const scale = devicePixelRatio || 1;
      if (surface.width !== Math.round(w * scale) || surface.height !== Math.round(h * scale)) {
        surface.width = Math.round(w * scale);
        surface.height = Math.round(h * scale);
      }
      if (now.follow) {
        const aim = fit(layout.bounds(), { w, h }, 1.15);
        const by = still || layout.resting ? 1 : 0.16;
        now.camera = { x: now.camera.x + (aim.x - now.camera.x) * by, y: now.camera.y + (aim.y - now.camera.y) * by, z: now.camera.z + (aim.z - now.camera.z) * by };
      }
      const { camera, over } = now;
      if (over === undefined) overSet = undefined;
      else if (overSet?.at !== over || overSet.graph !== graph) overSet = { at: over, set: around(graph, over), graph };
      if (hubsOf !== graph) {
        hubsOf = graph;
        const order = graph.ids.map((_, i) => i).filter((i) => layout.ties[i]! > 2);
        hubs = new Set(order.sort((a, b) => layout.ties[b]! - layout.ties[a]!).slice(0, MOST_HUBS));
      }
      const lit = overSet?.set ?? found ?? near;
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      pen.clearRect(0, 0, w, h);
      pen.translate(camera.x, camera.y);
      pen.scale(camera.z, camera.z);
      // Çok çizgide her biri incelir; yoksa ortası tek renk bir lekeye döner.
      const thin = Math.max(0.22, Math.min(1, Math.sqrt(500 / graph.edges.length)));
      for (const link of [false, true]) {
        for (const shown of lit ? [false, true] : [true]) {
          pen.beginPath();
          for (const edge of graph.edges) {
            if (edge.link !== link || (lit ? lit.has(edge.a) && lit.has(edge.b) : true) !== shown) continue;
            pen.moveTo(x[edge.a]!, y[edge.a]!);
            pen.lineTo(x[edge.b]!, y[edge.b]!);
          }
          pen.strokeStyle = link ? colors.ink : colors.line;
          pen.globalAlpha = (link ? 0.75 : 0.42) * (shown ? 1 : 0.16) * (lit && shown ? 1 : thin);
          pen.lineWidth = (link ? 1.7 : 1.1) / Math.max(0.5, camera.z);
          pen.stroke();
        }
      }
      const edge = 60 / camera.z;
      const from = toWorld(camera, { x: 0, y: 0 });
      const to = toWorld(camera, { x: w, y: h });
      const few = graph.ids.length <= FEW;
      const far = camera.z < NAMES_FROM && !few;
      const size = 12.5 / (far || (few && camera.z < 1) ? camera.z : Math.max(0.75, Math.min(1.2, camera.z)));
      const names: [number, string][] = [];
      pen.textAlign = "center";
      pen.textBaseline = "top";
      for (let i = 0; i < graph.ids.length; i++) {
        if (x[i]! < from.x - edge || x[i]! > to.x + edge || y[i]! < from.y - edge || y[i]! > to.y + edge) continue;
        const page = space.page(graph.ids[i]!);
        if (!page) continue;
        const shown = !lit || lit.has(i);
        const icon = readIcon(page.icon);
        const r = layout.radius(i);
        pen.globalAlpha = shown ? 1 : 0.17;
        pen.beginPath();
        pen.arc(x[i]!, y[i]!, r, 0, Math.PI * 2);
        pen.fillStyle = colors.tag(page.kind === SYNCED ? "teal" : "name" in icon ? icon.color : "gray");
        pen.fill();
        if (i === over || (lit && lit === near && graph.ids[i] === picks.current)) {
          pen.strokeStyle = colors.ink;
          pen.lineWidth = 2.5 / camera.z;
          pen.stroke();
        }
        if ((lit ? shown && (!far || lit.size <= MOST_HUBS) : !far || hubs.has(i)) || i === over) names.push([i, nameOf(page)]);
      }
      // Adlar en son yazılır; hiçbir nokta üstlerini örtmez.
      pen.globalAlpha = 1;
      pen.lineJoin = "round";
      pen.strokeStyle = colors.paper;
      pen.lineWidth = size / 3.2;
      // Üst üste binen adlardan yalnız biri yazılır: önce üstünde durulan, sonra çok bağlı olan.
      names.sort(([a], [b]) => Number(b === over) - Number(a === over) || layout.ties[b]! - layout.ties[a]!);
      const taken: [left: number, top: number, right: number][] = [];
      for (const [i, name] of names) {
        const strong = layout.ties[i]! > 2 || i === over;
        const short = name.length > LONGEST_NAME ? `${name.slice(0, LONGEST_NAME - 1)}…` : name;
        const top = y[i]! + layout.radius(i) + 6 / Math.min(1, camera.z);
        pen.font = `${strong ? 600 : 460} ${size}px ${colors.font}`;
        const half = pen.measureText(short).width / 2;
        const [left, right] = [x[i]! - half, x[i]! + half];
        if (taken.some((each) => left < each[2] && right > each[0] && Math.abs(top - each[1]) < size)) continue;
        taken.push([left, top, right]);
        pen.strokeText(short, x[i]!, top);
        pen.fillStyle = strong ? colors.text : colors.quiet;
        pen.fillText(short, x[i]!, top);
      }
    };

    const tick = () => {
      frame = 0;
      const { layout } = latest.current;
      if (!layout.resting) {
        // Hareket istenmiyorsa yerleşim tek seferde bitirilir.
        do layout.step();
        while (still && !layout.resting);
      }
      draw();
      if (!layout.resting) wake.current();
      else keepPlaces(layout);
    };
    wake.current = () => {
      frame ||= requestAnimationFrame(tick);
    };
    const observer = new ResizeObserver(() => wake.current());
    observer.observe(surface);
    const theme = new MutationObserver(() => {
      colors = readColors(surface);
      wake.current();
    });
    theme.observe(document.documentElement, { attributes: true });
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const now = state.current;
      now.follow = false;
      const box = surface.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      now.camera =
        commandKey(event)
          ? zoomAt(now.camera, at, Math.exp(-event.deltaY * 0.01))
          : { ...now.camera, x: now.camera.x - event.deltaX, y: now.camera.y - event.deltaY };
      wake.current();
    };
    surface.addEventListener("wheel", wheel, { passive: false });
    const fingers = followPinch(surface, {
      start: () => dropWork.current?.(),
      move: (from, to, factor) => {
        const now = state.current;
        now.follow = false;
        const next = zoomAt(now.camera, from, factor);
        now.camera = { ...next, x: next.x + to.x - from.x, y: next.y + to.y - from.y };
        wake.current();
      },
    });
    wake.current();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      theme.disconnect();
      surface.removeEventListener("wheel", wheel);
      fingers.stop();
      const { layout } = latest.current;
      keepPlaces(layout);
    };
  }, [space]);
  const picks = useRef(picked);
  picks.current = picked;
  useEffect(() => wake.current(), [layout, found, near]);
  useEffect(() => void (state.current.follow = true), [children, loose]);

  const place = (event: { clientX: number; clientY: number }) => {
    const box = canvas.current!.getBoundingClientRect();
    return toWorld(state.current.camera, { x: event.clientX - box.left, y: event.clientY - box.top });
  };
  const [preview, setPreview] = useState<ComponentProps<typeof PreviewCard>>();
  const waiting = useRef(0);
  const hidePreview = () => {
    clearTimeout(waiting.current);
    setPreview(undefined);
  };
  useEffect(() => () => clearTimeout(waiting.current), []);
  // Yakınlaştırınca ya da yerleşim değişince kart yerinde kalmasın.
  useEffect(hidePreview, [graph]);
  /** Bir sayfanın üstünde durunca içini gösterir. */
  const showSoon = (node: number) => {
    const id = graph.ids[node]!;
    waiting.current = window.setTimeout(async () => {
      const seen = space.page(id)?.kind === SYNCED ? undefined : await lookInto(space, id);
      if (!seen || state.current.over !== node || latest.current.layout !== layout || !canvas.current) return;
      const { camera } = state.current;
      const box = canvas.current.getBoundingClientRect();
      const r = layout.radius(node);
      const top = box.top + camera.y + (layout.y[node]! - r) * camera.z;
      setPreview({ ...seen, box: { left: box.left + camera.x + (layout.x[node]! + r) * camera.z + 6, top, // Kart, noktanın altında yazan adı örtmesin.
        bottom: top + 2 * r * camera.z + 26 } });
    }, WAIT_MS);
  };
  const hover = (event: ReactPointerEvent) => {
    const at = place(event);
    const over = layout.at(at.x, at.y);
    if (over === state.current.over) return;
    hidePreview();
    state.current.over = over;
    if (over !== undefined) showSoon(over);
    canvas.current!.style.cursor = over === undefined ? "" : "pointer";
    wake.current();
  };
  const press = (start: ReactPointerEvent) => {
    hidePreview();
    if (start.button !== 0) return;
    const now = state.current;
    const from = place(start);
    const node = layout.at(from.x, from.y);
    const { camera } = now;
    moved.current = false;
    const move = (event: PointerEvent) => {
      const dx = event.clientX - start.clientX;
      const dy = event.clientY - start.clientY;
      if (!moved.current && Math.hypot(dx, dy) < PULL) return;
      moved.current = true;
      now.follow = false;
      if (node === undefined) now.camera = { ...camera, x: camera.x + dx, y: camera.y + dy };
      else {
        const at = place(event);
        layout.pinned.add(node);
        layout.x[node] = at.x;
        layout.y[node] = at.y;
        layout.warm();
      }
      wake.current();
    };
    const stop = () => {
      // Bırakılan nokta yine komşularıyla birlikte yer bulur.
      if (node !== undefined && layout.pinned.delete(node)) (layout.warm(), wake.current());
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", stop);
      dropWork.current = undefined;
    };
    // İki parmak kalkınca gelen tıklama sayfa açmasın.
    dropWork.current = () => ((moved.current = true), stop());
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  };
  const openAt = (id: string, beside = false) => {
    const page = space.page(id);
    const show = beside ? onBeside : onOpen;
    if (page?.kind !== SYNCED) return show(id);
    // Eşzamanlı içerik kendi başına açılmaz; onu gösteren ilk sayfaya gidilir.
    const host = links?.find(([source, target]) => target === id && space.page(source)?.kind !== SYNCED)?.[0];
    if (host) show(host);
  };

  const results = found ? [...found].slice(0, MOST_FOUND).map((i) => space.page(graph.ids[i]!)!) : [];
  const empty = links && graph.ids.length === 0;
  return (
    <div className="map">
      <div className="topbar" data-tauri-drag-region>
        {tools}
        <h1 className="map-title" data-tauri-drag-region>
          {t("map.title")}
        </h1>
        <div className="map-find">
          <MagnifyingGlass aria-hidden />
          <input
            type="search"
            aria-label={t("map.find")}
            placeholder={t("map.find")}
            {...PLAIN_TYPING}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && results[0]) openAt(results[0].id);
              else if (event.key === "Escape" && query) {
                event.preventDefault();
                setQuery("");
              }
            }}
          />
          {results.length > 0 && (
            <ul>
              {results.map((page) => (
                <li key={page.id}>
                  <button type="button" className="row icon-row" onClick={() => openAt(page.id)}>
                    <PageIcon value={page.icon} />
                    <span className="row-title">{nameOf(page)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <canvas
        ref={canvas}
        role="img"
        aria-label={t("map.canvas")}
        onPointerMove={(event) => event.buttons === 0 && hover(event)}
        onWheel={hidePreview}
        onPointerLeave={() => {
          hidePreview();
          state.current.over = undefined;
          wake.current();
        }}
        onPointerDown={press}
        onClick={(event) => {
          if (moved.current) return;
          const at = place(event);
          const node = layout.at(at.x, at.y);
          if (node === undefined) setPicked(undefined);
          else openAt(graph.ids[node]!, event.altKey);
        }}
      />
      {preview && <PreviewCard key={preview.page.id} {...preview} />}
      {(empty || failed) && (
        <div className="map-empty" role={failed ? "alert" : undefined}>
          <TreeStructure aria-hidden />
          <h2>{t(failed ? "map.failed" : "map.empty")}</h2>
          {!failed && <p>{t(pages.length ? "map.emptyBody" : "map.noPages")}</p>}
          {!failed && pages.length > 0 && (
            <button type="button" className="button" onClick={() => set({ loose: true })}>
              {t("map.showLoose")}
            </button>
          )}
        </div>
      )}
      <p className="map-count" aria-live="polite">
        {links && t(graph.edges.length > graph.links ? "map.countInside" : "map.count", { pages: String(graph.ids.length), links: String(graph.links), inside: String(graph.edges.length - graph.links) })}
      </p>
      <div className="map-bar" role="toolbar" aria-label={t("map.title")}>
        <button type="button" aria-pressed={children} onClick={() => set({ children: !children })}>
          {t("map.children")}
        </button>
        <button type="button" aria-pressed={loose} onClick={() => set({ loose: !loose })}>
          {t("map.loose")}
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t("map.fit")}
          title={t("map.fit")}
          onClick={() => {
            state.current.follow = true;
            wake.current();
          }}
        >
          <CornersOut />
        </button>
      </div>
    </div>
  );
}
