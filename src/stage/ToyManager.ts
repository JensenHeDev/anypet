import type { MovementMode, PetProfile } from '../shared/types';
import { petLimits, type Size } from '../shared/stageLayout';
import type { PetEntity } from './PetEntity';
import type { PetRenderPose } from './JellyRenderer';
import type { ParticleSystem } from './ParticleSystem';
import { soundEffects } from './soundEffects';
import { drawToy } from './drawToy';

export type ToyKind = 'ball' | 'food' | 'box';
type Point = { x: number; y: number };
type Phase = 'chase' | 'return' | 'wait' | 'hide' | 'serve' | 'pass' | 'passBack';

export interface Toy extends Point, Size {
  kind: ToyKind;
  owner: PetEntity;
  partner?: PetEntity;
  onCancel?: () => void;
  reducedMotion?: boolean;
  mode: MovementMode;
  vx: number;
  vy: number;
  rotation: number;
  phase: Phase;
  time: number;
  age: number;
  origin: Point;
  held?: Point & { offset: Point; time: number; moved: boolean };
}

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

// The flaps of the box extend beyond the nominal sprite. For roaming
// pets the bottom of a toy must stay within the owner's vertical reach.
function toyLimits(kind: ToyKind, toy: Size, w: number, floor: number, roamTop = 0) {
  const side = toy.width * (kind === 'box' ? 0.58 : 0.5);
  const bottom = floor - toy.height / 2;
  const top = Math.min(bottom, Math.max(toy.height * (kind === 'box' ? 0.6 : 0.5), roamTop - toy.height / 2));
  return { left: side, right: w - side, top, bottom };
}

// The curious invitation looks at the same spot without actually placing a toy.
export function toyPlacement(kind: ToyKind, pet: PetEntity, size: Size, w: number, floor: number, mode: MovementMode) {
  const diameter = Math.min(44, w, floor);
  const width = kind === 'box' ? Math.min(w * 0.8, clamp(size.width * 1.05, 96, Math.min(w * 0.55, 320))) : diameter;
  const height = kind === 'box' ? Math.min(floor * 0.9, clamp(size.height * 0.54, 68, 190)) : diameter;
  const limits = toyLimits(kind, { width, height }, w, floor, mode === 'roam' ? petLimits(w, floor, size).top : 0);
  const dir = pet.x > w / 2 ? -1 : 1;
  const offset = kind === 'box' ? width * 0.7 + 95 : Math.max(170, size.width * 0.65 + 80);
  const x = clamp(pet.x + dir * offset, limits.left, limits.right);
  const y = clamp((mode === 'ground' ? floor : pet.y) - height / 2, limits.top, limits.bottom);
  return { width, height, dir, x, y };
}

function idleMain(pet: PetEntity) {
  return pet.profile.active && !!pet.profile.imageDataUrl && !pet.profile.clonedFrom && pet.state === 'idle';
}

// Solo toys and two-pet catch share one slot. The owner stays the initiator
// even while the ball is travelling to the other pet.
export class ToyManager {
  public current?: Toy;

  public get receiver() {
    const t = this.current;
    return t?.phase === 'pass' ? t.partner : t?.owner;
  }

  public involves(pet: PetEntity) {
    return this.current?.owner === pet || this.current?.partner === pet;
  }

  // Called before the stage replaces profiles or removes entities, even if
  // stowing the last pets will stop the frame loop altogether.
  public cancelIfInvalid(active: PetProfile[], mode: MovementMode, locked: boolean) {
    const t = this.current;
    if (!t) return false;
    const present = (pet: PetEntity) => active.some(p => p.id === pet.profile.id && p.active &&
      p.imageDataUrl && p.createdAt === pet.profile.createdAt && (!t.partner || !p.clonedFrom));
    if (!locked && mode === t.mode && present(t.owner) && (!t.partner || present(t.partner))) return false;
    this.clear();
    return true;
  }

