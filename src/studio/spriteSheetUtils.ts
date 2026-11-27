import type { PetPoseKey, PetPoseSprites } from '../shared/types';
import { runAiBackgroundRemoval } from './bgRemoval';
import {
  drawImageToWorkingCanvas,
  hasExistingTransparency,
  hasUniformLightBackground,
  loadImageElement,
  magicWandCutout,
} from './imageUtils';

export const PET_POSE_META: Array<{ key: PetPoseKey; label: string; emoji: string; hint: string }> = [
  { key: 'idle', label: '待机', emoji: '🧍', hint: '自然站立呼吸' },
  { key: 'walk', label: '行走', emoji: '🏃', hint: '桌面漫游迈步' },
  { key: 'sleep', label: '睡觉', emoji: '😴', hint: '久未互动趴窝打盹' },
  { key: 'happy', label: '互动', emoji: '✨', hint: '抚摸/戳戳/贴贴开心' },
];

export interface SlicedSpriteSheetResult {
  canvases: Record<PetPoseKey, HTMLCanvasElement>;
  dataUrls: Required<PetPoseSprites>;
  width: number;
  height: number;
}

interface QuadrantBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

/**
 * Find the cleanest vertical or horizontal valley near the middle (35%..65%)
 * so off-center 2x2 AI sprite sheets still slice cleanly without clipping limbs.
 */
function findCleanSplitIndex(mass: Uint32Array, length: number): number {
  const start = Math.max(1, Math.floor(length * 0.35));
  const end = Math.min(length - 2, Math.ceil(length * 0.65));
  const center = length * 0.5;

  let minVal = Number.POSITIVE_INFINITY;
  for (let i = start; i <= end; i++) {
    if (mass[i] < minVal) minVal = mass[i];
  }

  // Find the widest contiguous run at (or nearly at) minVal; tie-break closest to center
  const threshold = minVal === 0 ? 0 : Math.ceil(minVal * 1.15) + 2;
  let bestMid = Math.round(center);
  let bestScore = -1;

  let i = start;
  while (i <= end) {
    if (mass[i] <= threshold) {
      const runStart = i;
      while (i <= end && mass[i] <= threshold) i++;
      const runEnd = i - 1;
      const runLen = runEnd - runStart + 1;
      const runMid = (runStart + runEnd) * 0.5;
      const distPenalty = Math.abs(runMid - center) / Math.max(1, length);
      const score = runLen - distPenalty * length * 0.15;
      if (score > bestScore) {
        bestScore = score;
        bestMid = Math.round(runMid);
      }
    } else {
      i++;
    }
  }

  return bestMid;
}

/**
 * Removes tiny isolated specks (e.g. stray dots or accidental border fragments from adjacent cells)
 * while keeping all meaningful body parts and accessories.
 */
