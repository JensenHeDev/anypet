import type { CatchResult, Personality, Progress, ShareOptions, StageReaction } from './companion';
import type { StageArea, StagePosition, StageState } from './stageLayout';
import type { InvitationResult } from './invitations';
import type { MemoryOptions, PetMemory, Toy } from './memory';
import type { ReplayRequest, ReplayStatus } from './replay';
import type { DraftReference, DraftResult, DraftSummary, WorkshopDraft } from './drafts';
import type { AppLanguage } from './i18n';

export type EyeStyle = 'cute' | 'googly' | 'sleepy';
export type Liveliness = 'calm' | 'normal' | 'hyper';
export type MovementMode = 'roam' | 'ground';
export type PetPoseKey = 'idle' | 'walk' | 'sleep' | 'happy';
export type PetPoseSprites = Partial<Record<PetPoseKey, string>>;
export type PetImageKey = 'main' | 'original' | PetPoseKey;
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
  baseUrl: string;
  model: string;
}

export interface AiStatus extends AiCartoonSettings {
  configured: boolean;
  canProtect: boolean;
  sessionOnly: boolean;
  savedKey: 'none' | 'protected' | 'locked' | 'legacy';
}

export type AiChange =
  | { action: 'save' | 'session'; settings: AiCartoonSettings; replacement?: string }
  | { action: 'clear' | 'end-session' };
export type AiChangeResult = { ok: true; status: AiStatus } | { ok: false; error: string };