  public clear() {
    const t = this.current;
    if (!t) return;
    this.current = undefined;
    for (const pet of [t.owner, t.partner]) {
      if (!pet) continue;
      pet.reserved = false;
      if (pet.state === 'dragged') pet.setLookTarget(null);
      else pet.rest();
    }
    t.onCancel?.();
  }

  public startCatch(first: PetEntity, partner: PetEntity, size: Size, w: number, floor: number,
    mode: MovementMode, reducedMotion = false, onCancel?: () => void) {
    if (this.current || first.profile.id === partner.profile.id ||
        !idleMain(first) || !idleMain(partner) ||
        !first.isAvailableForInteraction() || !partner.isAvailableForInteraction()) return false;
    const { width, height, x, y } = toyPlacement('ball', first, size, w, floor, mode);
    first.rest();
    partner.rest();
    first.facing = partner.x >= first.x ? 1 : -1;
    partner.facing = first.facing === 1 ? -1 : 1;
    first.reserved = partner.reserved = true;
    this.current = {
      kind: 'ball', owner: first, partner, mode, reducedMotion, onCancel, width, height, x, y,
      vx: 0, vy: 0, rotation: 0, phase: 'serve', time: 0, age: 0, origin: { x, y },
    };
    return true;
  }

  public place(kind: ToyKind, pet: PetEntity, size: Size, w: number, floor: number, mode: MovementMode) {
    this.clear();
    pet.rest();
    pet.reserved = true;
    const { width, height, dir, x, y } = toyPlacement(kind, pet, size, w, floor, mode);
    this.current = {
      kind, owner: pet, mode, width, height, x, y, vx: kind === 'ball' ? dir * 275 : 0,
      vy: kind === 'ball' ? -315 : 0, rotation: 0,
      phase: 'chase', time: 0, age: 0, origin: { x, y },
    };
  }

  public hit(x: number, y: number) {
    const t = this.current;
    if (!t) return false;
    return t.kind === 'box'
      ? Math.abs(x - t.x) < t.width * 0.56 && Math.abs(y - t.y) < t.height * 0.54
      : Math.hypot(x - t.x, y - t.y) < 24;
  }

  public grab(x: number, y: number, time: number) {
    const t = this.current;
    if (!t) return;
    // Intercepting a pass ends the round. A late mouseup must not turn it
    // into a new solo chase with a second chance to score.
    if (t.partner) return this.clear();
    t.held = { x, y, offset: { x: t.x - x, y: t.y - y }, time, moved: false };
    t.vx = t.vy = 0;
    t.owner.rest();
    soundEffects.playPickup();
  }

  public drag(x: number, y: number, time: number, w: number, floor: number) {
    const t = this.current;
    if (!t?.held) return;
    const h = t.held;
    if (!h.moved && Math.hypot(x - h.x, y - h.y) < 4) return;
    const seconds = clamp((time - h.time) / 1000, 0.006, 0.08);
    const limits = toyLimits(t.kind, t, w, floor);
    t.x = clamp(x + h.offset.x, limits.left, limits.right);
    t.y = clamp(y + h.offset.y, limits.top, limits.bottom);
    t.vx = t.vx * 0.5 + clamp((x - h.x) / seconds, -1650, 1650) * 0.5;
    t.vy = t.vy * 0.5 + clamp((y - h.y) / seconds, -1200, 1200) * 0.5;
    t.held = { x, y, offset: h.offset, time, moved: true };
    t.phase = 'chase';
  }

  public release(now: number) {
    const t = this.current;
    if (!t?.held) return;
    const held = t.held;
    t.held = undefined;
    if (!held.moved && t.phase === 'hide') {
      this.clear();
      t.owner.celebrate();
      return;
    }
    if (t.kind === 'ball' && !held.moved) {
      t.vx = (t.x > t.owner.x ? 1 : -1) * 480;
      t.vy = -460;
    } else if (t.kind !== 'ball' || now - held.time > 100) t.vx = t.vy = 0;
    t.origin = { x: t.x, y: t.y };
    t.age = t.time = 0;
    t.phase = 'chase';
  }

