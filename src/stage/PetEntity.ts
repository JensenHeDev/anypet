import { moodOf, personality } from '../shared/companion';
import { normalizePosition, petLimits, positionOnStage, type Size, type StagePosition } from '../shared/stageLayout';
import { Companion } from './Companion';
import type { Liveliness, MovementMode, PetProfile } from '../shared/types';
import type { PetBehaviorState, PetRenderPose } from './JellyRenderer';
import { ParticleSystem } from './ParticleSystem';
import { soundEffects } from './soundEffects';

class Spring1D {
  public value: number;
  public velocity = 0;

  constructor(initial: number) {
    this.value = initial;
  }

  public step(target: number, stiffness: number, damping: number, dt: number): void {
    const force = (target - this.value) * stiffness;
    this.velocity = (this.velocity + force * dt) * Math.exp(-damping * dt);
    this.value += this.velocity * dt;
  }
}

const LIVELINESS_CONFIG: Record<
  Liveliness,
  { walkChance: number; speed: number; idleRange: [number, number]; sleepAfter: number }
> = {
  calm: { walkChance: 0.3, speed: 68, idleRange: [3.2, 7.0], sleepAfter: 18 },
  normal: { walkChance: 0.62, speed: 105, idleRange: [1.8, 4.5], sleepAfter: 28 },
  hyper: { walkChance: 0.85, speed: 155, idleRange: [0.8, 2.2], sleepAfter: 45 },
};

export class PetEntity {
  public profile: PetProfile;
  public readonly life: Companion;
  public reserved = false;
  private celebration = 0;
  private hugging = false;
  private strokeTime = 0;
  private lastStrokeAt = -Infinity;
  public x: number;
  public y: number;
  public vx = 0;
  public vy = 0;
  public facing: 1 | -1 = 1;
  public state: PetBehaviorState = 'idle';

  private stageWidth: number;
  private groundY: number;
  private limits: ReturnType<typeof petLimits>;
  private movementMode: MovementMode = 'ground';

  // 2D free-roam state
  private roamTarget: { x: number; y: number; isInteraction?: boolean } | null = null;
  private roamAngle = 0;
  private roamCurveBias = 0;
  private hopLift = 0;
  private hopLiftVel = 0;

  private scaleYSpring = new Spring1D(1);
  private bendXSpring = new Spring1D(0);
  private tiltSpring = new Spring1D(0);

  private breathPhase = Math.random() * Math.PI * 2;
  private stateTimer = 2.0;
  private hopPhase = 0;
  private blinkTimer = 1.5 + Math.random() * 3.0;
  private blinkProgress = 0;
  private sleepParticleTimer = 0;
  private pettedTimeout = 0;
  private petParticleTimer = 0;
  private idleNoInteractTimer = 0;
  private dizzyPhase = 0;

  // Drag & Shake tracking
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private lastDragX = 0;
  private dragVelX = 0;
  private dragVelY = 0;
  private shakeScore = 0;
  private lastDragDir = 0;
  private outsideDrag = false;

  // Head-petting stroke detector
  private lastHoverX = 0;
  private lastHoverDir = 0;
  private strokeDistance = 0;
  private strokeReversals = 0;

  private eyeLookX = 0;
  private eyeLookY = 0;

  // Pet-to-pet interaction helpers
  public interactionCooldown = 0;
  private lookTarget: { x: number; y: number } | null = null;
  private dashDustTimer = 0;
  private nuzzleHeartTimer = 0;

  constructor(
    profile: PetProfile,
    stageWidth: number,
    groundY: number,
    initialX?: number,
    dropFromAir = false,
    movementMode: MovementMode = 'ground',
    size: Size = { width: 0, height: 0 }
  ) {
    this.profile = profile;
    this.life = new Companion(profile);
    this.stageWidth = stageWidth;
    this.groundY = groundY;
    this.limits = petLimits(stageWidth, groundY, size);
    this.movementMode = movementMode;
    this.x = initialX ?? Math.max(120, Math.min(stageWidth - 120, stageWidth * (0.25 + Math.random() * 0.5)));
    if (movementMode === 'roam') {
      const minY = Math.min(Math.max(160, groundY * 0.25), Math.max(160, groundY - 40));
      const maxY = Math.max(minY + 20, groundY - 40);
      this.y = minY + Math.random() * Math.max(1, (maxY - minY) * 0.72);
      if (dropFromAir) {
        this.hopLift = 115;
        this.hopLiftVel = 0;
        this.state = 'falling';
        this.vx = (Math.random() - 0.5) * 90;
        this.vy = (Math.random() - 0.5) * 50;
        this.scaleYSpring.value = 1.15;
      } else {
        this.state = 'idle';
      }
    } else if (dropFromAir) {
      this.y = Math.max(80, groundY - 260);
      this.state = 'falling';
      this.vy = 0;
      this.scaleYSpring.value = 1.18;
    } else {
      this.y = groundY;
      this.state = 'idle';
    }
    this.stateTimer = 1.2 + Math.random() * 2.2;
    this.constrain();
  }

  private constrain() {
    const { side, top, bottom, ceiling } = this.limits;
    this.x = Math.max(side, Math.min(this.stageWidth - side, this.x));
    if (this.movementMode === 'roam') {
      this.y = Math.max(top, Math.min(bottom, this.y));
    } else {
      if (this.y < ceiling && this.vy < 0) this.vy = 0;
      this.y = Math.max(ceiling, Math.min(this.groundY, this.y));
    }
  }

  public setMovementMode(mode: MovementMode): void {
    if (mode === this.movementMode) return;
    this.movementMode = mode;
    this.roamTarget = null;
    if (mode === 'ground') {
      this.y = Math.max(this.limits.ceiling, Math.min(this.groundY, this.y - this.hopLift));
      this.hopLift = 0;
      this.hopLiftVel = 0;
      if (this.state !== 'dragged' && this.y < this.groundY - 4) {
        this.state = 'falling';
        this.vy = 0;
      }
    } else {
      this.hopLift = 0;
      this.hopLiftVel = 0;
      this.constrain();
      if (this.state === 'idle' || this.state === 'walk') {
        this.stateTimer = Math.min(this.stateTimer, 1.2);
      }
    }
  }

  public updateStageBounds(stageWidth: number, groundY: number, size: Size): void {
    const wasGrounded = Math.abs(this.y - this.groundY) < 2;
    this.stageWidth = stageWidth;
    this.groundY = groundY;
    this.limits = petLimits(stageWidth, groundY, size);
    if (wasGrounded && this.movementMode === 'ground') this.y = groundY;
    this.constrain();
  }

