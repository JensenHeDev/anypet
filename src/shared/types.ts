export type EyeStyle = 'cute' | 'googly' | 'sleepy';
export type Liveliness = 'calm' | 'normal' | 'hyper';
export type MovementMode = 'roam' | 'ground';
export type CartoonStyleId =
  | 'local_comic'
  | 'chibi_sticker'
  | 'clay_toy'
  | 'anime_cute'
  | 'pixel_sprite';
export type AiCartoonStyleId = Exclude<CartoonStyleId, 'local_comic'>;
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
  outlineEnabled: boolean;
  flipOnWalk: boolean;
  eyes: EyeAccessoryConfig;
  active: boolean;
  createdAt: number;
  /** If set, this pet is a temporary desktop clone of the referenced main pet ID */
  clonedFrom?: string;
}

export interface GlobalSettings {
  lockedClickThrough: boolean;
  soundEnabled: boolean;
  groundOffset: number;
  petInteractionsEnabled?: boolean;
  movementMode?: MovementMode;
  aiCartoon?: AiCartoonSettings;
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

export interface AnyPetBridge {
  getState: () => Promise<AppStatePayload>;
  onStateChanged: (cb: (state: AppStatePayload) => void) => () => void;
  onSpawnImpulse: (cb: (petId: string) => void) => () => void;
  onSummonAll: (cb: () => void) => () => void;
  onStudioEditPet: (cb: (petId: string) => void) => () => void;
  consumePendingImport: () => Promise<AutoImportPayload | null>;
  onAutoImport: (cb: (payload: AutoImportPayload) => void) => () => void;
  upsertPet: (pet: PetProfile) => Promise<AppStatePayload>;
  patchPet: (id: string, partial: Partial<PetProfile>) => Promise<AppStatePayload>;
  deletePet: (id: string) => Promise<AppStatePayload>;
  duplicatePet: (id: string) => Promise<AppStatePayload>;
  updateSettings: (partial: Partial<GlobalSettings>) => Promise<AppStatePayload>;
  cartoonizeImage: (req: CartoonizeRequest) => Promise<CartoonizeResponse>;
  setIgnoreMouse: (ignore: boolean) => void;
  openStudio: (editPetId?: string) => Promise<void>;
  summonAllToCenter: () => Promise<void>;
}

declare global {
  interface Window {
    anypet: AnyPetBridge;
  }
}