  private bounce(t: Toy, dt: number, { left, right, top, bottom }: ReturnType<typeof toyLimits>) {
    const ground = t.mode === 'ground';
    const r = t.width / 2;
    t.vx *= Math.exp(-(ground ? 1.35 : 1.8) * dt);
    t.vy = ground ? t.vy + 1180 * dt : t.vy * Math.exp(-1.8 * dt);
    t.x += t.vx * dt;
    t.y += t.vy * dt;
    t.rotation += t.vx * dt / r;
    if (t.x < left || t.x > right) {
      t.x = clamp(t.x, left, right);
      t.vx *= -0.78;
      if (Math.abs(t.vx) > 120) soundEffects.playBounce(0.55);
    }
    if (t.y < top) {
      t.y = top;
      t.vy = Math.abs(t.vy) * 0.68;
    } else if (t.y >= bottom) {
      t.y = bottom;
      if (t.vy > 140) soundEffects.playBounce(0.45);
      t.vy = t.vy < 110 ? 0 : -t.vy * 0.64;
    }
  }

  private flyTo(t: Toy, receiver: PetEntity, size: Size, w: number, floor: number) {
    const limits = toyLimits('ball', t, w, floor);
    const x = clamp(receiver.x, limits.left, limits.right);
    const y = clamp(receiver.y - size.height * 0.38, limits.top, limits.bottom);
    const dx = x - t.origin.x, dy = y - t.origin.y;
    const distance = Math.hypot(dx, dy);
    const duration = clamp(0.46 + distance / 850, 0.6, 1.65);
    const u = clamp(t.time / duration, 0, 1);
    // A parabola with a bounded control point keeps even a high, diagonal
    // return inside the activity area. Short passes still have a visible arc.
    const headroom = (t.origin.y + y) / 2 - limits.top;
    const lift = t.reducedMotion ? 0 : Math.min(150, 55 + distance * 0.18, headroom / 2);
    const previousX = t.x;
    t.x = t.origin.x + dx * u;
    t.y = t.origin.y + dy * u - 4 * lift * u * (1 - u);
    if (!t.reducedMotion) t.rotation += (t.x - previousX) / (t.width / 2);
    return u === 1;
  }

