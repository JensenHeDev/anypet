import { moodOf, personality } from '../shared/companion';
import type { PetProfile } from '../shared/types';
import { ParticleSystem } from './ParticleSystem';
import { PetEntity } from './PetEntity';

type InteractionKind = 'attack' | 'nuzzle' | 'startle' | 'follow' | 'play' | 'sync';

export function chooseInteraction(actor: PetEntity, roll: number): InteractionKind {
  // Baseline: 20% ambush, 25% nuzzle, 10% prank, 20% play, 15% follow, 10% synchronized jump.
  const trait = personality(actor.profile);
  const mood = moodOf(actor.life.progress);
  const attack = mood === 'angry' ? 0.38 : trait === 'timid' || trait === 'lazy' ? 0.05 :
    trait === 'playful' ? 0.30 : 0.20;
  if (roll < attack) return 'attack';
  if (roll < (trait === 'clingy' ? 0.54 : 0.45)) return 'nuzzle';
  if (roll < 0.55) return 'startle';
  if (roll < (trait === 'curious' ? 0.65 : 0.75)) return 'play';
  return roll < 0.9 ? 'follow' : 'sync';
}

interface ActiveInteraction {
  kind: InteractionKind;
  actorId: string;
  targetId: string;
  phase: 'approach' | 'windup' | 'dash' | 'execute';
  timer: number;
  retaliationDepth: number;
  manual?: boolean;
}

interface PendingRetaliation {
  attackerId: string;
  targetId: string;
  waitTimer: number;
  depth: number;
}

type SizeGetter = (profile: PetProfile) => { width: number; height: number };

export class PetInteractionManager {
  private active: ActiveInteraction[] = [];
  private retaliations: PendingRetaliation[] = [];
  private nextAutoTimer = 5.5;

  public triggerManualAttack(
    actorId: string,
    entities: Map<string, PetEntity>,
    getSize: SizeGetter,
    particles: ParticleSystem
  ): boolean {
    const actor = entities.get(actorId);
    if (!actor || actor.reserved || actor.state === 'dragged') return false;

    const candidates = Array.from(entities.values()).filter(
      (e) => e.profile.id !== actorId && !e.reserved && e.state !== 'dragged'
    );
    if (candidates.length === 0) return false;

    // Pick nearest other pet so the ambush feels immediate and dramatic
    candidates.sort(
      (a, b) =>
        Math.hypot(a.x - actor.x, a.y - actor.y) - Math.hypot(b.x - actor.x, b.y - actor.y)
    );
    const target = candidates[0];

    this.cancelInteractionsFor(actorId, entities);
    this.cancelInteractionsFor(target.profile.id, entities);
    this.startAttack(actor, target, getSize, particles, 0, true);
    return true;
  }

