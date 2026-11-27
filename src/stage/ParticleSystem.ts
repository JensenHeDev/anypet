export type ParticleKind = 'heart' | 'sleep' | 'dizzy' | 'poke' | 'dust' | 'impact' | 'anger' | 'shock';

interface Particle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  size: number;
  label: string;
  swayPhase: number;
  color: string;
}

const HEART_LABELS = ['❤️', '💕', '✨', '💖'];
const POKE_LABELS = ['♪', '！', '✨', '☆'];
const SLEEP_LABELS = ['Z', 'z', '💤'];
const IMPACT_LABELS = ['💥', '⚡', '💢', '★', '✦'];

export class ParticleSystem {
  private particles: Particle[] = [];

  public hasParticles(): boolean {
    return this.particles.length > 0;
  }

  public getDirtyRects(): Array<{ x: number; y: number; w: number; h: number }> {
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const p of this.particles) {
      const r = Math.ceil(p.size * 1.4) + 8;
      rects.push({
        x: p.x - r,
        y: p.y - r,
        w: r * 2,
        h: r * 2,
      });
    }
    return rects;
  }

  public emitHeart(x: number, y: number): void {
    this.particles.push({
      kind: 'heart',
      x: x + (Math.random() - 0.5) * 34,
      y: y + (Math.random() - 0.5) * 10,
      vx: (Math.random() - 0.5) * 24,
      vy: -48 - Math.random() * 28,
      age: 0,
      maxAge: 1.15 + Math.random() * 0.35,
      size: 14 + Math.random() * 6,
      label: HEART_LABELS[Math.floor(Math.random() * HEART_LABELS.length)],
      swayPhase: Math.random() * Math.PI * 2,
      color: '#ff6b9d',
    });
  }

  public emitSleep(x: number, y: number): void {
    this.particles.push({
      kind: 'sleep',
      x: x + (Math.random() - 0.5) * 14,
      y,
      vx: 14 + Math.random() * 12,
      vy: -26 - Math.random() * 12,
      age: 0,
      maxAge: 1.8,
      size: 14 + Math.random() * 5,
      label: SLEEP_LABELS[Math.floor(Math.random() * SLEEP_LABELS.length)],
      swayPhase: Math.random() * Math.PI * 2,
      color: '#93c5fd',
    });
  }

  public emitPoke(x: number, y: number): void {
    for (let i = 0; i < 3; i++) {
      const angle = -Math.PI / 2 + (i - 1) * 0.65 + (Math.random() - 0.5) * 0.25;
      const speed = 70 + Math.random() * 45;
      this.particles.push({
        kind: 'poke',
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        maxAge: 0.7 + Math.random() * 0.25,
        size: 15 + Math.random() * 4,
        label: POKE_LABELS[Math.floor(Math.random() * POKE_LABELS.length)],
        swayPhase: 0,
        color: '#fbbf24',
      });
    }
  }

  public emitDust(x: number, y: number, count = 6): void {
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      this.particles.push({
        kind: 'dust',
        x: x + side * (6 + Math.random() * 16),
        y: y - 4,
        vx: side * (35 + Math.random() * 65),
        vy: -14 - Math.random() * 24,
        age: 0,
        maxAge: 0.45 + Math.random() * 0.2,
        size: 6 + Math.random() * 7,
        label: '',
        swayPhase: 0,
        color: 'rgba(255, 255, 255, 0.72)',
      });
    }
  }

  public emitImpact(x: number, y: number): void {
    // Center comic burst
    this.particles.push({
      kind: 'impact',
      x,
      y,
      vx: 0,
      vy: -24,
      age: 0,
      maxAge: 0.55,
      size: 26,
      label: '💥',
      swayPhase: 0,
      color: '#ff6b4a',
    });
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const speed = 110 + Math.random() * 95;
      this.particles.push({
        kind: 'impact',
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        age: 0,
        maxAge: 0.55 + Math.random() * 0.25,
        size: 14 + Math.random() * 6,
        label: IMPACT_LABELS[1 + (i % (IMPACT_LABELS.length - 1))],
        swayPhase: 0,
        color: i % 2 === 0 ? '#fbbf24' : '#f87171',
      });
    }
  }

  public emitAnger(x: number, y: number): void {
    this.particles.push({
      kind: 'anger',
      x: x + (Math.random() - 0.5) * 18,
      y,
      vx: (Math.random() - 0.5) * 16,
      vy: -36,
      age: 0,
      maxAge: 0.72,
      size: 18,
      label: '💢',
      swayPhase: Math.random() * Math.PI * 2,
      color: '#ef4444',
    });
  }

  public emitShock(x: number, y: number): void {
    this.particles.push({
      kind: 'shock',
      x,
      y,
      vx: 0,
      vy: -78,
      age: 0,
      maxAge: 0.75,
      size: 20,
      label: '❗',
      swayPhase: 0,
      color: '#facc15',
    });
  }

  public update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.kind === 'heart' || p.kind === 'sleep' || p.kind === 'anger') {
        p.x += (p.vx + Math.sin(p.age * 4.2 + p.swayPhase) * 18) * dt;
        p.y += p.vy * dt;
      } else if (p.kind === 'poke' || p.kind === 'impact') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 180 * dt;
        p.vx *= 0.96;
      } else if (p.kind === 'shock') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy *= 0.88;
      } else if (p.kind === 'dust') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.92;
        p.size += 12 * dt;
      }
    }
  }

  public render(ctx: CanvasRenderingContext2D): void {
    if (this.particles.length === 0) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const p of this.particles) {
      const t = p.age / p.maxAge;
      const alpha = t < 0.15 ? t / 0.15 : Math.max(0, 1 - (t - 0.15) / 0.85);
      ctx.globalAlpha = alpha;

      if (p.kind === 'dust') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.font = `700 ${Math.round(p.size)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
        ctx.fillStyle = p.color;
        ctx.fillText(p.label, p.x, p.y);
      }
    }
    ctx.restore();
  }
}
