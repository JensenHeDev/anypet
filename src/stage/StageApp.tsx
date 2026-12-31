import { DEFAULT_LANGUAGE, formatText } from '../shared/i18n';
import { useI18n } from '../i18n';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  Liveliness,
  PetProfile,
  StageBubblePayload,
} from '../shared/types';
import { levelOf, moods, personality, traits, moodOf, partnershipMilestone, type CatchResult, type StageReaction } from '../shared/companion';
import { invitationText, playAgain, type PlayInvitation } from '../shared/invitations';
import { isToy } from '../shared/memory';
import { replayExpired } from '../shared/replay';
import { minimumArea, resolveArea, workArea, workspace, type StageArea, type StageState } from '../shared/stageLayout';
import { AreaEditor } from './AreaEditor';
import { FocusControls } from './FocusControls';
import { CatchPicker } from './CatchPicker';
import { focusCorner } from '../shared/focus';
import type { LifeEvent } from './Companion';
import { JellyRenderer, type PetBehaviorState } from './JellyRenderer';
import { toyPlacement, ToyManager, type ToyKind } from './ToyManager';
import { ThrowCollisions } from './ThrowCollisions';
import { ParticleSystem } from './ParticleSystem';
import { PetEntity } from './PetEntity';
import { PetInteractionManager } from './PetInteractionManager';
import { soundEffects } from './soundEffects';
import { StageFrames } from './StageFrames';
import { inviteGesture, StageInvitations } from './StageInvitations';

interface ContextMenuState {
  petId: string;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  measured: boolean;
  interactionsOpen?: boolean;
}

interface ActiveBubble {
  id: string;
  petId: string;
  text: string;
  tone: 'normal' | 'reminder' | 'invitation';
  invitation?: PlayInvitation;
  expiresAt: number;
}

const MENU_MARGIN = 12;
const MENU_OFFSET_X = 8;
const MENU_FALLBACK_W = 260;
const MENU_FALLBACK_H = 380;

function computeMenuPosition(
  anchorX: number,
  anchorY: number,
  menuW: number,
  menuH: number,
  viewportW: number,
  viewportH: number
): { x: number; y: number } {
  const rightX = anchorX + MENU_OFFSET_X;
  const preferredX =
    rightX + menuW <= viewportW - MENU_MARGIN
      ? rightX
      : anchorX - menuW - MENU_OFFSET_X;
  const maxX = Math.max(MENU_MARGIN, viewportW - menuW - MENU_MARGIN);
  const maxY = Math.max(MENU_MARGIN, viewportH - menuH - MENU_MARGIN);

  const x = Math.min(maxX, Math.max(MENU_MARGIN, Math.round(preferredX)));
  const y = Math.min(maxY, Math.max(MENU_MARGIN, Math.round(anchorY - menuH * 0.6)));
  return { x, y };
}

const LIVELINESS_OPTIONS: { value: Liveliness; label: string }[] = [
  { value: 'calm', label: '安静' },
  { value: 'normal', label: '正常' },
  { value: 'hyper', label: '活泼' },
];