export interface CartoonizeRequest {
  confirmed: AiCartoonSettings;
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
  /** Read-time diagnostics only. The index retains the original filenames until repaired. */
  missingImages?: PetImageKey[];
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
  petId?: string;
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
  focusComplete?: boolean;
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
  | 'verifying'
  | 'verification-pending'
  | 'downloaded'
  | 'installing'
  | 'error';

export interface UpdateStatePayload {
  stage: UpdateStage;
  currentVersion: string;
  latestVersion?: string;
  /** This release was discovered by the background check, outside the update center. */
  fromBackgroundCheck?: boolean;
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
}

export interface PackPreview {
  id: string;
  name: string;
  thumbnail: string;
  poses: PetPoseSprites;
  personality: Personality;
  liveliness: Liveliness;
  hasOriginal: boolean;
  lineCount: number;
  points?: number;
}

export type PackPreviewResult = { ok: true; preview: PackPreview } |
  { ok: false; canceled?: boolean; error?: string };
export type PackSelection = ShareOptions & { behavior?: boolean; active?: boolean };

export interface GlobalSettings {
  /** Interface language shared by Studio, Stage, tray and notifications. */
  language?: AppLanguage;
  lockedClickThrough: boolean;
  soundEnabled: boolean;
  groundOffset: number;
  petInteractionsEnabled?: boolean;
  autonomousEnabled?: boolean;
  collisionsEnabled?: boolean;
  movementMode?: MovementMode;
  /** Main pet IDs hidden by one-click stow so they can be restored together */
  lastStowedPetIds?: string[];
  /** Launch automatically when Windows starts */
  autoLaunch?: boolean;
  /** Show playful interaction speech bubbles above pets */
  bubblesEnabled?: boolean;
  /** Custom daily and interval reminder rules */
  reminders?: PetReminderRule[];
  /** Last installed version whose release history was opened */
  lastSeenVersion?: string;
  /** Automatic update reminder, independent of the installed version's changelog. */
  lastUpdatePromptVersion?: string;
  lastUpdatePromptAt?: number;
  /** Automatically download new update installers in the background when available */
  autoDownloadUpdate?: boolean;
}

export interface AppStatePayload {
  pets: PetProfile[];
  settings: GlobalSettings;
  progressUnavailable?: boolean;
  memoryUnavailable?: boolean;
}

export type WardrobePet = Pick<PetProfile, 'id' | 'name' | 'active' | 'clonedFrom' | 'scale' |
  'liveliness' | 'personality' | 'customLines' | 'progress' | 'createdAt' | 'missingImages'> & {
  thumbnail: string;
  poseCount: number;
  hasOriginal: boolean;
  eyesEnabled: boolean;
};

export interface StudioState extends Omit<AppStatePayload, 'pets'> {
  pets: WardrobePet[];
  ai?: AiStatus;
}

export interface SnapshotInfo {
  id: string;
  savedAt: number;
  petCount: number;
  growthCount: number;
  memoryCount?: number;
  canRestore: boolean;
}

export interface RecoveryInfo {
  snapshots: SnapshotInfo[];
  error?: string;
  blocked?: boolean;
  progressUnavailable?: boolean;
  memoryUnavailable?: boolean;
  canClear: boolean;
}

export type RecoveryAction = 'inspect' | 'open' | 'retry' | 'restore' | 'growth' | 'memory' | 'reset-memory' | 'clear' | 'close';

export interface AutoImportPayload {
  id: string;
  dataUrl: string;
  name: string;
  autoDeploy: boolean;
}

export type StudioModalTarget = `profile:${string}` | 'update' | 'guide' | 'reminders' | 'settings';

export type MemoryResult = { ok: true; memory: PetMemory } | { ok: false; error: string };

export interface AnyPetBridge {
  recovery: (action: RecoveryAction, id?: string) => Promise<RecoveryInfo>;
  getState: () => Promise<StageState>;
  startFocus: (minutes: number, muted: boolean) => Promise<boolean>;
  startPomodoro: (plan: import('./focus').PomodoroPlan) => Promise<boolean>;
  getTimer: () => Promise<import('./focus').TimerSnapshot>;
  onTimer: (cb: (snapshot: import('./focus').TimerSnapshot) => void) => () => void;
  stopTimer: (revision: number) => Promise<boolean>;
  managePets: (ids: string[], action: 'deploy' | 'stow' | 'recall') => Promise<number>;
  onStateChanged: (cb: (state: StageState) => void) => () => void;
  rememberPositions: (positions: StagePosition[]) => Promise<boolean>;
  setStageArea: (area: StageArea) => Promise<boolean>;
  onDrawStageArea: (cb: () => void) => () => void;
  onStageRelocated: (cb: () => void) => () => void;
  getStudioState: () => Promise<StudioState>;
  onStudioStateChanged: (cb: (state: StudioState) => void) => () => void;
  getPetForEdit: (id: string) => Promise<PetProfile | null>;
  listDrafts: () => Promise<DraftResult<DraftSummary[]>>;
  saveDraft: (draft: WorkshopDraft, current?: DraftReference) => Promise<DraftResult<DraftSummary>>;
  openDraft: (ref: DraftReference) => Promise<DraftResult<WorkshopDraft>>;
  deleteDraft: (ref: DraftReference) => Promise<DraftResult<void>>;
  getMemory: (id: string) => Promise<MemoryResult>;
  setMemoryOptions: (id: string, options: Partial<MemoryOptions>) => Promise<MemoryResult>;
  clearMemory: (id: string) => Promise<MemoryResult>;
  replayToy: (id: string, toy: Toy) => Promise<ReplayStatus>;
  onReplay: (cb: (request: ReplayRequest) => ReplayStatus) => () => void;
  changeAi: (change: AiChange) => Promise<AiChangeResult>;
  onSpawnImpulse: (cb: (petId: string) => void) => () => void;
  onSummonAll: (cb: () => void) => () => void;
  onStageBubble: (cb: (payload: StageBubblePayload) => void) => () => void;
  requestInvitation: (idleIds: string[]) => Promise<InvitationResult>;
  answerInvitation: (id: string, day: string, accept: boolean) => Promise<boolean>;
  onWithdrawInvitation: (cb: () => void) => () => void;
  onStudioEditPet: (cb: (petId: string) => void) => () => void;
  onStudioOpenModal: (cb: (modal: StudioModalTarget) => void) => () => void;
  consumePendingImport: () => Promise<AutoImportPayload | null>;
  onAutoImport: (cb: (payload: AutoImportPayload) => void) => () => void;
  upsertPet: (pet: PetProfile, expectedCreatedAt?: number) => Promise<void>;
  patchPet: (id: string, partial: Partial<PetProfile>) => Promise<void>;
  deletePet: (id: string) => Promise<void>;
  duplicatePet: (id: string) => Promise<void>;
  stowAllPets: () => Promise<void>;
  restoreStowedPets: () => Promise<void>;
  reportReaction: (id: string, reaction: StageReaction) => Promise<Progress | null>;
  partnerCounts: (id: string) => Promise<[string, number][] | null>;
  beginCatch: (id: string, partnerId: string) => Promise<number | null>;
  finishCatch: (round: number, reaction?: StageReaction) => Promise<CatchResult>;
  onProgress: (cb: (id: string, progress: Progress) => void) => () => void;
  openProfile: (petId: string) => Promise<void>;
  exportPetPack: (petId: string, options?: ShareOptions) => Promise<PetPackActionResult>;
  previewPetPack: () => Promise<PackPreviewResult>;
  cancelPetPack: (id: string) => Promise<void>;
  importPetPack: (id: string, selection: PackSelection) => Promise<PetPackActionResult>;
  updateSettings: (partial: Partial<GlobalSettings>) => Promise<void>;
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
}

declare global {
  interface Window {
    anypet: AnyPetBridge;
  }
}
