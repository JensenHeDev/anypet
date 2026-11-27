import type { PetProfile } from '../shared/types';
import { ParticleSystem } from './ParticleSystem';
import { PetEntity } from './PetEntity';

type InteractionKind = 'attack' | 'nuzzle' | 'startle';

interface ActiveInteraction {
  kind: InteractionKind;
  actorId: string;
  targetId: string;
  phase: 'approach' | 'windup' | 'dash' | 'execute';
  timer: number;
  retaliationDepth: number;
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
    if (!actor) return false;

    const candidates = Array.from(entities.values()).filter(
      (e) => e.profile.id !== actorId && e.state !== 'dragged'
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
    this.startAttack(actor, target, getSize, particles, 0);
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

  private isBusy(petId: string): boolean {
    return this.active.some((a) => a.actorId === petId || a.targetId === petId);
  }

  private tryScheduleRandomInteraction(
    entities: Map<string, PetEntity>,
    getSize: SizeGetter,
    particles: ParticleSystem
  ): void {
    if (this.active.length >= 2) return;

    const available = Array.from(entities.values()).filter(
      (e) => !this.isBusy(e.profile.id) && e.isAvailableForInteraction()
    );
    if (available.length < 2) return;

    // Prefer non-sleeping pets as the initiator
    const awake = available.filter((e) => e.state !== 'sleep');
    const actorPool = awake.length > 0 ? awake : available;
    const actor = actorPool[Math.floor(Math.random() * actorPool.length)];

    const targetPool = available.filter((e) => e.profile.id !== actor.profile.id);
    if (targetPool.length === 0) return;

    // Slightly favor closer targets so interactions look natural
    targetPool.sort(
      (a, b) =>
        Math.hypot(a.x - actor.x, a.y - actor.y) - Math.hypot(b.x - actor.x, b.y - actor.y)
    );
    const pickIdx = Math.random() < 0.7 ? 0 : Math.floor(Math.random() * targetPool.length);
    const target = targetPool[pickIdx];

    const roll = Math.random();
    if (roll < 0.58) {
      this.startAttack(actor, target, getSize, particles, 0);
    } else if (roll < 0.84) {
      this.active.push({
        kind: 'nuzzle',
        actorId: actor.profile.id,
        targetId: target.profile.id,
        phase: 'approach',
        timer: 5.5,
        retaliationDepth: 0,
      });
    } else {
      this.active.push({
        kind: 'startle',
        actorId: actor.profile.id,
        targetId: target.profile.id,
        phase: 'approach',
        timer: 5.0,
        retaliationDepth: 0,
      });
    }
  }

  private startAttack(
    actor: PetEntity,
    target: PetEntity,
    getSize: SizeGetter,
    particles: ParticleSystem,
    retaliationDepth: number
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
        retaliationDepth,
      });
    } else {
      actor.steerWalkToward(target.x, 4.5, target.y);
      this.active.push({
        kind: 'attack',
        actorId: actor.profile.id,
        targetId: target.profile.id,
        phase: 'approach',
        timer: 5.5,
        retaliationDepth,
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
        actor.state === 'dragged' ||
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

      if (item.kind === 'attack') {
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
            if (item.retaliationDepth < 1 && Math.random() < 0.42) {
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
          !this.isBusy(ret.attackerId) &&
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
