import type { AppStatePayload } from './types';

// Normalized feet are local to the effective rectangle. The default rectangle
// is the whole workspace, so existing positions need no migration.
export interface StagePosition {
  id: string;
  x: number;
  y: number;
}

export interface StageState extends AppStatePayload {
  screenLocked?: boolean;
  onBattery?: boolean;
  focus?: import('./focus').FocusSession;
  initialBubble?: import('./types').StageBubblePayload;
  stagePositions?: StagePosition[];
  stageArea?: StageArea;
}

export type StageArea = { mode: 'work' | 'bottom' } |
  { mode: 'custom'; left: number; top: number; right: number; bottom: number };
export type Size = { width: number; height: number };
export type Rect = Size & { x: number; y: number };
export const workArea: StageArea = { mode: 'work' };

const unit = (n: number) => Math.max(0, Math.min(1, n));

export function parseArea(value: unknown): StageArea | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const area = value as StageArea;
  if (area.mode === 'work' || area.mode === 'bottom') return { mode: area.mode };
  if (area.mode !== 'custom') return;
  const { left, top, right, bottom } = area;
  if ([left, top, right, bottom].every(n => Number.isFinite(n) && unit(n) === n) &&
      left < right && top < bottom) return { mode: 'custom', left, top, right, bottom };
}

export function workspace(width: number, height: number, offset: number): Size {
  const inset = Number.isFinite(offset) ? Math.max(0, Math.round(offset)) : 0;
  return { width: Math.max(1, width), height: Math.max(1, height - inset) };
}

export function customArea(rect: Rect, work: Size): StageArea {
  return { mode: 'custom', left: unit(rect.x / work.width), top: unit(rect.y / work.height),
    right: unit((rect.x + rect.width) / work.width), bottom: unit((rect.y + rect.height) / work.height) };
}

// Keep the same clearance for a saved point, a walk, drag, chase or impact.
const sidePad = 8, topPad = 24, footPad = 12;
const minSide = 60, minTop = 130;

export function minimumArea(sizes: Size[]): Size {
  return {
    width: Math.ceil(Math.max(minSide * 2, ...sizes.map(s => s.width + sidePad * 2))),
    height: Math.ceil(Math.max(minTop, ...sizes.map(s => s.height + topPad)) + footPad),
  };
}

export function fitScale(work: Size, preferred: number, width: number, height: number) {
  return Math.min(preferred, Math.max(1, work.width - sidePad * 2) / Math.max(width, 1),
    Math.max(1, work.height - topPad - footPad) / Math.max(height, 1));
}

export function resolveArea(area: StageArea, work: Size, minimum: Size): Rect & { expanded: boolean } {
  const { width, height } = work;
  if (area.mode === 'custom') {
    // Round endpoints, not lengths. A box drawn at a screen edge must stay
    // flush with that edge even on a differently sized monitor.
    const fit = (start: number, end: number, extent: number, min: number) => {
      const a = Math.round(start * extent), b = Math.round(end * extent);
      const length = Math.min(extent, Math.max(b - a, min));
      const origin = Math.max(0, Math.min(extent - length, Math.round((a + b - length) / 2)));
      return { origin, length, expanded: length > b - a };
    };
    const x = fit(area.left, area.right, width, minimum.width);
    const y = fit(area.top, area.bottom, height, minimum.height);
    return { x: x.origin, y: y.origin, width: x.length, height: y.length, expanded: x.expanded || y.expanded };
  }
  const band = area.mode === 'bottom' ? Math.min(height, Math.max(180, minimum.height + 32)) : height;
  return { x: 0, y: height - band, width, height: band, expanded: false };
}

export function petLimits(width: number, floor: number, size: Size) {
  const side = Math.min(width / 2, Math.max(minSide, size.width / 2 + sidePad));
  const bottom = Math.max(1, floor - footPad);
  const top = Math.min(bottom, Math.max(minTop, size.height + topPad));
  return { side, top, bottom, ceiling: Math.min(floor, size.height + 4) };
}

export function normalizePosition(id: string, x: number, y: number, width: number, floor: number): StagePosition {
  return {
    id,
    x: width > 0 && Number.isFinite(x) ? unit(x / width) : 0.5,
    y: floor > 0 && Number.isFinite(y) ? unit(y / floor) : 0.54,
  };
}

export function positionOnStage(
  point: StagePosition, width: number, floor: number, size: Size
) {
  const { side, top, bottom } = petLimits(width, floor, size);
  return {
    x: Math.max(side, Math.min(width - side, point.x * width)),
    y: Math.max(top, Math.min(bottom, point.y * floor)),
  };
}