  public update(dt: number, w: number, floor: number, size: Size, particles: ParticleSystem,
    onPlay: (pet: PetEntity, kind: ToyKind, partner?: PetEntity) => void) {
    const t = this.current;
    if (!t) return;
    const pet = t.owner;
    pet.setLookTarget(t);
    if (t.held) return;
    t.age += dt;
    t.time += dt;
    if (t.age > 50) { this.clear(); return; }
    if (t.partner) {
      const partner = t.partner;
      if (!pet.reserved || !partner.reserved || !idleMain(pet) || !idleMain(partner)) {
        this.clear();
        return;
      }
      partner.setLookTarget(t);
      const caught = this.receiver;
      if (!caught || !this.flyTo(t, caught, size, w, floor)) return;
      if (!t.reducedMotion) {
        caught.stretch();
        particles.emitPoke(t.x, t.y);
      }
      soundEffects.playBounce(0.8);
      if (t.phase === 'passBack') {
        // Consume the whole round before notifying the stage. Only the
        // user's original throw counts, never either automatic pass.
        t.onCancel = undefined;
        this.clear();
        onPlay(pet, 'ball', partner);
      } else {
        t.phase = t.phase === 'serve' ? 'pass' : 'passBack';
        t.origin = { x: t.x, y: t.y };
        t.time = -0.18; // let the receiver hold the ball briefly
      }
      return;
    }
    const ground = t.mode === 'ground';
    const feet = petLimits(w, floor, size);
    const limits = toyLimits(t.kind, t, w, floor, ground ? 0 : feet.top);
    const { bottom, top: minY } = limits;
    if (t.phase === 'hide') {
      if (t.time > 5) {
        this.clear();
        pet.celebrate();
        particles.emitDust(pet.x, pet.y);
      }
      return;
    }
    if (t.phase === 'return') {
      const k = Math.min(1, dt / Math.max(dt, 0.75 - t.time));
      t.x += (t.origin.x - t.x) * k;
      t.y += ((ground ? bottom : clamp(t.origin.y, minY, bottom)) - t.y) * k;
      t.rotation += dt * 8;
      if (t.time >= 0.75) t.phase = 'wait';
      return;
    }
    if (t.phase === 'wait') {
      if (t.time > 18) this.clear();
      return;
    }
    if (t.kind === 'ball') this.bounce(t, dt, limits);
    else t.y = ground ? Math.min(bottom, t.y + 850 * dt) : clamp(t.y, minY, bottom);

    // Throwing to the edge must still leave a reachable goal for wide or tall pets.
    const margin = t.kind === 'box' ? Math.max(feet.side, limits.left) : feet.side;
    const gx = clamp(t.x, margin, w - margin);
    const gy = ground ? floor : clamp(t.y + t.height / 2, feet.top, feet.bottom);
    const distance = Math.hypot(pet.x - gx, ground ? 0 : pet.y - gy);
    const reach = t.kind === 'box' ? 24 : Math.max(38, size.width * 0.34);
    if (t.time < 0.32) return;
    if (distance > reach) {
      pet.steerWalkToward(gx, 0.5, gy);
      return;
    }
    if (ground && t.y < floor - Math.max(55, size.height * 0.75)) {
      pet.rest();
      return;
    }
    pet.rest();
    if (t.kind === 'food') {
      this.clear();
      particles.emitHeart(pet.x, pet.y - size.height);
      particles.emitDust(t.x, t.y, 7);
      pet.celebrate();
      soundEffects.playPurr();
    } else if (t.kind === 'box') {
      t.x = pet.x = gx;
      pet.y = gy;
      pet.stretch();
      t.phase = 'hide';
      t.time = 0;
      particles.emitDust(pet.x, pet.y, 7);
      soundEffects.playBounce(0.6);
    } else {
      t.phase = 'return';
      t.time = 0;
      if (Math.abs(t.x - t.origin.x) < 75) {
        t.origin.x = clamp(t.x + (pet.x > w / 2 ? -210 : 210), limits.left, limits.right);
      }
      pet.celebrate();
      particles.emitPoke(t.x, t.y);
      soundEffects.playBounce(0.8);
    }
    // Consume the chase before notifying the stage. Re-entering update or
    // replacing the toy from the callback cannot complete this chase twice.
    onPlay(pet, t.kind);
  }

  public pose(pet: PetEntity, pose: PetRenderPose, size: Size) {
    const t = this.current;
    if (!t || t.owner !== pet || t.phase !== 'hide') return pose;
    const peek = (1 + Math.cos(t.time * 3.6)) / 2;
    const fit = Math.min(1, t.width * 0.87 / size.width, t.height * 1.25 / size.height);
    const enter = Math.min(1, t.time / 0.24);
    const scale = 1 + (fit - 1) * enter;
    return { ...pose, scaleX: pose.scaleX * scale,
      scaleY: pose.scaleY * scale * (1 - enter * (0.55 - peek * 0.55)),
      y: pose.y - enter * (t.height * 0.18 + peek * t.height * 0.23) };
  }

  public render(ctx: CanvasRenderingContext2D, back: boolean) {
    const t = this.current;
    if (!t) return;
    drawToy(ctx, t, back);
    return { x: t.x - t.width * 0.7 - 12, y: t.y - t.height * 0.7 - 12,
      w: t.width * 1.4 + 24, h: t.height * 1.4 + 24 };
  }
}
