import { checkPosePng, PoseImageError } from '../shared/staticPng';
export { checkPosePng, PoseImageError };

export interface PoseFrame {
  canvas: HTMLCanvasElement;
  dataUrl: string;
}

// Match the shared pose canvas without stretching a wide or tall subject.
// Test the drawn rectangle only, so letterboxing cannot make an opaque file pass.
export async function preparePosePng(file: Pick<Blob, 'size' | 'arrayBuffer'>, width: number, height: number): Promise<PoseFrame> {
  if (file.size > 16 * 1024 * 1024) throw new PoseImageError('文件过大，请选择不超过 16 MiB 的 PNG。');
  const bytes = await file.arrayBuffer();
  checkPosePng(new Uint8Array(bytes));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  try {
    const scale = Math.min(width / bitmap.width, height / bitmap.height);
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const x = Math.round((width - w) / 2), y = height - h;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new PoseImageError('无法建立预览画布，请关闭其他图片后重试。');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, x, y, w, h);
    const { data } = ctx.getImageData(x, y, w, h);
    let visible = false, transparent = false;
    for (let i = 3; i < data.length && !(visible && transparent); i += 4) {
      visible ||= data[i] > 0;
      transparent ||= data[i] < 255;
    }
    if (!visible) throw new PoseImageError('图片完全透明，请选择能看见主体的 PNG。');
    if (!transparent) throw new PoseImageError('图片没有透明像素，请先去掉背景并导出透明 PNG。');
    const dataUrl = canvas.toDataURL('image/png');
    if (!dataUrl.startsWith('data:image/png;base64,')) throw new PoseImageError('无法生成姿态 PNG，请重试。');
    return { canvas, dataUrl };
  } finally {
    bitmap.close();
  }
}