  public stagePosition(): StagePosition {
    // A jump or a throw must not turn into a floating ground pet on reload.
    const y = this.movementMode === 'ground' ? this.groundY : this.y;
    return normalizePosition(this.profile.id, this.x, y, this.stageWidth, this.groundY);
  }

  public relocate(
    width: number, floor: number, size: { width: number; height: number },
    position = this.stagePosition()
  ): void {
    const sleeping = this.state === 'sleep';
    this.stageWidth = width;
    this.groundY = floor;
    this.limits = petLimits(width, floor, size);
    this.rest();
    const point = positionOnStage(position, width, floor, size);
    this.x = point.x;
    this.y = this.movementMode === 'ground' ? floor : point.y;
    if (sleeping) this.state = 'sleep';
  }

  public triggerSpawnDrop(): void {
    const stageWidth = this.stageWidth;
    this.x = Math.max(120, Math.min(stageWidth - 120, stageWidth * (0.3 + Math.random() * 0.4)));
    this.roamTarget = null;
    if (this.movementMode === 'roam') {
      const minY = Math.min(180, Math.max(120, this.groundY * 0.3));
      const maxY = Math.max(minY + 20, this.groundY * 0.72);
      this.y = minY + Math.random() * (maxY - minY);
      this.hopLift = 140;
      this.hopLiftVel = 40;
      this.vx = (Math.random() - 0.5) * 140;
      this.vy = (Math.random() - 0.5) * 80;
    } else {
      this.y = Math.max(80, this.groundY - 300);
      this.vx = (Math.random() - 0.5) * 160;
      this.vy = -80;
    }
    this.state = 'falling';
    this.constrain();
    this.idleNoInteractTimer = 0;
    soundEffects.playSpawn();
  }

  public summonToCenter(index: number, total: number, size: { width: number; height: number }): void {
    const spread = Math.min(130, this.stageWidth / Math.max(2, total + 1));
    const offset = (index - (total - 1) / 2) * spread;
    const point = positionOnStage({ id: this.profile.id, x: 0.5 + offset / this.stageWidth, y: 0.54 },
      this.stageWidth, this.groundY, size);
    this.x = point.x;
    this.roamTarget = null;
    if (this.movementMode === 'roam') {
      this.y = point.y;
      this.hopLift = Math.max(0, Math.min(105, this.y - size.height));
      this.hopLiftVel = 0;
    } else {
      this.y = Math.max(80, this.groundY - 220);
    }
    this.vx = 0;
    this.vy = 0;
    this.state = 'falling';
    this.constrain();
    this.idleNoInteractTimer = 0;
  }

  public rest(seconds = 1.6): void {
    this.lookTarget = this.roamTarget = null;
    this.vx = this.vy = this.hopLift = this.hopLiftVel = 0;
    this.strokeTime = this.celebration = this.idleNoInteractTimer = 0;
    this.hugging = false;
    if (this.movementMode === 'ground') this.y = this.groundY;
    this.state = 'idle';
    this.stateTimer = seconds;
  }

  public stretch(): void {
    this.scaleYSpring.value = 0.82;
    this.scaleYSpring.velocity = 4.2;
    this.bendXSpring.velocity = this.facing * 180;
  }

  public nap(): void {
    this.rest();
    this.state = 'sleep';
    const hour = new Date().getHours();
    this.stateTimer = (12 + Math.random() * 16) * (personality(this.profile) === 'lazy' ? 1.6 : 1)
      * (hour >= 22 || hour < 7 ? 1.4 : 1);
    this.sleepParticleTimer = 0.25;
  }

  public celebrate(reducedMotion = false): void {
    this.rest();
    this.state = 'petted';
    this.pettedTimeout = 0.84;
    if (reducedMotion) return; // happy pose without the two jumps or initial stretch
    this.celebration = this.pettedTimeout;
    this.stretch();
  }

  public retreat(fromX = this.x - this.facing): void {
    this.rest();
    const dir = this.x < 130 ? 1 : this.x > this.stageWidth - 130 ? -1 : this.x < fromX ? -1 : 1;
    this.steerWalkToward(this.x + 165 * dir, 1.3, this.y);
    this.interactionCooldown = 3;
    this.stretch();
  }

  public hug(particles: ParticleSystem, height: number): void {
    this.hugging = true;
    const count = this.life.progress.points >= 100 ? 8 : 3;
    for (let i = 0; i < count; i++) particles.emitHeart(this.x + (Math.random() - 0.5) * 65, this.y - height * 0.88);
    soundEffects.playPurr();
  }

  public startDrag(cursorX: number, cursorY: number): void {
    this.lookTarget = null;
    this.roamTarget = null;
    if (this.hopLift > 0) {
      this.y = Math.max(this.limits.top, this.y - this.hopLift);
      this.hopLift = 0;
      this.hopLiftVel = 0;
    }
    this.hugging = false;
    this.celebration = 0;
    this.state = 'dragged';
    this.outsideDrag = false;
    this.dragOffsetX = this.x - cursorX;
    this.dragOffsetY = this.y - cursorY;
    this.lastDragX = cursorX;
    this.dragVelX = 0;
    this.dragVelY = 0;
    this.shakeScore = 0;
    this.lastDragDir = 0;
    this.idleNoInteractTimer = 0;
    this.scaleYSpring.value = 1.12;
    this.scaleYSpring.velocity = 1.8;
    soundEffects.playPickup();
  }

  public moveDrag(cursorX: number, cursorY: number, dt: number): void {
    if (this.state !== 'dragged') return;
    this.hugging = false;
    const prevX = this.x;
    const prevY = this.y;
    this.x = cursorX + this.dragOffsetX;
    this.y = cursorY + this.dragOffsetY;
    this.constrain();
    this.outsideDrag = cursorX < 0 || cursorX > this.stageWidth || cursorY < 0 || cursorY > this.groundY;

    const invDt = 1 / Math.max(0.008, dt);
    const instantVx = Math.max(-1400, Math.min(1400, (this.x - prevX) * invDt));
    const instantVy = Math.max(-1400, Math.min(1400, (this.y - prevY) * invDt));
    this.dragVelX = this.dragVelX * 0.65 + instantVx * 0.35;
    this.dragVelY = this.dragVelY * 0.65 + instantVy * 0.35;

    const dx = cursorX - this.lastDragX;
    this.lastDragX = cursorX;
    if (Math.abs(dx) > 4) {
      const dir = Math.sign(dx);
      if (this.lastDragDir !== 0 && dir !== this.lastDragDir) {
        this.shakeScore += 1;
      }
      this.lastDragDir = dir;
    }
  }

