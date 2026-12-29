import type { Personality, Progress, ShareOptions } from './companion';

export type EyeStyle = 'cute' | 'googly' | 'sleepy';
export type Liveliness = 'calm' | 'normal' | 'hyper';
export type MovementMode = 'roam' | 'ground';
export type PetPoseKey = 'idle' | 'walk' | 'sleep' | 'happy';
export type PetPoseSprites = Partial<Record<PetPoseKey, string>>;
export type CartoonOutputMode = 'single' | 'sprite_sheet';
export type CartoonStyleId =
  | 'chibi_sticker'
  | 'clay_toy'
  | 'anime_cute'
  | 'pixel_sprite';
export type AiCartoonStyleId = CartoonStyleId;
export type AiCartoonProviderId = 'volcengine' | 'dashscope' | 'gemini' | 'openai_compat';

export interface AiCartoonSettings {
  provider: AiCartoonProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface CartoonizeRequest {
  imageDataUrl: string;
  style: AiCartoonStyleId;
  outputMode?: CartoonOutputMode;
}

export interface CartoonizeResponse {
  ok: boolean;
  imageDataUrl?: string;
  error?: string;
}

export interface EyeAccessoryConfig {
  enabled: boolean;
  /** Normalized X coordinate (0..1) relative to sprite width */
  centerX: number;
  /** Normalized Y coordinate (0..1) relative to sprite height */
  centerY: number;
  /** Normalized horizontal spacing between eye centers (0..0.6) */
  spacing: number;
  /** Normalized eye radius factor (0.03..0.16) */
  eyeSize: number;
  blushEnabled: boolean;
  style: EyeStyle;
}

export interface PetProfile {
  id: string;
  name: string;
  imageDataUrl: string;
  width: number;
  height: number;
  scale: number;
  liveliness: Liveliness;
  personality?: Personality;
  customLines?: string[];
  progress?: Progress;
  outlineEnabled: boolean;
  flipOnWalk: boolean;
  eyes: EyeAccessoryConfig;
  active: boolean;
  createdAt: number;
  /** Optional multi-pose sprites (idle/walk/sleep/happy) for state-driven animations */
  poses?: PetPoseSprites;
  /** Original uploaded photo preserved so re-editing/switching AI styles always starts from the original photo */
  originalImageDataUrl?: string;
  /** If set, this pet is a temporary desktop clone of the referenced main pet ID */
  clonedFrom?: string;
}

export type PetReminderKind = 'daily' | 'interval';

export interface PetReminderRule {
  id: string;
  enabled: boolean;
  kind: PetReminderKind;
  /** Daily reminder time in 24-hour HH:mm format, e.g. '12:00' */
  time?: string;
  /** For daily reminders: trigger on Monday-Friday only */
  weekdaysOnly?: boolean;
  /** Interval in minutes for interval reminders, e.g. 45 */
  intervalMinutes?: number;
  /** Custom message shown in the pet's speech bubble */
  message: string;
}

export interface StageBubblePayload {
  petId?: string;
  text: string;
  durationMs?: number;
  tone?: 'normal' | 'reminder';
}

export type UpdateStage =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

export interface UpdateStatePayload {
  stage: UpdateStage;
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  releaseNotes?: string;
  publishedAt?: string;
  releaseUrl?: string;
  assetName?: string;
  totalBytes?: number;
  transferredBytes?: number;
  percent?: number;
  bytesPerSecond?: number;
  downloadedPath?: string;
  useMirror?: boolean;
  isDev?: boolean;
  error?: string;
}

export interface PetPackActionResult {
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  petName?: string;
  error?: string;
  state?: AppStatePayload;
}

export interface GlobalSettings {
  lockedClickThrough: boolean;
  soundEnabled: boolean;
  groundOffset: number;
  petInteractionsEnabled?: boolean;
  autonomousEnabled?: boolean;
  collisionsEnabled?: boolean;
  movementMode?: MovementMode;
  aiCartoon?: AiCartoonSettings;
  /** Main pet IDs hidden by one-click stow so they can be restored together */
  lastStowedPetIds?: string[];
  /** Launch automatically when Windows starts */
  autoLaunch?: boolean;
  /** Show playful interaction speech bubbles above pets */
  bubblesEnabled?: boolean;
  /** Custom daily and interval reminder rules */
  reminders?: PetReminderRule[];
  /** Last app version whose post-update "What's New" dialog has been acknowledged */
  lastSeenVersion?: string;
  /** Whether the user has dismissed or clicked the GitHub Star prompt banner */
  starPromptDismissed?: boolean;
  /** Automatically download new update installers in the background when available */
  autoDownloadUpdate?: boolean;
}

export interface AppStatePayload {
  pets: PetProfile[];
  settings: GlobalSettings;
}

export interface AutoImportPayload {
  id: string;
  dataUrl: string;
  name: string;
  autoDeploy: boolean;
}

export type StudioModalTarget = `profile:${string}` | 'update' | 'guide' | 'reminders' | 'whatsnew';

export interface AnyPetBridge {
  getState: () => Promise<AppStatePayload>;
  onStateChanged: (cb: (state: AppStatePayload) => void) => () => void;
  onSpawnImpulse: (cb: (petId: string) => void) => () => void;
  onSummonAll: (cb: () => void) => () => void;
  onStageBubble: (cb: (payload: StageBubblePayload) => void) => () => void;
  onStudioEditPet: (cb: (petId: string) => void) => () => void;
  onStudioOpenModal: (cb: (modal: StudioModalTarget) => void) => () => void;
  consumePendingImport: () => Promise<AutoImportPayload | null>;
  onAutoImport: (cb: (payload: AutoImportPayload) => void) => () => void;
  upsertPet: (pet: PetProfile) => Promise<AppStatePayload>;
  patchPet: (id: string, partial: Partial<PetProfile>) => Promise<AppStatePayload>;
  deletePet: (id: string) => Promise<AppStatePayload>;
  duplicatePet: (id: string) => Promise<AppStatePayload>;
  stowAllPets: () => Promise<AppStatePayload>;
  restoreStowedPets: () => Promise<AppStatePayload>;
  saveProgress: (id: string, progress: Progress) => void;
  onProgress: (cb: (id: string, progress: Progress) => void) => () => void;
  openProfile: (petId: string) => Promise<void>;
  exportPetPack: (petId: string, options?: ShareOptions) => Promise<PetPackActionResult>;
  importPetPack: () => Promise<PetPackActionResult>;
  updateSettings: (partial: Partial<GlobalSettings>) => Promise<AppStatePayload>;
  testPetBubble: (payload: StageBubblePayload) => Promise<void>;
  cartoonizeImage: (req: CartoonizeRequest) => Promise<CartoonizeResponse>;
  setIgnoreMouse: (ignore: boolean) => void;
  openStudio: (editPetId?: string) => Promise<void>;
  summonAllToCenter: () => Promise<void>;
  getUpdateState: () => Promise<UpdateStatePayload>;
  onUpdateState: (cb: (state: UpdateStatePayload) => void) => () => void;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<UpdateStatePayload>;
  downloadUpdate: (options?: { useMirror?: boolean }) => Promise<UpdateStatePayload>;
  cancelUpdateDownload: () => Promise<UpdateStatePayload>;
  installUpdate: (options?: {
    silent?: boolean;
  }) => Promise<{ ok: boolean; error?: string; devRevealed?: boolean }>;
  openExternalUrl: (url: string) => Promise<void>;
  showSystemNotification: (payload: { title: string; body: string }) => Promise<void>;
}

declare global {
  interface Window {
    anypet: AnyPetBridge;
  }
}