  public cancelInteractionsFor(petId: string, entities: Map<string, PetEntity>): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const item = this.active[i];
      if (item.actorId === petId || item.targetId === petId) {
        const actor = entities.get(item.actorId);
        const target = entities.get(item.targetId);
        if (actor && item.actorId !== petId) actor.cancelInteraction();
        if (target && item.targetId !== petId) target.cancelInteraction();
        this.active.splice(i, 1);
      }
    }
    this.retaliations = this.retaliations.filter(
      (r) => r.attackerId !== petId && r.targetId !== petId
    );
  }

  public update(
    dt: number,
    entities: Map<string, PetEntity>,
    getSize: SizeGetter,
    particles: ParticleSystem,
    enabled: boolean
  ): void {
    if (entities.size < 2) {
      if (this.active.length > 0) {
        for (const item of this.active) {
          entities.get(item.actorId)?.cancelInteraction();
          entities.get(item.targetId)?.cancelInteraction();
        }
        this.active = [];
      }
      this.retaliations = [];
      return;
    }

    this.updateActiveInteractions(dt, entities, getSize, particles);
    this.updateRetaliations(dt, entities, getSize, particles, enabled);

    if (!enabled) return;

    this.nextAutoTimer -= dt;
    if (this.nextAutoTimer <= 0) {
      this.tryScheduleRandomInteraction(entities, getSize, particles);
      // Adjust cadence based on whether any pet is hyper
      let hasHyper = false;
      let allCalm = true;
      for (const e of entities.values()) {
        if (e.profile.liveliness === 'hyper') hasHyper = true;
        if (e.profile.liveliness !== 'calm') allCalm = false;
      }
      const baseMin = hasHyper ? 4.8 : allCalm ? 11.0 : 6.5;
      const baseSpan = hasHyper ? 4.5 : allCalm ? 7.0 : 6.5;
      this.nextAutoTimer = baseMin + Math.random() * baseSpan;
    }
  }

  public isBusy(petId: string): boolean {
    return this.active.some((a) => a.actorId === petId || a.targetId === petId);
  }

  private tryScheduleRandomInteraction(
    entities: Map<string, PetEntity>,
    getSize: SizeGetter,
    particles: ParticleSystem
  ): void {
    if (this.active.length >= 2) return;

    const available = Array.from(entities.values()).filter(
      (e) => !this.isBusy(e.profile.id) && e.state !== 'sleep' && e.isAvailableForInteraction()
    );
    if (available.length < 2) return;

    const actor = available[Math.floor(Math.random() * available.length)];

    const targetPool = available.filter((e) => e.profile.id !== actor.profile.id);
    if (targetPool.length === 0) return;

    // Slightly favor closer targets so interactions look natural
    targetPool.sort(
      (a, b) =>
        Math.hypot(a.x - actor.x, a.y - actor.y) - Math.hypot(b.x - actor.x, b.y - actor.y)
    );
    const pickIdx = Math.random() < 0.7 ? 0 : Math.floor(Math.random() * targetPool.length);
    const target = targetPool[pickIdx];

    const kind = chooseInteraction(actor, Math.random());
    if (kind === 'attack') {
      this.startAttack(actor, target, getSize, particles, 0);
    } else if (kind === 'sync') {
      for (const pet of [actor, target]) {
        pet.celebrate();
        pet.interactionCooldown = 4;
        particles.emitHeart(pet.x, pet.y - getSize(pet.profile).height);
      }
    } else {
      this.active.push({
        kind, actorId: actor.profile.id, targetId: target.profile.id,
        phase: 'approach', timer: kind === 'follow' ? 3 : 5.5, retaliationDepth: 0,
      });
    }
  }

  private startAttack(
    actor: PetEntity,
    target: PetEntity,
    getSize: SizeGetter,
    particles: ParticleSystem,
    retaliationDepth: number,
    manual = false
  ): void {
    const actorSize = getSize(actor.profile);
    const targetSize = getSize(target.profile);
    const dist = Math.hypot(target.x - actor.x, target.y - actor.y);
    const strikeRange = Math.max(240, (actorSize.width + targetSize.width) * 1.45);

    if (dist <= strikeRange) {
      actor.setLookTarget({ x: target.x, y: target.y - targetSize.height * 0.55 });
      actor.startAttackWindup(target.x, particles, actorSize.height);
      this.active.push({
        kind: 'attack',
        actorId: actor.profile.id,
        targetId: target.profile.id,
        phase: 'windup',
        timer: 0.46,
        manual, retaliationDepth,
      });
    } else {
      actor.steerWalkToward(target.x, 4.5, target.y);
      this.active.push({
        kind: 'attack',
        actorId: actor.profile.id,
        targetId: target.profile.id,
        phase: 'approach',
        timer: 5.5,
        manual, retaliationDepth,
      });
    }
  }

  private updateActiveInteractions(
    dt: number,
    entities: Map<string, PetEntity>,
    getSize: SizeGetter,
    particles: ParticleSystem
  ): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const item = this.active[i];
      const actor = entities.get(item.actorId);
      const target = entities.get(item.targetId);

      if (
        !actor ||
        !target ||
        (!item.manual && (actor.state === 'sleep' || target.state === 'sleep')) ||
        actor.reserved || target.reserved || actor.state === 'dragged' ||
        target.state === 'dragged'
      ) {
        actor?.cancelInteraction();
        target?.cancelInteraction();
        this.active.splice(i, 1);
        continue;
      }

      const actorSize = getSize(actor.profile);
      const targetSize = getSize(target.profile);
      const dx = target.x - actor.x;
      const dy = target.y - actor.y;
      const dist = Math.hypot(dx, dy);
      const dir: 1 | -1 = dx >= 0 ? 1 : -1;
      const dyRatio = Math.abs(dx) > 1 ? Math.max(-1.6, Math.min(1.6, dy / Math.abs(dx))) : Math.sign(dy);

      item.timer -= dt;
      actor.setLookTarget({ x: target.x, y: target.y - targetSize.height * 0.55 });

      if (item.kind === 'follow' || item.kind === 'play') {
        const follow = item.kind === 'follow';
        const gap = Math.max(62, (actorSize.width + targetSize.width) * (follow ? 0.62 : 0.45));
        if (!actor.isAvailableForInteraction(true) || !target.isAvailableForInteraction(true) ||
            item.timer <= 0 || dist <= gap) {
          if (!follow && dist <= gap && actor.isAvailableForInteraction(true) && target.isAvailableForInteraction(true)) {
            actor.celebrate();
            target.celebrate();
            particles.emitPoke(actor.x, actor.y - actorSize.height);
          }
          actor.setLookTarget(null);
          actor.interactionCooldown = 3;
          this.active.splice(i, 1);
        } else actor.steerWalkToward(target.x, 0.55, target.y);
      } else if (item.kind === 'attack') {
        if (item.phase === 'approach') {
          if (actor.state === 'falling' || actor.state === 'knocked' || actor.state === 'dizzy') {
            actor.cancelInteraction();
            this.active.splice(i, 1);
            continue;
          }
          actor.steerWalkToward(target.x, 1.5, target.y);
          const strikeRange = Math.max(220, (actorSize.width + targetSize.width) * 1.35);
          if (dist <= strikeRange) {
            actor.startAttackWindup(target.x, particles, actorSize.height);
            item.phase = 'windup';
            item.timer = 0.46;
          } else if (item.timer <= 0) {
            actor.cancelInteraction();
            this.active.splice(i, 1);
          }
        } else if (item.phase === 'windup') {
          if (actor.state !== 'attack_windup') {
            this.active.splice(i, 1);
            continue;
          }
          actor.facing = dir;
          if (item.timer <= 0) {
            const dashSpeed = Math.min(720, Math.max(520, dist * 2.4));
            actor.startAttackDash(dir, dashSpeed, particles, dyRatio);
            item.phase = 'dash';
            item.timer = 0.72;
          }
        } else if (item.phase === 'dash') {
          const hitDist = Math.max(46, (actorSize.width + targetSize.width) * 0.34);
          if (dist <= hitDist) {
            const power = actor.profile.liveliness === 'hyper' ? 1.15 : 0.9;
            target.receiveHit(dir, power, particles, targetSize.height, dyRatio);
            actor.finishAttackBounce((dir === 1 ? -1 : 1) as 1 | -1, -dyRatio * 0.5);

            // Chance for victim to retaliate once it lands!
            const trait = personality(target.profile);
            const retaliationChance = trait === 'proud' ? 0.72 : trait === 'timid' ? 0.08 : 0.25;
            if (item.retaliationDepth < 1 && Math.random() < retaliationChance) {
              this.retaliations.push({
                attackerId: target.profile.id,
                targetId: actor.profile.id,
                waitTimer: 2.2,
                depth: item.retaliationDepth + 1,
              });
            }
            this.active.splice(i, 1);
            continue;
          }
          if (actor.state !== 'attack_dash' || item.timer <= 0) {
            actor.cancelInteraction();
            this.active.splice(i, 1);
          }
        }
      } else if (item.kind === 'nuzzle') {
        if (item.phase === 'approach') {
          if (actor.state === 'falling' || actor.state === 'knocked' || actor.state === 'dizzy') {
            actor.cancelInteraction();
            this.active.splice(i, 1);
            continue;
          }
          actor.steerWalkToward(target.x, 1.5, target.y);
          const meetDist = Math.max(58, (actorSize.width + targetSize.width) * 0.44);
          if (dist <= meetDist && target.isAvailableForInteraction(true)) {
            const duration = 2.0 + Math.random() * 0.8;
            actor.startNuzzle(dir, duration, particles, actorSize.height);
            target.setLookTarget({ x: actor.x, y: actor.y - actorSize.height * 0.55 });
            target.startNuzzle((dir === 1 ? -1 : 1) as 1 | -1, duration, particles, targetSize.height);
            item.phase = 'execute';
            item.timer = duration + 0.1;
          } else if (item.timer <= 0) {
            actor.cancelInteraction();
            this.active.splice(i, 1);
          }
        } else if (item.phase === 'execute') {
          if (item.timer <= 0 || (actor.state !== 'nuzzle' && target.state !== 'nuzzle')) {
            actor.setLookTarget(null);
            target.setLookTarget(null);
            this.active.splice(i, 1);
          }
        }
      } else if (item.kind === 'startle') {
        if (item.phase === 'approach') {
          if (actor.state === 'falling' || actor.state === 'knocked' || actor.state === 'dizzy') {
            actor.cancelInteraction();
            this.active.splice(i, 1);
            continue;
          }
          actor.steerWalkToward(target.x, 1.5, target.y);
          const pokeDist = Math.max(62, (actorSize.width + targetSize.width) * 0.45);
          if (dist <= pokeDist && target.isAvailableForInteraction(true)) {
            target.startle(dir, particles, targetSize.height);
            actor.finishAttackBounce((dir === 1 ? -1 : 1) as 1 | -1, -dyRatio * 0.5);
            this.active.splice(i, 1);
          } else if (item.timer <= 0) {
            actor.cancelInteraction();
            this.active.splice(i, 1);
          }
        }
      }
    }
  }

  private updateRetaliations(
    dt: number,
    entities: Map<string, PetEntity>,
    getSize: SizeGetter,
    particles: ParticleSystem,
    enabled: boolean
  ): void {
    if (!enabled) {
      this.retaliations = [];
      return;
    }

    for (let i = this.retaliations.length - 1; i >= 0; i--) {
      const ret = this.retaliations[i];
      const attacker = entities.get(ret.attackerId);
      const target = entities.get(ret.targetId);
      if (!attacker || !target) {
        this.retaliations.splice(i, 1);
        continue;
      }

      if (attacker.state === 'knocked' || attacker.state === 'falling') {
        // Wait until victim finishes landing
        continue;
      }

      ret.waitTimer -= dt;
      if (ret.waitTimer <= 0) {
        this.retaliations.splice(i, 1);
        if (
          attacker.state !== 'sleep' && target.state !== 'sleep' &&
          !attacker.reserved && !target.reserved && !this.isBusy(ret.attackerId) &&
          !this.isBusy(ret.targetId) &&
          attacker.state !== 'dragged' &&
          target.state !== 'dragged'
        ) {
          this.startAttack(attacker, target, getSize, particles, ret.depth);
        }
      }
    }
  }
}
