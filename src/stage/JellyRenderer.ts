import type { PetPoseKey, PetProfile } from '../shared/types';
import { fitScale, type Size } from '../shared/stageLayout';

export type PetBehaviorState =
  | 'idle'
  | 'walk'
  | 'dragged'
  | 'falling'
  | 'petted'
  | 'poked'
  | 'dizzy'
  | 'sleep'
  | 'attack_windup'
  | 'attack_dash'
  | 'knocked'
  | 'nuzzle';

export interface PetRenderPose {
  mood?: import('../shared/companion').Mood;
  x: number;
  y: number;
  groundY: number;
  scaleX: number;
  scaleY: number;
  bendX: number;
  tiltRad: number;
  breathPhase: number;
  hopPhase: number;
  facing: 1 | -1;
  state: PetBehaviorState;
  blinkOpen: number;
  eyeLookX: number;
  eyeLookY: number;
  dizzyPhase: number;
  opacity: number;
}

interface CachedSprite {
  source: string;
  outline: boolean;
  canvas: HTMLCanvasElement;
  imgWidth: number;
  imgHeight: number;
  pad: number;
  alphaData: Uint8Array;
  canvasWidth: number;
  canvasHeight: number;
  ready: boolean;
}

const SLICES = 24;
const OUTLINE_PAD = 8;

export class JellyRenderer {
  private cache = new Map<string, Map<string, CachedSprite>>();
  // On very small screens fit the sprite temporarily, without changing the
  // wardrobe scale. The studio preview has no workspace constraint.
  public workspace?: Size;
  public onSizeChanged?: () => void;

  public pruneCache(active: readonly PetProfile[]): void {
    const profiles = new Map(active.map(pet => [pet.id, pet]));
    const retired = new Set<CachedSprite>();
    const retained = new Set<CachedSprite>();
    for (const [id, poses] of this.cache) {
      const pet = profiles.get(id);
      for (const [key, sprite] of poses) {
        const source = key === 'default' ? pet?.poses?.idle || pet?.imageDataUrl
          : key === 'main' ? pet?.imageDataUrl : pet?.poses?.[key as PetPoseKey];
        if (source === sprite.source && pet?.outlineEnabled === sprite.outline) {
          retained.add(sprite);
        } else {
          poses.delete(key);
          retired.add(sprite);
        }
      }
      if (!poses.size) this.cache.delete(id);
    }
    // A clone can still be displaying a sprite retired by its main pet.
    for (const sprite of retired) {
      if (retained.has(sprite)) continue;
      sprite.canvas.width = sprite.canvas.height = 0;
      sprite.alphaData = new Uint8Array(0);
    }
  }

  private loadSprite(pet: PetProfile, poseKey: string, dataUrl: string): CachedSprite {
    let petMap = this.cache.get(pet.id);
    if (!petMap) {
      petMap = new Map<string, CachedSprite>();
      this.cache.set(pet.id, petMap);
    }
    const existing = petMap.get(poseKey);
    if (existing && existing.source === dataUrl && existing.outline === pet.outlineEnabled) {
      return existing;
    }

    // Only search on a cache miss. Sharing is by actual pixels and outline,
    // so editing a main pet does not change the appearance of existing clones.
    for (const poses of this.cache.values()) {
      for (const sprite of poses.values()) {
        if (sprite.source === dataUrl && sprite.outline === pet.outlineEnabled) {
          petMap.set(poseKey, sprite);
          return sprite;
        }
      }
    }
    const canvas = document.createElement('canvas');
    const entry: CachedSprite = {
      source: dataUrl,
      outline: pet.outlineEnabled,
      canvas,
      imgWidth: Math.max(1, pet.width),
      imgHeight: Math.max(1, pet.height),
      pad: OUTLINE_PAD,
      alphaData: new Uint8Array(0),
      canvasWidth: 1,
      canvasHeight: 1,
      ready: false,
    };
    petMap.set(poseKey, entry);

    const img = new Image();
    img.onload = () => {
      if (![...this.cache.values()].some(poses => [...poses.values()].includes(entry))) return;
      const w = img.naturalWidth || pet.width || 220;
      const h = img.naturalHeight || pet.height || 220;
      const pad = OUTLINE_PAD;
      const cw = w + pad * 2;
      const ch = h + pad * 2;
      canvas.width = cw;
      canvas.height = ch;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      if (pet.outlineEnabled) {
        const maskCanvas = document.createElement('canvas');
        maskCanvas.width = cw;
        maskCanvas.height = ch;
        const mctx = maskCanvas.getContext('2d');
        if (mctx) {
          const radius = 3.5;
          const angles = 16;
          for (let i = 0; i < angles; i++) {
            const a = (i / angles) * Math.PI * 2;
            mctx.drawImage(
              img,
              pad + Math.cos(a) * radius,
              pad + Math.sin(a) * radius,
              w,
              h
            );
          }
          mctx.globalCompositeOperation = 'source-in';
          mctx.fillStyle = '#ffffff';
          mctx.fillRect(0, 0, cw, ch);

          ctx.save();
          ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
          ctx.shadowBlur = 6;
          ctx.shadowOffsetY = 2;
          ctx.drawImage(maskCanvas, 0, 0);
          ctx.restore();
        }
      }

      ctx.drawImage(img, pad, pad, w, h);
      const imageData = ctx.getImageData(0, 0, cw, ch).data;
      // Hit testing only needs one bit per pixel at the existing threshold.
      const alpha = new Uint8Array(Math.ceil(cw * ch / 8));
      for (let i = 0; i < cw * ch; i++) {
        if (imageData[i * 4 + 3] > 20) alpha[i >> 3] |= 1 << (i & 7);
      }

      entry.imgWidth = w;
      entry.imgHeight = h;
      entry.canvasWidth = cw;
      entry.canvasHeight = ch;
      entry.alphaData = alpha;
      entry.ready = true;
      if (w * pet.height !== h * pet.width &&
          [...this.cache.values()].some(poses => poses.get('default') === entry)) this.onSizeChanged?.();
    };
    img.src = dataUrl;
    return entry;
  }

