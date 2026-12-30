type FrameHost = Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'>;

/** Each active period owns one RAF chain and its own time origin. */
export class StageFrames {
  private pending?: number;
  private frame?: FrameRequestCallback;
  private lastTime?: number;

  constructor(
    private readonly tick: FrameRequestCallback,
    private readonly clear: () => void,
    private readonly host: FrameHost = window,
  ) {}

  setActive(active: boolean) {
    if (active === Boolean(this.frame)) return;
    this.lastTime = undefined;
    if (!active) {
      this.frame = undefined;
      if (this.pending !== undefined) this.host.cancelAnimationFrame(this.pending);
      this.pending = undefined;
      this.clear();
      return;
    }
    const next: FrameRequestCallback = now => {
      // Ignore a callback already dequeued when a rapid stow/restore arrived.
      if (this.frame !== next) return;
      this.pending = this.host.requestAnimationFrame(next);
      this.tick(now);
    };
    this.frame = next;
    this.pending = this.host.requestAnimationFrame(next);
  }

  /** Zero skips a frame. A fresh stage or a long suspend never incurs catch-up physics. */
  step(now: number, busy: boolean, onBattery = false): number {
    const elapsed = this.lastTime === undefined ? 0 : now - this.lastTime;
    if (this.lastTime === undefined || elapsed >= 1000 || elapsed < 0) {
      this.lastTime = now;
      return 1 / 60;
    }
    const fps = onBattery ? (busy ? 30 : 15) : (busy ? 45 : 20);
    if (elapsed < 1000 / fps) return 0;
    this.lastTime = now;
    return Math.min(0.08, elapsed / 1000);
  }
}