export default function StageApp() {
  const { t, setLanguage } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<JellyRenderer>(new JellyRenderer());
  const particlesRef = useRef<ParticleSystem>(new ParticleSystem());
  const entitiesRef = useRef<Map<string, PetEntity>>(new Map());
  const toysRef = useRef(new ToyManager());
  const catchRef = useRef<Promise<number | null>>();
  const [catchRevision, setCatchRevision] = useState(0);
  const throwsRef = useRef(new ThrowCollisions());
  const lastIgnoreRef = useRef(true);
  const interactionManagerRef = useRef<PetInteractionManager>(new PetInteractionManager());
  const stateRef = useRef<StageState>({
    pets: [],
    settings: {
      lockedClickThrough: false,
      soundEnabled: true,
      groundOffset: 0,
      petInteractionsEnabled: true,
      movementMode: 'roam',
    },
  });

  const [appState, setAppState] = useState<StageState>(stateRef.current);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  const [areaNotice, setAreaNotice] = useState('');
  const areaRef = useRef(resolveArea(workArea, workspace(window.innerWidth, window.innerHeight, 0), minimumArea([])));
  // Long-lived frame and pointer handlers outlive the render that installed them.
  const stageText = (source: string, ...args: (string | number)[]) =>
    formatText(stateRef.current.settings.language ?? DEFAULT_LANGUAGE, source, ...args);
  const work = () => workspace(window.innerWidth, window.innerHeight, stateRef.current.settings.groundOffset);
  const minimum = () => minimumArea(stateRef.current.pets.filter(p => p.active && p.imageDataUrl)
    .map(p => rendererRef.current.getDisplaySize(p)));
  const resolveBounds = () => {
    const space = work();
    rendererRef.current.workspace = space;
    const area = resolveArea(stateRef.current.stageArea ?? workArea, space, minimum());
    const old = areaRef.current;
    areaRef.current = area;
    if (area.expanded && !old.expanded) setAreaNotice(stageText('活动框太小，已临时扩大。可右键桌宠重新画框。'));
    if (!area.expanded && old.expanded) setAreaNotice('');
    return old.x !== area.x || old.y !== area.y || old.width !== area.width || old.height !== area.height;
  };
  useEffect(() => {
    if (!areaNotice) return;
    const timer = window.setTimeout(() => setAreaNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [areaNotice]);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const interactionsRef = useRef<HTMLDivElement>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menu !== null;
  const needsFullClearRef = useRef(true);
  const framesRef = useRef<StageFrames | null>(null);

  const [bubbles, setBubbles] = useState<ActiveBubble[]>([]);
  const bubblesRef = useRef<ActiveBubble[]>([]);
  const invitationsRef = useRef<StageInvitations | null>(null);
  const bubbleDomRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const bubbleTimers = useRef(new Map<string, number>());
  const bubbleCooldownRef = useRef<Map<string, number>>(new Map());
  const prevPetStateRef = useRef<Map<string, PetBehaviorState>>(new Map());
  const cornerRef = useRef(new Map<string, { x: number; y: number }>());
  const placeFocusGroup = () => {
    const points = cornerRef.current;
    points.clear();
    if (!stateRef.current.focus) return;
    const pets = Array.from(entitiesRef.current.values());
    const corner = focusCorner(areaRef.current, pets.map(p => rendererRef.current.getDisplaySize(p.profile)));
    pets.forEach((pet, index) => points.set(pet.profile.id, corner[index]));
  };

  // IPC events can arrive in the same turn, before React renders.
  const replaceBubbles = (next: ActiveBubble[]) => {
    for (const [id, timer] of bubbleTimers.current) {
      if (!next.some(b => b.id === id)) {
        window.clearTimeout(timer);
        bubbleTimers.current.delete(id);
      }
    }
    bubblesRef.current = next;
    setBubbles(next);
  };

  const dismissBubble = (bubbleId: string) => {
    replaceBubbles(bubblesRef.current.filter((b) => b.id !== bubbleId));
  };

  const showBubbleForPet = (
    petId: string,
    text: string,
    options?: {
      durationMs?: number;
      tone?: 'normal' | 'reminder';
      bypassCooldown?: boolean;
      hopAndChime?: boolean;
    }
  ) => {
    const cleanText = text.trim();
    if (!cleanText) return;
    const entity = entitiesRef.current.get(petId);
    if (!entity) return;

    const tone = options?.tone ?? 'normal';
    const now = Date.now();
    if (tone === 'reminder') invitationsRef.current?.cancel();
    // Ordinary speech must not replace a reminder or an unanswered invitation.
    if (
      tone === 'normal' &&
      bubblesRef.current.some(
        (b) => b.petId === petId && b.tone !== 'normal' && b.expiresAt > now
      )
    ) {
      return;
    }
    if (!options?.bypassCooldown && tone === 'normal') {
      const lastAt = bubbleCooldownRef.current.get(petId) ?? 0;
      if (now - lastAt < 2600) return;
      bubbleCooldownRef.current.set(petId, now);
    }

    const durationMs = options?.durationMs ?? (tone === 'reminder' ? 12000 : 2500);
    const id = `bubble-${petId}-${now}-${Math.random().toString(36).slice(2, 5)}`;

    if (options?.hopAndChime) {
      soundEffects.playChime();
      if (!stateRef.current.focus && !entity.reserved && entity.state !== 'dragged') entity.poke(particlesRef.current);
    }

    replaceBubbles([...bubblesRef.current.filter(b => b.petId !== petId),
      { id, petId, text: cleanText, tone, expiresAt: now + durationMs }]);
    bubbleTimers.current.set(id, window.setTimeout(() => dismissBubble(id), durationMs));
  };

  const triggerStageBubble = (payload: StageBubblePayload) => {
    if (stateRef.current.focus && (payload.tone === 'normal' || stateRef.current.focus.muted)) return;
    if (payload.focusComplete && bubblesRef.current.some(b => b.tone === 'reminder')) return;
    const entities = Array.from(entitiesRef.current.values());
    if (entities.length === 0) return;
    const target =
      (payload.petId && entitiesRef.current.get(payload.petId)) ||
      entities[Math.floor(Math.random() * entities.length)];
    if (!target) return;
    const tone = payload.tone ?? 'reminder';
    showBubbleForPet(target.profile.id, payload.text, {
      durationMs: payload.durationMs ?? (tone === 'reminder' ? 12000 : 3000),
      tone,
      bypassCooldown: true,
      hopAndChime: tone === 'reminder' && !payload.focusComplete,
    });
  };

  const finishCatch = async (reaction?: StageReaction): Promise<CatchResult> => {
    const pending = catchRef.current;
    catchRef.current = undefined;
    const round = await pending;
    return round == null ? { progress: null } : window.anypet.finishCatch(round, reaction);
  };

  const celebrateTogether = (first: PetEntity, second: PetEntity) => {
    const { focus, settings } = stateRef.current;
    const pair = [first, second];
    // The save acknowledgement can arrive after a drag, removal or another
    // game. Never restart either participant or interrupt a newer interaction.
    if (focus || settings.lockedClickThrough || editingRef.current ||
        pair.some(p => entitiesRef.current.get(p.profile.id) !== p || p.state !== 'idle' ||
          p.reserved || interactionManagerRef.current.isBusy(p.profile.id))) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const pet of pair) {
      pet.celebrate(reduced);
      if (!reduced) particlesRef.current.emitHeart(pet.x, pet.y - rendererRef.current.getDisplaySize(pet.profile).height);
    }
    if (settings.bubblesEnabled !== false) {
      showBubbleForPet(first.profile.id, stageText('一起接了{0}局啦！', partnershipMilestone), { bypassCooldown: true });
      showBubbleForPet(second.profile.id, stageText('好搭档，击个掌！'), { bypassCooldown: true });
    }
  };

  const reactTo = (pet: PetEntity, event: LifeEvent, speak: boolean | string = true, partner?: PetEntity) => {
    const before = pet.life.progress;
    const response = pet.life.react(pet, event, Date.now(), stateRef.current.settings.language);
    if (!pet.profile.clonedFrom) {
      const predicted = pet.life.progress;
      const { mood, completion } = response;
      // Keep animation immediate, but never let a late acknowledgement rewind
      // a newer gesture. A refused completion must not poison the next count.
      const report: Promise<CatchResult> = partner
        ? finishCatch({ mood, completion })
        : window.anypet.reportReaction(pet.profile.id, { mood, completion }).then(progress => ({ progress }));
      void report.catch(() => null).then(result => {
        if (pet.life.progress === predicted) pet.life.progress = result?.progress ?? before;
        if (partner) {
          if (menuOpenRef.current) setCatchRevision(value => value + 1);
          if (result?.games === partnershipMilestone) celebrateTogether(pet, partner);
          if (result?.games === undefined && !stateRef.current.focus &&
              !stateRef.current.settings.lockedClickThrough && entitiesRef.current.has(pet.profile.id)) {
            setAreaNotice(stageText('本局未能计入伙伴记录，请检查本机存档。'));
          }
        }
      });
    }
    if (response.mood === 'angry') {
      particlesRef.current.emitAnger(pet.x, pet.y - rendererRef.current.getDisplaySize(pet.profile).height);
    }
    if (speak && stateRef.current.settings.bubblesEnabled !== false && !stateRef.current.settings.lockedClickThrough) {
      const text = typeof speak === 'string' && levelOf(before.points) === levelOf(pet.life.progress.points)
        ? speak : response.text;
      showBubbleForPet(pet.profile.id, text, { bypassCooldown: response.urgent });
    }
  };

  const cursorRef = useRef({ x: -9999, y: -9999 });
  const dragRef = useRef<{
    petId: string;
    startX: number;
    startY: number;
    moved: boolean;
    since: number;
    lastMove: number;
    hugged: boolean;
  } | null>(null);

  const setIgnore = (ignore: boolean) => {
    if (ignore && editingRef.current) return;
    if (ignore !== lastIgnoreRef.current) {
      lastIgnoreRef.current = ignore;
      window.anypet.setIgnoreMouse(ignore);
    }
  };

  const closeEditor = () => {
    if (!editingRef.current) return;
    editingRef.current = false;
    setEditing(false);
    setIgnore(true);
  };

  const openEditor = () => {
    if (stateRef.current.focus || stateRef.current.settings.lockedClickThrough || !entitiesRef.current.size) return;
    editingRef.current = true;
    invitationsRef.current?.cancel();
    if (dragRef.current) entitiesRef.current.get(dragRef.current.petId)?.rest();
    dragRef.current = null;
    toysRef.current.clear();
    throwsRef.current.clear();
    setMenu(null);
    setAreaNotice('');
    setEditing(true);
    setIgnore(false);
  };

  const applyArea = (area: StageArea) => {
    closeEditor();
    setMenu(null);
    setIgnore(true);
    void window.anypet.setStageArea(area).catch(() => false).then(ok => {
      if (!ok && entitiesRef.current.size && !stateRef.current.settings.lockedClickThrough) {
        setAreaNotice(stageText('未能切换活动区域，请稍后重试。'));
      }
    });
  };

  const play = (id: string, kind: ToyKind) => {
    const pet = entitiesRef.current.get(id);
    if (!pet || stateRef.current.focus || editingRef.current || stateRef.current.settings.lockedClickThrough) return;
    invitationsRef.current?.cancel();
    interactionManagerRef.current.cancelInteractionsFor(id, entitiesRef.current);
    throwsRef.current.cancel(pet);
    const { width, height } = areaRef.current;
    toysRef.current.place(kind, pet, rendererRef.current.getDisplaySize(pet.profile),
      width, height, stateRef.current.settings.movementMode ?? 'roam');
    setMenu(null);
    setIgnore(true);
  };

  const startCatch = (firstId: string, partnerId: string) => {
    const { focus, settings } = stateRef.current;
    if (focus || editingRef.current || settings.lockedClickThrough || dragRef.current ||
        bubblesRef.current.some(b => b.tone === 'reminder' || b.tone === 'invitation')) {
      return stageText('桌面正忙，请稍后再试。');
    }
    if (toysRef.current.current) return stageText('桌上已有玩具。请先右键收起玩具。');
    // The menu may have been open across a state broadcast or an autonomous
    // interaction. Resolve both live entities again before reserving either.
    const first = entitiesRef.current.get(firstId);
    const partner = entitiesRef.current.get(partnerId);
    const { width, height } = areaRef.current;
    if (!first || !partner || interactionManagerRef.current.isBusy(firstId) ||
        interactionManagerRef.current.isBusy(partnerId) ||
        !toysRef.current.startCatch(first, partner, rendererRef.current.getDisplaySize(first.profile),
          width, height, settings.movementMode ?? 'roam', window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          () => { void finishCatch().catch(() => null); })) {
      return stageText('请等两只主宠都空闲后再试。');
    }
    catchRef.current = window.anypet.beginCatch(firstId, partnerId).catch(() => null);
    invitationsRef.current?.cancel();
    throwsRef.current.cancel(first);
    throwsRef.current.cancel(partner);
    setMenu(null);
    setIgnore(true);
  };

  const onToyPlay = (pet: PetEntity, kind: ToyKind, partner?: PetEntity) => {
    // Only the picker starts a two-pet game. ToyManager supplies a partner
    // exactly once, after the initiator catches the completed return.
    reactTo(pet, kind, partner ? stageText('传回来的球，我接住啦！') : true, partner);
  };

  if (!invitationsRef.current) {
    invitationsRef.current = new StageInvitations({
      bridge: window.anypet,
      pets: entitiesRef.current,
      settings: () => stateRef.current.settings,
      blocked: () => !!(stateRef.current.focus || editingRef.current || menuOpenRef.current || dragRef.current || toysRef.current.current ||
        bubblesRef.current.some(b => b.tone === 'reminder')),
      busy: id => interactionManagerRef.current.isBusy(id) ||
        bubblesRef.current.some(b => b.petId === id && b.tone === 'normal'),
      show(pet, invitation) {
        const { width, height } = areaRef.current;
        const spot = toyPlacement(invitation.toy, pet, rendererRef.current.getDisplaySize(pet.profile),
          width, height, stateRef.current.settings.movementMode ?? 'roam');
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          inviteGesture(pet, cursorRef.current.x, spot.x, spot.y);
        }
        replaceBubbles([...bubblesRef.current, {
          id: 'invite-' + invitation.day, petId: invitation.petId, tone: 'invitation',
          text: invitationText(invitation, personality(pet.profile), stateRef.current.settings.language), invitation, expiresAt: invitation.expiresAt,
        }]);
      },
      hide(offer) {
        replaceBubbles(bubblesRef.current.filter(b => b.invitation !== offer));
        if (!dragRef.current && !menuOpenRef.current && !toysRef.current.current?.held) setIgnore(true);
      },
      play,
    });
  }

  // Save explicit placements only. Autonomous steps never write to disk.
  const remember = (pets: PetEntity[]) => {
    if (stateRef.current.focus || !pets.length || !stateRef.current.stagePositions) return;
    void window.anypet.rememberPositions(pets.map(p => p.stagePosition())).catch(() => false);
  };

  const resetActivity = (closeMenu = true) => {
    closeEditor();
    invitationsRef.current?.cancel();
    toysRef.current.clear();
    throwsRef.current.clear();
    interactionManagerRef.current = new PetInteractionManager();
    particlesRef.current = new ParticleSystem();
    dragRef.current = null;
    cursorRef.current = { x: -9999, y: -9999 };
    if (closeMenu || !menuOpenRef.current) {
      setMenu(null);
      setIgnore(true);
    }
    needsFullClearRef.current = true;
  };

  const relocateGroup = (summon: boolean) => {
    if (summon && stateRef.current.focus) return;
    if (!window.innerWidth || !window.innerHeight) return;
    resolveBounds();
    const { width, height: floor } = areaRef.current;
    resetActivity();
    const list = Array.from(entitiesRef.current.values());
    list.forEach((pet, i) => {
      const size = rendererRef.current.getDisplaySize(pet.profile);
      pet.relocate(width, floor, size);
      if (summon) pet.summonToCenter(i, list.length, size);
      prevPetStateRef.current.set(pet.profile.id, pet.state);
    });
    placeFocusGroup();
    remember(list);
  };

  const syncEntities = (nextState: StageState, initial = false) => {
    const wasFocused = !!stateRef.current.focus;
    const focusChanged = !!nextState.focus !== wasFocused;
    const modeChanged = nextState.settings.movementMode !== stateRef.current.settings.movementMode;
    const areaChanged = JSON.stringify(nextState.stageArea) !== JSON.stringify(stateRef.current.stageArea);
    stateRef.current = nextState;
    setLanguage(nextState.settings.language ?? 'zh-CN');
    setAppState(nextState);
    soundEffects.setEnabled(nextState.settings.soundEnabled);

    const reflow = resolveBounds() || areaChanged;
    const { width, height: groundY } = areaRef.current;
    if (focusChanged || reflow) resetActivity(focusChanged || areaChanged);

    const activePets = nextState.pets.filter((p) => p.active && p.imageDataUrl);
    const activeIds = new Set(activePets.map((p) => p.id));
    if (modeChanged || !activeIds.size) invitationsRef.current?.cancel();

    const movementMode = nextState.settings.movementMode ?? 'roam';
    if (toysRef.current.cancelIfInvalid(activePets, movementMode, nextState.settings.lockedClickThrough)) {
      if (!menuOpenRef.current && !dragRef.current) setIgnore(true);
    }
    if (!activeIds.size || modeChanged || nextState.settings.lockedClickThrough || nextState.settings.collisionsEnabled === false) {
      throwsRef.current.clear();
    }
    if (nextState.settings.lockedClickThrough || !activeIds.size) {
      closeEditor();
      setAreaNotice('');
      setIgnore(true);
    }
    if (dragRef.current && (nextState.settings.lockedClickThrough || !activeIds.has(dragRef.current.petId))) {
      entitiesRef.current.get(dragRef.current.petId)?.rest();
      dragRef.current = null;
    }
    setMenu(prev => prev && activeIds.has(prev.petId) && !nextState.settings.lockedClickThrough ? prev : null);
    if (!activeIds.size) {
      particlesRef.current = new ParticleSystem();
      interactionManagerRef.current = new PetInteractionManager();
      cursorRef.current = { x: -9999, y: -9999 };
      setIgnore(true);
    }
    for (const id of entitiesRef.current.keys()) {
      if (!activeIds.has(id)) {
        interactionManagerRef.current.cancelInteractionsFor(id, entitiesRef.current);
        entitiesRef.current.delete(id);
        bubbleCooldownRef.current.delete(id);
        prevPetStateRef.current.delete(id);
        needsFullClearRef.current = true;
      }
    }
    replaceBubbles(bubblesRef.current.filter(b => activeIds.has(b.petId) &&
      (b.tone === 'reminder' || (!nextState.focus && !nextState.settings.lockedClickThrough && nextState.settings.bubblesEnabled !== false))));
    rendererRef.current.pruneCache(activePets);

    const saved = new Map(nextState.stagePositions?.map(p => [p.id, p]));
    const fresh: PetEntity[] = [];
    const stretch = wasFocused && !nextState.focus && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    activePets.forEach((profile, index) => {
      const existing = entitiesRef.current.get(profile.id);
      const size = rendererRef.current.getDisplaySize(profile);
      if (existing) {
        existing.profile = profile;
        if (reflow) existing.relocate(width, groundY, size);
        else existing.updateStageBounds(width, groundY, size);
        existing.setMovementMode(movementMode);
        if (wasFocused && !nextState.focus) {
          existing.rest();
          if (stretch) existing.stretch();
          prevPetStateRef.current.set(profile.id, existing.state);
        }
      } else {
        const spreadX =
          width * 0.5 + (index - (activePets.length - 1) / 2) * 160;
        const position = saved.get(profile.id);
        const entity = new PetEntity(profile, width, groundY, spreadX, !position, movementMode, size);
        if (position) entity.relocate(width, groundY, size, position);
        else fresh.push(entity);
        entitiesRef.current.set(profile.id, entity);
      }
    });

    if (nextState.focus) {
      for (const pet of entitiesRef.current.values()) {
        pet.rest();
        prevPetStateRef.current.set(pet.profile.id, pet.state);
      }
    }
    placeFocusGroup();
    if (initial) remember(fresh);
    framesRef.current?.setActive(entitiesRef.current.size > 0);
    invitationsRef.current?.refresh();
  };

  useEffect(() => {
    let mounted = true;
    const queued: (() => void)[] = [];
    let ready = false;
    const apply = (next: StageState) => {
      const previous = new Map(stateRef.current.pets.map(p => [p.id, p]));
      const pets = next.pets.map(p => {
        const prior = previous.get(p.id);
        return p.imageDataUrl || !prior ? p : { ...p, imageDataUrl: prior.imageDataUrl, poses: prior.poses };
      });
      syncEntities({ ...next, pets });
    };
    window.anypet.getState().then((initial) => {
      if (!mounted) return;
      syncEntities(initial, true);
      if (initial.initialBubble) triggerStageBubble(initial.initialBubble);
      ready = true;
      queued.splice(0).forEach(run => run());
    });

    const offState = window.anypet.onStateChanged((next) => {
      if (!mounted) return;
      if (ready) apply(next);
      else queued.push(() => apply(next));
    });

    const offSpawn = window.anypet.onSpawnImpulse((petId) => {
      if (stateRef.current.focus) return;
      const entity = entitiesRef.current.get(petId);
      if (entity && !stateRef.current.stagePositions?.some(p => p.id === petId)) {
        if (toysRef.current.involves(entity)) toysRef.current.clear();
        entity.triggerSpawnDrop();
        remember([entity]);
      }
    });

    const offSummon = window.anypet.onSummonAll(() => relocateGroup(true));
    const offDraw = window.anypet.onDrawStageArea(openEditor);
    rendererRef.current.onSizeChanged = () => syncEntities(stateRef.current);

    const offBubble = window.anypet.onStageBubble((payload) => {
      if (ready) triggerStageBubble(payload);
      else queued.push(() => triggerStageBubble(payload));
    });
    const offWithdraw = window.anypet.onWithdrawInvitation(() => invitationsRef.current?.cancel());
    const offReplay = window.anypet.onReplay(request => {
      const { settings } = stateRef.current;
      if (!mounted || !ready || !isToy(request.toy) || replayExpired(request, Date.now(), 'stage') ||
          request.mode !== (settings.movementMode ?? 'roam')) return 'expired';
      const pet = entitiesRef.current.get(request.petId);
      if (!pet?.profile.active || pet.profile.clonedFrom || !pet.profile.imageDataUrl) return 'stowed';
      if (stateRef.current.focus) return 'focusing';
      if (settings.lockedClickThrough) return 'locked';
      if (toysRef.current.current) return 'occupied';
      if (pet.state === 'sleep') return 'sleeping';
      if (editingRef.current || menuOpenRef.current || dragRef.current || !pet.isAvailableForInteraction(true) ||
          interactionManagerRef.current.isBusy(request.petId) ||
          bubblesRef.current.some(b => b.tone === 'reminder' || b.tone === 'invitation')) return 'busy';
      // Placement alone does not record a completion. ToyManager still owns
      // the actual chase, cancellation and eventual reactTo callback.
      play(request.petId, request.toy);
      return 'started';
    });

    return () => {
      mounted = false;
      offState();
      offSpawn();
      offSummon();
      offDraw();
      rendererRef.current.onSizeChanged = undefined;
      rendererRef.current.pruneCache([]);
      for (const timer of bubbleTimers.current.values()) window.clearTimeout(timer);
      bubbleTimers.current.clear();
      offBubble();
      offWithdraw();
      offReplay();
      invitationsRef.current?.cancel();
      toysRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const sizeCanvas = () => {
      if (!entitiesRef.current.size) {
        canvas.width = canvas.height = 1;
        return;
      }
      // Cap DPR at 1.5 to keep full-screen transparent canvas VRAM/fill overhead low
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (!w || !h) return;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const resize = () => {
      sizeCanvas();
      relocateGroup(false);
    };

    resize();
    window.addEventListener('resize', resize);
    const offRelocated = window.anypet.onStageRelocated(resize);
    // A same-DIP monitor switch can change DPR after the main-process event.
    let resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const onScaleChange = () => {
      resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      resolution.addEventListener('change', onScaleChange, { once: true });
      resize();
    };
    resolution.addEventListener('change', onScaleChange, { once: true });

    let prevDirtyRects: Array<{ x: number; y: number; w: number; h: number }> = [];

    const tick = (now: number) => {
      const entities = entitiesRef.current;
      const particles = particlesRef.current;
      let isHighActivity =
        dragRef.current !== null ||
        (toysRef.current.current != null && toysRef.current.current.phase !== 'wait') ||
        particles.hasParticles() ||
        bubblesRef.current.length > 0 ||
        needsFullClearRef.current;
      if (!isHighActivity) {
        for (const entity of entities.values()) {
          if (entity.state !== 'idle' && entity.state !== 'sleep') {
            isHighActivity = true;
            break;
          }
        }
      }

      const dt = frames.step(now, isHighActivity, stateRef.current.onBattery);
      if (!dt) return;
      if (canvas.width === 1) sizeCanvas();

      const w = window.innerWidth;
      const h = window.innerHeight;

      // All simulation, collision and hit-test coordinates are local to the
      // same rectangle. Only canvas drawing and DOM anchors cross its origin.
      const area = areaRef.current;
      // Clear only previous frame's dirty regions instead of the entire 2K/4K screen
      if (needsFullClearRef.current) {
        ctx.clearRect(0, 0, w, h);
        needsFullClearRef.current = false;
      } else {
        for (const rect of prevDirtyRects) {
          const rx = Math.max(0, Math.floor(area.x + rect.x));
          const ry = Math.max(0, Math.floor(area.y + rect.y));
          const rw = Math.min(w - rx, Math.ceil(rect.w + (area.x + rect.x - rx)));
          const rh = Math.min(h - ry, Math.ceil(rect.h + (area.y + rect.y - ry)));
          if (rw > 0 && rh > 0) {
            ctx.clearRect(rx, ry, rw, rh);
          }
        }
      }

      const nextDirtyRects: Array<{ x: number; y: number; w: number; h: number }> = [];
      ctx.save();
      ctx.translate(area.x, area.y);
      ctx.beginPath();
      ctx.rect(0, 0, area.width, area.height);
      ctx.clip();
      const { lockedClickThrough } = stateRef.current.settings;
      const focusing = !!stateRef.current.focus;
      const opacity = lockedClickThrough ? 0.52 : 1;
      const autonomous = !focusing && !lockedClickThrough && stateRef.current.settings.autonomousEnabled !== false;
      const toys = toysRef.current;
      if (!focusing) {
        const drag = dragRef.current;
        if (drag && !drag.moved && !drag.hugged && now - drag.since >= 600) {
          const pet = entities.get(drag.petId);
          if (pet) {
            drag.hugged = true;
            pet.hug(particles, rendererRef.current.getDisplaySize(pet.profile).height);
            reactTo(pet, 'hug');
          }
        }

        const receiver = toys.receiver;
        if (receiver) {
          toys.update(dt, area.width, area.height,
            rendererRef.current.getDisplaySize(receiver.profile), particles, onToyPlay);
          toys.render(ctx, true);
        }

        interactionManagerRef.current.update(
          dt,
          entities,
          (profile) => rendererRef.current.getDisplaySize(profile),
          particles,
          stateRef.current.settings.petInteractionsEnabled ?? true
        );

        for (const entity of entities.values()) {
          const size = rendererRef.current.getDisplaySize(entity.profile);
          entity.update(
            dt,
            cursorRef.current.x,
            cursorRef.current.y,
            particles,
            size.width,
            size.height
          );
        }
        throwsRef.current.update(dt, entities, pet => rendererRef.current.getDisplaySize(pet.profile),
          particles, id => interactionManagerRef.current.cancelInteractionsFor(id, entities));
      }

      for (const entity of entities.values()) {
        const size = rendererRef.current.getDisplaySize(entity.profile);
        const prevSt = prevPetStateRef.current.get(entity.profile.id);
        if (prevSt !== entity.state) {
          prevPetStateRef.current.set(entity.profile.id, entity.state);
          const ev = entity.state === 'attack_dash' ? 'attack' :
            entity.state === 'knocked' ? 'knocked' : entity.state === 'nuzzle' ? 'nuzzle' :
            entity.state === 'sleep' ? 'sleep' : prevSt === 'sleep' && entity.state === 'idle' ? 'wake' : null;
          if (ev) reactTo(entity, ev, !['sleep', 'wake'].includes(ev) || autonomous);
        }
        if (autonomous && !entity.reserved && !interactionManagerRef.current.isBusy(entity.profile.id)) {
          const event = entity.life.update(entity, dt, cursorRef.current);
          if (event) reactTo(entity, event);
        }

        const pose = toys.pose(entity, entity.toPose(opacity), size);
        const corner = cornerRef.current.get(entity.profile.id);
        if (corner) {
          // The corner is a presentation override. Never move the saved feet,
          // simulate interactions or freeze a distorted mid-throw pose there.
          Object.assign(pose, corner, { groundY: corner.y, scaleX: 1, scaleY: 1,
            tiltRad: 0, bendX: 0, blinkOpen: 1, eyeLookX: 0, eyeLookY: 0 });
        }
        rendererRef.current.renderPet(ctx, entity.profile, pose);

        // Menus and bubbles can use the entire viewport, even in a narrow band.
        for (const b of bubblesRef.current) {
          if (b.petId !== entity.profile.id) continue;
          const el = bubbleDomRefs.current.get(b.id);
          if (!el) continue;
          // Don't move invitation buttons under a pointer during the gesture.
          if (b.invitation && el.style.visibility === 'visible') continue;
          const half = el.offsetWidth / 2;
          const height = el.offsetHeight;
          const bx = Math.max(half + 10, Math.min(w - half - 10, area.x + pose.x + pose.bendX * 0.45));
          const foot = area.y + pose.y;
          const above = foot - size.height * Math.max(0.75, pose.scaleY) - 14;
          const below = above < height + 10 && foot + 14 + height <= h - 10;
          const by = Math.max(10, Math.min(h - height - 10, below ? foot + 14 : above - height));
          el.style.transform = `translate3d(${Math.round(bx)}px, ${Math.round(by)}px, 0) translateX(-50%)`;
          el.dataset.below = String(below);
          el.style.visibility = 'visible';
          el.style.opacity = '1';
        }

        // Generous bounding box covering jelly squash/stretch, bend, tilt, outline & dizzy stars
        const maxDim = Math.max(size.width, size.height);
        const padX = Math.max(64, maxDim * 0.55) + Math.abs(pose.bendX);
        const padTop = Math.max(72, maxDim * 0.55);
        const padBottom = 42;
        const topY = Math.min(pose.y - size.height - padTop, pose.groundY - 28);
        const bottomY = Math.max(pose.y + padBottom, pose.groundY + 28);
        nextDirtyRects.push({
          x: pose.x - size.width * 0.65 - padX,
          y: topY,
          w: size.width * 1.3 + padX * 2,
          h: bottomY - topY,
        });
      }

      const toyRect = toys.render(ctx, false);
      if (toyRect) nextDirtyRects.push(toyRect);
      particles.update(dt);
      if (particles.hasParticles()) {
        particles.render(ctx);
        for (const r of particles.getDirtyRects()) {
          nextDirtyRects.push(r);
        }
      }

      ctx.restore();
      if (!focusing) invitationsRef.current?.tick(now);
      prevDirtyRects = nextDirtyRects;
    };

    const frames = new StageFrames(tick, () => {
      // Drop the full-screen backing store while stowed or locked.
      canvas.width = canvas.height = 1;
      prevDirtyRects = [];
      needsFullClearRef.current = true;
    });
    framesRef.current = frames;
    frames.setActive(entitiesRef.current.size > 0);

    return () => {
      framesRef.current = null;
      frames.setActive(false);
      window.removeEventListener('resize', resize);
      resolution.removeEventListener('change', onScaleChange);
      offRelocated();
    };
  }, []);

  const hitTestTopPet = (x: number, y: number): PetEntity | null => {
    const entities = Array.from(entitiesRef.current.values()).reverse();
    const opacity = stateRef.current.settings.lockedClickThrough ? 0.52 : 1;
    for (const entity of entities) {
      const pose = toysRef.current.pose(entity, entity.toPose(opacity), rendererRef.current.getDisplaySize(entity.profile));
      if (rendererRef.current.hitTest(entity.profile, pose, x, y)) {
        return entity;
      }
    }
    return null;
  };

  useEffect(() => {
    const localPoint = (e: MouseEvent) => {
      const { x, y, width, height } = areaRef.current;
      const px = e.clientX - x, py = e.clientY - y;
      return { x: px, y: py, inside: px >= 0 && px < width && py >= 0 && py < height };
    };
    const onMouseMove = (e: MouseEvent) => {
      if (editingRef.current || !entitiesRef.current.size) return;
      const { x, y, inside } = localPoint(e);
      cursorRef.current = { x, y };

      if (stateRef.current.focus || stateRef.current.settings.lockedClickThrough) {
        setIgnore(true);
        return;
      }

      if (toysRef.current.current?.held) {
        toysRef.current.drag(x, y, performance.now(), areaRef.current.width, areaRef.current.height);
        setIgnore(false);
        return;
      }

      if (dragRef.current) {
        const entity = entitiesRef.current.get(dragRef.current.petId);
        if (entity) {
          if (
            Math.hypot(x - dragRef.current.startX, y - dragRef.current.startY) > 6
          ) {
            dragRef.current.moved = true;
          }
          if (dragRef.current.moved) {
            const now = performance.now();
            entity.moveDrag(x, y, Math.min(0.032, (now - dragRef.current.lastMove) / 1000));
            dragRef.current.lastMove = now;
          }
        }
        setIgnore(false);
        return;
      }

      if (menuOpenRef.current) {
        setIgnore(false);
        return;
      }

      if ((e.target as HTMLElement)?.closest('[data-pet-bubble="true"]')) {
        setIgnore(false);
        return;
      }

      if (!inside) {
        setIgnore(true);
        return;
      }
      if (toysRef.current.hit(x, y)) {
        setIgnore(false);
        return;
      }
      const hit = hitTestTopPet(x, y);
      if (hit) {
        const size = rendererRef.current.getDisplaySize(hit.profile);
        const before = hit.state;
        hit.notifyHoverMove(x, y, size.height, particlesRef.current);
        if (before !== 'petted' && hit.state === 'petted') {
          interactionManagerRef.current.cancelInteractionsFor(hit.profile.id, entitiesRef.current);
          reactTo(hit, 'pet');
        }
        setIgnore(false);
      } else {
        if (stateRef.current.settings.autonomousEnabled !== false) {
          for (const pet of entitiesRef.current.values()) {
            if (!interactionManagerRef.current.isBusy(pet.profile.id) && pet.life.observe(pet, x, y, performance.now())) {
              reactTo(pet, 'startled');
            }
          }
        }
        setIgnore(true);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (stateRef.current.focus || editingRef.current || stateRef.current.settings.lockedClickThrough) return;
      if (dragRef.current || toysRef.current.current?.held) return;
      if ((e.target as HTMLElement)?.closest('[data-pet-menu="true"]')) return;
      if ((e.target as HTMLElement)?.closest('[data-pet-bubble="true"]')) return;

      if (menuOpenRef.current) {
        setMenu(null);
      }

      const { x, y, inside } = localPoint(e);
      if (!inside) return;
      if (toysRef.current.hit(x, y)) {
        if (e.button === 0) {
          toysRef.current.grab(x, y, performance.now());
          setIgnore(!toysRef.current.current?.held);
        } else if (e.button === 2) {
          toysRef.current.clear();
          setIgnore(true);
        }
        return;
      }
      const hit = hitTestTopPet(x, y);
      if (!hit) return;
      invitationsRef.current?.cancel();

      if (e.button === 2) {
        const pos = computeMenuPosition(
          e.clientX,
          e.clientY,
          MENU_FALLBACK_W,
          MENU_FALLBACK_H,
          window.innerWidth,
          window.innerHeight
        );
        setMenu({
          petId: hit.profile.id,
          anchorX: e.clientX,
          anchorY: e.clientY,
          x: pos.x,
          y: pos.y,
          measured: false,
        });
        setIgnore(false);
        return;
      }

      if (e.button === 0) {
        if (toysRef.current.involves(hit)) toysRef.current.clear();
        throwsRef.current.cancel(hit);
        dragRef.current = {
          petId: hit.profile.id,
          startX: x,
          startY: y,
          moved: false, since: performance.now(), lastMove: performance.now(), hugged: false,
        };
        interactionManagerRef.current.cancelInteractionsFor(hit.profile.id, entitiesRef.current);
        hit.startDrag(x, y);
        setIgnore(false);
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (editingRef.current || e.button !== 0) return;
      if (toysRef.current.current?.held) {
        toysRef.current.release(performance.now());
        if (!localPoint(e).inside) setIgnore(true);
        return;
      }
      if (!dragRef.current) return;
      const { petId, moved, hugged, lastMove } = dragRef.current;
      const entity = entitiesRef.current.get(petId);
      dragRef.current = null;
      if (!localPoint(e).inside) setIgnore(true);
      if (entity) {
        entity.endDrag(particlesRef.current, performance.now() - lastMove > 110);
        if (moved) remember([entity]);
        if (!moved && !hugged) {
          entity.poke(particlesRef.current);
          reactTo(entity, 'poke');
        } else if (moved && Math.hypot(entity.vx, entity.vy) > 180) {
          if (stateRef.current.settings.collisionsEnabled !== false) throwsRef.current.launch(entity);
          reactTo(entity, 'throw');
        }
      }
    };

    const cancelDrag = () => {
      if (toysRef.current.current?.held) toysRef.current.clear();
      if (dragRef.current) entitiesRef.current.get(dragRef.current.petId)?.rest();
      dragRef.current = null;
    };
    const onBlur = () => {
      closeEditor();
      cancelDrag();
      setMenu(null);
      setIgnore(true);
    };
    window.addEventListener('blur', onBlur);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeEditor();
        invitationsRef.current?.cancel();
        if (menuOpenRef.current) setMenu(null);
        cancelDrag();
        toysRef.current.clear();
        setIgnore(true);
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const hasMultiplePets = menu && appState.pets.some(p => p.active && p.id !== menu.petId);
  const menuPet: PetProfile | undefined = menu
    ? appState.pets.find((p) => p.id === menu.petId)
    : undefined;

  useLayoutEffect(() => {
    interactionsRef.current?.scrollIntoView({ block: 'nearest' });
  }, [menu?.interactionsOpen]);

  useLayoutEffect(() => {
    if (!menu || !menuPet) {
      if (!dragRef.current && !toysRef.current.current?.held) setIgnore(true);
      return;
    }
    const el = menuRef.current;
    if (!el) return;

    const reposition = () => {
      const rect = el.getBoundingClientRect();
      const next = computeMenuPosition(
        menu.anchorX,
        menu.anchorY,
        rect.width,
        rect.height,
        window.innerWidth,
        window.innerHeight
      );
      setMenu((prev) => {
        if (!prev) return prev;
        if (prev.measured && prev.x === next.x && prev.y === next.y) {
          return prev;
        }
        return { ...prev, x: next.x, y: next.y, measured: true };
      });
    };

    reposition();
    window.addEventListener('resize', reposition);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reposition) : null;
    ro?.observe(el);
    return () => {
      window.removeEventListener('resize', reposition);
      ro?.disconnect();
    };
  }, [menu?.petId, menu?.anchorX, menu?.anchorY, menu?.measured, menuPet?.name]);

  return (
    <div
      style={{ position: 'fixed', inset: 0, overflow: 'hidden', background: 'transparent' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />
      {editing && <AreaEditor work={work()} minimum={minimum()}
        initial={appState.stageArea?.mode === 'custom' ? areaRef.current : undefined}
        apply={applyArea} cancel={closeEditor} />}
      {!editing && areaNotice && <div role="status" className="area-notice">{areaNotice}</div>}

      {/* Speech & Reminder Bubbles */}
      {bubbles.map((b) => {
        const isReminder = b.tone === 'reminder';
        const offer = b.invitation;
        return (
          <div
            key={b.id}
            data-pet-bubble="true"
            data-invitation={offer ? 'true' : undefined}
            role={offer ? 'group' : undefined}
            aria-label={offer ? b.text : undefined}
            ref={(el) => {
              if (el) {
                bubbleDomRefs.current.set(b.id, el);
              } else {
                bubbleDomRefs.current.delete(b.id);
              }
            }}
            onClick={offer ? undefined : () => dismissBubble(b.id)}
            title={offer ? undefined : t('点击关闭气泡')}
            style={{
              position: 'fixed',
              left: 0,
              top: 0,
              opacity: 0,
              visibility: offer ? 'hidden' : undefined,
              zIndex: isReminder ? 8002 : offer ? 8001 : 8000,
              width: offer ? 'min(230px, calc(100vw - 40px))' : undefined,
              boxSizing: 'border-box',
              maxWidth: 'min(230px, calc(100vw - 20px))',
              padding: offer ? '10px 11px' : isReminder ? '8px 12px' : '6px 11px',
              borderRadius: 14,
              background: isReminder
                ? 'linear-gradient(135deg, rgba(255, 132, 75, 0.96), rgba(249, 115, 22, 0.96))'
                : 'rgba(18, 22, 33, 0.92)',
              border: isReminder
                ? '1px solid rgba(255, 237, 213, 0.55)'
                : '1px solid rgba(255, 255, 255, 0.18)',
              boxShadow: isReminder
                ? '0 10px 26px rgba(255, 115, 50, 0.42)'
                : '0 8px 20px rgba(0, 0, 0, 0.35)',
              color: '#fff',
              fontSize: offer ? 13 : isReminder ? 12.5 : 12,
              fontWeight: isReminder ? 700 : 600,
              lineHeight: 1.45,
              wordBreak: 'break-word',
              cursor: offer ? 'default' : 'pointer',
              userSelect: 'none',
              pointerEvents: offer || appState.focus || appState.settings.lockedClickThrough ? 'none' : 'auto',
              transition: offer ? undefined : 'opacity 0.16s ease',
            }}
          >
            <div style={{ maxHeight: offer ? 'calc(100vh - 100px)' : 'calc(100vh - 42px)',
              overflowY: 'auto', overflowWrap: 'anywhere' }}>{b.text}</div>
            {offer && (
              <div style={{ display: 'flex', gap: 8, marginTop: 9 }}>
                {[true, false].map(accept => (
                  <button
                    key={String(accept)}
                    type="button"
                    disabled={appState.settings.lockedClickThrough}
                    onClick={() => void invitationsRef.current?.respond(offer, accept)}
                    style={{
                      flex: accept ? 1.25 : 1, minHeight: 36, borderRadius: 9,
                      border: '1px solid rgba(255,255,255,0.24)',
                      background: accept ? '#ffab72' : '#363c49', color: accept ? '#32190c' : '#fff',
                      fontSize: 13, fontWeight: 600, cursor: 'pointer',
                      pointerEvents: appState.settings.lockedClickThrough ? 'none' : 'auto',
                    }}
                  >
                    {accept ? t(playAgain[offer.toy]) : t('先不了')}
                  </button>
                ))}
              </div>
            )}
            <div
              className="bubble-tail"
              style={{
                position: 'absolute',
                left: '50%',
                bottom: -6,
                width: 10,
                height: 10,
                transform: 'translateX(-50%) rotate(45deg)',
                background: isReminder ? 'rgba(249, 115, 22, 0.96)' : 'rgba(18, 22, 33, 0.92)',
                borderRight: isReminder
                  ? '1px solid rgba(255, 237, 213, 0.45)'
                  : '1px solid rgba(255, 255, 255, 0.15)',
                borderBottom: isReminder
                  ? '1px solid rgba(255, 237, 213, 0.45)'
                  : '1px solid rgba(255, 255, 255, 0.15)',
              }}
            />
          </div>
        );
      })}

      {menu && menuPet && (
        <div
          ref={menuRef}
          data-pet-menu="true"
          style={{
            position: 'fixed',
            left: menu.x,
            top: menu.y,
            boxSizing: 'border-box',
            width: appState.settings.language === 'en-US' ? 'min(316px, calc(100vw - 24px))' : 'min(260px, calc(100vw - 24px))',
            maxHeight: 'calc(100vh - 24px)',
            overflowY: 'auto',
            padding: 12,
            borderRadius: 14,
            background: 'rgba(18, 21, 30, 0.94)',
            backdropFilter: 'blur(16px)',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            boxShadow: '0 18px 42px rgba(0, 0, 0, 0.55)',
            color: '#f3f4f6',
            fontSize: 13,
            zIndex: 9999,
            visibility: menu.measured ? 'visible' : 'hidden',
          }}
          onMouseEnter={() => setIgnore(false)}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <strong
              title={menuPet.name}
              style={{
                fontSize: 14,
                color: '#fff',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0,
                marginRight: 8,
              }}
            >
              {menuPet.name}
            </strong>
            <button
              onClick={() => setMenu(null)}
              style={{
                border: 'none',
                background: 'transparent',
                color: '#9ca3af',
                cursor: 'pointer',
                fontSize: 14,
                flexShrink: 0,
              }}
            >
              ✕
            </button>
          </div>

          <FocusControls key={menuPet.id} />
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#e2e8f0', fontSize: 12 }}>
            <strong>{t("陪它玩")}</strong>
            <span style={{ color: '#b4bfd2' }}>{t("拖动玩具 · 右键收起")}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5, margin: '7px 0 9px' }}>
            <MenuActionButton highlight label={t("弹力球")} onClick={() => play(menuPet.id, 'ball')} />
            <MenuActionButton highlight label={t("小零食")} onClick={() => play(menuPet.id, 'food')} />
            <MenuActionButton highlight label={t("纸箱")} onClick={() => play(menuPet.id, 'box')} />
          </div>
          {!menuPet.clonedFrom && <CatchPicker key={menuPet.id} ownerId={menuPet.id} pets={appState.pets} revision={catchRevision}
            start={id => startCatch(menuPet.id, id)} />}
          <MenuActionButton
            label={t("性格与档案 · {0} / {1}", t(traits[personality(menuPet)][0]), t(moods[moodOf(entitiesRef.current.get(menuPet.id)?.life.progress)]))}
            onClick={() => { setMenu(null); void window.anypet.openProfile(menuPet.id); }}
          />
          {appState.stageArea && <>
            <div style={{ marginTop: 10, fontSize: 12, color: '#e2e8f0' }}>{t("活动区域 · 所有桌宠")}</div>
            <div className="area-options" role="group" aria-label={t("活动区域")}>
              <button aria-pressed={appState.stageArea.mode === 'work'} onClick={() => applyArea(workArea)}>{t("全工作区")}</button>
              <button aria-pressed={appState.stageArea.mode === 'bottom'} onClick={() => applyArea({ mode: 'bottom' })}>{t("靠底栏")}</button>
              <button aria-pressed={appState.stageArea.mode === 'custom'} onClick={openEditor}>{t("自定义画框")}</button>
            </div>
          </>}
          <div style={{ marginBottom: 10, marginTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#9ca3af', marginBottom: 4 }}>
              <span>{t("体型缩放")}</span>
              <span>{Math.round(menuPet.scale * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.4}
              max={2.4}
              step={0.05}
              value={menuPet.scale}
              onChange={(e) => {
                void window.anypet.patchPet(menuPet.id, { scale: Number(e.target.value) });
              }}
              style={{ width: '100%', accentColor: '#ff844b', cursor: 'pointer' }}
            />
          </div>

          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 5 }}>{t("活泼度")}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
              {LIVELINESS_OPTIONS.map((opt) => {
                const selected = menuPet.liveliness === opt.value;
                return (
                  <button
                    key={opt.value}
                    onClick={() => void window.anypet.patchPet(menuPet.id, { liveliness: opt.value })}
                    style={{
                      padding: '5px 0',
                      borderRadius: 8,
                      border: selected ? '1px solid #ff844b' : '1px solid rgba(255,255,255,0.1)',
                      background: selected ? 'rgba(255, 132, 75, 0.22)' : 'rgba(255,255,255,0.05)',
                      color: selected ? '#ffb18c' : '#d1d5db',
                      cursor: 'pointer',
                      fontSize: 12,
                    }}
                  >
                    {t(opt.label)}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
            <MenuToggle
              label={t("👀 点睛成精小眼睛")}
              checked={menuPet.eyes.enabled}
              onClick={() =>
                void window.anypet.patchPet(menuPet.id, {
                  eyes: { ...menuPet.eyes, enabled: !menuPet.eyes.enabled },
                })
              }
            />
            <MenuToggle
              label={t("🏷️ 白色贴纸描边")}
              checked={menuPet.outlineEnabled}
              onClick={() =>
                void window.anypet.patchPet(menuPet.id, {
                  outlineEnabled: !menuPet.outlineEnabled,
                })
              }
            />
            <MenuToggle
              label={t("↔️ 走动自动转向")}
              checked={menuPet.flipOnWalk}
              onClick={() =>
                void window.anypet.patchPet(menuPet.id, {
                  flipOnWalk: !menuPet.flipOnWalk,
                })
              }
            />
            <MenuToggle
              label={t("🧭 在活动区域内自由漫游")}
              checked={(appState.settings.movementMode ?? 'roam') === 'roam'}
              onClick={() =>
                void window.anypet.updateSettings({
                  movementMode:
                    (appState.settings.movementMode ?? 'roam') === 'roam' ? 'ground' : 'roam',
                })
              }
            />
            <button
              type="button"
              aria-expanded={!!menu.interactionsOpen}
              onClick={() => setMenu({ ...menu, interactionsOpen: !menu.interactionsOpen })}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '7px 8px', borderRadius: 8, cursor: 'pointer',
                border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.06)',
                color: '#e5e7eb', fontSize: 12.5,
              }}
            >
              {t("互动")}
              <span aria-hidden="true" style={{ color: '#ffb18c' }}>{menu.interactionsOpen ? t('收起') : t('展开')}</span>
            </button>
            {menu.interactionsOpen && (
              <div ref={interactionsRef} role="group" aria-label={t("互动")} style={{ display: 'grid', gap: 4, scrollMargin: 6 }}>
                <MenuToggle
                  label={t("抛掷时撞飞其他桌宠")}
                  checked={appState.settings.collisionsEnabled ?? true}
                  onClick={() => void window.anypet.updateSettings({
                    collisionsEnabled: !(appState.settings.collisionsEnabled ?? true),
                  })}
                />
                <MenuToggle
                  label={t("主动问候与日常小动作")}
                  checked={appState.settings.autonomousEnabled ?? true}
                  onClick={() => void window.anypet.updateSettings({
                    autonomousEnabled: !(appState.settings.autonomousEnabled ?? true),
                  })}
                />
                <MenuToggle
                  label={t("桌宠自动打闹/贴贴")}
                  checked={appState.settings.petInteractionsEnabled ?? true}
                  onClick={() =>
                    void window.anypet.updateSettings({
                      petInteractionsEnabled: !(appState.settings.petInteractionsEnabled ?? true),
                    })
                  }
                />
                {hasMultiplePets && (
                  <MenuActionButton
                    label={t("立刻偷袭其他桌宠")}
                    onClick={() => {
                      toysRef.current.clear();
                      interactionManagerRef.current.triggerManualAttack(
                        menuPet.id,
                        entitiesRef.current,
                        profile => rendererRef.current.getDisplaySize(profile),
                        particlesRef.current
                      );
                      setMenu(null);
                    }}
                  />
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 10 }}>
            <MenuActionButton
              label={t("👯 克隆一只")}
              onClick={() => {
                void window.anypet.duplicatePet(menuPet.id);
                setMenu(null);
              }}
            />
            <MenuActionButton
              label={t("🎨 编辑造型")}
              onClick={() => {
                void window.anypet.openStudio(menuPet.clonedFrom ?? menuPet.id);
                setMenu(null);
              }}
            />
            <MenuActionButton
              label={menuPet.clonedFrom ? t('📥 收回分身') : t('📥 收回衣柜')}
              onClick={() => {
                void window.anypet.patchPet(menuPet.id, { active: false });
                setMenu(null);
              }}
            />
            <MenuActionButton
              label={t("✨ 造物工坊")}
              highlight
              onClick={() => {
                void window.anypet.openStudio();
                setMenu(null);
              }}
            />
          </div>

          {hasMultiplePets && (
            <button
              type="button"
              onClick={() => {
                void window.anypet.stowAllPets();
                setMenu(null);
              }}
              style={{
                marginTop: 7,
                width: '100%',
                padding: '7px 10px',
                borderRadius: 9,
                border: '1px solid rgba(255, 255, 255, 0.12)',
                background: 'rgba(255, 255, 255, 0.05)',
                color: '#cbd5e1',
                cursor: 'pointer',
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              {t("📥 一键收纳所有桌宠 (Ctrl+Alt+H)")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function MenuToggle({
  label,
  checked,
  onClick,
}: {
  label: string;
  checked: boolean;
  onClick: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={onClick}
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '6px 8px',
        borderRadius: 8,
        border: 'none',
        background: 'transparent',
        color: '#e5e7eb',
        cursor: 'pointer',
        fontSize: 12.5,
      }}
      onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(255,255,255,0.08)')}
      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
    >
      <span>{label}</span>
      <span style={{ color: checked ? '#ff9f6e' : '#6b7280', fontWeight: 600 }}>
        {checked ? t('开') : t('关')}
      </span>
    </button>
  );
}

function MenuActionButton({
  label,
  onClick,
  highlight = false,
}: {
  label: string;
  onClick: () => void;
  highlight?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '7px 8px',
        borderRadius: 8,
        border: highlight ? '1px solid rgba(255, 132, 75, 0.5)' : '1px solid rgba(255,255,255,0.1)',
        background: highlight ? 'rgba(255, 132, 75, 0.2)' : 'rgba(255,255,255,0.06)',
        color: highlight ? '#ffc1a4' : '#e5e7eb',
        cursor: 'pointer',
        fontSize: 12,
      }}
    >
      {label}
    </button>
  );
}
