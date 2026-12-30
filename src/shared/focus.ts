import { petLimits, type Size } from './stageLayout';

export const maxFocusMinutes = 480;
export function validFocusMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maxFocusMinutes;
}

/** Only the current main process owns this session. Never part of GlobalSettings. */
export interface PomodoroPlan {
  work: number;
  rest: number;
  rounds: number;
}

export function validPlan(plan: unknown): plan is PomodoroPlan {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return false;
  const { work, rest, rounds } = plan as PomodoroPlan;
  return validFocusMinutes(work) && validFocusMinutes(rest) && rest <= 60 &&
    Number.isInteger(rounds) && rounds >= 2 && rounds <= 8;
}

export interface FocusSession {
  endsAt: number;
  muted: boolean;
  pomodoro?: PomodoroPlan & { phase: 'work' | 'rest'; round: number };
}

export interface TimerSnapshot {
  revision: number;
  session?: FocusSession;
}

// Coordinates are local to the effective area. Compress the spacing, not the
// stored sizes or positions, when the group cannot fit side by side.
export function focusCorner(area: Size, sizes: Size[]) {
  const limits = sizes.map(size => petLimits(area.width, area.height, size));
  let span = 0;
  const offsets = sizes.map(({ width }, i) => {
    if (i) span += (sizes[i - 1].width + width) / 2 + 6;
    return span;
  });
  const edge = Math.max(0, ...limits.map(l => l.side));
  const scale = Math.min(1, (area.width - 2 * edge) / Math.max(1, span));
  return limits.map(({ bottom }, i) => ({ x: area.width - edge - offsets[i] * scale, y: bottom }));
}
