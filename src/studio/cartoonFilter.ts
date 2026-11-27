/**
 * Offline comic/cartoon sticker filter using edge-preserving bilateral smoothing,
 * cel-style color quantization + vibrancy boost, and Sobel ink outlines.
 */
export function applyLocalComicFilter(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;

  const sctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const octx = out.getContext('2d', { willReadFrequently: true });
  if (!sctx || !octx) return out;

  const srcData = sctx.getImageData(0, 0, w, h);
  const src = srcData.data;
  const total = w * h;

  const smoothR = new Float32Array(total);
  const smoothG = new Float32Array(total);
  const smoothB = new Float32Array(total);
  const luma = new Float32Array(total);

  // Step A: Edge-preserving bilateral smoothing (radius 3, step 1)
  const radius = 3;
  const spatialKernel = [0.28, 0.56, 0.85, 1.0, 0.85, 0.56, 0.28];
  const twoSigmaColorSq = 2 * 38 * 38;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p = idx * 4;
      const a0 = src[p + 3];
      if (a0 <= 12) {
        smoothR[idx] = src[p];
        smoothG[idx] = src[p + 1];
        smoothB[idx] = src[p + 2];
        luma[idx] = 0;
        continue;
      }

      const r0 = src[p];
      const g0 = src[p + 1];
      const b0 = src[p + 2];

      let sumW = 0;
      let accR = 0;
      let accG = 0;
      let accB = 0;

      const yMin = Math.max(0, y - radius);
      const yMax = Math.min(h - 1, y + radius);
      const xMin = Math.max(0, x - radius);
      const xMax = Math.min(w - 1, x + radius);

      for (let ny = yMin; ny <= yMax; ny++) {
        const wy = spatialKernel[ny - y + radius];
        const rowOffset = ny * w;
        for (let nx = xMin; nx <= xMax; nx++) {
          const nIdx = rowOffset + nx;
          const np = nIdx * 4;
          if (src[np + 3] <= 20) continue;

          const dr = src[np] - r0;
          const dg = src[np + 1] - g0;
          const db = src[np + 2] - b0;
          const colorDistSq = dr * dr + dg * dg + db * db;
          const wgt = wy * spatialKernel[nx - x + radius] * Math.exp(-colorDistSq / twoSigmaColorSq);

          sumW += wgt;
          accR += src[np] * wgt;
          accG += src[np + 1] * wgt;
          accB += src[np + 2] * wgt;
        }
      }

      const fr = sumW > 0 ? accR / sumW : r0;
      const fg = sumW > 0 ? accG / sumW : g0;
      const fb = sumW > 0 ? accB / sumW : b0;

      smoothR[idx] = fr;
      smoothG[idx] = fg;
      smoothB[idx] = fb;
      luma[idx] = 0.299 * fr + 0.587 * fg + 0.114 * fb;
    }
  }

  // Step B & C: Vibrant cel shading + Sobel ink outlines
  const outImg = octx.createImageData(w, h);
  const dst = outImg.data;
  const quantLevels = 8; // 9 discrete levels (0..8)
  const quantStep = 255 / quantLevels;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p = idx * 4;
      const alpha = src[p + 3];
      dst[p + 3] = alpha;

      if (alpha <= 12) {
        dst[p] = src[p];
        dst[p + 1] = src[p + 1];
        dst[p + 2] = src[p + 2];
        continue;
      }

      // Vibrant saturation boost + slight contrast lift
      let r = smoothR[idx];
      let g = smoothG[idx];
      let b = smoothB[idx];
      const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = 1.24;
      r = yVal + (r - yVal) * sat;
      g = yVal + (g - yVal) * sat;
      b = yVal + (b - yVal) * sat;

      r = (r - 128) * 1.06 + 132;
      g = (g - 128) * 1.06 + 132;
      b = (b - 128) * 1.06 + 132;

      r = Math.max(0, Math.min(255, r));
      g = Math.max(0, Math.min(255, g));
      b = Math.max(0, Math.min(255, b));

      // Soft cel-shading quantization (55% blend)
      const qr = Math.round(r / quantStep) * quantStep;
      const qg = Math.round(g / quantStep) * quantStep;
      const qb = Math.round(b / quantStep) * quantStep;

      r = r * 0.45 + qr * 0.55;
      g = g * 0.45 + qg * 0.55;
      b = b * 0.45 + qb * 0.55;

      // Sobel edge ink overlay on interior opaque pixels
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const tl = luma[(y - 1) * w + (x - 1)];
        const tc = luma[(y - 1) * w + x];
        const tr = luma[(y - 1) * w + (x + 1)];
        const ml = luma[y * w + (x - 1)];
        const mr = luma[y * w + (x + 1)];
        const bl = luma[(y + 1) * w + (x - 1)];
        const bc = luma[(y + 1) * w + x];
        const br = luma[(y + 1) * w + (x + 1)];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const mag = Math.hypot(gx, gy);

        if (mag > 52) {
          const edgeAlpha = Math.min(0.78, ((mag - 52) / (115 - 52)) * 0.78);
          r = r * (1 - edgeAlpha) + 36 * edgeAlpha;
          g = g * (1 - edgeAlpha) + 28 * edgeAlpha;
          b = b * (1 - edgeAlpha) + 36 * edgeAlpha;
        }
      }

      dst[p] = Math.max(0, Math.min(255, Math.round(r)));
      dst[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      dst[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }

  octx.putImageData(outImg, 0, 0);
  return out;
}
