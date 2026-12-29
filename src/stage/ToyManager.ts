import type { MovementMode } from '../shared/types';
import type { PetEntity } from './PetEntity';
import type { PetRenderPose } from './JellyRenderer';
import type { ParticleSystem } from './ParticleSystem';
import { soundEffects } from './soundEffects';
import { drawToy } from './drawToy';

export type ToyKind = 'ball' | 'food' | 'box';
type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Phase = 'chase' | 'return' | 'wait' | 'hide';

export interface Toy extends Point, Size {
  kind: ToyKind;
  owner: PetEntity;
  mode: MovementMode;
  vx: number;
  vy: number;
  rotation: number;
  phase: Phase;
  time: number;
  age: number;
  origin: Point;
  held?: Point & { time: number; moved: boolean };
}

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

// One shared play area. The selected pet is reserved until play ends or the user picks it up.
export class ToyManager {
  public current?: Toy;

  public clear() {
    const t = this.current;
    if (!t) return;
    t.owner.reserved = false;
    if (t.owner.state !== 'dragged') t.owner.rest();
    this.current = undefined;
  }

  public place(kind: ToyKind, pet: PetEntity, size: Size, w: number, floor: number, mode: MovementMode) {
    this.clear();
    pet.rest();
    pet.reserved = true;
    const width = kind === 'box' ? clamp(size.width * 1.05, 96, Math.min(w * 0.55, 320)) : 44;
    const height = kind === 'box' ? clamp(size.height * 0.54, 68, 190) : 44;
    const dir = pet.x > w / 2 ? -1 : 1;
    const offset = kind === 'box' ? width * 0.7 + 95 : Math.max(170, size.width * 0.65 + 80);
    const x = clamp(pet.x + dir * offset, width * 0.6, w - width * 0.6);
    const y = (mode === 'ground' ? floor : pet.y) - height / 2;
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
    t.held = { x, y, time, moved: false };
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
    t.x = clamp(t.x + x - h.x, t.width * 0.6, w - t.width * 0.6);
    t.y = clamp(t.y + y - h.y, t.height * 0.55, floor - t.height / 2);
    t.vx = t.vx * 0.5 + clamp((x - h.x) / seconds, -1650, 1650) * 0.5;
    t.vy = t.vy * 0.5 + clamp((y - h.y) / seconds, -1200, 1200) * 0.5;
    t.held = { x, y, time, moved: true };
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

  private bounce(t: Toy, dt: number, w: number, floor: number, minY: number) {
    const ground = t.mode === 'ground';
    const r = t.width / 2;
    t.vx *= Math.exp(-(ground ? 1.35 : 1.8) * dt);
    t.vy = ground ? t.vy + 1180 * dt : t.vy * Math.exp(-1.8 * dt);
    t.x += t.vx * dt;
    t.y += t.vy * dt;
    t.rotation += t.vx * dt / r;
    if (t.x < r || t.x > w - r) {
      t.x = clamp(t.x, r, w - r);
      t.vx *= -0.78;
      if (Math.abs(t.vx) > 120) soundEffects.playBounce(0.55);
    }
    const top = ground ? r : minY;
    if (t.y < top) {
      t.y = top;
      t.vy = Math.abs(t.vy) * 0.68;
    } else if (t.y >= floor - r) {
      t.y = floor - r;
      if (t.vy > 140) soundEffects.playBounce(0.45);
      t.vy = t.vy < 110 ? 0 : -t.vy * 0.64;
    }
  }

  public update(dt: number, w: number, floor: number, size: Size, particles: ParticleSystem,
    onPlay: (pet: PetEntity, kind: ToyKind) => void) {
    const t = this.current;
    if (!t) return;
    const pet = t.owner;
    pet.setLookTarget(t);
    if (t.held) return;
    t.age += dt;
    t.time += dt;
    if (t.age > 50) { this.clear(); return; }
    const ground = t.mode === 'ground';
    const bottom = floor - t.height / 2;
    const minY = Math.min(bottom, Math.max(t.height / 2, size.height + 24 - t.height / 2));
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
    if (t.kind === 'ball') this.bounce(t, dt, w, floor, minY);
    else t.y = ground ? Math.min(bottom, t.y + 850 * dt) : clamp(t.y, minY, bottom);

    // Throwing to the edge must still leave a reachable goal for wide or tall pets.
    const margin = Math.max(48, size.width * 0.45);
    const gx = clamp(t.x, margin, w - margin);
    const gy = ground ? floor : Math.min(floor - 10, t.y + t.height / 2);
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
    onPlay(pet, t.kind);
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
      if (Math.abs(t.x - t.origin.x) < 75) t.origin.x = clamp(t.x + (pet.x > w / 2 ? -210 : 210), 25, w - 25);
      pet.celebrate();
      particles.emitPoke(t.x, t.y);
      soundEffects.playBounce(0.8);
    }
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
