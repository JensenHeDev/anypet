import { validFocusMinutes, type FocusSession } from '../src/shared/focus';
import { localDay } from '../src/shared/memory';
import type { AppStatePayload, StageBubblePayload } from '../src/shared/types';

export type ClockReading = { wall: number; steady: number };
type RuleClock = { days: Map<string, string> } | { due: number; period: number };
const clockTolerance = 1000; // Wall/steady reads and scheduling are not perfectly synchronized.

export interface ScheduleResult {
  delay?: number;
  bubble?: StageBubblePayload;
}

/** Session-only clocks. One check per wake-up, never a loop over missed ticks. */
export class ReminderScheduler {
  private rules = new Map<string, RuleClock>();
  private previousActive = false;
  private session?: FocusSession & { due: number };
  private recentUntil = -Infinity;
  private offset = -Infinity;
  private suspendedGap = 0;

  // A wall clock can include sleep missing from the steady clock. Keep
  // the greatest offset observed, so undoing a rollback cannot count
  // the same span twice. Calendar rules always use the actual local time.
  private ticks({ wall, steady }: ClockReading) {
    const observed = wall - steady;
    // A return to the pre-rollback offset means the clocks agree again.
    // A larger jump can be genuine sleep missing from a stopped steady
    // clock, even if the sleep lasted longer than the rollback.
    if (Math.abs(observed - this.offset) <= clockTolerance) this.suspendedGap = 0;
    this.offset = Math.max(this.offset, observed + this.suspendedGap);
    return steady + this.offset;
  }

  suspend(now: ClockReading) {
    // If already rolled back, count sleep from the corrected clock even
    // when the steady timer stops and the wall is still behind on wake.
    this.suspendedGap = Math.max(0, this.offset - (now.wall - now.steady));
  }

  resume(now: ClockReading) {
    // A timer or a settings broadcast can still run after "suspend".
    // Keep the correction until the actual wake event, then retire it
    // before any subsequent wall-clock adjustment can count it again.
    this.ticks(now);
    this.suspendedGap = 0;
  }

  get focus(): FocusSession | undefined {
    if (this.session) return { endsAt: this.session.endsAt, muted: this.session.muted };
  }

  start(minutes: unknown, muted: unknown, now: ClockReading) {
    if (this.session || !validFocusMinutes(minutes) || typeof muted !== 'boolean') return false;
    const duration = minutes * 60_000;
    this.session = { endsAt: now.wall + duration, due: this.ticks(now) + duration, muted };
    return true;
  }

  pause() {
    this.previousActive = false;
  }

  check({ settings, pets }: AppStatePayload, now: ClockReading, endEarly = false): ScheduleResult {
    const active = pets.some(p => p.active && p.imageDataUrl);
    const session = this.session;
    const ticks = this.ticks(now);
    const left = session ? session.due - ticks : Infinity;
    if (session && Math.abs(session.endsAt - now.wall - left) > clockTolerance) {
      session.endsAt = now.wall + Math.round(left);
    }
    const quiet = !!session?.muted && left > 0;
    // Consume anything already due under the old mute policy before an
    // early stop. This also closes the gap between two timer callbacks.
    if (left <= 0 || endEarly) this.session = undefined;
    const date = new Date(now.wall);
    const day = localDay(now.wall);
    const time = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
    const weekday = date.getDay() >= 1 && date.getDay() <= 5;
    const messages = new Set<string>();
    const enabled = new Set<string>();
    const disabledDaily = new Set<string>();
    for (const rule of settings.reminders ?? []) {
      if (!rule || typeof rule.id !== 'string' || !rule.id || enabled.has(rule.id)) continue;
      const previous = this.rules.get(rule.id);
      if (rule.enabled !== true || typeof rule.message !== 'string' || !rule.message.trim()) {
        if (rule.kind === 'daily' && previous && 'days' in previous) {
          disabledDaily.add(rule.id);
        }
        continue;
      }
      if (rule.kind === 'daily' && typeof rule.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(rule.time)) {
        enabled.add(rule.id);
        // Preserve each target's last occurrence across edits and repeated
        // local hours. Only consumed minutes are stored, until rule removal.
        const clock = previous && 'days' in previous ? previous : { days: new Map<string, string>() };
        this.rules.set(rule.id, clock);
        if (time !== rule.time || (rule.weekdaysOnly && !weekday)) continue;
        const last = clock.days.get(time);
        if (last && day <= last) continue;
        // Restoration in the actual target minute is still on time. Muting,
        // on the other hand, consumes the occurrence even if ended early.
        const targetIn = -(date.getSeconds() * 1000 + date.getMilliseconds());
        const mutedAtTarget = session?.muted && targetIn < left;
        if (!active && !mutedAtTarget) continue;
        clock.days.set(time, day);
        if (!mutedAtTarget) messages.add(rule.message.trim());
      } else if (rule.kind === 'interval') {
        const minutes = rule.intervalMinutes ?? 45;
        if (!Number.isFinite(minutes)) continue;
        enabled.add(rule.id);
        const period = Math.max(1, Math.min(480, Math.round(minutes))) * 60_000;
        if (previous && 'period' in previous && previous.period === period) {
          const dueIn = previous.due - ticks;
          if (dueIn > 0) continue;
          // A wake-up can cross the mute boundary and several interval ticks.
          // Do not replay a tick that was due during a muted session.
          const wasMuted = session?.muted && dueIn < left;
          if (active && this.previousActive && !quiet && !wasMuted) messages.add(rule.message.trim());
        }
        this.rules.set(rule.id, { due: ticks + period, period });
      }
    }
    for (const id of this.rules.keys()) if (!enabled.has(id) && !disabledDaily.has(id)) this.rules.delete(id);

    const result: ScheduleResult = {};
    if (messages.size) {
      this.recentUntil = ticks + 12_000;
      result.bubble = { tone: 'reminder', text: [...messages].join(' · '), durationMs: 12_000 };
    } else if (left <= 0 && !session?.muted && active && this.previousActive && ticks >= this.recentUntil) {
      result.bubble = { tone: 'reminder', text: '专注结束，伸个懒腰吧！', durationMs: 6500, focusComplete: true };
    }
    this.previousActive = active;
    // No polling while fully stowed. An outstanding focus session still
    // gets its one deadline so the tray can return to the normal state.
    if (this.session || (active && enabled.size)) {
      result.delay = active ? Math.min(1000, this.session ? Math.ceil(left) : Infinity) : Math.ceil(left);
    }
    return result;
  }
}
