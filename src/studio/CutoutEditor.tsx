import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  Paintbrush,
  Palette,
  RefreshCw,
  Rocket,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AiCartoonProviderId,
  AiCartoonSettings,
  AiCartoonStyleId,
  AutoImportPayload,
  CartoonStyleId,
  EyeAccessoryConfig,
  EyeStyle,
  Liveliness,
  PetProfile,
} from '../shared/types';
import { JellyRenderer } from '../stage/JellyRenderer';
import { PetEntity } from '../stage/PetEntity';
import { ParticleSystem } from '../stage/ParticleSystem';
import { runAiBackgroundRemoval } from './bgRemoval';
import { applyLocalComicFilter } from './cartoonFilter';
import {
  drawImageToWorkingCanvas,
  fileOrBlobToDataUrl,
  hasExistingTransparency,
  hasUniformLightBackground,
  loadImageElement,
  magicWandCutout,
  NormalizedSpriteResult,
  trimAndNormalizeCanvas,
} from './imageUtils';

type CutoutMode = 'ai' | 'wand' | 'original';
type ActiveToolMode = CutoutMode | 'cartoon';
type BrushTool = 'none' | 'erase' | 'restore';

interface CutoutEditorProps {
  editingPet: PetProfile | null;
  autoImport: AutoImportPayload | null;
  aiCartoonSettings?: AiCartoonSettings;
  onAutoImportHandled: () => void;
  onAutoDeployed: (pet: PetProfile) => void;
  onSaved: () => void;
  onCancelEdit: () => void;
}

interface ProviderPreset {
  id: AiCartoonProviderId;
  label: string;
  shortLabel: string;
  badge?: string;
  defaultBaseUrl: string;
  defaultModel: string;
  modelPresets: string[];
  keyPlaceholder: string;
  helperText: string;
}

const AI_PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'volcengine',
    label: '豆包 · 火山方舟',
    shortLabel: '豆包',
    badge: '国产推荐',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-seedream-5-0-260128',
    modelPresets: [
      'doubao-seedream-5-0-260128',
      'doubao-seedream-4-5-251128',
      'doubao-seedream-4-0-250828',
    ],
    keyPlaceholder: '输入火山方舟 ARK API Key',
    helperText: '国内直连 · 在火山方舟控制台开通 Seedream 模型并创建 API Key',
  },
  {
    id: 'dashscope',
    label: '千问 · 阿里云百炼',
    shortLabel: '千问',
    badge: '国内直连',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com',
    defaultModel: 'qwen-image-3.0-pro',
    modelPresets: ['qwen-image-3.0-pro', 'qwen-image-2.1-pro', 'qwen-image-2.0-pro'],
    keyPlaceholder: '输入阿里云百炼 DashScope API Key (sk-...)',
    helperText: '国内直连 · 在阿里云百炼控制台获取 API Key（支持千问图像编辑）',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    shortLabel: 'Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-nano-banana-2.1',
    modelPresets: [
      'gemini-nano-banana-2.1',
      'gemini-3.1-flash-image',
      'gemini-2.5-flash-image',
    ],
    keyPlaceholder: '输入 Gemini API Key (AIza...)',
    helperText: '支持 Google AI Studio Key 或兼容中转地址',
  },
  {
    id: 'openai_compat',
    label: 'OpenAI 兼容',
    shortLabel: '兼容接口',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'gpt-image-1',
    modelPresets: ['gpt-image-1', 'Qwen/Qwen-Image-Edit', 'Kwai-Kolors/Kolors'],
    keyPlaceholder: '输入兼容平台 API Key (sk-...)',
    helperText: '兼容硅基流动、OneAPI / NewAPI 等标准生图接口',
  },
];

function getProviderPreset(id?: AiCartoonProviderId): ProviderPreset {
  return AI_PROVIDER_PRESETS.find((p) => p.id === id) ?? AI_PROVIDER_PRESETS[0];
}

const CARTOON_STYLE_OPTIONS: Array<{
  id: CartoonStyleId;
  label: string;
  tag: string;
  desc: string;
}> = [
  { id: 'local_comic', label: '离线漫画贴纸', tag: '免Key', desc: '本地色块+描边滤镜' },
  { id: 'chibi_sticker', label: 'Q版贴纸', tag: 'AI', desc: '二头身全身贴纸风' },
  { id: 'clay_toy', label: '黏土手办', tag: 'AI', desc: '盲盒3D磨砂手办感' },
  { id: 'anime_cute', label: '日漫萌系', tag: 'AI', desc: '二次元赛璐璐Q版' },
  { id: 'pixel_sprite', label: '像素小人', tag: 'AI', desc: '复古像素游戏精灵' },
];

function cloneCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = src.width;
  copy.height = src.height;
  copy.getContext('2d', { willReadFrequently: true })?.drawImage(src, 0, 0);
  return copy;
}

function extractAlphaMask(canvas: HTMLCanvasElement): {
  width: number;
  height: number;
  alpha: Uint8ClampedArray;
} | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const alpha = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = data[i * 4 + 3];
  }
  return { width: canvas.width, height: canvas.height, alpha };
}

function applyAlphaMaskToCanvas(
  src: HTMLCanvasElement,
  mask: { width: number; height: number; alpha: Uint8ClampedArray }
): HTMLCanvasElement | null {
  if (src.width !== mask.width || src.height !== mask.height) return null;
  const out = cloneCanvas(src);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const { data } = imgData;
  for (let i = 0; i < mask.alpha.length; i++) {
    data[i * 4 + 3] = mask.alpha[i];
  }
  ctx.putImageData(imgData, 0, 0);
  return out;
}

function fingerprintDataUrl(dataUrl: string): string {
  const len = dataUrl.length;
  const head = dataUrl.slice(0, 64);
  const mid = dataUrl.slice(Math.floor(len * 0.5), Math.floor(len * 0.5) + 64);
  const tail = dataUrl.slice(Math.max(0, len - 64));
  return `${len}:${head}:${mid}:${tail}`;
}

// Session-level AI cutout mask cache keyed by original photo fingerprint (max 6 photos)
const sessionAiMaskCache = new Map<
  string,
  { width: number; height: number; alpha: Uint8ClampedArray }
>();

function saveSessionAiMask(
  key: string,
  mask: { width: number; height: number; alpha: Uint8ClampedArray }
) {
  if (!key) return;
  if (sessionAiMaskCache.has(key)) {
    sessionAiMaskCache.delete(key);
  }
  sessionAiMaskCache.set(key, mask);
  if (sessionAiMaskCache.size > 6) {
    const oldest = sessionAiMaskCache.keys().next().value;
    if (oldest) sessionAiMaskCache.delete(oldest);
  }
}

function sanitizeSuggestedName(raw?: string): string {
  if (!raw) return '我的新桌宠';
  const base = raw.replace(/\.[^.]+$/, '').trim();
  if (!base) return '我的新桌宠';
  if (
    /^[a-f0-9]{12,}$/i.test(base) ||
    /^[a-f0-9]{8}-[a-f0-9-]{8,}$/i.test(base) ||
    /^(img|wx_camera|mmexport|screenshot|photo|image|dsc|pxl)[-_]?\d{6,}$/i.test(base)
  ) {
    return '我的新桌宠';
  }
  return base.slice(0, 16) || '我的新桌宠';
}

const DEFAULT_EYES: EyeAccessoryConfig = {
  enabled: false,
  centerX: 0.5,
  centerY: 0.44,
  spacing: 0.25,
  eyeSize: 0.068,
  blushEnabled: true,
  style: 'cute',
};