  public endDrag(particles: ParticleSystem, paused = false): void {
    if (paused || this.outsideDrag) this.dragVelX = this.dragVelY = 0;
    this.hugging = false;
    if (this.state !== 'dragged') return;

    if (this.movementMode === 'roam') {
      const throwSpeed = Math.hypot(this.dragVelX, this.dragVelY);
      if (this.shakeScore >= 5) {
        this.state = throwSpeed > 130 ? 'falling' : 'dizzy';
        this.stateTimer = 2.6;
        this.dizzyPhase = 0;
        this.vx = this.dragVelX * 0.48;
        this.vy = this.dragVelY * 0.48;
        this.hopLift = throwSpeed > 130 ? 12 : 0;
        this.hopLiftVel = throwSpeed > 130 ? 60 : 0;
        return;
      }

      if (throwSpeed > 120) {
        this.state = 'falling';
        this.vx = this.dragVelX * 0.68;
        this.vy = this.dragVelY * 0.68;
        this.hopLift = 16;
        this.hopLiftVel = 85;
      } else {
        this.vx = 0;
        this.vy = 0;
        this.hopLift = 0;
        this.hopLiftVel = 0;
        this.state = 'idle';
        this.stateTimer = 1.4 + Math.random() * 1.4;
        this.scaleYSpring.value = 0.82;
        this.scaleYSpring.velocity = 2.6;
        particles.emitDust(this.x, this.y, 4);
        soundEffects.playBounce(0.65);
      }
      return;
    }

    if (this.shakeScore >= 5) {
      this.state = 'dizzy';
      this.stateTimer = 2.6;
      this.dizzyPhase = 0;
      this.vx = this.dragVelX * 0.4;
      this.vy = Math.min(0, this.dragVelY * 0.3);
      if (this.y < this.groundY - 4) {
        this.state = 'falling';
      }
      return;
    }

    if (this.y < this.groundY - 4 || Math.abs(this.dragVelX) > 260) {
      this.state = 'falling';
      this.vx = this.dragVelX * 0.72;
      this.vy = this.y >= this.groundY - 4 ? -280 : this.dragVelY * 0.65;
    } else {
      this.y = this.groundY;
      this.state = 'idle';
      this.stateTimer = 1.6;
      this.scaleYSpring.value = 0.8;
      this.scaleYSpring.velocity = 2.8;
      particles.emitDust(this.x, this.groundY, 4);
      soundEffects.playBounce(0.7);
    }
  }

  public poke(particles: ParticleSystem): void {
    this.lookTarget = null;
    this.roamTarget = null;
    this.idleNoInteractTimer = 0;
    this.state = 'poked';
    this.stateTimer = 0.55;
    this.scaleYSpring.value = 0.74;
    this.scaleYSpring.velocity = 4.2;
    this.bendXSpring.velocity = (Math.random() > 0.5 ? 1 : -1) * 260;
    if (this.movementMode === 'roam') {
      this.vx = 0;
      this.vy = 0;
      this.hopLiftVel = 240;
    } else {
      this.vy = -210;
    }
    particles.emitPoke(this.x, this.y - this.hopLift - 95 * this.profile.scale);
    soundEffects.playPoke();
  }

  public isAvailableForInteraction(ignoreCooldown = false): boolean {
    if (this.reserved || (!ignoreCooldown && this.interactionCooldown > 0)) return false;
    return this.state === 'idle' || this.state === 'walk' || this.state === 'sleep';
  }

  public setLookTarget(target: { x: number; y: number } | null): void {
    this.lookTarget = target;
  }

  public steerWalkToward(targetX: number, duration = 2.5, targetY?: number): void {
    const { side, top, bottom } = this.limits;
    targetX = Math.max(side, Math.min(this.stageWidth - side, targetX));
    this.idleNoInteractTimer = 0;
    this.facing = targetX >= this.x ? 1 : -1;
    if (this.movementMode === 'roam') {
      const ty = Math.max(top, Math.min(bottom, targetY ?? this.y));
      this.roamTarget = { x: targetX, y: ty, isInteraction: true };
      this.roamAngle = Math.atan2(ty - this.y, targetX - this.x);
      this.roamCurveBias = 0;
    }
    if (this.state !== 'walk') {
      this.state = 'walk';
      this.hopPhase = 0;
      this.stateTimer = duration;
    } else this.stateTimer = Math.max(this.stateTimer, duration);
  }

  public startAttackWindup(targetX: number, particles: ParticleSystem, petHeight: number): void {
    this.idleNoInteractTimer = 0;
    this.roamTarget = null;
    this.facing = targetX >= this.x ? 1 : -1;
    this.state = 'attack_windup';
    this.stateTimer = 0.48;
    this.vx = 0;
    this.vy = 0;
    this.hopLift = 0;
    this.hopLiftVel = 0;
    if (this.movementMode === 'ground') {
      this.y = this.groundY;
    }
    this.scaleYSpring.value = 0.76;
    this.scaleYSpring.velocity = -1.6;
    this.bendXSpring.velocity = -this.facing * 240;
    particles.emitAnger(this.x + this.facing * 12, this.y - petHeight * 0.96);
  }

  public startAttackDash(
    dir: 1 | -1,
    speed: number,
    particles: ParticleSystem,
    dyRatio = 0
  ): void {
    this.idleNoInteractTimer = 0;
    this.roamTarget = null;
    this.facing = dir;
    this.state = 'attack_dash';
    this.stateTimer = 0.72;
    if (this.movementMode === 'roam') {
      const len = Math.hypot(dir, dyRatio) || 1;
      this.vx = (dir / len) * speed;
      this.vy = (dyRatio / len) * speed;
      this.hopLift = 0;
      this.hopLiftVel = 180;
    } else {
      this.vx = dir * speed;
      this.vy = -170;
    }
    this.dashDustTimer = 0;
    this.scaleYSpring.value = 1.18;
    this.scaleYSpring.velocity = 2.4;
    this.bendXSpring.velocity = dir * 320;
    particles.emitDust(this.x, this.movementMode === 'roam' ? this.y : this.groundY, 5);
    soundEffects.playDash();
  }

  public finishAttackBounce(backDir: 1 | -1, backDyRatio = 0): void {
    this.lookTarget = null;
    this.roamTarget = null;
    this.state = 'falling';
    if (this.movementMode === 'roam') {
      this.vx = backDir * 190;
      this.vy = backDyRatio * 150;
      this.hopLift = 8;
      this.hopLiftVel = 210;
    } else {
      this.vx = backDir * 145;
      this.vy = -210;
    }
    this.scaleYSpring.value = 0.82;
    this.scaleYSpring.velocity = 3.2;
    this.bendXSpring.velocity = backDir * 240;
    this.interactionCooldown = 3.5;
  }