function cleanStrayFragmentsAndFindBounds(canvas: HTMLCanvasElement): BBox | null {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const total = w * h;
  const labels = new Int32Array(total);
  const queue = new Int32Array(total);

  interface CompInfo {
    id: number;
    count: number;
    touchesEdge: boolean;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  }

  const comps: CompInfo[] = [];
  let nextId = 1;

  for (let idx = 0; idx < total; idx++) {
    if (labels[idx] !== 0 || data[idx * 4 + 3] <= 16) continue;
    const id = nextId++;
    let head = 0;
    let tail = 0;
    queue[tail++] = idx;
    labels[idx] = id;

    let count = 0;
    let touchesEdge = false;
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;

    while (head < tail) {
      const cur = queue[head++];
      count++;
      const x = cur % w;
      const y = (cur / w) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1) {
        touchesEdge = true;
      }

      if (x > 0 && labels[cur - 1] === 0 && data[(cur - 1) * 4 + 3] > 16) {
        labels[cur - 1] = id;
        queue[tail++] = cur - 1;
      }
      if (x + 1 < w && labels[cur + 1] === 0 && data[(cur + 1) * 4 + 3] > 16) {
        labels[cur + 1] = id;
        queue[tail++] = cur + 1;
      }
      if (y > 0 && labels[cur - w] === 0 && data[(cur - w) * 4 + 3] > 16) {
        labels[cur - w] = id;
        queue[tail++] = cur - w;
      }
      if (y + 1 < h && labels[cur + w] === 0 && data[(cur + w) * 4 + 3] > 16) {
        labels[cur + w] = id;
        queue[tail++] = cur + w;
      }
    }

    comps.push({ id, count, touchesEdge, minX, minY, maxX, maxY });
  }

  if (comps.length === 0) return null;
  comps.sort((a, b) => b.count - a.count);
  const mainCount = comps[0].count;

  const keep = new Set<number>([comps[0].id]);
  for (let i = 1; i < comps.length; i++) {
    const c = comps[i];
    // Drop tiny border leaks from neighboring quadrants; keep legitimate floating details >= 1.5%
    if (c.touchesEdge && c.count < mainCount * 0.08) continue;
    if (c.count < Math.max(12, mainCount * 0.012)) continue;
    keep.add(c.id);
  }

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let modified = false;

  for (let idx = 0; idx < total; idx++) {
    const id = labels[idx];
    if (id === 0) continue;
    if (!keep.has(id)) {
      data[idx * 4 + 3] = 0;
      modified = true;
    } else {
      const x = idx % w;
      const y = (idx / w) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (modified) {
    ctx.putImageData(imgData, 0, 0);
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

/**
 * Strips background from a 2x2 AI sprite sheet, locates clean quadrant dividers,
 * extracts all 4 poses (idle / walk / sleep / happy), and normalizes them onto
 * a shared foot-aligned canvas so character proportions stay 100% consistent across frames.
 */
export async function sliceAndNormalizeSpriteSheet(
  sheetDataUrl: string,
  onProgress?: (label: string, ratio: number) => void
): Promise<SlicedSpriteSheetResult> {
  onProgress?.('正在解析 2×2 多姿态角色表...', 0.84);
  const img = await loadImageElement(sheetDataUrl);
  // Keep higher resolution for 2x2 sheets so each quadrant has crisp ~512px detail
  const rawCanvas = drawImageToWorkingCanvas(img, 1024);

  let cutoutSheet: HTMLCanvasElement;
  if (hasExistingTransparency(rawCanvas)) {
    cutoutSheet = rawCanvas;
  } else if (hasUniformLightBackground(rawCanvas)) {
    onProgress?.('正在自动去除纯白背景...', 0.88);
    const w = rawCanvas.width;
    const h = rawCanvas.height;
    const seeds = [
      { x: 0, y: 0 },
      { x: w - 1, y: 0 },
      { x: 0, y: h - 1 },
      { x: w - 1, y: h - 1 },
      { x: Math.floor(w * 0.5), y: 0 },
      { x: Math.floor(w * 0.5), y: h - 1 },
      { x: 0, y: Math.floor(h * 0.5) },
      { x: w - 1, y: Math.floor(h * 0.5) },
      { x: Math.floor(w * 0.5), y: Math.floor(h * 0.5) },
      { x: Math.floor(w * 0.5), y: Math.floor(h * 0.25) },
      { x: Math.floor(w * 0.5), y: Math.floor(h * 0.75) },
      { x: Math.floor(w * 0.25), y: Math.floor(h * 0.5) },
      { x: Math.floor(w * 0.75), y: Math.floor(h * 0.5) },
    ];
    cutoutSheet = magicWandCutout(rawCanvas, 34, seeds);
  } else {
    onProgress?.('正在使用本地 AI 精细抠出 4 个姿态...', 0.88);
    cutoutSheet = await runAiBackgroundRemoval(rawCanvas, (info) => {
      onProgress?.(info.label, 0.88 + info.ratio * 0.08);
    });
  }

  onProgress?.('正在智能切分四宫格并统一脚底对齐...', 0.96);

  const sw = cutoutSheet.width;
  const sh = cutoutSheet.height;
  const sctx = cutoutSheet.getContext('2d', { willReadFrequently: true });
  if (!sctx) {
    throw new Error('无法读取角色表像素数据');
  }

  const sheetData = sctx.getImageData(0, 0, sw, sh).data;
  const colMass = new Uint32Array(sw);
  const rowMass = new Uint32Array(sh);

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      if (sheetData[(y * sw + x) * 4 + 3] > 24) {
        colMass[x]++;
        rowMass[y]++;
      }
    }
  }

  const splitX = findCleanSplitIndex(colMass, sw);
  const splitY = findCleanSplitIndex(rowMass, sh);

  const quadrants: Record<PetPoseKey, QuadrantBounds> = {
    idle: { x0: 0, y0: 0, x1: splitX, y1: splitY },
    walk: { x0: splitX, y0: 0, x1: sw, y1: splitY },
    sleep: { x0: 0, y0: splitY, x1: splitX, y1: sh },
    happy: { x0: splitX, y0: splitY, x1: sw, y1: sh },
  };

  const rawCells: Partial<Record<PetPoseKey, { canvas: HTMLCanvasElement; bbox: BBox }>> = {};

  for (const key of ['idle', 'walk', 'sleep', 'happy'] as PetPoseKey[]) {
    const q = quadrants[key];
    const cw = Math.max(1, q.x1 - q.x0);
    const ch = Math.max(1, q.y1 - q.y0);
    const cell = document.createElement('canvas');
    cell.width = cw;
    cell.height = ch;
    const cctx = cell.getContext('2d', { willReadFrequently: true });
    cctx?.drawImage(cutoutSheet, q.x0, q.y0, cw, ch, 0, 0, cw, ch);
    const bbox = cleanStrayFragmentsAndFindBounds(cell);
    if (bbox && bbox.width >= 16 && bbox.height >= 16) {
      rawCells[key] = { canvas: cell, bbox };
    }
  }

  // Fallback: if any quadrant came out empty, clone from the first valid pose (prefer idle)
  const fallbackCell =
    rawCells.idle ?? rawCells.walk ?? rawCells.happy ?? rawCells.sleep;
  if (!fallbackCell) {
    throw new Error('未能从生成的精灵图中识别到有效角色，请重试生成');
  }
  for (const key of ['idle', 'walk', 'sleep', 'happy'] as PetPoseKey[]) {
    if (!rawCells[key]) {
      rawCells[key] = fallbackCell;
    }
  }

  // Unified scale & shared canvas size: keeps character head/body proportions identical across all 4 poses
  // (e.g. curled-up sleep stays naturally shorter instead of being stretched to standing height!)
  const maxCropW = Math.max(
    rawCells.idle!.bbox.width,
    rawCells.walk!.bbox.width,
    rawCells.sleep!.bbox.width,
    rawCells.happy!.bbox.width
  );
  const maxCropH = Math.max(
    rawCells.idle!.bbox.height,
    rawCells.walk!.bbox.height,
    rawCells.sleep!.bbox.height,
    rawCells.happy!.bbox.height
  );

  const targetMaxDim = 420;
  const pad = 6;
  const scale = Math.min(1, (targetMaxDim - pad * 2) / Math.max(maxCropW, maxCropH, 1));
  const outW = Math.max(64, Math.round(maxCropW * scale) + pad * 2);
  const outH = Math.max(64, Math.round(maxCropH * scale) + pad * 2);

  const canvases = {} as Record<PetPoseKey, HTMLCanvasElement>;
  const dataUrls = {} as Required<PetPoseSprites>;

  for (const key of ['idle', 'walk', 'sleep', 'happy'] as PetPoseKey[]) {
    const { canvas: srcCell, bbox } = rawCells[key]!;
    const drawW = Math.max(1, Math.round(bbox.width * scale));
    const drawH = Math.max(1, Math.round(bbox.height * scale));
    const dx = Math.round((outW - drawW) * 0.5);
    // Align feet to bottom so pose transitions never jump vertically!
    const dy = outH - pad - drawH;

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const octx = out.getContext('2d', { willReadFrequently: true });
    if (octx) {
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(
        srcCell,
        bbox.minX,
        bbox.minY,
        bbox.width,
        bbox.height,
        dx,
        dy,
        drawW,
        drawH
      );
    }

    canvases[key] = out;
    dataUrls[key] = out.toDataURL('image/png');
  }

  return {
    canvases,
    dataUrls,
    width: outW,
    height: outH,
  };
}