  private resolvePoseKey(pose: PetRenderPose): PetPoseKey {
    switch (pose.state) {
      case 'sleep':
        return 'sleep';
      case 'petted':
      case 'poked':
      case 'nuzzle':
      case 'dragged':
        return 'happy';
      case 'knocked':
        return 'idle';
      case 'attack_dash':
        return 'walk';
      case 'walk':
        // Alternate walk & idle in sync with stride phase for natural lively steps
        return Math.sin(pose.hopPhase) >= -0.15 ? 'walk' : 'idle';
      default:
        return 'idle';
    }
  }

  private getSprite(pet: PetProfile, pose?: PetRenderPose): CachedSprite {
    const primaryUrl = pet.poses?.idle || pet.imageDataUrl;
    const primary = this.loadSprite(pet, 'default', primaryUrl);

    if (!pet.poses) {
      return primary;
    }

    // Decode alternate poses on first use, drawing the primary while pending.
    if (!pose) return primary;
    const targetKey = this.resolvePoseKey(pose);
    const targetUrl = pet.poses[targetKey];
    if (!targetUrl) {
      return pet.missingImages?.includes(targetKey) && primaryUrl !== pet.imageDataUrl
        ? this.loadSprite(pet, 'main', pet.imageDataUrl) : primary;
    }

    if (targetUrl === primaryUrl) return primary;
    const targetSprite = this.loadSprite(pet, targetKey, targetUrl);
    return targetSprite.ready ? targetSprite : primary;
  }

  public getDisplaySize(pet: PetProfile): { width: number; height: number } {
    const sprite = this.cache.get(pet.id)?.get('default');
    // A new photo can arrive before the next render loads its sprite. Do not
    // size the new activity area using the old photo's aspect ratio.
    const ready = sprite?.ready && sprite.source === (pet.poses?.idle || pet.imageDataUrl);
    const w = ready ? sprite.imgWidth : pet.width;
    const h = ready ? sprite.imgHeight : pet.height;
    const baseFit = 180 / Math.max(w, h, 1);
    const preferred = baseFit * pet.scale * 1.45;
    const finalScale = this.workspace ? fitScale(this.workspace, preferred, w, h) : preferred;
    return {
      width: w * finalScale,
      height: h * finalScale,
    };
  }

  private getSliceOffsetX(u: number, pose: PetRenderPose): number {
    if (pose.state === 'dragged') {
      return pose.bendX * Math.pow(u, 1.35);
    }
    return pose.bendX * Math.pow(1 - u, 1.45);
  }