  public receiveHit(
    fromDir: 1 | -1,
    power: number,
    particles: ParticleSystem,
    petHeight: number,
    knockDyRatio = 0
  ): void {
    this.lookTarget = null;
    this.roamTarget = null;
    this.idleNoInteractTimer = 0;
    this.facing = (fromDir === 1 ? -1 : 1) as 1 | -1;
    this.state = 'knocked';
    this.stateTimer = 0;
    if (this.movementMode === 'roam') {
      const speed = 380 + power * 190;
      const len = Math.hypot(fromDir, knockDyRatio) || 1;
      this.vx = (fromDir / len) * speed;
      this.vy = (knockDyRatio / len) * speed;
      this.hopLift = 8;
      this.hopLiftVel = 320 + power * 120;
    } else {
      this.vx = fromDir * (320 + power * 180);
      this.vy = -(360 + power * 150);
    }
    this.scaleYSpring.value = 0.68;
    this.scaleYSpring.velocity = 4.6;
    this.bendXSpring.velocity = fromDir * 420;
    this.tiltSpring.velocity = fromDir * 5.2;
    this.interactionCooldown = 2.6;
    particles.emitImpact(this.x - fromDir * 16, this.y - this.hopLift - petHeight * 0.55);
    particles.emitDust(this.x, this.movementMode === 'roam' ? this.y : this.groundY, 6);
    soundEffects.playBonk();
  }

  public startNuzzle(
    faceDir: 1 | -1,
    duration: number,
    particles: ParticleSystem,
    petHeight: number
  ): void {
    this.idleNoInteractTimer = 0;
    this.roamTarget = null;
    this.facing = faceDir;
    this.state = 'nuzzle';
    this.stateTimer = duration;
    this.vx = 0;
    this.vy = 0;
    this.hopLift = 0;
    this.hopLiftVel = 0;
    if (this.movementMode === 'ground') {
      this.y = this.groundY;
    }
    this.nuzzleHeartTimer = 0.15;
    this.interactionCooldown = 4.5;
    particles.emitHeart(this.x, this.y - petHeight * 0.92);
    soundEffects.playPurr();
  }

  public startle(fromDir: 1 | -1, particles: ParticleSystem, petHeight: number): void {
    this.lookTarget = null;
    this.roamTarget = null;
    this.idleNoInteractTimer = 0;
    this.facing = (fromDir === 1 ? -1 : 1) as 1 | -1;
    this.state = 'poked';
    this.stateTimer = 0.62;
    this.vx = 0;
    if (this.movementMode === 'roam') {
      this.vy = 0;
      this.hopLiftVel = 265;
    } else {
      this.vy = -255;
    }
    this.scaleYSpring.value = 0.72;
    this.scaleYSpring.velocity = 4.8;
    this.bendXSpring.velocity = fromDir * 260;
    this.interactionCooldown = 3.0;
    particles.emitShock(this.x, this.y - this.hopLift - petHeight * 1.02);
    soundEffects.playPoke();
  }

  public cancelInteraction(): void {
    this.lookTarget = null;
    if (this.roamTarget?.isInteraction) {
      this.roamTarget = null;
    }
    if (
      this.state === 'attack_windup' ||
      this.state === 'attack_dash' ||
      this.state === 'nuzzle'
    ) {
      this.state = 'idle';
      this.vx = 0;
      this.vy = 0;
      this.hopLift = 0;
      this.hopLiftVel = 0;
      if (this.movementMode === 'ground') {
        this.y = this.groundY;
      }
      this.stateTimer = 1.4 + Math.random() * 1.5;
    }
  }

  public notifyHoverMove(cursorX: number, cursorY: number, petHeight: number, particles: ParticleSystem): void {
    if (this.reserved || !['idle', 'walk', 'sleep', 'petted', 'poked'].includes(this.state)) return;
    const isUpperHalf = cursorY <= this.y - this.hopLift - petHeight * 0.42;
    if (!isUpperHalf) {
      this.strokeDistance = 0;
      this.strokeReversals = 0;
      return;
    }

    const now = performance.now();
    if (now - this.lastStrokeAt > 650) {
      this.strokeReversals = this.strokeDistance = this.lastHoverDir = 0;
      this.lastHoverX = cursorX;
    }
    this.lastStrokeAt = now;
    const dx = cursorX - this.lastHoverX;
    this.lastHoverX = cursorX;
    if (Math.abs(dx) < 2) return;

    this.strokeDistance += Math.abs(dx);
    const dir = Math.sign(dx);
    if (this.lastHoverDir !== 0 && dir !== this.lastHoverDir) {
      this.strokeReversals += 1;
    }
    this.lastHoverDir = dir;

    if (this.strokeDistance > 45 && this.strokeReversals >= 2) {
      if (this.state !== 'petted') this.rest();
      this.state = 'petted';
      this.pettedTimeout = 0.45;
      this.idleNoInteractTimer = 0;
      this.strokeDistance = 15;
      this.strokeReversals = 1;
      soundEffects.playPurr();
      if (this.petParticleTimer <= 0) {
        particles.emitHeart(this.x, this.y - petHeight * 0.92);
        this.petParticleTimer = 0.22;
      }
    }
  }

  private pickRandomRoamTarget(
    margin: number,
    minY: number,
    maxY: number
  ): { x: number; y: number } {
    const minX = margin;
    const maxX = this.stageWidth - margin;
    const maxDist = Math.min(580, Math.max(260, Math.hypot(maxX - minX, maxY - minY) * 0.45));
    const minDist = Math.min(180, maxDist * 0.45);

    for (let attempt = 0; attempt < 6; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const tx = Math.max(minX, Math.min(maxX, this.x + Math.cos(angle) * dist));
      const ty = Math.max(minY, Math.min(maxY, this.y + Math.sin(angle) * dist));
      if (Math.hypot(tx - this.x, ty - this.y) >= 110) {
        return { x: tx, y: ty };
      }
    }

    return {
      x: minX + Math.random() * (maxX - minX),
      y: minY + Math.random() * (maxY - minY),
    };
  }