const EYE_STYLE_OPTIONS: { value: EyeStyle; label: string }[] = [
  { value: 'cute', label: '灵动萌眼' },
  { value: 'googly', label: '搞怪大眼' },
  { value: 'sleepy', label: '慵懒豆眼' },
];

export default function CutoutEditor({
  editingPet,
  autoImport,
  aiCartoonSettings,
  onAutoImportHandled,
  onAutoDeployed,
  onSaved,
  onCancelEdit,
}: CutoutEditorProps) {
  const [petName, setPetName] = useState('我的新桌宠');
  const [liveliness, setLiveliness] = useState<Liveliness>('normal');
  const [scale, setScale] = useState(0.65);
  const [outlineEnabled, setOutlineEnabled] = useState(true);
  const [flipOnWalk, setFlipOnWalk] = useState(true);
  const [eyes, setEyes] = useState<EyeAccessoryConfig>(DEFAULT_EYES);

  const [hasImage, setHasImage] = useState(false);
  const [cutoutMode, setCutoutMode] = useState<CutoutMode>('original');
  const [activeToolMode, setActiveToolMode] = useState<ActiveToolMode>('original');
  const [wandTolerance, setWandTolerance] = useState(38);
  const [brushTool, setBrushTool] = useState<BrushTool>('none');
  const [brushSize, setBrushSize] = useState(24);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [showApiConfig, setShowApiConfig] = useState(false);
  const [cartoonAppliedLabel, setCartoonAppliedLabel] = useState<string | null>(null);
  const initialProvider = getProviderPreset(aiCartoonSettings?.provider);
  const [providerInput, setProviderInput] = useState<AiCartoonProviderId>(initialProvider.id);
  const [apiKeyInput, setApiKeyInput] = useState(aiCartoonSettings?.apiKey ?? '');
  const [modelInput, setModelInput] = useState(
    aiCartoonSettings?.model || initialProvider.defaultModel
  );
  const [baseUrlInput, setBaseUrlInput] = useState(
    aiCartoonSettings?.baseUrl || initialProvider.defaultBaseUrl
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [configSavedToast, setConfigSavedToast] = useState(false);

  const [processingText, setProcessingText] = useState<string | null>(null);
  const [processingProgress, setProcessingProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [normalizedSprite, setNormalizedSprite] = useState<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const originalPhotoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalPhotoKeyRef = useRef<string>('');
  const sourceKeyRef = useRef<string>('orig');
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const editorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const undoStackRef = useRef<ImageData[]>([]);
  const paintingRef = useRef(false);
  const cacheBySourceRef = useRef<Record<string, Partial<Record<CutoutMode, HTMLCanvasElement>>>>({});
  const sharedPhotoAiMaskRef = useRef<{
    width: number;
    height: number;
    alpha: Uint8ClampedArray;
  } | null>(null);
  const processingLockRef = useRef(false);
  const activeToolModeRef = useRef<ActiveToolMode>('original');
  const cutoutModeRef = useRef<CutoutMode>('original');
  activeToolModeRef.current = activeToolMode;
  cutoutModeRef.current = cutoutMode;
  const [aiCachedForCurrent, setAiCachedForCurrent] = useState(false);

  // Live 2.5D Preview state
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewRendererRef = useRef(new JellyRenderer());
  const previewParticlesRef = useRef(new ParticleSystem());
  const previewEntityRef = useRef<PetEntity | null>(null);
  const previewCursorRef = useRef({ x: 160, y: 120 });
  const draggingEyesRef = useRef(false);

  const previewProfileRef = useRef<PetProfile | null>(null);
  const justAutoDeployedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!aiCartoonSettings) return;
    const preset = getProviderPreset(aiCartoonSettings.provider);
    setProviderInput(preset.id);
    setApiKeyInput(aiCartoonSettings.apiKey ?? '');
    setModelInput(aiCartoonSettings.model || preset.defaultModel);
    setBaseUrlInput(aiCartoonSettings.baseUrl || preset.defaultBaseUrl);
  }, [
    aiCartoonSettings?.provider,
    aiCartoonSettings?.apiKey,
    aiCartoonSettings?.model,
    aiCartoonSettings?.baseUrl,
  ]);

  const syncNormalizedPreview = (): NormalizedSpriteResult | null => {
    const work = workCanvasRef.current;
    if (!work) return null;
    const norm = trimAndNormalizeCanvas(work, 512);
    setNormalizedSprite(norm);
    return norm;
  };

  const renderEditorCanvas = () => {
    const editor = editorCanvasRef.current;
    const work = workCanvasRef.current;
    if (!editor || !work) return;
    editor.width = work.width;
    editor.height = work.height;
    const ctx = editor.getContext('2d');
    ctx?.clearRect(0, 0, editor.width, editor.height);
    ctx?.drawImage(work, 0, 0);
  };

  const getSourceCache = (sourceKey = sourceKeyRef.current) => {
    if (!cacheBySourceRef.current[sourceKey]) {
      cacheBySourceRef.current[sourceKey] = {};
    }
    return cacheBySourceRef.current[sourceKey];
  };

  const refreshAiCachedFlag = () => {
    const key = sourceKeyRef.current;
    const hasDirect = !!cacheBySourceRef.current[key]?.ai;
    const hasSharedMask =
      (key === 'orig' || key === 'local_comic') && !!sharedPhotoAiMaskRef.current;
    setAiCachedForCurrent(hasDirect || hasSharedMask);
  };

  const updateCurrentModeCache = (mode: CutoutMode = cutoutModeRef.current) => {
    const work = workCanvasRef.current;
    if (!work) return;
    getSourceCache()[mode] = cloneCanvas(work);
    if (mode === 'ai') {
      const key = sourceKeyRef.current;
      if (key === 'orig' || key === 'local_comic') {
        const mask = extractAlphaMask(work);
        if (mask) {
          sharedPhotoAiMaskRef.current = mask;
          saveSessionAiMask(originalPhotoKeyRef.current, mask);
        }
      }
      refreshAiCachedFlag();
    }
  };

  const applyCutoutMode = async (
    mode: CutoutMode,
    tol = wandTolerance,
    seeds?: Array<{ x: number; y: number }>,
    options?: { forceRecompute?: boolean; bypassLock?: boolean }
  ): Promise<NormalizedSpriteResult | null> => {
    const src = sourceCanvasRef.current;
    if (!src) return null;
    if (!options?.bypassLock && processingLockRef.current) return null;

    const forceRecompute = !!options?.forceRecompute || !!seeds;

    // Idempotent guard: already showing this exact mode & no recompute requested
    if (
      !forceRecompute &&
      activeToolModeRef.current === mode &&
      cutoutModeRef.current === mode &&
      workCanvasRef.current
    ) {
      return null;
    }

    setErrorMsg(null);
    setActiveToolMode(mode);
    setCutoutMode(mode);
    activeToolModeRef.current = mode;
    cutoutModeRef.current = mode;

    const currentCache = getSourceCache();

    // Hit mode cache immediately so switching back never re-runs slow AI cutout
    if (!forceRecompute && currentCache[mode]) {
      workCanvasRef.current = cloneCanvas(currentCache[mode]!);
      undoStackRef.current = [];
      renderEditorCanvas();
      refreshAiCachedFlag();
      return syncNormalizedPreview();
    }

    // Reuse shared AI alpha mask between original photo & offline comic filter (same silhouette)
    if (
      !forceRecompute &&
      mode === 'ai' &&
      (sourceKeyRef.current === 'orig' || sourceKeyRef.current === 'local_comic') &&
      sharedPhotoAiMaskRef.current
    ) {
      const reconstructed = applyAlphaMaskToCanvas(src, sharedPhotoAiMaskRef.current);
      if (reconstructed) {
        workCanvasRef.current = reconstructed;
        currentCache.ai = cloneCanvas(reconstructed);
        undoStackRef.current = [];
        renderEditorCanvas();
        refreshAiCachedFlag();
        return syncNormalizedPreview();
      }
    }

    if (mode === 'original') {
      const copy = cloneCanvas(src);
      workCanvasRef.current = copy;
      currentCache.original = cloneCanvas(copy);
      undoStackRef.current = [];
      renderEditorCanvas();
      refreshAiCachedFlag();
      return syncNormalizedPreview();
    }

    if (mode === 'wand') {
      const res = magicWandCutout(src, tol, seeds);
      workCanvasRef.current = res;
      currentCache.wand = cloneCanvas(res);
      undoStackRef.current = [];
      renderEditorCanvas();
      refreshAiCachedFlag();
      return syncNormalizedPreview();
    }

    // AI cutout mode
    const acquiredLock = !options?.bypassLock;
    if (acquiredLock) processingLockRef.current = true;
    setProcessingText('正在启动本地 AI 抠图...');
    setProcessingProgress(0.05);
    try {
      const aiCanvas = await runAiBackgroundRemoval(src, (info) => {
        setProcessingText(info.label);
        setProcessingProgress(info.ratio);
      });
      workCanvasRef.current = aiCanvas;
      currentCache.ai = cloneCanvas(aiCanvas);
      if (sourceKeyRef.current === 'orig' || sourceKeyRef.current === 'local_comic') {
        const mask = extractAlphaMask(aiCanvas);
        if (mask) {
          sharedPhotoAiMaskRef.current = mask;
          saveSessionAiMask(originalPhotoKeyRef.current, mask);
        }
      }
      undoStackRef.current = [];
      renderEditorCanvas();
      refreshAiCachedFlag();
      return syncNormalizedPreview();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI 抠图失败';
      setErrorMsg(`${msg}（已自动为你切换为“纯色秒抠”模式，也可使用橡皮擦手动修边）`);
      setCutoutMode('wand');
      setActiveToolMode('wand');
      cutoutModeRef.current = 'wand';
      activeToolModeRef.current = 'wand';
      const fallback = magicWandCutout(src, tol);
      workCanvasRef.current = fallback;
      currentCache.wand = cloneCanvas(fallback);
      undoStackRef.current = [];
      renderEditorCanvas();
      refreshAiCachedFlag();
      return syncNormalizedPreview();
    } finally {
      if (acquiredLock) processingLockRef.current = false;
      setProcessingText(null);
      setProcessingProgress(0);
    }
  };

  const ingestDataUrl = async (
    dataUrl: string,
    suggestedName?: string,
    options?: { autoAiCutout?: boolean }
  ): Promise<NormalizedSpriteResult | null> => {
    if (processingLockRef.current) return null;
    setErrorMsg(null);
    const img = await loadImageElement(dataUrl);
    const srcCanvas = drawImageToWorkingCanvas(img, 768);
    const photoKey = fingerprintDataUrl(dataUrl);
    originalPhotoKeyRef.current = photoKey;
    sourceKeyRef.current = 'orig';
    originalPhotoCanvasRef.current = cloneCanvas(srcCanvas);
    sourceCanvasRef.current = srcCanvas;
    cacheBySourceRef.current = {};
    sharedPhotoAiMaskRef.current = sessionAiMaskCache.get(photoKey) ?? null;
    undoStackRef.current = [];
    setCartoonAppliedLabel(null);
    setBrushTool('none');
    setHasImage(true);
    refreshAiCachedFlag();
    if (suggestedName) {
      setPetName(sanitizeSuggestedName(suggestedName));
    }

    if (options?.autoAiCutout && !hasExistingTransparency(srcCanvas)) {
      return applyCutoutMode('ai', wandTolerance, undefined, { forceRecompute: !sharedPhotoAiMaskRef.current });
    }
    return applyCutoutMode('original', wandTolerance, undefined, { forceRecompute: true });
  };

  // Handle CLI / IPC auto-import + auto-deploy
  useEffect(() => {
    if (!autoImport) return;
    let cancelled = false;
    void (async () => {
      try {
        setPetName(autoImport.name);
        setFlipOnWalk(false);
        setOutlineEnabled(true);
        setScale(0.72);
        setLiveliness('normal');
        setEyes({ ...DEFAULT_EYES, enabled: false });

        const norm = await ingestDataUrl(autoImport.dataUrl, autoImport.name, {
          autoAiCutout: autoImport.autoDeploy,
        });
        if (cancelled) return;

        if (autoImport.autoDeploy && norm) {
          const profile: PetProfile = {
            id: `pet-photo-${Date.now()}`,
            name: autoImport.name || '我的新桌宠',
            imageDataUrl: norm.dataUrl,
            width: norm.width,
            height: norm.height,
            scale: 0.72,
            liveliness: 'normal',
            outlineEnabled: true,
            flipOnWalk: false,
            eyes: { ...DEFAULT_EYES, enabled: false },
            active: true,
            createdAt: Date.now(),
          };
          justAutoDeployedIdRef.current = profile.id;
          await window.anypet.upsertPet(profile);
          if (!cancelled) {
            onAutoDeployed(profile);
          }
        }
      } finally {
        onAutoImportHandled();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [autoImport?.id]);

  // Load editing pet when triggered from Wardrobe or Desktop Context Menu
  useEffect(() => {
    if (!editingPet) return;
    if (justAutoDeployedIdRef.current === editingPet.id) {
      justAutoDeployedIdRef.current = null;
      return;
    }
    setPetName(editingPet.name);
    setLiveliness(editingPet.liveliness);
    setScale(editingPet.scale);
    setOutlineEnabled(editingPet.outlineEnabled);
    setFlipOnWalk(editingPet.flipOnWalk);
    setEyes({ ...editingPet.eyes });
    void (async () => {
      const img = await loadImageElement(editingPet.imageDataUrl);
      const src = drawImageToWorkingCanvas(img, 768);
      const photoKey = fingerprintDataUrl(editingPet.imageDataUrl);
      originalPhotoKeyRef.current = photoKey;
      sourceKeyRef.current = 'orig';
      originalPhotoCanvasRef.current = cloneCanvas(src);
      sourceCanvasRef.current = src;
      cacheBySourceRef.current = {};
      sharedPhotoAiMaskRef.current = sessionAiMaskCache.get(photoKey) ?? null;
      setCartoonAppliedLabel(null);
      setHasImage(true);
      refreshAiCachedFlag();
      await applyCutoutMode('original', wandTolerance, undefined, { forceRecompute: true });
    })();
  }, [editingPet?.id]);

  // Global Ctrl+V paste listener
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      if (processingLockRef.current) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (!blob) continue;
          const url = await fileOrBlobToDataUrl(blob);
          await ingestDataUrl(url, '剪贴板萌宠');
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  // Close API config modal on Escape
  useEffect(() => {
    if (!showApiConfig) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowApiConfig(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showApiConfig]);

  // Build live preview PetProfile
  const liveProfile: PetProfile | null = normalizedSprite
    ? {
        id: 'studio-preview-pet',
        name: petName.trim() || '我的新桌宠',
        imageDataUrl: normalizedSprite.dataUrl,
        width: normalizedSprite.width,
        height: normalizedSprite.height,
        scale: 0.78,
        liveliness: 'calm',
        outlineEnabled,
        flipOnWalk: false,
        eyes,
        active: true,
        createdAt: Date.now(),
      }
    : null;
  previewProfileRef.current = liveProfile;

  // Keep preview entity synced
  useEffect(() => {
    if (!liveProfile) {
      previewEntityRef.current = null;
      return;
    }
    if (!previewEntityRef.current) {
      previewEntityRef.current = new PetEntity(liveProfile, 300, 224, 150, false);
    } else {
      previewEntityRef.current.profile = liveProfile;
    }
  }, [
    liveProfile?.imageDataUrl,
    liveProfile?.outlineEnabled,
    liveProfile?.eyes.enabled,
    liveProfile?.eyes.centerX,
    liveProfile?.eyes.centerY,
    liveProfile?.eyes.spacing,
    liveProfile?.eyes.eyeSize,
    liveProfile?.eyes.blushEnabled,
    liveProfile?.eyes.style,
  ]);

  // Live 2.5D Preview RAF loop
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;

      // Pause preview drawing when workshop tab is hidden
      if (canvas.offsetParent === null) {
        raf = requestAnimationFrame(loop);
        return;
      }

      const w = 300;
      const h = 250;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.clearRect(0, 0, w, h);

      // Subtle floor guide line
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(24, 224);
      ctx.lineTo(w - 24, 224);
      ctx.stroke();
      ctx.setLineDash([]);

      const entity = previewEntityRef.current;
      const prof = previewProfileRef.current;
      if (entity && prof) {
        const size = previewRendererRef.current.getDisplaySize(prof);
        entity.update(
          dt,
          previewCursorRef.current.x,
          previewCursorRef.current.y,
          previewParticlesRef.current,
          size.width,
          size.height
        );
        // Keep centered in preview box
        entity.x = 150;
        previewRendererRef.current.renderPet(ctx, prof, entity.toPose(1));
      }

      previewParticlesRef.current.update(dt);
      previewParticlesRef.current.render(ctx);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const pushUndo = () => {
    const work = workCanvasRef.current;
    const ctx = work?.getContext('2d', { willReadFrequently: true });
    if (!work || !ctx) return;
    const snap = ctx.getImageData(0, 0, work.width, work.height);
    undoStackRef.current.push(snap);
    if (undoStackRef.current.length > 18) undoStackRef.current.shift();
  };

  const handleUndo = () => {
    const work = workCanvasRef.current;
    const ctx = work?.getContext('2d');
    const prev = undoStackRef.current.pop();
    if (!work || !ctx || !prev) return;
    ctx.putImageData(prev, 0, 0);
    updateCurrentModeCache();
    renderEditorCanvas();
    syncNormalizedPreview();
  };

  const applyBrushAt = (clientX: number, clientY: number) => {
    const editor = editorCanvasRef.current;
    const work = workCanvasRef.current;
    const src = sourceCanvasRef.current;
    if (!editor || !work || !src) return;

    const rect = editor.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * work.width;
    const y = ((clientY - rect.top) / rect.height) * work.height;
    const r = (brushSize / rect.width) * work.width * 0.5;

    const wctx = work.getContext('2d', { willReadFrequently: true });
    const sctx = src.getContext('2d', { willReadFrequently: true });
    if (!wctx || !sctx) return;

    if (brushTool === 'erase') {
      wctx.save();
      wctx.globalCompositeOperation = 'destination-out';
      wctx.beginPath();
      wctx.arc(x, y, r, 0, Math.PI * 2);
      wctx.fill();
      wctx.restore();
    } else if (brushTool === 'restore') {
      wctx.save();
      wctx.beginPath();
      wctx.arc(x, y, r, 0, Math.PI * 2);
      wctx.clip();
      wctx.drawImage(src, 0, 0);
      wctx.restore();
    }
    renderEditorCanvas();
  };

  const handleEditorMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (processingLockRef.current) return;
    const editor = editorCanvasRef.current;
    const work = workCanvasRef.current;
    if (!editor || !work) return;

    if (brushTool === 'none') {
      if (cutoutMode === 'wand') {
        const rect = editor.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * work.width;
        const y = ((e.clientY - rect.top) / rect.height) * work.height;
        void applyCutoutMode('wand', wandTolerance, [{ x, y }], { forceRecompute: true });
      }
      return;
    }

    pushUndo();
    paintingRef.current = true;
    applyBrushAt(e.clientX, e.clientY);
  };

  const handleEditorMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!paintingRef.current || brushTool === 'none') return;
    applyBrushAt(e.clientX, e.clientY);
  };

  const handleEditorMouseUp = () => {
    if (paintingRef.current) {
      paintingRef.current = false;
      updateCurrentModeCache();
      syncNormalizedPreview();
    }
  };

  const updateEyePosFromPreview = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = previewCanvasRef.current;
    const prof = previewProfileRef.current;
    if (!canvas || !prof) return;
    const rect = canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * 300;
    const py = ((e.clientY - rect.top) / rect.height) * 250;
    const size = previewRendererRef.current.getDisplaySize(prof);
    const left = 150 - size.width * 0.5;
    const top = 224 - size.height;

    const nx = Math.min(0.88, Math.max(0.12, (px - left) / Math.max(1, size.width)));
    const ny = Math.min(0.88, Math.max(0.12, (py - top) / Math.max(1, size.height)));
    setEyes((prev) => ({ ...prev, centerX: nx, centerY: ny }));
  };

  const handleDeploy = async () => {
    if (!normalizedSprite) return;
    const profile: PetProfile = {
      id: editingPet?.id ?? `pet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: petName.trim() || '我的新桌宠',
      imageDataUrl: normalizedSprite.dataUrl,
      width: normalizedSprite.width,
      height: normalizedSprite.height,
      scale,
      liveliness,
      outlineEnabled,
      flipOnWalk,
      eyes,
      active: true,
      createdAt: editingPet?.createdAt ?? Date.now(),
    };
    await window.anypet.upsertPet(profile);
    onSaved();
  };

  const handleFileInput = async (file?: File | null) => {
    if (!file || processingLockRef.current) return;
    const url = await fileOrBlobToDataUrl(file);
    await ingestDataUrl(url, file.name);
  };

  const handleClearImage = () => {
    if (processingLockRef.current) return;
    originalPhotoCanvasRef.current = null;
    originalPhotoKeyRef.current = '';
    sourceKeyRef.current = 'orig';
    sourceCanvasRef.current = null;
    workCanvasRef.current = null;
    cacheBySourceRef.current = {};
    sharedPhotoAiMaskRef.current = null;
    undoStackRef.current = [];
    const editor = editorCanvasRef.current;
    if (editor) {
      const ctx = editor.getContext('2d');
      ctx?.clearRect(0, 0, editor.width, editor.height);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setHasImage(false);
    setNormalizedSprite(null);
    setErrorMsg(null);
    setBrushTool('none');
    setCutoutMode('original');
    setActiveToolMode('original');
    cutoutModeRef.current = 'original';
    activeToolModeRef.current = 'original';
    setAiCachedForCurrent(false);
    setCartoonAppliedLabel(null);
    setShowApiConfig(false);
    if (!editingPet) {
      setPetName('我的新桌宠');
    }
  };

  const handleRestoreOriginalPhoto = async () => {
    if (processingLockRef.current) return;
    const orig = originalPhotoCanvasRef.current;
    if (!orig) return;
    sourceKeyRef.current = 'orig';
    sourceCanvasRef.current = cloneCanvas(orig);
    setCartoonAppliedLabel(null);
    setErrorMsg(null);
    refreshAiCachedFlag();
    // Restore original photo cleanly while PRESERVING its cached AI cutout result!
    const preferredMode: CutoutMode = cacheBySourceRef.current.orig?.ai ? 'ai' : 'original';
    await applyCutoutMode(preferredMode, wandTolerance, undefined, { forceRecompute: false });
  };

  const activeProviderPreset = getProviderPreset(providerInput);

  const handleSelectProvider = (nextProvider: AiCartoonProviderId) => {
    const preset = getProviderPreset(nextProvider);
    setProviderInput(preset.id);
    setBaseUrlInput(preset.defaultBaseUrl);
    setModelInput(preset.defaultModel);
  };

  const handleSaveAiConfig = async (): Promise<AiCartoonSettings> => {
    const preset = getProviderPreset(providerInput);
    const nextConfig: AiCartoonSettings = {
      provider: preset.id,
      apiKey: apiKeyInput.trim(),
      baseUrl: baseUrlInput.trim() || preset.defaultBaseUrl,
      model: modelInput.trim() || preset.defaultModel,
    };
    await window.anypet.updateSettings({ aiCartoon: nextConfig });
    setConfigSavedToast(true);
    setTimeout(() => setConfigSavedToast(false), 2200);
    return nextConfig;
  };

  const handleApplyCartoonStyle = async (styleId: CartoonStyleId) => {
    if (processingLockRef.current) return;
    const orig = originalPhotoCanvasRef.current;
    if (!orig) return;
    setErrorMsg(null);

    if (styleId === 'local_comic') {
      const filtered = applyLocalComicFilter(orig);
      sourceKeyRef.current = 'local_comic';
      sourceCanvasRef.current = filtered;
      setCartoonAppliedLabel('离线漫画贴纸');
      refreshAiCachedFlag();

      const localCache = getSourceCache('local_comic');

      // Prefer reusing shared AI mask or current cutout mask so we NEVER re-run AI cutout!
      const currentWork = workCanvasRef.current;
      const maskToReuse =
        sharedPhotoAiMaskRef.current ??
        (currentWork &&
        currentWork.width === filtered.width &&
        currentWork.height === filtered.height &&
        hasExistingTransparency(currentWork)
          ? extractAlphaMask(currentWork)
          : null);

      if (maskToReuse) {
        const masked = applyAlphaMaskToCanvas(filtered, maskToReuse);
        if (masked) {
          workCanvasRef.current = masked;
          const targetMode: CutoutMode = sharedPhotoAiMaskRef.current ? 'ai' : cutoutModeRef.current;
          localCache[targetMode] = cloneCanvas(masked);
          setCutoutMode(targetMode);
          cutoutModeRef.current = targetMode;
          setActiveToolMode('cartoon');
          activeToolModeRef.current = 'cartoon';
          undoStackRef.current = [];
          renderEditorCanvas();
          syncNormalizedPreview();
          return;
        }
      }

      const targetMode = hasExistingTransparency(filtered) ? 'original' : cutoutModeRef.current;
      await applyCutoutMode(targetMode, wandTolerance, undefined, { forceRecompute: false });
      setActiveToolMode('cartoon');
      activeToolModeRef.current = 'cartoon';
      return;
    }

    const effectiveKey = (apiKeyInput || aiCartoonSettings?.apiKey || '').trim();
    if (!effectiveKey) {
      setShowApiConfig(true);
      setErrorMsg(
        `填写「${activeProviderPreset.label}」API Key 并保存后即可使用 AI Q 版全身重绘；未配置时可先点击「离线漫画贴纸」免费体验。`
      );
      return;
    }

    // Sync unsaved draft edits before calling main process
    const preset = getProviderPreset(providerInput);
    if (
      providerInput !== (aiCartoonSettings?.provider ?? 'volcengine') ||
      apiKeyInput.trim() !== (aiCartoonSettings?.apiKey ?? '') ||
      (baseUrlInput.trim() || preset.defaultBaseUrl) !==
        (aiCartoonSettings?.baseUrl || preset.defaultBaseUrl) ||
      (modelInput.trim() || preset.defaultModel) !==
        (aiCartoonSettings?.model || preset.defaultModel)
    ) {
      await handleSaveAiConfig();
    }

    const styleOpt = CARTOON_STYLE_OPTIONS.find((s) => s.id === styleId);
    const styleLabel = styleOpt?.label ?? 'AI 卡通';
    const inputDataUrl = hasExistingTransparency(orig)
      ? orig.toDataURL('image/png')
      : orig.toDataURL('image/jpeg', 0.9);

    processingLockRef.current = true;
    setProcessingText(`正在用 AI 重绘「${styleLabel}」全身 Q 版桌宠...`);
    setProcessingProgress(0.18);
    const timer = window.setInterval(() => {
      setProcessingProgress((prev) => (prev < 0.88 ? Math.min(0.88, prev + 0.04) : prev));
    }, 900);

    try {
      const res = await window.anypet.cartoonizeImage({
        imageDataUrl: inputDataUrl,
        style: styleId as AiCartoonStyleId,
      });

      if (!res.ok || !res.imageDataUrl) {
        setErrorMsg(res.error || 'AI 卡通重绘失败，请重试');
        return;
      }

      setProcessingText('正在自动抠出卡通桌宠主体...');
      setProcessingProgress(0.92);

      const img = await loadImageElement(res.imageDataUrl);
      const newSrc = drawImageToWorkingCanvas(img, 768);
      sourceKeyRef.current = `ai_cartoon:${styleId}:${Date.now()}`;
      sourceCanvasRef.current = newSrc;
      setCartoonAppliedLabel(styleLabel);

      if (hasExistingTransparency(newSrc)) {
        await applyCutoutMode('original', wandTolerance, undefined, {
          forceRecompute: true,
          bypassLock: true,
        });
      } else if (hasUniformLightBackground(newSrc)) {
        await applyCutoutMode('wand', 34, undefined, {
          forceRecompute: true,
          bypassLock: true,
        });
      } else {
        await applyCutoutMode('ai', wandTolerance, undefined, {
          forceRecompute: true,
          bypassLock: true,
        });
      }
      setActiveToolMode('cartoon');
      activeToolModeRef.current = 'cartoon';
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI 卡通重绘失败';
      setErrorMsg(msg);
    } finally {
      window.clearInterval(timer);
      processingLockRef.current = false;
      setProcessingText(null);
      setProcessingProgress(0);
    }
  };

  const isBusy = !!processingText;
  const showCartoonPanel = activeToolMode === 'cartoon';

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1.15fr 0.85fr', gap: 18, height: '100%' }}>
      {/* Left: Upload & Cutout Canvas */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isBusy) setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={async (e) => {
          e.preventDefault();
          setIsDraggingFile(false);
          if (processingLockRef.current) return;
          const file = e.dataTransfer.files?.[0];
          await handleFileInput(file);
        }}
        style={{
          background: 'rgba(255,255,255,0.035)',
          border: isDraggingFile
            ? '2px dashed #ff844b'
            : '1px solid rgba(255,255,255,0.09)',
          borderRadius: 16,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          minHeight: 0,
          overflowY: 'auto',
        }}
      >
        {/* Top toolbar */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 12px',
                borderRadius: 10,
                background: '#ff844b',
                color: '#111319',
                fontWeight: 700,
                fontSize: 13,
                cursor: isBusy ? 'not-allowed' : 'pointer',
                opacity: isBusy ? 0.55 : 1,
                pointerEvents: isBusy ? 'none' : 'auto',
              }}
            >
              <ImagePlus size={15} />
              上传照片
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                disabled={isBusy}
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleFileInput(file);
                }}
              />
            </label>

            {hasImage && (
              <>
                <ModePill
                  active={activeToolMode === 'original'}
                  disabled={isBusy}
                  label="保留原图"
                  onClick={() => void applyCutoutMode('original')}
                />
                <ModePill
                  active={activeToolMode === 'ai'}
                  disabled={isBusy}
                  icon={<Sparkles size={14} />}
                  label={aiCachedForCurrent ? 'AI 智能抠图 ✓' : 'AI 智能抠图'}
                  onClick={() => void applyCutoutMode('ai')}
                />
                <ModePill
                  active={activeToolMode === 'wand'}
                  disabled={isBusy}
                  icon={<Wand2 size={14} />}
                  label="纯色秒抠"
                  onClick={() => void applyCutoutMode('wand')}
                />
                <ModePill
                  active={activeToolMode === 'cartoon'}
                  disabled={isBusy}
                  icon={<Palette size={14} />}
                  label="转卡通桌宠"
                  onClick={() => {
                    if (processingLockRef.current) return;
                    setErrorMsg(null);
                    setActiveToolMode('cartoon');
                    activeToolModeRef.current = 'cartoon';
                  }}
                />
                {cartoonAppliedLabel && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 8px',
                      borderRadius: 99,
                      background: 'rgba(168, 85, 247, 0.16)',
                      border: '1px solid rgba(192, 132, 252, 0.32)',
                      color: '#e9d5ff',
                      fontSize: 11.5,
                      fontWeight: 600,
                    }}
                  >
                    已应用：{cartoonAppliedLabel}
                    <button
                      type="button"
                      disabled={isBusy}
                      title="还原为上传的原照片"
                      onClick={() => void handleRestoreOriginalPhoto()}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                        padding: '1px 6px',
                        borderRadius: 99,
                        border: 'none',
                        background: 'rgba(255,255,255,0.12)',
                        color: '#f8fafc',
                        fontSize: 11,
                        cursor: isBusy ? 'not-allowed' : 'pointer',
                      }}
                    >
                      <Undo2 size={11} />
                      还原
                    </button>
                  </span>
                )}
              </>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {hasImage && (
              <button
                type="button"
                disabled={isBusy}
                title="删除当前图片并返回上传界面"
                onClick={handleClearImage}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: '1px solid rgba(248, 113, 113, 0.35)',
                  background: 'rgba(239, 68, 68, 0.12)',
                  color: '#fca5a5',
                  cursor: isBusy ? 'not-allowed' : 'pointer',
                  opacity: isBusy ? 0.5 : 1,
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <Trash2 size={13} />
                清空图片
              </button>
            )}

            {editingPet && (
              <button
                disabled={isBusy}
                onClick={onCancelEdit}
                style={{
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.14)',
                  background: 'transparent',
                  color: '#cbd5e1',
                  cursor: isBusy ? 'not-allowed' : 'pointer',
                  opacity: isBusy ? 0.5 : 1,
                  fontSize: 12,
                }}
              >
                新建其他宠物
              </button>
            )}
          </div>
        </div>

        {/* Cartoonize Pet Panel */}
        {hasImage && showCartoonPanel && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              background: 'rgba(255, 132, 75, 0.07)',
              border: '1px solid rgba(255, 132, 75, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 9,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: '#ffd3bd' }}>
                  ✨ 照片人物转卡通桌宠
                </span>
                <span
                  style={{
                    fontSize: 11,
                    padding: '2px 7px',
                    borderRadius: 99,
                    background: (apiKeyInput || aiCartoonSettings?.apiKey || '').trim()
                      ? 'rgba(34, 197, 94, 0.16)'
                      : 'rgba(255, 255, 255, 0.08)',
                    color: (apiKeyInput || aiCartoonSettings?.apiKey || '').trim()
                      ? '#86efac'
                      : '#94a3b8',
                  }}
                >
                  {(apiKeyInput || aiCartoonSettings?.apiKey || '').trim()
                    ? `${activeProviderPreset.shortLabel} · 已就绪`
                    : '未配 Key · 离线可用'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setShowApiConfig((v) => !v)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '4px 9px',
                    borderRadius: 7,
                    border: showApiConfig
                      ? '1px solid #ff844b'
                      : '1px solid rgba(255,255,255,0.14)',
                    background: showApiConfig ? 'rgba(255,132,75,0.2)' : 'rgba(0,0,0,0.22)',
                    color: showApiConfig ? '#ffc3a6' : '#cbd5e1',
                    fontSize: 11.5,
                    cursor: 'pointer',
                  }}
                >
                  <Settings size={12} />
                  API 设置
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))',
                  gap: 6,
                }}
              >
                {CARTOON_STYLE_OPTIONS.map((opt) => {
                  const isActive = cartoonAppliedLabel === opt.label;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleApplyCartoonStyle(opt.id)}
                      style={{
                        padding: '7px 8px',
                        borderRadius: 9,
                        border: isActive
                          ? '1px solid #ff844b'
                          : '1px solid rgba(255,255,255,0.11)',
                        background: isActive ? 'rgba(255, 132, 75, 0.22)' : 'rgba(0,0,0,0.24)',
                        color: '#f1f5f9',
                        textAlign: 'left',
                        cursor: isBusy ? 'not-allowed' : 'pointer',
                        opacity: isBusy ? 0.55 : 1,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: isActive ? '#ffd3bd' : '#f1f5f9' }}>
                          {opt.label}
                        </span>
                        <span
                          style={{
                            fontSize: 10,
                            padding: '1px 5px',
                            borderRadius: 99,
                            background: opt.tag === '免Key' ? 'rgba(56, 189, 248, 0.2)' : 'rgba(255, 132, 75, 0.2)',
                            color: opt.tag === '免Key' ? '#7dd3fc' : '#ffb18c',
                            fontWeight: 700,
                          }}
                        >
                          {opt.tag}
                        </span>
                      </div>
                      <span style={{ fontSize: 10.5, color: '#94a3b8' }}>{opt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            style={{
              flexShrink: 0,
              padding: '9px 12px',
              borderRadius: 10,
              background: 'rgba(245, 158, 11, 0.14)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              color: '#fcd34d',
              fontSize: 12,
              lineHeight: 1.55,
              wordBreak: 'break-word',
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              title="关闭提示"
              onClick={() => setErrorMsg(null)}
              style={{
                border: 'none',
                background: 'transparent',
                color: '#fcd34d',
                cursor: 'pointer',
                padding: 2,
                flexShrink: 0,
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Secondary brush / wand controls */}
        {hasImage && (
          <div
            style={{
              flexShrink: 0,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 10px',
              borderRadius: 10,
              background: 'rgba(0,0,0,0.24)',
              fontSize: 12,
              color: '#cbd5e1',
            }}
          >
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
              <ToolButton
                active={brushTool === 'none'}
                disabled={isBusy}
                label={cutoutMode === 'wand' ? '点击背景吸除' : '查看'}
                onClick={() => setBrushTool('none')}
              />
              <ToolButton
                active={brushTool === 'erase'}
                disabled={isBusy}
                icon={<Eraser size={13} />}
                label="橡皮擦"
                onClick={() => setBrushTool('erase')}
              />
              <ToolButton
                active={brushTool === 'restore'}
                disabled={isBusy}
                icon={<Paintbrush size={13} />}
                label="恢复画笔"
                onClick={() => setBrushTool('restore')}
              />
              <ToolButton
                active={false}
                disabled={isBusy}
                icon={<RotateCcw size={13} />}
                label="撤销"
                onClick={handleUndo}
              />

              {brushTool !== 'none' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 6 }}>
                  <span>笔刷 {brushSize}px</span>
                  <input
                    type="range"
                    min={8}
                    max={64}
                    disabled={isBusy}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    style={{ width: 84, accentColor: '#ff844b' }}
                  />
                </label>
              )}

              {cutoutMode === 'wand' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 6 }}>
                  <span>容差 {wandTolerance}</span>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    disabled={isBusy}
                    value={wandTolerance}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setWandTolerance(v);
                      void applyCutoutMode('wand', v, undefined, { forceRecompute: true });
                    }}
                    style={{ width: 84, accentColor: '#ff844b' }}
                  />
                </label>
              )}
            </div>

            {cutoutMode === 'ai' && (
              <ToolButton
                active={false}
                disabled={isBusy}
                icon={<RefreshCw size={12} />}
                label="重新抠图"
                onClick={() =>
                  void applyCutoutMode('ai', wandTolerance, undefined, { forceRecompute: true })
                }
              />
            )}
          </div>
        )}

        {/* Checkerboard cutout canvas area */}
        <div
          style={{
            flex: 1,
            minHeight: 300,
            position: 'relative',
            borderRadius: 12,
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundImage:
              'linear-gradient(45deg, #1b1f2a 25%, transparent 25%), linear-gradient(-45deg, #1b1f2a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1b1f2a 75%), linear-gradient(-45deg, transparent 75%, #1b1f2a 75%)',
            backgroundSize: '20px 20px',
            backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
            backgroundColor: '#141720',
          }}
        >
          {!hasImage ? (
            <div style={{ textAlign: 'center', padding: 28, color: '#94a3b8' }}>
              <div style={{ fontSize: 40, marginBottom: 10 }}>📸</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: '#e2e8f0', marginBottom: 6 }}>
                拖入照片、点击上方上传，或直接按 Ctrl+V 粘贴截图
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.7 }}>
                猫猫狗狗、真人头像、二次元立绘、甚至保温杯/小石头，都能一键变成桌宠！
              </div>
            </div>
          ) : (
            <canvas
              ref={editorCanvasRef}
              onMouseDown={handleEditorMouseDown}
              onMouseMove={handleEditorMouseMove}
              onMouseUp={handleEditorMouseUp}
              onMouseLeave={handleEditorMouseUp}
              style={{
                maxWidth: '100%',
                maxHeight: '100%',
                objectFit: 'contain',
                cursor: brushTool !== 'none' ? 'crosshair' : cutoutMode === 'wand' ? 'cell' : 'default',
              }}
            />
          )}

          {processingText && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: 'rgba(13, 15, 22, 0.82)',
                backdropFilter: 'blur(6px)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                color: '#f8fafc',
                padding: 24,
              }}
            >
              <Sparkles size={28} color="#ff844b" />
              <div style={{ fontSize: 14, fontWeight: 600 }}>{processingText}</div>
              <div
                style={{
                  width: 240,
                  height: 7,
                  borderRadius: 99,
                  background: 'rgba(255,255,255,0.12)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.max(8, Math.round(processingProgress * 100))}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, #ff844b, #fbbf24)',
                    transition: 'width 0.2s ease',
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right: Live 2.5D Preview & Personality / Eyes Tuning */}
      <div
        style={{
          background: 'rgba(255,255,255,0.035)',
          border: '1px solid rgba(255,255,255,0.09)',
          borderRadius: 16,
          padding: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 700, fontSize: 14, color: '#f8fafc' }}>
            2.5D 果冻动态预览
          </span>
          <span style={{ fontSize: 11.5, color: '#94a3b8' }}>
            {eyes.enabled ? '拖动宠物可调整眼睛位置' : '点击宠物可测试 Q 弹回弹'}
          </span>
        </div>

        <div
          style={{
            borderRadius: 12,
            background: 'radial-gradient(circle at 50% 40%, #242a3b, #141720)',
            border: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            height: 250,
            position: 'relative',
          }}
        >
          <canvas
            ref={previewCanvasRef}
            width={300}
            height={250}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              previewCursorRef.current = {
                x: ((e.clientX - rect.left) / rect.width) * 300,
                y: ((e.clientY - rect.top) / rect.height) * 250,
              };
              if (draggingEyesRef.current && eyes.enabled) {
                updateEyePosFromPreview(e);
              }
            }}
            onMouseDown={(e) => {
              if (eyes.enabled) {
                draggingEyesRef.current = true;
                updateEyePosFromPreview(e);
              } else {
                previewEntityRef.current?.poke(previewParticlesRef.current);
              }
            }}
            onMouseUp={() => {
              draggingEyesRef.current = false;
            }}
            onMouseLeave={() => {
              draggingEyesRef.current = false;
            }}
            style={{
              width: 300,
              height: 250,
              cursor: eyes.enabled ? 'move' : 'pointer',
            }}
          />
          {!normalizedSprite && (
            <div style={{ position: 'absolute', color: '#64748b', fontSize: 12.5 }}>
              上传照片后在此实时预览呼吸与动态效果
            </div>
          )}
        </div>

        {/* Pet Settings */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, color: '#cbd5e1' }}>
            <span>宠物昵称</span>
            <input
              type="text"
              value={petName}
              maxLength={20}
              onChange={(e) => setPetName(e.target.value)}
              placeholder="给它起个名字吧"
              style={{
                padding: '8px 10px',
                borderRadius: 9,
                border: '1px solid rgba(255,255,255,0.12)',
                background: 'rgba(0,0,0,0.28)',
                color: '#fff',
                fontSize: 13,
                outline: 'none',
              }}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, color: '#cbd5e1' }}>
              <span>桌面体型：{Math.round(scale * 100)}%</span>
              <input
                type="range"
                min={0.4}
                max={2.2}
                step={0.05}
                value={scale}
                onChange={(e) => setScale(Number(e.target.value))}
                style={{ accentColor: '#ff844b' }}
              />
            </label>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, color: '#cbd5e1' }}>
              <span>活泼程度</span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                {(['calm', 'normal', 'hyper'] as Liveliness[]).map((lv) => (
                  <button
                    key={lv}
                    onClick={() => setLiveliness(lv)}
                    style={{
                      padding: '5px 0',
                      borderRadius: 7,
                      border:
                        liveliness === lv
                          ? '1px solid #ff844b'
                          : '1px solid rgba(255,255,255,0.1)',
                      background:
                        liveliness === lv ? 'rgba(255,132,75,0.22)' : 'rgba(255,255,255,0.04)',
                      color: liveliness === lv ? '#ffb18c' : '#cbd5e1',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    {lv === 'calm' ? '安静' : lv === 'normal' ? '正常' : '活泼'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5, color: '#e2e8f0' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={outlineEnabled}
                onChange={(e) => setOutlineEnabled(e.target.checked)}
                style={{ accentColor: '#ff844b' }}
              />
              白色贴纸描边
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={flipOnWalk}
                onChange={(e) => setFlipOnWalk(e.target.checked)}
                style={{ accentColor: '#ff844b' }}
              />
              走动自动转向
            </label>
          </div>

          {/* 点睛成精开关 */}
          <div
            style={{
              padding: 10,
              borderRadius: 12,
              background: 'rgba(255, 132, 75, 0.08)',
              border: '1px solid rgba(255, 132, 75, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: '#ffd3bd' }}>
                <Eye size={15} />
                点睛成精小眼睛（静物照片强烈推荐）
              </span>
              <input
                type="checkbox"
                checked={eyes.enabled}
                onChange={(e) => setEyes((prev) => ({ ...prev, enabled: e.target.checked }))}
                style={{ accentColor: '#ff844b' }}
              />
            </label>

            {eyes.enabled && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: '#cbd5e1' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
                  {EYE_STYLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      onClick={() => setEyes((p) => ({ ...p, style: opt.value }))}
                      style={{
                        padding: '5px 0',
                        borderRadius: 7,
                        border:
                          eyes.style === opt.value
                            ? '1px solid #ff844b'
                            : '1px solid rgba(255,255,255,0.1)',
                        background:
                          eyes.style === opt.value
                            ? 'rgba(255,132,75,0.24)'
                            : 'rgba(0,0,0,0.2)',
                        color: eyes.style === opt.value ? '#ffd3bd' : '#cbd5e1',
                        cursor: 'pointer',
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span>眼距</span>
                    <input
                      type="range"
                      min={0.1}
                      max={0.55}
                      step={0.01}
                      value={eyes.spacing}
                      onChange={(e) => setEyes((p) => ({ ...p, spacing: Number(e.target.value) }))}
                      style={{ accentColor: '#ff844b' }}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span>眼睛大小</span>
                    <input
                      type="range"
                      min={0.035}
                      max={0.14}
                      step={0.005}
                      value={eyes.eyeSize}
                      onChange={(e) => setEyes((p) => ({ ...p, eyeSize: Number(e.target.value) }))}
                      style={{ accentColor: '#ff844b' }}
                    />
                  </label>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={eyes.blushEnabled}
                    onChange={(e) => setEyes((p) => ({ ...p, blushEnabled: e.target.checked }))}
                    style={{ accentColor: '#ff844b' }}
                  />
                  叠加害羞腮红
                </label>
              </div>
            )}
          </div>
        </div>

        <button
          disabled={!normalizedSprite || isBusy}
          onClick={() => void handleDeploy()}
          style={{
            marginTop: 'auto',
            padding: '12px 16px',
            borderRadius: 12,
            border: 'none',
            background:
              normalizedSprite && !isBusy
                ? 'linear-gradient(135deg, #ff844b, #ff5e62)'
                : 'rgba(255,255,255,0.08)',
            color: normalizedSprite && !isBusy ? '#fff' : '#64748b',
            fontWeight: 700,
            fontSize: 14.5,
            cursor: normalizedSprite && !isBusy ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            boxShadow:
              normalizedSprite && !isBusy ? '0 10px 24px rgba(255, 108, 75, 0.35)' : 'none',
          }}
        >
          <Rocket size={17} />
          {editingPet ? '保存修改并同步到桌面' : '唤醒并投放到桌面！'}
        </button>
      </div>

      {/* API Settings Modal */}
      {showApiConfig && (
        <div
          onClick={() => setShowApiConfig(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(6, 9, 16, 0.72)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(560px, 100%)',
              maxHeight: '88vh',
              overflowY: 'auto',
              padding: 18,
              borderRadius: 16,
              background: '#151924',
              border: '1px solid rgba(255,255,255,0.14)',
              boxShadow: '0 24px 60px rgba(0,0,0,0.6)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              fontSize: 12.5,
              color: '#cbd5e1',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 14.5, color: '#f8fafc' }}>
                <KeyRound size={15} color="#ff844b" />
                AI 图像重绘配置（仅保存在本地）
              </span>
              <button
                type="button"
                title="关闭"
                onClick={() => setShowApiConfig(false)}
                style={{
                  border: '1px solid rgba(255,255,255,0.12)',
                  background: 'rgba(255,255,255,0.05)',
                  color: '#cbd5e1',
                  borderRadius: 8,
                  padding: 5,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ fontSize: 11.5, color: '#94a3b8', lineHeight: 1.5 }}>
              {activeProviderPreset.helperText}
            </div>

            {/* Provider switcher */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
              {AI_PROVIDER_PRESETS.map((p) => {
                const selected = providerInput === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectProvider(p.id)}
                    style={{
                      padding: '7px 6px',
                      borderRadius: 8,
                      border: selected
                        ? '1px solid #ff844b'
                        : '1px solid rgba(255,255,255,0.11)',
                      background: selected
                        ? 'rgba(255, 132, 75, 0.22)'
                        : 'rgba(255,255,255,0.04)',
                      color: selected ? '#ffd3bd' : '#cbd5e1',
                      fontSize: 11.5,
                      fontWeight: selected ? 700 : 500,
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 2,
                    }}
                  >
                    <span>{p.label}</span>
                    {p.badge && (
                      <span style={{ fontSize: 9.5, color: selected ? '#ffb18c' : '#7dd3fc' }}>
                        {p.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                type={showApiKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={activeProviderPreset.keyPlaceholder}
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.14)',
                  background: 'rgba(0,0,0,0.35)',
                  color: '#fff',
                  fontSize: 12.5,
                  outline: 'none',
                }}
              />
              <button
                type="button"
                title={showApiKey ? '隐藏 Key' : '显示 Key'}
                onClick={() => setShowApiKey((v) => !v)}
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.14)',
                  background: 'rgba(255,255,255,0.06)',
                  color: '#cbd5e1',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 11.5, color: '#94a3b8' }}>生图模型 / 接入点 ID</span>
                <input
                  type="text"
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  placeholder={activeProviderPreset.defaultModel}
                  style={{
                    padding: '7px 9px',
                    borderRadius: 8,
                    border: '1px solid rgba(255,255,255,0.14)',
                    background: 'rgba(0,0,0,0.35)',
                    color: '#fff',
                    fontSize: 12,
                    outline: 'none',
                  }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 11.5, color: '#94a3b8' }}>接口地址 (Base URL)</span>
                <input
                  type="text"
                  value={baseUrlInput}
                  onChange={(e) => setBaseUrlInput(e.target.value)}
                  placeholder={activeProviderPreset.defaultBaseUrl}
                  style={{
                    padding: '7px 9px',
                    borderRadius: 8,
                    border: '1px solid rgba(255,255,255,0.14)',
                    background: 'rgba(0,0,0,0.35)',
                    color: '#fff',
                    fontSize: 12,
                    outline: 'none',
                  }}
                />
              </label>
            </div>

            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
              {activeProviderPreset.modelPresets.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModelInput(m)}
                  style={{
                    padding: '3px 8px',
                    borderRadius: 6,
                    border:
                      modelInput === m
                        ? '1px solid #ff844b'
                        : '1px solid rgba(255,255,255,0.1)',
                    background:
                      modelInput === m ? 'rgba(255,132,75,0.2)' : 'rgba(255,255,255,0.04)',
                    color: modelInput === m ? '#ffd3bd' : '#94a3b8',
                    fontSize: 11,
                    cursor: 'pointer',
                  }}
                >
                  {m}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
              <button
                type="button"
                onClick={() => setShowApiConfig(false)}
                style={{
                  padding: '7px 14px',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.14)',
                  background: 'rgba(255,255,255,0.05)',
                  color: '#cbd5e1',
                  fontSize: 12.5,
                  cursor: 'pointer',
                }}
              >
                关闭
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleSaveAiConfig().then(() => {
                    if (apiKeyInput.trim()) {
                      setErrorMsg(null);
                    }
                  });
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '7px 16px',
                  borderRadius: 8,
                  border: 'none',
                  background: configSavedToast ? '#22c55e' : '#ff844b',
                  color: '#111319',
                  fontWeight: 700,
                  fontSize: 12.5,
                  cursor: 'pointer',
                }}
              >
                <Check size={14} />
                {configSavedToast ? '已保存' : '保存配置'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ModePill({
  active,
  disabled,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '7px 11px',
        borderRadius: 10,
        border: active ? '1px solid #ff844b' : '1px solid rgba(255,255,255,0.12)',
        background: active ? 'rgba(255, 132, 75, 0.2)' : 'rgba(255,255,255,0.05)',
        color: active ? '#ffc3a6' : '#cbd5e1',
        fontSize: 12.5,
        fontWeight: active ? 600 : 500,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {icon}
      {label}
    </button>
  );
}

function ToolButton({
  active,
  disabled,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '4px 9px',
        borderRadius: 7,
        border: active ? '1px solid #ff844b' : '1px solid rgba(255,255,255,0.1)',
        background: active ? 'rgba(255, 132, 75, 0.22)' : 'rgba(255,255,255,0.05)',
        color: active ? '#ffc3a6' : '#cbd5e1',
        fontSize: 12,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {icon}
      {label}
    </button>
  );
}
