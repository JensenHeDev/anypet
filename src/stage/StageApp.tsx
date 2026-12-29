import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  AppStatePayload,
  Liveliness,
  PetProfile,
  StageBubblePayload,
} from '../shared/types';
import { moods, personality, traits, moodOf } from '../shared/companion';
import type { LifeEvent } from './Companion';
import { JellyRenderer, type PetBehaviorState } from './JellyRenderer';
import { ToyManager, type ToyKind } from './ToyManager';
import { ThrowCollisions } from './ThrowCollisions';
import { ParticleSystem } from './ParticleSystem';
import { PetEntity } from './PetEntity';
import { PetInteractionManager } from './PetInteractionManager';
import { soundEffects } from './soundEffects';

interface ContextMenuState {
  petId: string;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  measured: boolean;
}

interface ActiveBubble {
  id: string;
  petId: string;
  text: string;
  tone: 'normal' | 'reminder';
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<JellyRenderer>(new JellyRenderer());
  const particlesRef = useRef<ParticleSystem>(new ParticleSystem());
  const entitiesRef = useRef<Map<string, PetEntity>>(new Map());
  const toysRef = useRef(new ToyManager());
  const throwsRef = useRef(new ThrowCollisions());
  const lastIgnoreRef = useRef(true);
  const interactionManagerRef = useRef<PetInteractionManager>(new PetInteractionManager());
  const stateRef = useRef<AppStatePayload>({
    pets: [],
    settings: {
      lockedClickThrough: false,
      soundEnabled: true,
      groundOffset: 0,
      petInteractionsEnabled: true,
      movementMode: 'roam',
    },
  });

  const [appState, setAppState] = useState<AppStatePayload>(stateRef.current);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menu !== null;
  const needsFullClearRef = useRef(true);

  const [bubbles, setBubbles] = useState<ActiveBubble[]>([]);
  const bubblesRef = useRef<ActiveBubble[]>([]);
  bubblesRef.current = bubbles;
  const bubbleDomRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const bubbleCooldownRef = useRef<Map<string, number>>(new Map());
  const prevPetStateRef = useRef<Map<string, PetBehaviorState>>(new Map());
  const triggeredDailyKeysRef = useRef<Set<string>>(new Set());
  const ruleSigRef = useRef<Map<string, string>>(new Map());
  const checkRemindersRef = useRef<(() => void) | null>(null);
  const intervalTrackerRef = useRef<Map<string, { lastAt: number; intervalMinutes: number }>>(
    new Map()
  );