  public update(
    dt: number,
    cursorX: number,
    cursorY: number,
    particles: ParticleSystem,
    petWidth: number,
    petHeight: number
  ): void {
    const cfg = LIVELINESS_CONFIG[this.profile.liveliness];
    const breathSpeed = this.state === 'sleep' ? 1.8 : 3.2;
    this.breathPhase += breathSpeed * dt;

    // Blinking
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && this.blinkProgress <= 0) {
      this.blinkProgress = 0.18;
      this.blinkTimer = 2.4 + Math.random() * 3.8;
    }
    if (this.blinkProgress > 0) {
      this.blinkProgress = Math.max(0, this.blinkProgress - dt);
    }

    // Eye tracking toward interaction partner or cursor
    const headY = this.y - this.hopLift - petHeight * 0.65;
    const lookX = this.lookTarget ? this.lookTarget.x : cursorX;
    const lookY = this.lookTarget ? this.lookTarget.y : cursorY;
    const dxEye = lookX - this.x;
    const dyEye = lookY - headY;
    const distEye = Math.hypot(dxEye, dyEye);
    const targetLookX = distEye > 6 ? (dxEye / Math.max(140, distEye)) : 0;
    const targetLookY = distEye > 6 ? (dyEye / Math.max(140, distEye)) : 0;
    this.eyeLookX += (targetLookX - this.eyeLookX) * Math.min(1, dt * 10);
    this.eyeLookY += (targetLookY - this.eyeLookY) * Math.min(1, dt * 10);

    if (this.petParticleTimer > 0) this.petParticleTimer -= dt;
    if (this.interactionCooldown > 0) this.interactionCooldown = Math.max(0, this.interactionCooldown - dt);
    if (this.shakeScore > 0) this.shakeScore = Math.max(0, this.shakeScore - dt * 2.2);

    let targetScaleY = 1;
    let targetBendX = 0;
    let targetTilt = 0;
    let stiffness = 240;
    let damping = 12;

    this.limits = petLimits(this.stageWidth, this.groundY, { width: petWidth, height: petHeight });
    const { side: margin, top: roamMinY, bottom: roamMaxY } = this.limits;

