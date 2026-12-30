import type { CartoonOutputMode, CartoonStyleId, PetPoseKey, PetProfile } from './types';

export type CutoutMode = 'ai' | 'wand' | 'original';
export type BrushTool = 'none' | 'erase' | 'restore';

export const poseSizeRange = { min: 25, max: 200 } as const;

// Only the workshop keeps an unscaled base. The wardrobe and the stage
// receive ordinary finished sprites and never need to replay a transform.
export interface PoseAlignment<T = string> {
  base: T;
  size: number; // percent of the unscaled subject
  bottom: number; // transparent rows below the feet in the working frame
}
export type PoseAlignments<T = string> = Partial<Record<PetPoseKey, PoseAlignment<T>>>;

export interface DraftSprite {
  dataUrl: string;
  width: number;
  height: number;
  /** Bounds on the untrimmed working canvas, before resampling. */
  crop?: { x: number; y: number; width: number; height: number };
}

// A draft is an editor document, never an AppStatePayload or a full pet.
export interface WorkshopDraft extends Pick<PetProfile, 'name' | 'scale' | 'liveliness' | 'outlineEnabled' |
  'flipOnWalk' | 'eyes' | 'poses' | 'originalImageDataUrl'> {
  target?: Pick<PetProfile, 'id' | 'createdAt'>;
  photo: string;
  source: string;
  work: string;
  usingPhoto: boolean;
  sprite: DraftSprite;
  separateMain?: string;
  alignments?: PoseAlignments;
  selectedPose: PetPoseKey;
  previewPose: PetPoseKey;
  cutout: CutoutMode;
  tool: CutoutMode | 'cartoon';
  tolerance: number;
  brush: BrushTool;
  brushSize: number;
  output: CartoonOutputMode;
  style?: CartoonStyleId | 'imported_sheet';
}

export interface DraftReference {
  id: string;
  revision: string;
}

export interface DraftSummary extends DraftReference {
  name: string;
  savedAt: number;
  bytes: number;
  editing: boolean;
  issue?: 'damaged' | 'newer';
}

export type DraftResult<T> = { ok: true; value: T } | { ok: false; error: string };
