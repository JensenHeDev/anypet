import type { PoseAlignment } from '../shared/drafts';

interface Box { x: number; y: number; width: number; height: number }
type Size = Pick<Box, 'width' | 'height'>;
type Settings = Pick<PoseAlignment, 'size' | 'bottom'>;

// Keep even the faintest painted pixels. The transparent margins of a
// replacement file must not set the foot line or limit enlargement.
export function visibleBounds({ width, height, data }: Pick<ImageData, 'width' | 'height' | 'data'>): Box | null {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0, i = 3; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (!data[i]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function poseBounds(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return ctx && visibleBounds(ctx.getImageData(0, 0, canvas.width, canvas.height));
}

// The stage maps each frame to the same display rectangle, including
// legacy sets whose idle and action images have different pixel heights.
export function footMargin(frame: Size, bounds: Box, targetHeight = frame.height) {
  const margin = frame.height - bounds.y - bounds.height;
  return Math.min(targetHeight - 1, Math.round(margin * targetHeight / frame.height));
}

export function placePose(frame: Size, bounds: Box, { size, bottom }: Settings) {
  const width = Math.max(1, Math.round(bounds.width * size / 100));
  const height = Math.max(1, Math.round(bounds.height * size / 100));
  const x = bounds.x + Math.round((bounds.width - width) / 2);
  const y = frame.height - bottom - height;
  return { x, y, width, height, fits: x >= 0 && x + width <= frame.width && y >= 0 && bottom >= 0 };
}

// Always resample the same detached base. Never paint guides or the idle
// reference into this canvas, even temporarily.
export function renderAlignedPose(base: HTMLCanvasElement, bounds: Box, settings: Settings) {
  const dest = placePose(base, bounds, settings);
  if (settings.size === 100 && settings.bottom === footMargin(base, bounds)) return base;
  const out = document.createElement('canvas');
  out.width = base.width;
  out.height = base.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(base, bounds.x, bounds.y, bounds.width, bounds.height,
    dest.x, dest.y, dest.width, dest.height);
  return out;
}