    switch (this.state) {
      case 'dragged': {
        targetScaleY = 1.08 + Math.min(0.14, Math.abs(this.dragVelY) / 1800);
        targetBendX = Math.max(-46, Math.min(46, -this.dragVelX * 0.045));
        targetTilt = Math.max(-0.28, Math.min(0.28, -this.dragVelX * 0.00025));
        if (this.hugging) {
          targetScaleY = 0.9 + Math.sin(this.breathPhase * 3) * 0.04;
          targetTilt = 0.08 * Math.sin(this.breathPhase * 2);
        }
        stiffness = 190;
        damping = 10;
        break;
      }

      case 'falling': {
        if (this.movementMode === 'roam') {
          const drag = Math.exp(-3.4 * dt);
          this.vx *= drag;
          this.vy *= drag;
          this.x += this.vx * dt;
          this.y += this.vy * dt;

          let hitWall = false;
          if (this.x < margin) {
            this.x = margin;
            this.vx = Math.abs(this.vx) * 0.62;
            this.facing = 1;
            hitWall = true;
          } else if (this.x > this.stageWidth - margin) {
            this.x = this.stageWidth - margin;
            this.vx = -Math.abs(this.vx) * 0.62;
            this.facing = -1;
            hitWall = true;
          }
          if (this.y < roamMinY) {
            this.y = roamMinY;
            this.vy = Math.abs(this.vy) * 0.62;
            hitWall = true;
          } else if (this.y > roamMaxY) {
            this.y = roamMaxY;
            this.vy = -Math.abs(this.vy) * 0.62;
            hitWall = true;
          }
          if (hitWall && Math.hypot(this.vx, this.vy) > 90) {
            soundEffects.playBounce(0.6);
          }

          if (this.hopLift > 0 || this.hopLiftVel !== 0) {
            this.hopLiftVel -= 1450 * dt;
            this.hopLift += this.hopLiftVel * dt;
            if (this.hopLift <= 0) {
              this.hopLift = 0;
              const impact = Math.abs(this.hopLiftVel);
              if (impact > 180) {
                this.hopLiftVel = impact * 0.34;
                this.scaleYSpring.value = 0.82;
                this.scaleYSpring.velocity = 2.8;
                particles.emitDust(this.x, this.y, 4);
                soundEffects.playBounce(Math.min(1.2, impact / 480));
              } else {
                this.hopLiftVel = 0;
                this.scaleYSpring.value = 0.86;
                this.scaleYSpring.velocity = 2.4;
                particles.emitDust(this.x, this.y, 3);
                soundEffects.playBounce(0.55);
              }
            }
          }

          const speed = Math.hypot(this.vx, this.vy);
          targetScaleY = 1 + Math.min(0.14, (speed + Math.abs(this.hopLiftVel)) / 1800);
          targetBendX = Math.max(-30, Math.min(30, -this.vx * 0.028));
          targetTilt = Math.max(-0.2, Math.min(0.2, this.vx * 0.00022));

          if (speed < 32 && this.hopLift <= 0.5 && Math.abs(this.hopLiftVel) < 10) {
            this.vx = 0;
            this.vy = 0;
            this.hopLift = 0;
            this.hopLiftVel = 0;
            this.state = this.shakeScore >= 4 ? 'dizzy' : 'idle';
            this.stateTimer = this.state === 'dizzy' ? 2.2 : 1.2 + Math.random() * 1.8;
          }
          break;
        }

        this.vy += 1850 * dt;
        this.x += this.vx * dt;
        this.y += this.vy * dt;

        if (this.x < margin) {
          this.x = margin;
          this.vx = Math.abs(this.vx) * 0.65;
          this.facing = 1;
        } else if (this.x > this.stageWidth - margin) {
          this.x = this.stageWidth - margin;
          this.vx = -Math.abs(this.vx) * 0.65;
          this.facing = -1;
        }

        targetScaleY = 1 + Math.min(0.16, Math.abs(this.vy) / 2000);
        targetBendX = Math.max(-28, Math.min(28, -this.vx * 0.02));
        targetTilt = Math.max(-0.18, Math.min(0.18, this.vx * 0.00018));

        if (this.y >= this.groundY) {
          this.y = this.groundY;
          const impact = Math.abs(this.vy);
          if (impact > 340) {
            this.vy = -impact * 0.32;
            this.vx *= 0.62;
            const squash = Math.min(0.32, impact / 2200);
            this.scaleYSpring.value = 1 - squash;
            this.scaleYSpring.velocity = 3.5;
            particles.emitDust(this.x, this.groundY, 6);
            soundEffects.playBounce(Math.min(1.5, impact / 650));
          } else {
            this.vy = 0;
            this.vx = 0;
            this.scaleYSpring.value = 0.84;
            this.scaleYSpring.velocity = 2.6;
            particles.emitDust(this.x, this.groundY, 4);
            soundEffects.playBounce(0.6);
            this.state = this.shakeScore >= 4 ? 'dizzy' : 'idle';
            this.stateTimer = this.state === 'dizzy' ? 2.2 : 1.5 + Math.random() * 2;
          }
        }
        break;
      }

      case 'poked': {
        if (this.movementMode === 'roam') {
          this.hopLiftVel -= 1550 * dt;
          this.hopLift += this.hopLiftVel * dt;
          if (this.hopLift <= 0) {
            this.hopLift = 0;
            this.hopLiftVel = 0;
          }
          this.stateTimer -= dt;
          if (this.stateTimer <= 0 && this.hopLift <= 0) {
            this.state = 'idle';
            this.stateTimer = 1.4 + Math.random() * 1.8;
          }
          break;
        }

        this.vy += 1550 * dt;
        this.y += this.vy * dt;
        if (this.y >= this.groundY) {
          this.y = this.groundY;
          this.vy = 0;
        }
        this.stateTimer -= dt;
        if (this.stateTimer <= 0 && this.y >= this.groundY) {
          this.state = 'idle';
          this.stateTimer = 1.6 + Math.random() * 2;
        }
        break;
      }

      case 'petted': {
        this.pettedTimeout -= dt;
        if (this.celebration > 0) {
          this.celebration = Math.max(0, this.celebration - dt);
          const lift = 36 * Math.abs(Math.sin(this.celebration / 0.84 * Math.PI * 2));
          if (this.movementMode === 'ground') this.y = this.groundY - lift;
          else this.hopLift = lift;
        } else if (this.pettedTimeout < 1) {
          this.strokeTime += dt;
        }
        targetScaleY = 0.92 + Math.sin(this.breathPhase * 2.2) * 0.04;
        targetBendX = Math.sin(this.breathPhase * 2.5) * 9;
        targetTilt = Math.sin(this.breathPhase * 2.5) * 0.05;
        if (this.pettedTimeout <= 0) {
          if (this.strokeTime >= 3) this.nap();
          else this.rest(2.2);
          this.strokeTime = 0;
        }
        break;
      }

      case 'dizzy': {
        this.dizzyPhase += dt * 5.2;
        this.stateTimer -= dt;
        targetBendX = Math.sin(this.dizzyPhase) * 14;
        targetTilt = Math.sin(this.dizzyPhase) * 0.08;
        if (this.stateTimer <= 0) {
          this.state = 'idle';
          this.stateTimer = 2.0;
        }
        break;
      }

      case 'sleep': {
        this.stateTimer -= dt;
        if (this.stateTimer <= 0) {
          this.rest(2.8);
          this.stretch();
          break;
        }
        targetScaleY = 0.88 + Math.sin(this.breathPhase) * 0.025;
        targetTilt = 0.04;
        this.sleepParticleTimer -= dt;
        if (this.sleepParticleTimer <= 0) {
          particles.emitSleep(this.x + 14, this.y - petHeight * 0.85);
          this.sleepParticleTimer = 1.25;
        }
        break;
      }

      case 'attack_windup': {
        this.stateTimer -= dt;
        const tremble = Math.sin(this.breathPhase * 16);
        targetScaleY = 0.76 + tremble * 0.025;
        targetBendX = -this.facing * 24 + tremble * 3;
        targetTilt = -this.facing * 0.14;
        stiffness = 280;
        damping = 11;
        break;
      }

      case 'attack_dash': {
        this.stateTimer -= dt;
        if (this.movementMode === 'roam') {
          this.x += this.vx * dt;
          this.y += this.vy * dt;
          this.hopLiftVel -= 1100 * dt;
          this.hopLift = Math.max(0, this.hopLift + this.hopLiftVel * dt);
          if (this.hopLift === 0) this.hopLiftVel = 0;

          if (this.x < margin || this.x > this.stageWidth - margin || this.y < roamMinY || this.y > roamMaxY) {
            this.x = Math.max(margin, Math.min(this.stageWidth - margin, this.x));
            this.y = Math.max(roamMinY, Math.min(roamMaxY, this.y));
            this.vx = 0;
            this.vy = 0;
            this.stateTimer = 0;
          }

          this.dashDustTimer -= dt;
          if (this.dashDustTimer <= 0) {
            particles.emitDust(this.x - this.facing * 14, this.y, 2);
            this.dashDustTimer = 0.09;
          }

          targetScaleY = 1.1;
          targetBendX = this.facing * 32;
          targetTilt = this.facing * 0.19;
          stiffness = 260;
          damping = 10;

          if (this.stateTimer <= 0) {
            this.lookTarget = null;
            this.vx = 0;
            this.vy = 0;
            this.hopLift = 0;
            this.hopLiftVel = 0;
            this.state = 'idle';
            this.stateTimer = 1.2 + Math.random() * 1.4;
            this.interactionCooldown = 3.0;
          }
          break;
        }

        this.vy += 1250 * dt;
        this.x += this.vx * dt;
        this.y += this.vy * dt;
        if (this.y >= this.groundY) {
          this.y = this.groundY;
          this.vy = 0;
        }
        if (this.x < margin) {
          this.x = margin;
          this.vx = 0;
          this.stateTimer = 0;
        } else if (this.x > this.stageWidth - margin) {
          this.x = this.stageWidth - margin;
          this.vx = 0;
          this.stateTimer = 0;
        }

        this.dashDustTimer -= dt;
        if (this.dashDustTimer <= 0) {
          particles.emitDust(this.x - this.facing * 14, this.groundY, 2);
          this.dashDustTimer = 0.09;
        }

        targetScaleY = 1.1;
        targetBendX = this.facing * 32;
        targetTilt = this.facing * 0.19;
        stiffness = 260;
        damping = 10;

        if (this.stateTimer <= 0) {
          this.lookTarget = null;
          this.vx = 0;
          this.y = this.groundY;
          this.state = 'idle';
          this.stateTimer = 1.2 + Math.random() * 1.4;
          this.interactionCooldown = 3.0;
        }
        break;
      }

      case 'knocked': {
        if (this.movementMode === 'roam') {
          const drag = Math.exp(-2.3 * dt);
          this.vx *= drag;
          this.vy *= drag;
          this.x += this.vx * dt;
          this.y += this.vy * dt;

          let bounced = false;
          if (this.x < margin) {
            this.x = margin;
            this.vx = Math.abs(this.vx) * 0.6;
            this.facing = 1;
            bounced = true;
          } else if (this.x > this.stageWidth - margin) {
            this.x = this.stageWidth - margin;
            this.vx = -Math.abs(this.vx) * 0.6;
            this.facing = -1;
            bounced = true;
          }
          if (this.y < roamMinY) {
            this.y = roamMinY;
            this.vy = Math.abs(this.vy) * 0.6;
            bounced = true;
          } else if (this.y > roamMaxY) {
            this.y = roamMaxY;
            this.vy = -Math.abs(this.vy) * 0.6;
            bounced = true;
          }
          if (bounced) {
            soundEffects.playBounce(0.75);
          }

          this.hopLiftVel -= 1550 * dt;
          this.hopLift += this.hopLiftVel * dt;
          if (this.hopLift <= 0) {
            this.hopLift = 0;
            const impact = Math.abs(this.hopLiftVel);
            if (impact > 220) {
              this.hopLiftVel = impact * 0.38;
              this.vx *= 0.68;
              this.vy *= 0.68;
              this.scaleYSpring.value = 0.72;
              this.scaleYSpring.velocity = 3.8;
              particles.emitDust(this.x, this.y, 6);
              soundEffects.playBounce(Math.min(1.4, impact / 560));
            } else {
              this.hopLiftVel = 0;
            }
          }

          const speed = Math.hypot(this.vx, this.vy);
          targetScaleY = 0.92 + Math.min(0.2, (speed + Math.abs(this.hopLiftVel)) / 1800);
          targetBendX = Math.max(-42, Math.min(42, -this.vx * 0.045));
          targetTilt = Math.max(-0.42, Math.min(0.42, this.vx * 0.00055));
          stiffness = 220;
          damping = 10;

          if (speed < 36 && this.hopLift <= 0.5 && Math.abs(this.hopLiftVel) < 10) {
            this.vx = 0;
            this.vy = 0;
            this.hopLift = 0;
            this.hopLiftVel = 0;
            this.scaleYSpring.value = 0.8;
            this.scaleYSpring.velocity = 2.8;
            particles.emitDust(this.x, this.y, 4);
            soundEffects.playBounce(0.65);
            if (Math.random() < 0.45) {
              this.state = 'dizzy';
              this.dizzyPhase = 0;
              this.stateTimer = 1.9;
            } else {
              this.state = 'idle';
              this.stateTimer = 1.2 + Math.random() * 1.4;
            }
          }
          break;
        }

        this.vy += 1850 * dt;
        this.x += this.vx * dt;
        this.y += this.vy * dt;

        if (this.x < margin) {
          this.x = margin;
          this.vx = Math.abs(this.vx) * 0.58;
          this.facing = 1;
          soundEffects.playBounce(0.75);
        } else if (this.x > this.stageWidth - margin) {
          this.x = this.stageWidth - margin;
          this.vx = -Math.abs(this.vx) * 0.58;
          this.facing = -1;
          soundEffects.playBounce(0.75);
        }

        targetScaleY = 0.92 + Math.min(0.2, Math.abs(this.vy) / 1800);
        targetBendX = Math.max(-42, Math.min(42, -this.vx * 0.045));
        targetTilt = Math.max(-0.42, Math.min(0.42, this.vx * 0.00055));
        stiffness = 220;
        damping = 10;

        if (this.y >= this.groundY) {
          this.y = this.groundY;
          const impact = Math.abs(this.vy);
          if (impact > 300) {
            this.vy = -impact * 0.36;
            this.vx *= 0.58;
            this.scaleYSpring.value = 0.72;
            this.scaleYSpring.velocity = 3.8;
            particles.emitDust(this.x, this.groundY, 6);
            soundEffects.playBounce(Math.min(1.4, impact / 600));
          } else {
            this.vy = 0;
            this.vx = 0;
            this.scaleYSpring.value = 0.8;
            this.scaleYSpring.velocity = 2.8;
            particles.emitDust(this.x, this.groundY, 4);
            soundEffects.playBounce(0.65);
            if (Math.random() < 0.45) {
              this.state = 'dizzy';
              this.dizzyPhase = 0;
              this.stateTimer = 1.9;
            } else {
              this.state = 'idle';
              this.stateTimer = 1.2 + Math.random() * 1.4;
            }
          }
        }
        break;
      }

      case 'nuzzle': {
        this.stateTimer -= dt;
        targetScaleY = 0.94 + Math.sin(this.breathPhase * 2.6) * 0.045;
        targetBendX = this.facing * (8 + Math.sin(this.breathPhase * 3.0) * 6);
        targetTilt = this.facing * (0.06 + Math.sin(this.breathPhase * 3.0) * 0.04);
        this.nuzzleHeartTimer -= dt;
        if (this.nuzzleHeartTimer <= 0) {
          particles.emitHeart(this.x, this.y - petHeight * 0.92);
          this.nuzzleHeartTimer = 0.65 + Math.random() * 0.35;
        }
        if (this.stateTimer <= 0) {
          this.lookTarget = null;
          this.state = 'idle';
          this.stateTimer = 1.8 + Math.random() * 2.0;
        }
        break;
      }

      case 'walk': {
        this.stateTimer -= dt;
        this.hopPhase += dt * 7.2;
        const hopSin = Math.abs(Math.sin(this.hopPhase));

        if (this.movementMode === 'roam') {
          if (!this.roamTarget) {
            const nextPt = this.pickRandomRoamTarget(margin, roamMinY, roamMaxY);
            this.roamTarget = nextPt;
            this.roamAngle = Math.atan2(nextPt.y - this.y, nextPt.x - this.x);
            this.roamCurveBias = (Math.random() - 0.5) * 0.9;
          }

          const dx = this.roamTarget.x - this.x;
          const dy = this.roamTarget.y - this.y;
          const dist = Math.hypot(dx, dy);

          const baseAngle = Math.atan2(dy, dx);
          const curveFade = this.roamTarget.isInteraction ? 0 : Math.min(1, dist / 150);
          const desiredAngle =
            baseAngle + Math.sin(this.stateTimer * 1.35) * this.roamCurveBias * curveFade;

          let diff = desiredAngle - this.roamAngle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          this.roamAngle += diff * Math.min(1, dt * 4.5);

          this.vx = Math.cos(this.roamAngle) * cfg.speed;
          this.vy = Math.sin(this.roamAngle) * cfg.speed * 0.88;
          this.x += this.vx * dt;
          this.y += this.vy * dt;

          // Keep smoothly within desktop safe area
          if (this.x <= margin) {
            this.x = margin;
            this.roamAngle = Math.atan2(Math.sin(this.roamAngle), Math.abs(Math.cos(this.roamAngle)));
          } else if (this.x >= this.stageWidth - margin) {
            this.x = this.stageWidth - margin;
            this.roamAngle = Math.atan2(Math.sin(this.roamAngle), -Math.abs(Math.cos(this.roamAngle)));
          }
          if (this.y <= roamMinY) {
            this.y = roamMinY;
            this.roamAngle = Math.atan2(Math.abs(Math.sin(this.roamAngle)), Math.cos(this.roamAngle));
          } else if (this.y >= roamMaxY) {
            this.y = roamMaxY;
            this.roamAngle = Math.atan2(-Math.abs(Math.sin(this.roamAngle)), Math.cos(this.roamAngle));
          }

          if (Math.abs(this.vx) > 8) {
            this.facing = this.vx >= 0 ? 1 : -1;
          }

          this.hopLift = hopSin * 11;
          targetScaleY = 0.93 + hopSin * 0.11;
          targetTilt = Math.sin(this.hopPhase) * 0.075 + (this.vx / Math.max(80, cfg.speed)) * 0.04;
          targetBendX = -this.facing * 5;

          const arrived = dist < 26;
          if ((arrived || this.stateTimer <= 0) && hopSin < 0.28) {
            this.hopLift = 0;
            this.vx = 0;
            this.vy = 0;
            this.roamTarget = null;
            this.state = 'idle';
            const [minI, maxI] = cfg.idleRange;
            this.stateTimer = minI + Math.random() * (maxI - minI);
          }
          break;
        }

        this.y = this.groundY - hopSin * 16;
        this.x += this.facing * cfg.speed * dt;

        if (this.x <= margin) {
          this.x = margin;
          this.facing = 1;
        } else if (this.x >= this.stageWidth - margin) {
          this.x = this.stageWidth - margin;
          this.facing = -1;
        }

        targetScaleY = 0.92 + hopSin * 0.13;
        targetTilt = Math.sin(this.hopPhase) * 0.085;
        targetBendX = -this.facing * 5;

        if (this.stateTimer <= 0 && hopSin < 0.25) {
          this.y = this.groundY;
          this.state = 'idle';
          const [minI, maxI] = cfg.idleRange;
          this.stateTimer = minI + Math.random() * (maxI - minI);
        }
        break;
      }

      case 'idle':
      default: {
        this.idleNoInteractTimer += dt;
        this.stateTimer -= dt;
        targetScaleY = 1 + Math.sin(this.breathPhase) * 0.015;
        targetTilt = Math.sin(this.breathPhase * 0.5) * 0.018;

        if (this.reserved) break;
        if (this.idleNoInteractTimer > cfg.sleepAfter * (personality(this.profile) === 'lazy' ? 0.72 : 1)) {
          this.nap();
          break;
        }

        if (this.stateTimer <= 0) {
          if (Math.random() < cfg.walkChance) {
            this.state = 'walk';
            this.hopPhase = 0;
            if (this.movementMode === 'roam') {
              const nextPt = this.pickRandomRoamTarget(margin, roamMinY, roamMaxY);
              this.roamTarget = nextPt;
              this.roamAngle = Math.atan2(nextPt.y - this.y, nextPt.x - this.x);
              this.roamCurveBias = (Math.random() - 0.5) * 0.95;
              this.facing = nextPt.x >= this.x ? 1 : -1;
              this.stateTimer = 2.0 + Math.random() * 3.2;
            } else {
              this.facing = Math.random() > 0.5 ? 1 : -1;
              if (this.x < margin + 50) this.facing = 1;
              if (this.x > this.stageWidth - margin - 50) this.facing = -1;
              this.stateTimer = 1.6 + Math.random() * 2.8;
            }
          } else {
            const [minI, maxI] = cfg.idleRange;
            this.stateTimer = minI + Math.random() * (maxI - minI);
          }
        }
        break;
      }
    }

