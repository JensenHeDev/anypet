import type { PoseAlignments, WorkshopDraft } from '../shared/drafts';
import type { PetPoseKey } from '../shared/types';
import { drawImageToWorkingCanvas, loadImageElement } from './imageUtils';
import { PET_POSE_META } from './spriteSheetUtils';
import type { PoseFrame } from './posePng';
import { placePose, poseBounds } from './poseAlignment';

export function draftAlignments(edits: PoseAlignments<PoseFrame>) {
  const saved: PoseAlignments = {};
  for (const { key } of PET_POSE_META) {
    const edit = edits[key];
    if (edit) saved[key] = { ...edit, base: edit.base.dataUrl };
  }
  return Object.keys(saved).length ? saved : undefined;
}

// Decode into detached canvases first. A failed image must leave every part
// of the current document (including the restore brush source) untouched.
export async function decodeDraft(draft: WorkshopDraft) {
  const images = new Map<string, HTMLImageElement>();
  async function image(url: string) {
    let img = images.get(url);
    if (!img) {
      img = await loadImageElement(url);
      images.set(url, img);
    }
    return img;
  }
  const photo = drawImageToWorkingCanvas(await image(draft.photo));
  const source = drawImageToWorkingCanvas(await image(draft.source));
  const work = drawImageToWorkingCanvas(await image(draft.work));
  if (source.width !== work.width || source.height !== work.height) throw new Error('画布尺寸不符');
  const poses: Partial<Record<PetPoseKey, HTMLCanvasElement>> = {};
  const alignments: PoseAlignments<PoseFrame> = {};
  for (const { key } of PET_POSE_META) {
    const url = draft.poses?.[key];
    if (url) poses[key] = drawImageToWorkingCanvas(await image(url), 512);
    const edit = draft.alignments?.[key];
    if (edit) {
      const canvas = drawImageToWorkingCanvas(await image(edit.base), 512);
      const bounds = poseBounds(canvas);
      const pose = poses[key];
      if (!pose || canvas.width !== pose.width || canvas.height !== pose.height ||
          !bounds || !placePose(canvas, bounds, edit).fits) throw new Error('姿态对齐参数与底图不符');
      alignments[key] = { ...edit, base: { canvas, dataUrl: edit.base } };
    }
  }
  await image(draft.sprite.dataUrl);
  if (draft.originalImageDataUrl) await image(draft.originalImageDataUrl);
  if (draft.separateMain) await image(draft.separateMain);
  return { photo, source, work, poses, alignments };
}
