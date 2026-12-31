import { validFocusMinutes, validPlan, type FocusSession } from '../src/shared/focus';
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
    return this.session?.pomodoro?.phase === 'rest' ? undefined : this.timer;
  }

  get timer(): FocusSession | undefined {
    if (!this.session) return;
    const { due, ...timer } = this.session;
    return timer;
  }

  startPomodoro(plan: unknown, now: ClockReading) {
    if (!validPlan(plan) || !this.start(plan.work, false, now)) return false;
    const { work, rest, rounds } = plan;
    this.session!.pomodoro = { work, rest, rounds, phase: 'work', round: 1 };
    return true;
  }

  // Advance from the previous deadline, never from a late wake-up. A plan
  // has at most 15 phases. Only the phase reached on wake can announce itself.
  private advance(now: ClockReading, ticks: number) {
    while (this.session && ticks >= this.session.due) {
      const plan = this.session.pomodoro;
      if (!plan || (plan.phase === 'work' && plan.round === plan.rounds)) {
        this.session = undefined;
        return;
      }
      const rest = plan.phase === 'work';
      const due = this.session.due + (rest ? plan.rest : plan.work) * 60_000;
      this.session = { due, endsAt: now.wall + Math.round(due - ticks), muted: false,
        pomodoro: { ...plan, phase: rest ? 'rest' : 'work', round: plan.round + (rest ? 0 : 1) } };
    }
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

  check({ settings, pets }: AppStatePayload, now: ClockReading, endEarly = false, locked = false): ScheduleResult {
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
    if (endEarly) this.session = undefined;
    else if (left <= 0) this.advance(now, ticks);
    const date = new Date(now.wall);
    const day = localDay(now.wall);
    const time = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
    const weekday = date.getDay() >= 1 && date.getDay() <= 5;
    const messages = new Set<string>();
    const recipients = new Set<string>();
    const enqueue = (text: string, petId?: string) => {
      messages.add(text.trim());
      if (petId && pets.some(p => p.id === petId && !p.clonedFrom && p.active && p.imageDataUrl)) {
        recipients.add(petId);
      }
    };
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
        if (!active && !mutedAtTarget && !locked) continue;
        clock.days.set(time, day);
        if (!locked && !mutedAtTarget) enqueue(rule.message, rule.petId);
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
          if (!locked && active && this.previousActive && !quiet && !wasMuted) enqueue(rule.message, rule.petId);
        }
        this.rules.set(rule.id, { due: ticks + period, period });
      }
    }
    for (const id of this.rules.keys()) if (!enabled.has(id) && !disabledDaily.has(id)) this.rules.delete(id);

    const result: ScheduleResult = {};
    if (messages.size) {
      this.recentUntil = ticks + 12_000;
      result.bubble = { tone: 'reminder', text: [...messages].join(' · '), durationMs: 12_000 };
      if (recipients.size === 1) result.bubble.petId = recipients.values().next().value;
    } else if (!locked && !endEarly && left <= 0 && !session?.muted && active && this.previousActive && ticks >= this.recentUntil) {
      const plan = this.session?.pomodoro;
      const text = plan ? (plan.phase === 'rest' ? `休息 ${plan.rest} 分钟，起来走走吧！`
        : `第 ${plan.round} 轮专注开始，一起加油！`)
        : session?.pomodoro ? `${session.pomodoro.rounds} 轮番茄钟完成，辛苦啦！` : '专注结束，伸个懒腰吧！';
      result.bubble = { tone: 'reminder', text, durationMs: 6500, focusComplete: true };
    }
    this.previousActive = active;
    // Unlock checks once under the lock policy before delivery resumes.
    // Keep only phase deadlines while locked or fully stowed.
    const poll = active && !locked;
    if (this.session || (poll && enabled.size)) {
      const deadline = this.session ? Math.ceil(this.session.due - ticks) : Infinity;
      result.delay = poll ? Math.min(1000, deadline) : deadline;
    }
    return result;
  }
}
