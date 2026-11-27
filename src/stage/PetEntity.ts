import type { Liveliness, PetProfile } from '../shared/types';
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
  public x: number;
  public y: number;
  public vx = 0;
  public vy = 0;
  public facing: 1 | -1 = 1;
  public state: PetBehaviorState = 'idle';

  private stageWidth: number;
  private groundY: number;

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
    dropFromAir = false
  ) {
    this.profile = profile;
    this.stageWidth = stageWidth;
    this.groundY = groundY;
    this.x = initialX ?? Math.max(120, Math.min(stageWidth - 120, stageWidth * (0.25 + Math.random() * 0.5)));
    if (dropFromAir) {
      this.y = Math.max(80, groundY - 260);
      this.state = 'falling';
      this.vy = 0;
      this.scaleYSpring.value = 1.18;
    } else {
      this.y = groundY;
      this.state = 'idle';
    }
    this.stateTimer = 1.5 + Math.random() * 2.5;
  }

  public updateStageBounds(stageWidth: number, groundY: number): void {
    const wasGrounded = Math.abs(this.y - this.groundY) < 2;
    this.stageWidth = stageWidth;
    this.groundY = groundY;
    this.x = Math.max(60, Math.min(stageWidth - 60, this.x));
    if (wasGrounded) {
      this.y = groundY;
    } else if (this.y > groundY) {
      this.y = groundY;
    }
  }

  public triggerSpawnDrop(stageWidth: number): void {
    this.x = Math.max(120, Math.min(stageWidth - 120, stageWidth * (0.35 + Math.random() * 0.3)));
    this.y = Math.max(80, this.groundY - 300);
    this.vx = (Math.random() - 0.5) * 160;
    this.vy = -80;
    this.state = 'falling';
    this.idleNoInteractTimer = 0;
    soundEffects.playSpawn();
  }

  public summonToCenter(index: number, total: number): void {
    const spread = Math.min(130, this.stageWidth / Math.max(2, total + 1));
    const offset = (index - (total - 1) / 2) * spread;
    this.x = Math.max(80, Math.min(this.stageWidth - 80, this.stageWidth * 0.5 + offset));
    this.y = Math.max(80, this.groundY - 220);
    this.vx = 0;
    this.vy = 0;
    this.state = 'falling';
    this.idleNoInteractTimer = 0;
  }

  public startDrag(cursorX: number, cursorY: number): void {
    this.lookTarget = null;
    this.state = 'dragged';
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
    const prevX = this.x;
    const prevY = this.y;
    const targetX = Math.max(40, Math.min(this.stageWidth - 40, cursorX + this.dragOffsetX));
    const targetY = Math.max(60, Math.min(this.groundY + 12, cursorY + this.dragOffsetY));

    this.x = targetX;
    this.y = targetY;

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

  public endDrag(particles: ParticleSystem): void {
    if (this.state !== 'dragged') return;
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

    if (this.y < this.groundY - 4) {
      this.state = 'falling';
      this.vx = this.dragVelX * 0.72;
      this.vy = this.dragVelY * 0.65;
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
    this.idleNoInteractTimer = 0;
    this.state = 'poked';
    this.stateTimer = 0.55;
    this.scaleYSpring.value = 0.74;
    this.scaleYSpring.velocity = 4.2;
    this.bendXSpring.velocity = (Math.random() > 0.5 ? 1 : -1) * 260;
    this.vy = -210;
    particles.emitPoke(this.x, this.y - 95 * this.profile.scale);
    soundEffects.playPoke();
  }

  public isAvailableForInteraction(ignoreCooldown = false): boolean {
    if (!ignoreCooldown && this.interactionCooldown > 0) return false;
    return this.state === 'idle' || this.state === 'walk' || this.state === 'sleep';
  }

  public setLookTarget(target: { x: number; y: number } | null): void {
    this.lookTarget = target;
  }

  public steerWalkToward(targetX: number, duration = 2.5): void {
    this.idleNoInteractTimer = 0;
    this.facing = targetX >= this.x ? 1 : -1;
    if (this.state !== 'walk') {
      this.state = 'walk';
      this.hopPhase = 0;
    }
    this.stateTimer = Math.max(this.stateTimer, duration);
  }

  public startAttackWindup(targetX: number, particles: ParticleSystem, petHeight: number): void {
    this.idleNoInteractTimer = 0;
    this.facing = targetX >= this.x ? 1 : -1;
    this.state = 'attack_windup';
    this.stateTimer = 0.48;
    this.vx = 0;
    this.vy = 0;
    this.y = this.groundY;
    this.scaleYSpring.value = 0.76;
    this.scaleYSpring.velocity = -1.6;
    this.bendXSpring.velocity = -this.facing * 240;
    particles.emitAnger(this.x + this.facing * 12, this.y - petHeight * 0.96);
  }

  public startAttackDash(dir: 1 | -1, speed: number, particles: ParticleSystem): void {
    this.idleNoInteractTimer = 0;
    this.facing = dir;
    this.state = 'attack_dash';
    this.stateTimer = 0.72;
    this.vx = dir * speed;
    this.vy = -170;
    this.dashDustTimer = 0;
    this.scaleYSpring.value = 1.18;
    this.scaleYSpring.velocity = 2.4;
    this.bendXSpring.velocity = dir * 320;
    particles.emitDust(this.x, this.groundY, 5);
    soundEffects.playDash();
  }

  public finishAttackBounce(backDir: 1 | -1): void {
    this.lookTarget = null;
    this.state = 'falling';
    this.vx = backDir * 145;
    this.vy = -210;
    this.scaleYSpring.value = 0.82;
    this.scaleYSpring.velocity = 3.2;
    this.bendXSpring.velocity = backDir * 240;
    this.interactionCooldown = 3.5;
  }

  public receiveHit(
    fromDir: 1 | -1,
    power: number,
    particles: ParticleSystem,
    petHeight: number
  ): void {
    this.lookTarget = null;
    this.idleNoInteractTimer = 0;
    this.facing = (fromDir === 1 ? -1 : 1) as 1 | -1;
    this.state = 'knocked';
    this.stateTimer = 0;
    this.vx = fromDir * (320 + power * 180);
    this.vy = -(360 + power * 150);
    this.scaleYSpring.value = 0.68;
    this.scaleYSpring.velocity = 4.6;
    this.bendXSpring.velocity = fromDir * 420;
    this.tiltSpring.velocity = fromDir * 5.2;
    this.interactionCooldown = 2.6;
    particles.emitImpact(this.x - fromDir * 16, this.y - petHeight * 0.55);
    particles.emitDust(this.x, this.groundY, 6);
    soundEffects.playBonk();
  }

  public startNuzzle(
    faceDir: 1 | -1,
    duration: number,
    particles: ParticleSystem,
    petHeight: number
  ): void {
    this.idleNoInteractTimer = 0;
    this.facing = faceDir;
    this.state = 'nuzzle';
    this.stateTimer = duration;
    this.vx = 0;
    this.vy = 0;
    this.y = this.groundY;
    this.nuzzleHeartTimer = 0.15;
    this.interactionCooldown = 4.5;
    particles.emitHeart(this.x, this.y - petHeight * 0.92);
    soundEffects.playPurr();
  }

  public startle(fromDir: 1 | -1, particles: ParticleSystem, petHeight: number): void {
    this.lookTarget = null;
    this.idleNoInteractTimer = 0;
    this.facing = (fromDir === 1 ? -1 : 1) as 1 | -1;
    this.state = 'poked';
    this.stateTimer = 0.62;
    this.vx = 0;
    this.vy = -255;
    this.scaleYSpring.value = 0.72;
    this.scaleYSpring.velocity = 4.8;
    this.bendXSpring.velocity = fromDir * 260;
    this.interactionCooldown = 3.0;
    particles.emitShock(this.x, this.y - petHeight * 1.02);
    soundEffects.playPoke();
  }

  public cancelInteraction(): void {
    this.lookTarget = null;
    if (
      this.state === 'attack_windup' ||
      this.state === 'attack_dash' ||
      this.state === 'nuzzle'
    ) {
      this.state = 'idle';
      this.vx = 0;
      this.vy = 0;
      this.y = this.groundY;
      this.stateTimer = 1.4 + Math.random() * 1.5;
    }
  }

  public notifyHoverMove(cursorX: number, cursorY: number, petHeight: number, particles: ParticleSystem): void {
    if (this.state === 'dragged' || this.state === 'falling') return;
    const isUpperHalf = cursorY <= this.y - petHeight * 0.42;
    if (!isUpperHalf) {
      this.strokeDistance = 0;
      this.strokeReversals = 0;
      return;
    }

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
    const headY = this.y - petHeight * 0.65;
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

    const margin = Math.max(48, petWidth * 0.45);

    switch (this.state) {
      case 'dragged': {
        targetScaleY = 1.08 + Math.min(0.14, Math.abs(this.dragVelY) / 1800);
        targetBendX = Math.max(-46, Math.min(46, -this.dragVelX * 0.045));
        targetTilt = Math.max(-0.28, Math.min(0.28, -this.dragVelX * 0.00025));
        stiffness = 190;
        damping = 10;
        break;
      }

      case 'falling': {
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
        targetScaleY = 0.92 + Math.sin(this.breathPhase * 2.2) * 0.04;
        targetBendX = Math.sin(this.breathPhase * 2.5) * 9;
        targetTilt = Math.sin(this.breathPhase * 2.5) * 0.05;
        if (this.pettedTimeout <= 0) {
          this.state = 'idle';
          this.stateTimer = 2.2;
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

        if (this.idleNoInteractTimer > cfg.sleepAfter) {
          this.state = 'sleep';
          this.sleepParticleTimer = 0.3;
          break;
        }

        if (this.stateTimer <= 0) {
          if (Math.random() < cfg.walkChance) {
            this.state = 'walk';
            this.hopPhase = 0;
            this.facing = Math.random() > 0.5 ? 1 : -1;
            if (this.x < margin + 50) this.facing = 1;
            if (this.x > this.stageWidth - margin - 50) this.facing = -1;
            this.stateTimer = 1.6 + Math.random() * 2.8;
          } else {
            const [minI, maxI] = cfg.idleRange;
            this.stateTimer = minI + Math.random() * (maxI - minI);
          }
        }
        break;
      }
    }

    this.scaleYSpring.step(targetScaleY, stiffness, damping, dt);
    this.bendXSpring.step(targetBendX, 220, 11, dt);
    this.tiltSpring.step(targetTilt, 200, 13, dt);
  }

  public toPose(opacity = 1): PetRenderPose {
    const sy = Math.max(0.58, Math.min(1.45, this.scaleYSpring.value));
    // Volume preservation: squash down widens horizontally
    const sx = Math.max(0.65, Math.min(1.42, 1 / Math.sqrt(sy)));
    const blinkOpen =
      this.blinkProgress > 0
        ? Math.abs(this.blinkProgress - 0.09) / 0.09
        : 1;

    return {
      x: this.x,
      y: this.y,
      groundY: this.groundY,
      scaleX: sx,
      scaleY: sy,
      bendX: this.bendXSpring.value,
      tiltRad: this.tiltSpring.value,
      breathPhase: this.breathPhase,
      facing: this.facing,
      state: this.state,
      blinkOpen,
      eyeLookX: this.eyeLookX,
      eyeLookY: this.eyeLookY,
      dizzyPhase: this.dizzyPhase,
      opacity,
    };
  }
}