  const dismissBubble = (bubbleId: string) => {
    setBubbles((prev) => prev.filter((b) => b.id !== bubbleId));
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
    // Never let spontaneous normal bubbles overwrite an active reminder bubble on the same pet
    if (
      tone === 'normal' &&
      bubblesRef.current.some(
        (b) => b.petId === petId && b.tone === 'reminder' && b.expiresAt > now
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
      if (!entity.reserved && entity.state !== 'dragged') entity.poke(particlesRef.current);
    }

    setBubbles(prev => {
      if (tone === 'normal' && prev.some(b => b.petId === petId && b.tone === 'reminder' && b.expiresAt > now)) {
        return prev;
      }
      return [...prev.filter(b => b.petId !== petId), { id, petId, text: cleanText, tone, expiresAt: now + durationMs }];
    });

    window.setTimeout(() => {
      setBubbles((prev) => prev.filter((b) => b.id !== id));
    }, durationMs);
  };

  const triggerStageBubble = (payload: StageBubblePayload) => {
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
      hopAndChime: tone === 'reminder',
    });
  };

  const reactTo = (pet: PetEntity, event: LifeEvent, speak = true) => {
    const response = pet.life.react(pet, event);
    if (!pet.profile.clonedFrom) window.anypet.saveProgress(pet.profile.id, pet.life.progress);
    if (response.mood === 'angry') {
      particlesRef.current.emitAnger(pet.x, pet.y - rendererRef.current.getDisplaySize(pet.profile).height);
    }
    if (speak && stateRef.current.settings.bubblesEnabled !== false && !stateRef.current.settings.lockedClickThrough) {
      showBubbleForPet(pet.profile.id, response.text, { bypassCooldown: response.urgent });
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
    if (ignore !== lastIgnoreRef.current) {
      lastIgnoreRef.current = ignore;
      window.anypet.setIgnoreMouse(ignore);
    }
  };

  const play = (id: string, kind: ToyKind) => {
    const pet = entitiesRef.current.get(id);
    if (!pet || stateRef.current.settings.lockedClickThrough) return;
    interactionManagerRef.current.cancelInteractionsFor(id, entitiesRef.current);
    throwsRef.current.cancel(pet);
    const { groundOffset, movementMode } = stateRef.current.settings;
    toysRef.current.place(kind, pet, rendererRef.current.getDisplaySize(pet.profile),
      window.innerWidth, window.innerHeight - groundOffset, movementMode ?? 'roam');
    setMenu(null);
    setIgnore(true);
  };

  const syncEntities = (nextState: AppStatePayload) => {
    const modeChanged = nextState.settings.movementMode !== stateRef.current.settings.movementMode;
    stateRef.current = nextState;
    setAppState(nextState);
    soundEffects.setEnabled(nextState.settings.soundEnabled);

    const canvas = canvasRef.current;
    const width = canvas ? canvas.clientWidth : window.innerWidth;
    const groundY = (canvas ? canvas.clientHeight : window.innerHeight) - nextState.settings.groundOffset;

    const activePets = nextState.pets.filter((p) => p.active);
    const activeIds = new Set(activePets.map((p) => p.id));

    const toy = toysRef.current.current;
    if (toy && (!activeIds.has(toy.owner.profile.id) || modeChanged || nextState.settings.lockedClickThrough)) {
      toysRef.current.clear();
      setIgnore(true);
    }
    if (!activeIds.size || modeChanged || nextState.settings.lockedClickThrough || nextState.settings.collisionsEnabled === false) {
      throwsRef.current.clear();
    }
    if (nextState.settings.lockedClickThrough) setIgnore(true);
    if (dragRef.current && (nextState.settings.lockedClickThrough || !activeIds.has(dragRef.current.petId))) {
      entitiesRef.current.get(dragRef.current.petId)?.rest();
      dragRef.current = null;
    }
    setMenu(prev => prev && activeIds.has(prev.petId) && !nextState.settings.lockedClickThrough ? prev : null);
    if (!activeIds.size) {
      particlesRef.current = new ParticleSystem();
      interactionManagerRef.current = new PetInteractionManager();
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
    setBubbles(prev => prev.filter(b => activeIds.has(b.petId) &&
      (b.tone === 'reminder' || (!nextState.settings.lockedClickThrough && nextState.settings.bubblesEnabled !== false))));
    rendererRef.current.pruneCache(activeIds);

    const movementMode = nextState.settings.movementMode ?? 'roam';

    activePets.forEach((profile, index) => {
      const existing = entitiesRef.current.get(profile.id);
      if (existing) {
        existing.profile = profile;
        existing.updateStageBounds(width, groundY);
        existing.setMovementMode(movementMode);
      } else {
        const spreadX =
          width * 0.5 + (index - (activePets.length - 1) / 2) * 160;
        const clampedX = Math.max(90, Math.min(width - 90, spreadX));
        entitiesRef.current.set(
          profile.id,
          new PetEntity(profile, width, groundY, clampedX, true, movementMode)
        );
      }
    });

    // Re-evaluate reminder rules immediately when settings or active pets change
    checkRemindersRef.current?.();
  };

  useEffect(() => {
    let mounted = true;
    window.anypet.getState().then((initial) => {
      if (mounted) syncEntities(initial);
    });

    const offState = window.anypet.onStateChanged((next) => {
      if (mounted) syncEntities(next);
    });

    const offSpawn = window.anypet.onSpawnImpulse((petId) => {
      const entity = entitiesRef.current.get(petId);
      const width = window.innerWidth;
      if (entity) {
        entity.triggerSpawnDrop(width);
      }
    });

    const offSummon = window.anypet.onSummonAll(() => {
      toysRef.current.clear();
      throwsRef.current.clear();
      const list = Array.from(entitiesRef.current.values());
      list.forEach((e, i) => e.summonToCenter(i, list.length));
    });

    const offBubble = window.anypet.onStageBubble((payload) => {
      triggerStageBubble(payload);
    });

    return () => {
      mounted = false;
      offState();
      offSpawn();
      offSummon();
      offBubble();
    };
  }, []);

  // Custom daily & interval reminder scheduler (1s precision + immediate check on settings save)
  useEffect(() => {
    const fireReminder = (message: string) => {
      triggerStageBubble({ text: message, tone: 'reminder', durationMs: 12000 });
      void window.anypet.showSystemNotification({
        title: '万物桌宠 AnyPet 提醒',
        body: message,
      });
    };

    const checkReminders = () => {
      const reminders = stateRef.current.settings.reminders ?? [];
      const allRuleIds = new Set<string>();
      const activeIds = new Set<string>();
      const now = new Date();
      const nowMs = now.getTime();
      const hasActivePets = entitiesRef.current.size > 0;

      const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
        now.getDate()
      ).padStart(2, '0')}`;
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
        2,
        '0'
      )}`;
      const dayOfWeek = now.getDay(); // 0=Sun..6=Sat
      const isWeekday = dayOfWeek >= 1 && dayOfWeek <= 5;

      for (const rule of reminders) {
        allRuleIds.add(rule.id);
        const sig = `${rule.enabled}|${rule.kind}|${rule.time ?? ''}|${Boolean(rule.weekdaysOnly)}|${
          rule.intervalMinutes ?? ''
        }|${rule.message.trim()}`;
        const prevSig = ruleSigRef.current.get(rule.id);
        if (prevSig !== undefined && prevSig !== sig) {
          // Rule was edited or toggled: allow it to trigger cleanly for its newly saved target minute
          for (const key of Array.from(triggeredDailyKeysRef.current)) {
            if (key.startsWith(`${rule.id}:`)) {
              triggeredDailyKeysRef.current.delete(key);
            }
          }
        }
        ruleSigRef.current.set(rule.id, sig);

        if (!rule.enabled || !rule.message.trim()) continue;
        activeIds.add(rule.id);

        if (rule.kind === 'daily') {
          if (!rule.time || rule.time !== hhmm) continue;
          if (rule.weekdaysOnly && !isWeekday) continue;
          // Do not disturb or consume fireKey while all pets are stowed away
          if (!hasActivePets) continue;
          const fireKey = `${rule.id}:${dateKey}:${hhmm}`;
          if (triggeredDailyKeysRef.current.has(fireKey)) continue;
          triggeredDailyKeysRef.current.add(fireKey);
          if (triggeredDailyKeysRef.current.size > 60) {
            const oldest = triggeredDailyKeysRef.current.values().next().value;
            if (oldest) triggeredDailyKeysRef.current.delete(oldest);
          }
          fireReminder(rule.message);
        } else if (rule.kind === 'interval') {
          const mins = Math.max(1, Math.min(480, Math.round(rule.intervalMinutes ?? 45)));
          const prev = intervalTrackerRef.current.get(rule.id);
          if (!prev || prev.intervalMinutes !== mins) {
            intervalTrackerRef.current.set(rule.id, { lastAt: nowMs, intervalMinutes: mins });
            continue;
          }
          if (nowMs - prev.lastAt >= mins * 60_000) {
            prev.lastAt = nowMs;
            if (hasActivePets) {
              fireReminder(rule.message);
            }
          }
        }
      }

      // Clean up disabled/deleted interval trackers so re-enabling starts fresh
      for (const id of intervalTrackerRef.current.keys()) {
        if (!activeIds.has(id)) {
          intervalTrackerRef.current.delete(id);
        }
      }
      for (const id of ruleSigRef.current.keys()) {
        if (!allRuleIds.has(id)) {
          ruleSigRef.current.delete(id);
        }
      }
    };

    checkRemindersRef.current = checkReminders;
    checkReminders();
    const timer = window.setInterval(checkReminders, 1_000);
    return () => {
      checkRemindersRef.current = null;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      toysRef.current.clear();
      throwsRef.current.clear();
      // Cap DPR at 1.5 to keep full-screen transparent canvas VRAM/fill overhead low
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      needsFullClearRef.current = true;

      const groundY = h - stateRef.current.settings.groundOffset;
      for (const entity of entitiesRef.current.values()) {
        entity.updateStageBounds(w, groundY);
      }
    };

    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastTime = performance.now();
    let prevDirtyRects: Array<{ x: number; y: number; w: number; h: number }> = [];

    const ACTIVE_FRAME_MS = 1000 / 45;
    const IDLE_FRAME_MS = 1000 / 20;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);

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

      const elapsedMs = now - lastTime;
      const minInterval = isHighActivity ? ACTIVE_FRAME_MS : IDLE_FRAME_MS;
      if (elapsedMs < minInterval) {
        return;
      }

      const dt = Math.min(0.08, Math.max(0.001, elapsedMs / 1000));
      lastTime = now;

      const w = window.innerWidth;
      const h = window.innerHeight;

      // Clear only previous frame's dirty regions instead of the entire 2K/4K screen
      if (needsFullClearRef.current) {
        ctx.clearRect(0, 0, w, h);
        needsFullClearRef.current = false;
      } else {
        for (const rect of prevDirtyRects) {
          const rx = Math.max(0, Math.floor(rect.x));
          const ry = Math.max(0, Math.floor(rect.y));
          const rw = Math.min(w - rx, Math.ceil(rect.w + (rect.x - rx)));
          const rh = Math.min(h - ry, Math.ceil(rect.h + (rect.y - ry)));
          if (rw > 0 && rh > 0) {
            ctx.clearRect(rx, ry, rw, rh);
          }
        }
      }

      const nextDirtyRects: Array<{ x: number; y: number; w: number; h: number }> = [];
      const { lockedClickThrough } = stateRef.current.settings;
      const opacity = lockedClickThrough ? 0.52 : 1;
      const autonomous = !lockedClickThrough && stateRef.current.settings.autonomousEnabled !== false;
      const drag = dragRef.current;
      if (drag && !drag.moved && !drag.hugged && now - drag.since >= 600) {
        const pet = entities.get(drag.petId);
        if (pet) {
          drag.hugged = true;
          pet.hug(particles, rendererRef.current.getDisplaySize(pet.profile).height);
          reactTo(pet, 'hug');
        }
      }

      const toys = toysRef.current;
      if (toys.current) {
        toys.update(dt, w, h - stateRef.current.settings.groundOffset,
          rendererRef.current.getDisplaySize(toys.current.owner.profile), particles, reactTo);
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
        rendererRef.current.renderPet(ctx, entity.profile, pose);

        // Position any active HTML speech bubble directly above this pet at 60fps without React re-renders
        for (const b of bubblesRef.current) {
          if (b.petId !== entity.profile.id) continue;
          const el = bubbleDomRefs.current.get(b.id);
          if (!el) continue;
          const bx = Math.max(120, Math.min(w - 120, pose.x + pose.bendX * 0.45));
          const by = Math.max(58, pose.y - size.height * Math.max(0.75, pose.scaleY) - 14);
          el.style.transform = `translate3d(${Math.round(bx)}px, ${Math.round(by)}px, 0) translate(-50%, -100%)`;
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

      prevDirtyRects = nextDirtyRects;
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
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
    const onMouseMove = (e: MouseEvent) => {
      const x = e.clientX;
      const y = e.clientY;
      cursorRef.current = { x, y };

      if (stateRef.current.settings.lockedClickThrough) {
        setIgnore(true);
        return;
      }

      if (toysRef.current.current?.held) {
        toysRef.current.drag(x, y, performance.now(), window.innerWidth, window.innerHeight - stateRef.current.settings.groundOffset);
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
      if (stateRef.current.settings.lockedClickThrough) return;
      if ((e.target as HTMLElement)?.closest('[data-pet-menu="true"]')) return;
      if ((e.target as HTMLElement)?.closest('[data-pet-bubble="true"]')) return;

      if (menuOpenRef.current) {
        setMenu(null);
      }

      if (toysRef.current.hit(e.clientX, e.clientY)) {
        if (e.button === 0) {
          toysRef.current.grab(e.clientX, e.clientY, performance.now());
          setIgnore(false);
        } else if (e.button === 2) {
          toysRef.current.clear();
          setIgnore(true);
        }
        return;
      }
      const hit = hitTestTopPet(e.clientX, e.clientY);
      if (!hit) return;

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
        if (toysRef.current.current?.owner === hit) toysRef.current.clear();
        throwsRef.current.cancel(hit);
        dragRef.current = {
          petId: hit.profile.id,
          startX: e.clientX,
          startY: e.clientY,
          moved: false, since: performance.now(), lastMove: performance.now(), hugged: false,
        };
        interactionManagerRef.current.cancelInteractionsFor(hit.profile.id, entitiesRef.current);
        hit.startDrag(e.clientX, e.clientY);
        setIgnore(false);
      }
    };

    const onMouseUp = () => {
      if (toysRef.current.current?.held) {
        toysRef.current.release(performance.now());
        return;
      }
      if (!dragRef.current) return;
      const { petId, moved, hugged, lastMove } = dragRef.current;
      const entity = entitiesRef.current.get(petId);
      dragRef.current = null;
      if (entity) {
        entity.endDrag(particlesRef.current, performance.now() - lastMove > 110);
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
      cancelDrag();
      setMenu(null);
      setIgnore(true);
    };
    window.addEventListener('blur', onBlur);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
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

  const menuPet: PetProfile | undefined = menu
    ? appState.pets.find((p) => p.id === menu.petId)
    : undefined;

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

      {/* Speech & Reminder Bubbles */}
      {bubbles.map((b) => {
        const isReminder = b.tone === 'reminder';
        return (
          <div
            key={b.id}
            data-pet-bubble="true"
            ref={(el) => {
              if (el) {
                bubbleDomRefs.current.set(b.id, el);
              } else {
                bubbleDomRefs.current.delete(b.id);
              }
            }}
            onClick={() => dismissBubble(b.id)}
            title="点击关闭气泡"
            style={{
              position: 'fixed',
              left: 0,
              top: 0,
              opacity: 0,
              zIndex: 8000,
              maxWidth: 230,
              padding: isReminder ? '8px 12px' : '6px 11px',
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
              fontSize: isReminder ? 12.5 : 12,
              fontWeight: isReminder ? 700 : 600,
              lineHeight: 1.45,
              wordBreak: 'break-word',
              cursor: 'pointer',
              userSelect: 'none',
              pointerEvents: appState.settings.lockedClickThrough ? 'none' : 'auto',
              transition: 'opacity 0.16s ease',
            }}
          >
            {b.text}
            <div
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
            width: 260,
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

          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#e2e8f0', fontSize: 12 }}>
            <strong>陪它玩</strong>
            <span style={{ color: '#b4bfd2' }}>拖动玩具 · 右键收起</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5, margin: '7px 0 9px' }}>
            <MenuActionButton highlight label="弹力球" onClick={() => play(menuPet.id, 'ball')} />
            <MenuActionButton highlight label="小零食" onClick={() => play(menuPet.id, 'food')} />
            <MenuActionButton highlight label="纸箱" onClick={() => play(menuPet.id, 'box')} />
          </div>
          <MenuActionButton
            label={`性格与档案 · ${traits[personality(menuPet)][0]} / ${moods[moodOf(entitiesRef.current.get(menuPet.id)?.life.progress)]}`}
            onClick={() => { setMenu(null); void window.anypet.openProfile(menuPet.id); }}
          />
          <div style={{ marginBottom: 10, marginTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#9ca3af', marginBottom: 4 }}>
              <span>体型缩放</span>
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
            <div style={{ fontSize: 12, color: '#9ca3af', marginBottom: 5 }}>活泼度</div>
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
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
            <MenuToggle
              label="👀 点睛成精小眼睛"
              checked={menuPet.eyes.enabled}
              onClick={() =>
                void window.anypet.patchPet(menuPet.id, {
                  eyes: { ...menuPet.eyes, enabled: !menuPet.eyes.enabled },
                })
              }
            />
            <MenuToggle
              label="🏷️ 白色贴纸描边"
              checked={menuPet.outlineEnabled}
              onClick={() =>
                void window.anypet.patchPet(menuPet.id, {
                  outlineEnabled: !menuPet.outlineEnabled,
                })
              }
            />
            <MenuToggle
              label="↔️ 走动自动转向"
              checked={menuPet.flipOnWalk}
              onClick={() =>
                void window.anypet.patchPet(menuPet.id, {
                  flipOnWalk: !menuPet.flipOnWalk,
                })
              }
            />
            <MenuToggle
              label="🧭 桌面全屏无规则漫游"
              checked={(appState.settings.movementMode ?? 'roam') === 'roam'}
              onClick={() =>
                void window.anypet.updateSettings({
                  movementMode:
                    (appState.settings.movementMode ?? 'roam') === 'roam' ? 'ground' : 'roam',
                })
              }
            />
            <MenuToggle
              label="抛掷时撞飞其他桌宠"
              checked={appState.settings.collisionsEnabled ?? true}
              onClick={() => void window.anypet.updateSettings({
                collisionsEnabled: !(appState.settings.collisionsEnabled ?? true),
              })}
            />
            <MenuToggle
              label="主动问候与日常小动作"
              checked={appState.settings.autonomousEnabled ?? true}
              onClick={() => void window.anypet.updateSettings({
                autonomousEnabled: !(appState.settings.autonomousEnabled ?? true),
              })}
            />
            <MenuToggle
              label="⚔️ 桌宠自动打闹/贴贴"
              checked={appState.settings.petInteractionsEnabled ?? true}
              onClick={() =>
                void window.anypet.updateSettings({
                  petInteractionsEnabled: !(appState.settings.petInteractionsEnabled ?? true),
                })
              }
            />
          </div>

          {appState.pets.filter((p) => p.active).length >= 2 && (
            <div style={{ marginTop: 8 }}>
              <button
                onClick={() => {
                  // An explicit command takes priority over waiting for another throw.
                  toysRef.current.clear();
                  interactionManagerRef.current.triggerManualAttack(
                    menuPet.id,
                    entitiesRef.current,
                    (profile) => rendererRef.current.getDisplaySize(profile),
                    particlesRef.current
                  );
                  setMenu(null);
                }}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 9,
                  border: '1px solid rgba(248, 113, 113, 0.55)',
                  background: 'rgba(239, 68, 68, 0.2)',
                  color: '#fecaca',
                  cursor: 'pointer',
                  fontSize: 12.5,
                  fontWeight: 600,
                }}
              >
                ⚡ 立刻偷袭其他桌宠
              </button>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 10 }}>
            <MenuActionButton
              label="👯 克隆一只"
              onClick={() => {
                void window.anypet.duplicatePet(menuPet.id);
                setMenu(null);
              }}
            />
            <MenuActionButton
              label="🎨 编辑造型"
              onClick={() => {
                void window.anypet.openStudio(menuPet.clonedFrom ?? menuPet.id);
                setMenu(null);
              }}
            />
            <MenuActionButton
              label={menuPet.clonedFrom ? '📥 收回分身' : '📥 收回衣柜'}
              onClick={() => {
                void window.anypet.patchPet(menuPet.id, { active: false });
                setMenu(null);
              }}
            />
            <MenuActionButton
              label="✨ 造物工坊"
              highlight
              onClick={() => {
                void window.anypet.openStudio();
                setMenu(null);
              }}
            />
          </div>

          {appState.pets.filter((p) => p.active).length >= 2 && (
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
              📥 一键收纳所有桌宠 (Ctrl+Alt+H)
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
  return (
    <button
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
        {checked ? '开' : '关'}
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
