import type { DraftSprite } from '../shared/drafts';

export type NormalizedSpriteResult = DraftSprite;

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败'));
    img.src = src;
  });
}

export async function fileOrBlobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

export function drawImageToWorkingCanvas(
  img: HTMLImageElement,
  maxDim = 768
): HTMLCanvasElement {
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx?.drawImage(img, 0, 0, w, h);
  return canvas;
}

export function hasExistingTransparency(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  const total = width * height;
  let transparentCount = 0;
  const step = Math.max(1, Math.floor(total / 8000));

  let sampled = 0;
  for (let i = 0; i < total; i += step) {
    sampled++;
    if (data[i * 4 + 3] < 235) {
      transparentCount++;
    }
  }
  return sampled > 0 && transparentCount / sampled > 0.03;
}

/**
 * Checks whether the canvas perimeter has a predominantly uniform near-white background
 * (e.g. from AI sticker generation) so magic-wand cutout can strip it instantaneously.
 */
export function hasUniformLightBackground(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  const w = canvas.width;
  const h = canvas.height;
  if (w < 4 || h < 4) return false;

  const samplePoints = [
    [1, 1],
    [w - 2, 1],
    [1, h - 2],
    [w - 2, h - 2],
    [Math.floor(w * 0.5), 1],
    [Math.floor(w * 0.5), h - 2],
    [1, Math.floor(h * 0.5)],
    [w - 2, Math.floor(h * 0.5)],
  ];

  let nearWhiteCount = 0;
  for (const [x, y] of samplePoints) {
    const px = ctx.getImageData(x, y, 1, 1).data;
    if (px[3] >= 230 && px[0] >= 232 && px[1] >= 232 && px[2] >= 232) {
      nearWhiteCount++;
    }
  }
  return nearWhiteCount >= 6;
}

export function magicWandCutout(
  sourceCanvas: HTMLCanvasElement,
  tolerance = 36,
  seedPoints?: Array<{ x: number; y: number }>
): HTMLCanvasElement {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;
  ctx.drawImage(sourceCanvas, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const seeds =
    seedPoints && seedPoints.length > 0
      ? seedPoints
      : [
          { x: 0, y: 0 },
          { x: w - 1, y: 0 },
          { x: 0, y: h - 1 },
          { x: w - 1, y: h - 1 },
          { x: Math.floor(w * 0.5), y: 0 },
          { x: Math.floor(w * 0.5), y: h - 1 },
        ];

  const visited = new Uint8Array(w * h);
  const removed = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  const tolSq = tolerance * tolerance * 3;

  for (const seed of seeds) {
    const sx = Math.max(0, Math.min(w - 1, Math.round(seed.x)));
    const sy = Math.max(0, Math.min(h - 1, Math.round(seed.y)));
    const startIdx = sy * w + sx;
    if (visited[startIdx]) continue;

    const r0 = data[startIdx * 4];
    const g0 = data[startIdx * 4 + 1];
    const b0 = data[startIdx * 4 + 2];

    let head = 0;
    let tail = 0;
    queue[tail++] = startIdx;
    visited[startIdx] = 1;

    while (head < tail) {
      const idx = queue[head++];
      const p = idx * 4;
      const dr = data[p] - r0;
      const dg = data[p + 1] - g0;
      const db = data[p + 2] - b0;
      const distSq = dr * dr + dg * dg + db * db;

      if (distSq <= tolSq || data[p + 3] < 20) {
        removed[idx] = 1;
        data[p + 3] = 0;

        const x = idx % w;
        const y = (idx / w) | 0;
        if (x > 0 && !visited[idx - 1]) {
          visited[idx - 1] = 1;
          queue[tail++] = idx - 1;
        }
        if (x + 1 < w && !visited[idx + 1]) {
          visited[idx + 1] = 1;
          queue[tail++] = idx + 1;
        }
        if (y > 0 && !visited[idx - w]) {
          visited[idx - w] = 1;
          queue[tail++] = idx - w;
        }
        if (y + 1 < h && !visited[idx + w]) {
          visited[idx + w] = 1;
          queue[tail++] = idx + w;
        }
      }
    }
  }

  // Soft 1px alpha feather on boundary adjacent to removed background
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (removed[idx]) continue;
      const neighborsRemoved =
        removed[idx - 1] + removed[idx + 1] + removed[idx - w] + removed[idx + w];
      if (neighborsRemoved > 0) {
        const p = idx * 4;
        data[p + 3] = Math.round(data[p + 3] * (1 - neighborsRemoved * 0.14));
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

export function trimAndNormalizeCanvas(
  sourceCanvas: HTMLCanvasElement,
  maxDim = 512
): NormalizedSpriteResult {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { dataUrl: sourceCanvas.toDataURL('image/png'), width: w, height: h };
  }

  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { dataUrl: sourceCanvas.toDataURL('image/png'), width: w, height: h };
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const scale = Math.min(1, maxDim / Math.max(cropW, cropH));
  const outW = Math.max(1, Math.round(cropW * scale));
  const outH = Math.max(1, Math.round(cropH * scale));

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const octx = out.getContext('2d');
  if (octx) {
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(sourceCanvas, minX, minY, cropW, cropH, 0, 0, outW, outH);
  }

  return {
    dataUrl: out.toDataURL('image/png'),
    width: outW,
    height: outH,
    crop: { x: minX, y: minY, width: cropW, height: cropH },
  };
}
