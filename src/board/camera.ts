import type { Json } from "../store/types";
import type { Point, Rect } from "./model";

export const ZOOM_LEAST = 0.1;
export const ZOOM_MOST = 3;
export const ZOOM_STEP = 1.2;
export const GRID = 24;

/** Dünyadaki bir nokta ekranda `nokta × z + (x, y)` olur. */
export interface Camera extends Point {
  z: number;
}

const clampZoom = (z: number) => Math.max(ZOOM_LEAST, Math.min(ZOOM_MOST, z));

export function readCamera(value: Json | undefined): Camera | undefined {
  const { x, y, z } = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return [x, y, z].every((each) => typeof each === "number" && Number.isFinite(each)) ? { x: x as number, y: y as number, z: clampZoom(z as number) } : undefined;
}

/** Ekrandaki nokta yerinde kalarak yakınlaşır. */
export function zoomAt({ x, y, z }: Camera, at: Point, factor: number): Camera {
  const next = clampZoom(z * factor);
  const scale = next / z;
  return { x: at.x - (at.x - x) * scale, y: at.y - (at.y - y) * scale, z: next };
}

/** Alanı kenar payıyla ekrana sığdırır; küçük içerik gerçek boyundan fazla büyümez. */
export function fit(area: Rect, screen: { w: number; h: number }, most = 1): Camera {
  const z = clampZoom(Math.min(most, (screen.w - 120) / Math.max(1, area.w), (screen.h - 210) / Math.max(1, area.h)));
  return { x: screen.w / 2 - (area.x + area.w / 2) * z, y: (screen.h - 30) / 2 - (area.y + area.h / 2) * z, z };
}

export const toWorld = ({ x, y, z }: Camera, point: Point): Point => ({ x: (point.x - x) / z, y: (point.y - y) / z });
export const toScreen = ({ x, y, z }: Camera, area: Rect): Rect => ({ x: area.x * z + x, y: area.y * z + y, w: area.w * z, h: area.h * z });