    this.constrain();
    this.scaleYSpring.step(targetScaleY, stiffness, damping, dt);
    this.bendXSpring.step(targetBendX, 220, 11, dt);
    this.tiltSpring.step(targetTilt, 200, 13, dt);
  }

  /**
   * Used by Studio 2.5D live preview so users can test idle / walk / sleep / happy animations on demand.
   */
  public applyPreviewDemoState(
    demo: 'idle' | 'walk' | 'sleep' | 'happy',
    particles?: ParticleSystem
  ): void {
    this.idleNoInteractTimer = 0;
    this.lookTarget = null;
    this.roamTarget = null;
    this.vx = 0;
    this.vy = 0;
    this.hopLift = 0;
    this.hopLiftVel = 0;
    this.y = this.groundY;
    this.facing = 1;

    if (demo === 'walk') {
      this.state = 'walk';
      this.stateTimer = 999;
    } else if (demo === 'sleep') {
      this.state = 'sleep';
      this.sleepParticleTimer = 0.2;
      this.stateTimer = 999;
    } else if (demo === 'happy') {
      this.state = 'petted';
      this.pettedTimeout = 999;
      this.scaleYSpring.value = 0.78;
      this.scaleYSpring.velocity = 3.8;
      particles?.emitHeart(this.x, this.y - 115);
    } else {
      this.state = 'idle';
      this.stateTimer = 999;
    }
  }

  public toPose(opacity = 1): PetRenderPose {
    const sy = Math.max(0.58, Math.min(1.45, this.scaleYSpring.value));
    // Volume preservation: squash down widens horizontally
    const sx = Math.max(0.65, Math.min(1.42, 1 / Math.sqrt(sy)));
    const blinkOpen =
      this.blinkProgress > 0
        ? Math.abs(this.blinkProgress - 0.09) / 0.09
        : 1;

    const renderedY = this.movementMode === 'roam' ? Math.max(this.limits.ceiling, this.y - this.hopLift) : this.y;
    const shadowY =
      this.movementMode === 'roam'
        ? this.state === 'dragged'
          ? Math.min(this.groundY, this.y + 18)
          : this.y
        : this.groundY;

    return {
      x: this.x,
      y: renderedY,
      groundY: shadowY,
      scaleX: sx,
      scaleY: sy,
      bendX: this.bendXSpring.value,
      tiltRad: this.tiltSpring.value,
      breathPhase: this.breathPhase,
      hopPhase: this.hopPhase,
      facing: this.facing,
      state: this.hugging ? 'petted' : this.state,
      mood: moodOf(this.life.progress),
      blinkOpen,
      eyeLookX: this.eyeLookX,
      eyeLookY: this.eyeLookY,
      dizzyPhase: this.dizzyPhase,
      opacity,
    };
  }
}