  public hitTest(pet: PetProfile, pose: PetRenderPose, px: number, py: number): boolean {
    const sprite = this.getSprite(pet, pose);
    if (!sprite.ready) return false;

    const { width: dispW, height: dispH } = this.getDisplaySize(pet);
    const pivotY = pose.y - dispH * 0.45;

    // Inverse rotate around pivot
    const dx = px - pose.x;
    const dy = py - pivotY;
    const cos = Math.cos(-pose.tiltRad);
    const sin = Math.sin(-pose.tiltRad);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos + pivotY;

    const totalH = dispH * Math.max(0.3, pose.scaleY);
    const topY = pose.y - totalH;
    if (ly < topY - 10 || ly > pose.y + 10) return false;

    const u = Math.min(1, Math.max(0, (ly - topY) / Math.max(1, totalH)));
    const sliceOffset = this.getSliceOffsetX(u, pose);
    const breathAmp = pose.state === 'sleep' ? 0.032 : 0.018;
    const sliceScaleX =
      pose.scaleX * (1 + breathAmp * Math.sin(pose.breathPhase) * Math.sin(u * Math.PI));

    const facing = pet.flipOnWalk ? pose.facing : 1;
    const unflippedX = (lx - sliceOffset) / (facing * Math.max(0.25, sliceScaleX));

    const imgX = Math.round(((unflippedX + dispW * 0.5) / dispW) * sprite.imgWidth + sprite.pad);
    const imgY = Math.round(u * sprite.imgHeight + sprite.pad);

    if (imgX < 0 || imgX >= sprite.canvasWidth || imgY < 0 || imgY >= sprite.canvasHeight) {
      return false;
    }
    const pixel = imgY * sprite.canvasWidth + imgX;
    return !!(sprite.alphaData[pixel >> 3] & (1 << (pixel & 7)));
  }

  public renderPet(ctx: CanvasRenderingContext2D, pet: PetProfile, pose: PetRenderPose): void {
    const sprite = this.getSprite(pet, pose);
    if (!sprite.ready) return;

    const { width: dispW, height: dispH } = this.getDisplaySize(pet);
    const unitScale = dispW / sprite.imgWidth;
    const padDisp = sprite.pad * unitScale;

    // Ground contact shadow
    const heightAboveGround = Math.max(0, pose.groundY - pose.y);
    const shadowFade = Math.max(0.18, 1 - heightAboveGround / 280);
    const shadowRx = Math.max(14, dispW * 0.36 * pose.scaleX * shadowFade);
    const shadowRy = Math.max(4, shadowRx * 0.22);

    ctx.save();
    ctx.globalAlpha = 0.26 * shadowFade * pose.opacity;
    ctx.fillStyle = '#090b10';
    ctx.beginPath();
    ctx.ellipse(pose.x, pose.groundY + 2, shadowRx, shadowRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const totalH = dispH * pose.scaleY;
    const topY = pose.y - totalH;
    const pivotY = pose.y - dispH * 0.45;
    const facing = pet.flipOnWalk ? pose.facing : 1;
    const breathAmp = pose.state === 'sleep' ? 0.032 : 0.018;
    const breathWave = Math.sin(pose.breathPhase);

    ctx.save();
    ctx.globalAlpha = pose.opacity;
    ctx.translate(pose.x, pivotY);
    ctx.rotate(pose.tiltRad);
    ctx.translate(0, -pivotY);

    // 24-strip 2.5D jelly deformation render
    const srcBodyH = sprite.imgHeight;
    // Facing is shared by all strips. Keep bend in screen space by reflecting
    // its offset back into the sprite's local coordinates.
    ctx.save();
    ctx.scale(facing, 1);
    for (let i = 0; i < SLICES; i++) {
      const u0 = i / SLICES;
      const u1 = (i + 1) / SLICES;
      const uMid = (u0 + u1) * 0.5;

      const sy = i === 0 ? 0 : sprite.pad + u0 * srcBodyH;
      const syEnd = i === SLICES - 1 ? sprite.canvasHeight : sprite.pad + u1 * srcBodyH;
      const sh = Math.max(0.5, syEnd - sy);

      const sliceScaleX =
        pose.scaleX * (1 + breathAmp * breathWave * Math.sin(uMid * Math.PI));
      const sliceOffsetX = this.getSliceOffsetX(uMid, pose);

      const dstW = sprite.canvasWidth * unitScale * sliceScaleX;
      const dy =
        i === 0
          ? topY - padDisp * pose.scaleY
          : topY + u0 * totalH;
      const dyEnd =
        i === SLICES - 1
          ? pose.y + padDisp * pose.scaleY
          : topY + u1 * totalH;
      const dh = dyEnd - dy + 0.65; // 0.65px overlap prevents subpixel seams

      ctx.drawImage(
        sprite.canvas,
        0,
        sy,
        sprite.canvasWidth,
        sh,
        facing * sliceOffsetX - dstW * 0.5,
        dy,
        dstW,
        dh
      );
    }
    ctx.restore();

    // Optional "点睛成精" animated eyes & blush accessory
    if (pet.eyes.enabled) {
      this.renderEyesAccessory(ctx, pet, pose, dispW, totalH, topY, facing, breathAmp, breathWave);
    }

    // Dizzy halo stars
    if (pose.state === 'dizzy') {
      ctx.save();
      ctx.font = '700 18px "Segoe UI Emoji", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let k = 0; k < 3; k++) {
        const ang = pose.dizzyPhase + (k * Math.PI * 2) / 3;
        const ox = this.getSliceOffsetX(0, pose) + Math.cos(ang) * (dispW * 0.28);
        const oy = topY - 12 + Math.sin(ang) * 7;
        ctx.fillText(k % 2 === 0 ? '⭐' : '💫', ox, oy);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  private renderEyesAccessory(
    ctx: CanvasRenderingContext2D,
    pet: PetProfile,
    pose: PetRenderPose,
    dispW: number,
    totalH: number,
    topY: number,
    facing: number,
    breathAmp: number,
    breathWave: number
  ): void {
    const cfg = pet.eyes;
    const u = Math.min(0.95, Math.max(0.05, cfg.centerY));
    const sliceOffsetX = this.getSliceOffsetX(u, pose);
    const sliceScaleX =
      pose.scaleX * (1 + breathAmp * breathWave * Math.sin(u * Math.PI));

    const anchorX =
      sliceOffsetX + (cfg.centerX - 0.5) * dispW * sliceScaleX * facing;
    const anchorY = topY + u * totalH;
    const halfSpan = (cfg.spacing * dispW * sliceScaleX) * 0.5;
    const eyeR = Math.max(4, cfg.eyeSize * dispW * Math.min(sliceScaleX, pose.scaleY));

    // Rosy blush cheeks
    if (cfg.blushEnabled) {
      ctx.save();
      ctx.fillStyle =
        pose.state === 'petted' || pose.state === 'nuzzle' || pose.mood === 'shy'
          ? 'rgba(255, 105, 135, 0.72)'
          : 'rgba(255, 128, 150, 0.52)';
      const cheekOffset = halfSpan + eyeR * 0.72;
      const cheekY = anchorY + eyeR * 0.95;
      ctx.beginPath();
      ctx.ellipse(anchorX - cheekOffset, cheekY, eyeR * 0.82, eyeR * 0.45, 0, 0, Math.PI * 2);
      ctx.ellipse(anchorX + cheekOffset, cheekY, eyeR * 0.82, eyeR * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const leftX = anchorX - halfSpan;
    const rightX = anchorX + halfSpan;
    const eyeEntries: Array<{ ex: number; side: -1 | 1 }> = [
      { ex: leftX, side: -1 },
      { ex: rightX, side: 1 },
    ];

    for (const { ex, side } of eyeEntries) {
      ctx.save();
      ctx.translate(ex, anchorY);

      if (pose.state === 'petted' || pose.state === 'nuzzle' ||
          (pose.mood === 'happy' && pose.state === 'idle' && Math.sin(pose.breathPhase * 1.5) > 0.5)) {
        // Happy ^ ^ eyes
        ctx.strokeStyle = '#231815';
        ctx.lineWidth = Math.max(2.2, eyeR * 0.34);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, eyeR * 0.25, eyeR * 0.85, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      } else if (pose.state === 'knocked') {
        // Comical > < wincing eyes
        ctx.strokeStyle = '#231815';
        ctx.lineWidth = Math.max(2.2, eyeR * 0.32);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        if (side === -1) {
          ctx.moveTo(-eyeR * 0.65, -eyeR * 0.55);
          ctx.lineTo(eyeR * 0.55, 0);
          ctx.lineTo(-eyeR * 0.65, eyeR * 0.55);
        } else {
          ctx.moveTo(eyeR * 0.65, -eyeR * 0.55);
          ctx.lineTo(-eyeR * 0.55, 0);
          ctx.lineTo(eyeR * 0.65, eyeR * 0.55);
        }
        ctx.stroke();
      } else if (pose.state === 'attack_windup' || pose.state === 'attack_dash' || (pose.mood === 'angry' && pose.state !== 'sleep')) {
        // Fierce focused eyes with angled angry brows
        ctx.fillStyle = '#1e1918';
        ctx.beginPath();
        ctx.ellipse(
          pose.eyeLookX * eyeR * 0.26,
          pose.eyeLookY * eyeR * 0.14,
          eyeR * 0.82,
          eyeR * 0.86,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(
          pose.eyeLookX * eyeR * 0.26 - eyeR * 0.2,
          pose.eyeLookY * eyeR * 0.14 - eyeR * 0.22,
          eyeR * 0.26,
          0,
          Math.PI * 2
        );
        ctx.fill();

        // Angry slanted eyebrow
        ctx.strokeStyle = '#231815';
        ctx.lineWidth = Math.max(2.2, eyeR * 0.32);
        ctx.lineCap = 'round';
        ctx.beginPath();
        if (side === -1) {
          ctx.moveTo(-eyeR * 0.95, -eyeR * 1.15);
          ctx.lineTo(eyeR * 0.75, -eyeR * 0.55);
        } else {
          ctx.moveTo(eyeR * 0.95, -eyeR * 1.15);
          ctx.lineTo(-eyeR * 0.75, -eyeR * 0.55);
        }
        ctx.stroke();
      } else if (pose.state === 'sleep') {
        // Closed relaxed u u eyes
        ctx.strokeStyle = '#231815';
        ctx.lineWidth = Math.max(2, eyeR * 0.3);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, -eyeR * 0.1, eyeR * 0.8, Math.PI * 0.15, Math.PI * 0.85);
        ctx.stroke();
      } else if (pose.state === 'dizzy') {
        // Swirly @ @ eyes
        ctx.strokeStyle = '#231815';
        ctx.lineWidth = Math.max(1.8, eyeR * 0.24);
        ctx.beginPath();
        for (let t = 0; t < Math.PI * 3.5; t += 0.25) {
          const r = (t / (Math.PI * 3.5)) * eyeR;
          const sx = Math.cos(t + pose.dizzyPhase * 2) * r;
          const sy = Math.sin(t + pose.dizzyPhase * 2) * r;
          if (t === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      } else if (pose.blinkOpen < 0.2) {
        // Blink line
        ctx.strokeStyle = '#231815';
        ctx.lineWidth = Math.max(2, eyeR * 0.3);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-eyeR * 0.85, 0);
        ctx.lineTo(eyeR * 0.85, 0);
        ctx.stroke();
      } else if (cfg.style === 'googly') {
        // White sclera + lively tracking pupil
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1f2329';
        ctx.lineWidth = Math.max(1.8, eyeR * 0.22);
        ctx.beginPath();
        ctx.ellipse(0, 0, eyeR * 1.05, eyeR * 1.15 * pose.blinkOpen, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const pMax = eyeR * 0.42;
        const px = Math.max(-pMax, Math.min(pMax, pose.eyeLookX * pMax));
        const py = Math.max(-pMax, Math.min(pMax, pose.eyeLookY * pMax * pose.blinkOpen));
        ctx.fillStyle = '#14171d';
        ctx.beginPath();
        ctx.arc(px, py, eyeR * 0.52, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px - eyeR * 0.16, py - eyeR * 0.18, eyeR * 0.18, 0, Math.PI * 2);
        ctx.fill();
      } else if (cfg.style === 'sleepy') {
        // Cozy half-lidded cute bean eyes
        ctx.fillStyle = '#231815';
        ctx.beginPath();
        ctx.ellipse(
          pose.eyeLookX * eyeR * 0.18,
          pose.eyeLookY * eyeR * 0.15,
          eyeR * 0.88,
          eyeR * 0.65 * pose.blinkOpen,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(-eyeR * 0.22, -eyeR * 0.14, eyeR * 0.24, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // 'cute' glossy eyes with dual specular highlights
        ctx.fillStyle = '#1e1918';
        ctx.beginPath();
        ctx.ellipse(
          pose.eyeLookX * eyeR * 0.22,
          pose.eyeLookY * eyeR * 0.18,
          eyeR * 0.85,
          eyeR * 1.02 * pose.blinkOpen,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(
          pose.eyeLookX * eyeR * 0.22 - eyeR * 0.26,
          pose.eyeLookY * eyeR * 0.18 - eyeR * 0.3,
          eyeR * 0.32,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.beginPath();
        ctx.arc(
          pose.eyeLookX * eyeR * 0.22 + eyeR * 0.24,
          pose.eyeLookY * eyeR * 0.18 + eyeR * 0.26,
          eyeR * 0.15,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }

      ctx.restore();
    }
  }
}
